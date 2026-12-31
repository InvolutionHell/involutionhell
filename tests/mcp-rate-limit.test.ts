import { afterEach, beforeEach, expect, it, vi } from "vitest";

const remote = vi.hoisted(() => vi.fn());
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: class {
    static slidingWindow() {
      return {};
    }
    limit = remote;
  },
}));

function forwarded(value: string) {
  return new Headers({ "x-forwarded-for": value });
}

function configureRemote() {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fixture");
}

let now = 0;
beforeEach(() => {
  vi.resetModules();
  remote.mockReset();
  now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_URL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("无远端配置时按转发链末项计数，每个地址在滚动 60 秒内最多放行 30 次", async () => {
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  const client = forwarded("192.0.2.1");
  expect((await limitMcpSearch(client)).success).toBe(true);
  now = 500;
  for (let i = 1; i < 30; i++) {
    const headers = forwarded(`192.0.2.${i}, 192.0.2.1`);
    headers.set("x-real-ip", `192.0.2.${i}`);
    expect((await limitMcpSearch(headers)).success).toBe(true);
  }
  expect(await limitMcpSearch(client)).toEqual({
    success: false,
    retryAfterSeconds: 60,
  });
  expect((await limitMcpSearch(forwarded("192.0.2.2"))).success).toBe(true);
  now = 59_999;
  expect(await limitMcpSearch(client)).toEqual({
    success: false,
    retryAfterSeconds: 1,
  });
  now = 60_000;
  expect((await limitMcpSearch(client)).success).toBe(true);
  expect((await limitMcpSearch(client)).success).toBe(false);
  now = 60_500;
  expect((await limitMcpSearch(client)).success).toBe(true);
  expect(remote).not.toHaveBeenCalled();
});

it("缺失、无效和空的末项共用匿名额度，同一 IPv6 地址采用统一表示", async () => {
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  for (let i = 0; i < 30; i++) {
    await limitMcpSearch(undefined);
    await limitMcpSearch(forwarded("2001:db8::1"));
  }
  for (const value of [
    "192.0.2.8,",
    "invalid",
    "127.0.0.1:1234",
    "fe80::1%eth0",
  ]) {
    expect((await limitMcpSearch(forwarded(value))).success).toBe(false);
  }
  expect(
    (await limitMcpSearch(forwarded("2001:db8:0:0:0:0:0:1"))).success,
  ).toBe(false);
  expect((await limitMcpSearch(forwarded("2001:db8::2"))).success).toBe(true);
});

it("活动地址数量有上限，空闲窗口回收后允许新地址", async () => {
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  for (let i = 1; i <= 1024; i++) {
    const headers = forwarded(`2001:db8::${i.toString(16)}`);
    expect((await limitMcpSearch(headers)).success).toBe(true);
  }
  const other = forwarded("192.0.2.3");
  expect((await limitMcpSearch(other)).success).toBe(false);
  now = 1000;
  expect((await limitMcpSearch(forwarded("2001:db8::1"))).success).toBe(true);
  now = 60_000;
  expect((await limitMcpSearch(other)).success).toBe(true);
});

it("远端拒绝仍然生效，超时和服务异常期间沿用已有本机窗口", async () => {
  configureRemote();
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  const client = forwarded("192.0.2.7, 192.0.2.8");
  remote
    .mockResolvedValueOnce({
      success: false,
      reset: 2300,
      pending: Promise.resolve(),
    })
    .mockResolvedValueOnce({
      success: true,
      reason: "timeout",
      pending: Promise.resolve(),
    })
    .mockRejectedValue(new Error("offline"));
  expect(await limitMcpSearch(client)).toEqual({
    success: false,
    retryAfterSeconds: 3,
  });
  expect(remote).toHaveBeenCalledWith("192.0.2.8");
  for (let i = 1; i < 30; i++) {
    expect((await limitMcpSearch(client)).success).toBe(true);
  }
  expect((await limitMcpSearch(client)).success).toBe(false);
  expect(remote).toHaveBeenCalledTimes(30);
  expect(warning).toHaveBeenCalledTimes(1);
});
