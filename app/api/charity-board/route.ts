import { NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import {
  contactSchema,
  milestoneSchema,
  snapshotSchema,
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
  githubId: z.union([z.number().int(), z.string()]).nullable(),
  enabled: z.boolean(),
});
const KEY = "ih:charity:musicbraille:v1:contacts";
const MILESTONES_KEY = "ih:charity:musicbraille:v1:milestones";

async function authorize(req: Request) {
  const owner = process.env.CHARITY_OWNER_GITHUB_ID?.trim();
  const token = req.headers.get("x-satoken");
  if (!owner || !process.env.BACKEND_URL)
    return { status: 503, canEdit: false };
  if (!token) return { status: 401, canEdit: false };
  try {
    const result = await fetch(`${process.env.BACKEND_URL}/auth/me`, {
      headers: { satoken: token },
      cache: "no-store",
    });
    if (!result.ok)
      return { status: result.status >= 500 ? 503 : 401, canEdit: false };
    const user = identity.safeParse((await result.json()).data);
    if (!user.success || !user.data.enabled || user.data.githubId === null)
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
function storage() {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.UPSTASH_REDIS_REST_KV_REST_API_URL ||
    process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.UPSTASH_REDIS_REST_KV_REST_API_TOKEN ||
    process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Board storage unavailable");
  return new Redis({ url, token });
}
function loadSeed() {
  return snapshotSchema.parse(JSON.parse(process.env.CHARITY_BOARD_SEED ?? ""));
}
async function readBoard() {
  const seed = loadSeed();
  const updates = (await storage().hgetall<Record<string, unknown>>(KEY)) ?? {};
  const contacts = new Map(seed.contacts.map((row) => [row.id, row]));
  for (const value of Object.values(updates)) {
    const row = contactSchema.parse(
      typeof value === "string" ? JSON.parse(value) : value,
    );
    contacts.set(row.id, row);
  }
  const milestoneUpdates =
    (await storage().hgetall<Record<string, unknown>>(MILESTONES_KEY)) ?? {};
  const milestones = new Map(seed.milestones.map((row) => [row.id, row]));
  for (const value of Object.values(milestoneUpdates)) {
    const row = milestoneSchema.parse(
      typeof value === "string" ? JSON.parse(value) : value,
    );
    milestones.set(row.id, row);
  }
  const asOf = [...contacts.values(), ...milestones.values()].reduce(
    (latest, row) => (row.updatedAt > latest ? row.updatedAt : latest),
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
    return response({ snapshot: await readBoard(), canEdit: access.canEdit });
  } catch {
    return response({ error: "Board data unavailable" }, 503);
  }
}
export async function POST(req: Request) {
  const access = await authorize(req);
  if (access.status !== 200)
    return response({ error: "Access unavailable" }, access.status);
  if (!access.canEdit)
    return response({ error: "Editor permission required" }, 403);
  if (req.headers.get("origin") !== new URL(req.url).origin)
    return response({ error: "Invalid origin" }, 403);
  if (!req.headers.get("content-type")?.includes("application/json"))
    return response({ error: "JSON required" }, 415);
  try {
    const raw = await req.text();
    if (raw.length > 5000) return response({ error: "Request too large" }, 413);
    const parsed: unknown = JSON.parse(raw);
    const milestone = z
      .object({ milestone: milestoneSchema.omit({ updatedAt: true }) })
      .safeParse(parsed);
    if (milestone.success) {
      const row = {
        ...milestone.data.milestone,
        updatedAt: new Date().toISOString(),
      };
      await storage().hset(MILESTONES_KEY, { [row.id]: JSON.stringify(row) });
      return response({ snapshot: await readBoard(), canEdit: true });
    }
    const input = contactSchema.omit({ updatedAt: true }).safeParse(parsed);
    if (!input.success) return response({ error: "Invalid contact" }, 400);
    const board = await readBoard();
    if (
      !board.contacts.some((row) => row.id === input.data.id) &&
      board.contacts.length >= 300
    )
      return response({ error: "Contact limit reached" }, 409);
    const row = { ...input.data, updatedAt: new Date().toISOString() };
    await storage().hset(KEY, { [row.id]: JSON.stringify(row) });
    return response({ snapshot: await readBoard(), canEdit: true });
  } catch {
    return response({ error: "Unable to save board" }, 503);
  }
}
