import { NextResponse, type NextRequest } from "next/server";
import type { Redis } from "@upstash/redis";
import { CONTACTS_KEY, saveContact, storage } from "./storage";
import { sameOrigin, validToken } from "@/lib/browser-session-server";
import {
  CONTACT_LIMIT,
  contactSchema,
  milestoneSchema,
  snapshotSchema,
  type Snapshot,
} from "@/app/[locale]/charity/progress";
import { z } from "zod";

export const dynamic = "force-dynamic";
const HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "x-satoken",
};
const response = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: HEADERS });
const identity = z.object({
  githubId: z.union([
    z.number().int().positive(),
    z.string().regex(/^[1-9]\d*$/),
  ]),
  enabled: z.boolean(),
});
const MILESTONES_KEY = "ih:charity:musicbraille:v1:milestones";

async function authorize(req: Request) {
  const owner = process.env.CHARITY_OWNER_GITHUB_ID?.trim();
  const token = req.headers.get("x-satoken");
  if (!owner || !process.env.BACKEND_URL)
    return { status: 503, canEdit: false };
  if (!validToken(token)) return { status: 401, canEdit: false };
  try {
    const result = await fetch(new URL("/auth/me", process.env.BACKEND_URL), {
      headers: { satoken: token },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok)
      return { status: result.status >= 500 ? 503 : 401, canEdit: false };
    const payload = await result.json();
    if (
      payload?.success !== true ||
      (payload.code !== undefined && ![0, 200].includes(payload.code))
    )
      return { status: 401, canEdit: false };
    const user = identity.safeParse(payload?.data);
    if (!user.success || !user.data.enabled)
      return { status: 403, canEdit: false };
    const id = String(user.data.githubId);
    const members = new Set([
      owner,
      ...(process.env.CHARITY_MEMBER_GITHUB_IDS ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    ]);
    return { status: members.has(id) ? 200 : 403, canEdit: id === owner };
  } catch {
    return { status: 503, canEdit: false };
  }
}
function loadSeed() {
  return snapshotSchema.parse(JSON.parse(process.env.CHARITY_BOARD_SEED ?? ""));
}
async function readBoard(redis: Redis, seed: Snapshot) {
  const updates =
    (await redis.hgetall<Record<string, unknown>>(CONTACTS_KEY)) ?? {};
  const contacts = new Map(seed.contacts.map((row) => [row.id, row]));
  for (const value of Object.values(updates)) {
    const row = contactSchema.parse(
      typeof value === "string" ? JSON.parse(value) : value,
    );
    contacts.set(row.id, row);
  }
  const milestoneUpdates =
    (await redis.hgetall<Record<string, unknown>>(MILESTONES_KEY)) ?? {};
  const milestones = new Map(seed.milestones.map((row) => [row.id, row]));
  for (const value of Object.values(milestoneUpdates)) {
    const row = milestoneSchema.parse(
      typeof value === "string" ? JSON.parse(value) : value,
    );
    milestones.set(row.id, row);
  }
  const asOf = [...contacts.values(), ...milestones.values()].reduce(
    (latest, row) =>
      Date.parse(row.updatedAt) > Date.parse(latest) ? row.updatedAt : latest,
    seed.asOf,
  );
  return snapshotSchema.parse({
    asOf,
    contacts: [...contacts.values()],
    milestones: [...milestones.values()],
  });
}
export async function GET(req: Request) {
  const access = await authorize(req);
  if (access.status !== 200)
    return response({ error: "Access unavailable" }, access.status);
  try {
    return response({
      snapshot: await readBoard(storage(), loadSeed()),
      canEdit: access.canEdit,
    });
  } catch {
    return response({ error: "Board data unavailable" }, 503);
  }
}
// 同时限制原始流和解码后的文本。保留原先对中文表单的 5000 字符上限。
const MAX_TEXT = 5000;
const MAX_BYTES = MAX_TEXT * 4;
async function readUpdate(req: NextRequest) {
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
      if (text.length > MAX_TEXT) {
        await reader.cancel();
        return null;
      }
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: NextRequest) {
  // 反向代理下 req.url 可能指向内部监听地址，与会话桥统一按站点 Host 校验。
  if (!sameOrigin(req, true)) return response({ error: "Invalid origin" }, 403);
  const access = await authorize(req);
  if (access.status !== 200)
    return response({ error: "Access unavailable" }, access.status);
  if (!access.canEdit)
    return response({ error: "Editor permission required" }, 403);
  if (
    req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return response({ error: "JSON required" }, 415);
  let parsed: unknown;
  try {
    const raw = await readUpdate(req);
    if (raw === null) return response({ error: "Request too large" }, 413);
    parsed = JSON.parse(raw);
  } catch {
    return response({ error: "Invalid JSON" }, 400);
  }
  try {
    const milestone = z
      .object({ milestone: milestoneSchema.omit({ updatedAt: true }) })
      .safeParse(parsed);
    const input = contactSchema.omit({ updatedAt: true }).safeParse(parsed);
    if (!milestone.success && !input.success)
      return response({ error: "Invalid contact" }, 400);

    const seed = loadSeed();
    const redis = storage();
    // 快照无效或存储不可读时，两类修改均不得落盘。
    await readBoard(redis, seed);
    if (milestone.success) {
      const row = {
        ...milestone.data.milestone,
        updatedAt: new Date().toISOString(),
      };
      await redis.hset(MILESTONES_KEY, { [row.id]: JSON.stringify(row) });
    } else if (input.success) {
      const row = { ...input.data, updatedAt: new Date().toISOString() };
      if (!(await saveContact(redis, row, seed.contacts, CONTACT_LIMIT)))
        return response({ error: "Contact limit reached" }, 409);
    }
    return response({ snapshot: await readBoard(redis, seed), canEdit: true });
  } catch {
    return response({ error: "Unable to save board" }, 503);
  }
}
