import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
const { hash } = vi.hoisted(() => ({
  hash: new Map<string, Record<string, unknown>>(),
}));
vi.mock("@upstash/redis", () => ({
  Redis: class {
    async hgetall(key: string) {
      return hash.get(key) ?? {};
    }
    async hset(key: string, value: Record<string, unknown>) {
      hash.set(key, { ...hash.get(key), ...value });
      return 1;
    }
  },
}));
const stamp = "2026-12-29T13:00:00.000Z";
const contact = {
  id: "cafebabe-1234-4123-8123-123456789012",
  name: "Fixture contact",
  organization: "Fixture institution",
  group: "institution",
  status: "sent",
  updatedAt: stamp,
  note: "",
};
const seed = {
  asOf: stamp,
  contacts: [contact],
  milestones: ["research", "software", "prototype", "testing", "delivery"].map(
    (id) => ({ id, status: "planned", updatedAt: stamp }),
  ),
};
const req = (
  token?: string,
  body?: unknown,
  origin = "https://involutionhell.com",
) =>
  new Request("https://involutionhell.com/api/charity-board", {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { "x-satoken": token } : {}),
      ...(body ? { "content-type": "application/json", origin } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
beforeEach(() => {
  hash.clear();
  vi.stubEnv("CHARITY_OWNER_GITHUB_ID", "100");
  vi.stubEnv("CHARITY_MEMBER_GITHUB_IDS", "200");
  vi.stubEnv("BACKEND_URL", "https://backend.example");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fixture");
  vi.stubEnv("CHARITY_BOARD_SEED", JSON.stringify(seed));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) => {
      const token = (init.headers as Record<string, string>).satoken;
      return new Response(
        JSON.stringify({ data: { githubId: Number(token), enabled: true } }),
        { status: 200 },
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("private charity board", () => {
  it("rejects unauthenticated and nonmembers without leaking records", async () => {
    for (const [token, status] of [
      [undefined, 401],
      ["300", 403],
    ] as const) {
      const r = await GET(req(token));
      expect(r.status).toBe(status);
      expect(await r.text()).not.toContain("Fixture contact");
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
  });
  it("allows member read but refuses member writes", async () => {
    const r = await GET(req("200"));
    expect(r.status).toBe(200);
    expect((await r.json()).canEdit).toBe(false);
    expect((await POST(req("200", contact))).status).toBe(403);
  });
  it("allows owner edit with same-origin and persists the update", async () => {
    expect(
      (await POST(req("100", contact, "https://evil.example"))).status,
    ).toBe(403);
    const r = await POST(req("100", { ...contact, status: "replied" }));
    expect(r.status).toBe(200);
    const next = await GET(req("100"));
    expect((await next.json()).snapshot.contacts[0].status).toBe("replied");
  });
  it("updates milestone and denies access if membership is unconfigured", async () => {
    expect(
      (
        await POST(
          req("100", { milestone: { id: "research", status: "done" } }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await (await GET(req("100"))).json()).snapshot.milestones[0].status,
    ).toBe("done");
    vi.stubEnv("CHARITY_OWNER_GITHUB_ID", "");
    expect((await GET(req("100"))).status).toBe(503);
  });
});
