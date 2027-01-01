import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { remote, init } = vi.hoisted(() => ({ remote: vi.fn(), init: vi.fn() }));
vi.mock("@upstash/redis", () => ({
  Redis: class {
    constructor(options: unknown) {
      init(options);
    }
    eval = remote;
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
  init.mockReset();
  now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  vi.stubEnv("UPSTASH_REDIS_REST_KV_REST_API_TOKEN", "");
  vi.stubEnv("KV_REST_API_TOKEN", "");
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
    .mockResolvedValueOnce(2300)
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(-1)
    .mockResolvedValueOnce(1.5)
    .mockRejectedValue(new Error("offline-test-detail"));
  expect(await limitMcpSearch(client)).toEqual({
    success: false,
    retryAfterSeconds: 3,
  });
  expect(remote).toHaveBeenCalledWith(
    expect.any(String),
    ["ratelimit:mcp:search:192.0.2.8"],
    [0, 60000, 30, expect.any(String)],
  );
  for (let i = 1; i < 30; i++) {
    expect((await limitMcpSearch(client)).success).toBe(true);
  }
  expect((await limitMcpSearch(client)).success).toBe(false);
  expect(remote).toHaveBeenCalledTimes(30);
  expect(warning).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warning.mock.calls)).not.toContain(
    "offline-test-detail",
  );
});

it("远端地址与令牌必须来自同一套配置，同毫秒并发的检索各自计数", async () => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://first.invalid");
  vi.stubEnv("KV_REST_API_TOKEN", "  second  ");
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  const client = forwarded("192.0.2.15");
  await limitMcpSearch(client);
  expect(init).not.toHaveBeenCalled();
  vi.stubEnv("KV_REST_API_URL", " https://second.invalid ");
  remote.mockResolvedValue(0);
  const result = await Promise.all(
    Array.from({ length: 30 }, () => limitMcpSearch(client)),
  );
  expect(init).toHaveBeenCalledOnce();
  expect(init).toHaveBeenCalledWith({
    url: "https://second.invalid",
    token: "second",
    retry: { retries: 0 },
    signal: expect.any(Function),
    enableAutoPipelining: false,
  });
  expect(result.filter((x) => x.success)).toHaveLength(29);
  expect(remote).toHaveBeenCalledTimes(29);
  expect(new Set(remote.mock.calls.map(([, , args]) => args[3])).size).toBe(29);
});

it("远端拒绝给出至少一秒的等待时间，窗口到期后可以继续搜索", async () => {
  configureRemote();
  const { limitMcpSearch } = await import("@/lib/mcp/rate-limit");
  const client = forwarded("192.0.2.16");
  remote.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  expect(await limitMcpSearch(client)).toEqual({
    success: false,
    retryAfterSeconds: 1,
  });
  now = 60_000;
  expect(await limitMcpSearch(client)).toEqual({ success: true });
  expect(remote.mock.calls[1][2].slice(0, 3)).toEqual([60_000, 60_000, 30]);
});
