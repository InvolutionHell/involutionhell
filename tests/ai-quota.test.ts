import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatQuota, DAY, MINUTE } from "@/lib/ai/chat-quota";

const { call, redis } = vi.hoisted(() => ({
  call: vi.fn(),
  redis: vi.fn(),
}));
vi.mock("@upstash/redis", () => ({
  Redis: class {
    constructor(options: unknown) {
      redis(options);
    }
    eval = call;
  },
}));

function request(ip = "192.0.2.1", xri = "") {
  return new Request("http://localhost/api/chat", {
    headers: { "x-forwarded-for": ip, "x-real-ip": xri },
  });
}
function configured() {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.invalid");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-only");
}
const accepted = () => [4, 99];

describe("进程内精确滑动窗口", () => {
  it("分钟窗口随最早的计数释放，拒绝不会延长窗口", () => {
    const q = new ChatQuota();
    for (let i = 0; i < 10; i++)
      expect(q.take("a", false, i * 10).success).toBe(true);
    expect(q.take("a", false, MINUTE - 1)).toEqual({
      success: false,
      remaining: 0,
      limit: 10,
      reset: MINUTE,
    });
    expect(q.take("a", false, MINUTE)).toMatchObject({
      success: true,
      remaining: 0,
      reset: MINUTE + 10,
    });
    expect(q.take("a", false, MINUTE + 1).success).toBe(false);
    expect(q.take("b", false, MINUTE + 1).success).toBe(true);
  });

  it("图片、文本有各自的分钟额度，共享 24 小时额度，跨日逐次恢复", () => {
    const q = new ChatQuota();
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 5; j++) {
        expect(q.take("a", true, i * MINUTE).success).toBe(true);
        expect(q.take("a", false, i * MINUTE).success).toBe(true);
      }
      expect(q.take("a", true, i * MINUTE + 1).success).toBe(false);
    }
    for (const image of [true, false]) {
      expect(q.take("a", image, DAY - 1)).toEqual({
        success: false,
        limit: 100,
        remaining: 0,
        reset: DAY,
      });
    }
    expect(q.take("a", false, DAY).success).toBe(true);
  });

  it("分钟和日限同时触发时，采用恢复较晚的时间", () => {
    const q = new ChatQuota();
    for (let i = 0; i < 90; i++)
      q.take("a", false, Math.floor(i / 10) * MINUTE);
    for (let i = 0; i < 10; i++) q.take("a", false, DAY - 10);
    expect(q.take("a", false, DAY - 1)).toMatchObject({
      limit: 10,
      reset: DAY - 10 + MINUTE,
      success: false,
    });
  });

  it("溢出地址共享额度，已有记录不会被陌生地址挤出，过期后可回收", () => {
    const q = new ChatQuota(2);
    for (let i = 0; i < 10; i++) q.take("a", false, 0);
    q.take("b", false, 1);
    for (let i = 0; i < 10; i++)
      expect(q.take("overflow" + i, false, 1).success).toBe(true);
    expect(q.take("another", false, 2).success).toBe(false);
    expect(q.take("a", false, 2).success).toBe(false);
    expect(q.take("b", false, 2).success).toBe(true);
    for (let i = 0; i < 10; i++) q.take("full", false, DAY - 1);
    expect(q.take("full", false, DAY).success).toBe(false);
    expect(q.take("another", false, DAY).success).toBe(false);
    expect(q.take("full", false, DAY + MINUTE - 1)).toMatchObject({
      success: true,
      remaining: 9,
    });
  });

  it("溢出记录分配到独立槽位后，迟到的拒绝也只撤销原来那笔", () => {
    const q = new ChatQuota(1);
    q.take("resident", false, 0);
    const pending = q.reserve("visitor", false, DAY - 1);
    expect(pending.result.success).toBe(true);
    expect(q.take("visitor", false, DAY).remaining).toBe(8);
    pending.cancel();
    pending.cancel();
    expect(q.take("visitor", false, DAY + 1)).toMatchObject({
      success: true,
      remaining: 8,
      reset: DAY + MINUTE,
    });
  });

  it("远端拒绝的独立访客不长期占用所有本机槽位", () => {
    const q = new ChatQuota(1);
    q.reserve("rejected", false, 0).cancel();
    for (let i = 0; i < 10; i++) q.take("resident", false, 1);
    expect(q.take("other", false, 2).success).toBe(true);
  });

  it("溢出访客获得独立槽位后也不能重置当天的额度", () => {
    const q = new ChatQuota(1);
    q.take("resident", false, 0);
    for (let i = 0; i < 99; i++) {
      expect(
        q.take("visitor", false, (Math.floor(i / 10) + 1) * MINUTE).success,
      ).toBe(true);
    }
    expect(q.take("visitor", false, DAY)).toMatchObject({
      success: true,
      limit: 100,
      remaining: 0,
    });
    expect(q.take("visitor", true, DAY + 1)).toMatchObject({
      success: false,
      limit: 100,
      reset: DAY + MINUTE,
    });
  });
});

describe("聊天和建议的服务端限流", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    vi.stubGlobal("__ihChatQuotaV1", undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const key of [
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
      "UPSTASH_REDIS_REST_KV_REST_API_URL",
      "UPSTASH_REDIS_REST_KV_REST_API_TOKEN",
      "KV_REST_API_URL",
      "KV_REST_API_TOKEN",
    ])
      vi.stubEnv(key, undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("无 Redis 时并发的两个模块仍然共享进程窗口和规范的 429", async () => {
    const first = await import("@/lib/rate-limit");
    vi.resetModules();
    const second = await import("@/lib/rate-limit");
    const results = await Promise.all(
      Array.from({ length: 14 }, (_, i) =>
        (i % 2 ? first : second).limitChat(request()),
      ),
    );
    expect(results.filter((r) => r.success)).toHaveLength(10);
    expect(redis).not.toHaveBeenCalled();
    const res = second.rateLimitResponse(results[13]);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toMatchObject({
      retryAfter: 60,
      code: "rate_limited",
    });
  });

  it("只用可信反代最后一项，标准化 IPv6，不接受透传地址头", async () => {
    const { limitChat } = await import("@/lib/rate-limit");
    for (let i = 0; i < 5; i++)
      await limitChat(
        request("192.0.2." + i + ", 2001:0db8::2", "192.0.2." + i),
        true,
      );
    expect((await limitChat(request("2001:db8::2"), true)).success).toBe(false);
    expect((await limitChat(request("2001:db8::3"), true)).success).toBe(true);
    for (const input of [
      "",
      "invalid",
      "192.0.2.1,",
      "fe80::2%a",
      "bad,unknown",
    ])
      await limitChat(request(input), true);
    expect((await limitChat(request("", "192.0.2.44"), true)).success).toBe(
      false,
    );
  });

  it("不同集成的地址和令牌不能混用", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://first.invalid");
    vi.stubEnv("KV_REST_API_TOKEN", "other");
    const { limitChat } = await import("@/lib/rate-limit");
    await limitChat(request());
    expect(redis).not.toHaveBeenCalled();
    vi.stubEnv("KV_REST_API_URL", "https://second.invalid");
    call.mockImplementation(accepted);
    await limitChat(request());
    expect(redis).toHaveBeenCalledWith({
      url: "https://second.invalid",
      token: "other",
      retry: { retries: 0 },
      signal: expect.any(Function),
      enableAutoPipelining: false,
    });
    // 同一人本分钟与当天的当前、前一窗口都由一条脚本命令处理。
    const minute = Math.floor(Date.now() / MINUTE);
    const day = Math.floor(Date.now() / DAY);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      expect.any(String),
      [
        "ratelimit:chat:text:192.0.2.1:" + minute,
        "ratelimit:chat:text:192.0.2.1:" + (minute - 1),
        "ratelimit:chat:daily:192.0.2.1:" + day,
        "ratelimit:chat:daily:192.0.2.1:" + (day - 1),
      ],
      [Date.now(), MINUTE, 10, DAY, 100],
    );
  });

  it.each([
    { response: [-2, -1], limit: 100, reset: DAY },
    { response: [-1, -2], limit: 5, reset: MINUTE },
    { response: [-1, -1], limit: 100, reset: DAY },
    { response: [-1, "bad"], limit: 5, reset: MINUTE },
  ])(
    "一档异常不覆盖拒绝，多档拒绝取更晚恢复时间 $response",
    async ({ response, limit, reset }) => {
      configured();
      call.mockResolvedValueOnce(response);
      const { limitChat } = await import("@/lib/rate-limit");
      expect(await limitChat(request(), true)).toEqual({
        success: false,
        limit,
        remaining: 0,
        reset: Date.now() + reset,
      });
      expect(call).toHaveBeenCalledOnce();
      expect(call.mock.calls[0][1][0]).toContain("ratelimit:chat:image:");
      expect(call.mock.calls[0][1][2]).toContain("ratelimit:chat:daily:");
      expect(console.warn).toHaveBeenCalledTimes(
        response.includes(-2) || response.includes("bad") ? 1 : 0,
      );
    },
  );

  it("两档均放行时只报告最少的剩余额度，最后一个名额仍能使用", async () => {
    configured();
    call.mockResolvedValueOnce([8, 0]).mockResolvedValueOnce([0, 98]);
    const { limitChat } = await import("@/lib/rate-limit");
    expect(await limitChat(request())).toEqual({
      success: true,
      remaining: 0,
      limit: 100,
      reset: Date.now() + DAY,
    });
    expect(await limitChat(request())).toEqual({
      success: true,
      remaining: 0,
      limit: 10,
      reset: Date.now() + MINUTE,
    });
  });

  it("超时、响应格式异常或掉线时保留本机窗口，日志不含故障详情", async () => {
    configured();
    call
      .mockImplementation(accepted)
      .mockRejectedValueOnce(new Error("private-detail"))
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([NaN, -2]);
    const { limitChat } = await import("@/lib/rate-limit");
    for (let i = 0; i < 10; i++)
      expect((await limitChat(request())).success).toBe(true);
    expect((await limitChat(request())).success).toBe(false);
    expect(call).toHaveBeenCalledTimes(10);
    expect(console.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(
      "private-detail",
    );
    vi.advanceTimersByTime(MINUTE);
    expect((await limitChat(request())).success).toBe(true);
  });

  it.each([true, false])(
    "Redis 明确拒绝不扣本机分钟和日额度，另一档故障也一样（图片 %s）",
    async (image) => {
      configured();
      const { limitChat } = await import("@/lib/rate-limit");
      const count = image ? 5 : 10;
      call.mockResolvedValue(image ? [-2, -1] : [-1, -2]);
      for (let minute = 0; minute < 100 / count; minute++) {
        for (let i = 0; i < count; i++)
          expect((await limitChat(request(), image)).success).toBe(false);
        vi.advanceTimersByTime(MINUTE);
      }
      call.mockImplementation(accepted);
      for (let i = 0; i < count; i++)
        expect((await limitChat(request(), image)).success).toBe(true);
      expect((await limitChat(request(), image)).success).toBe(false);
      expect((await limitChat(request(), !image)).success).toBe(true);
    },
  );

  it("同毫秒交错返回时只撤销被拒的请求，处理中仍占用额度", async () => {
    configured();
    const { limitChat } = await import("@/lib/rate-limit");
    let finish!: (value: number[]) => void;
    const slow = new Promise<number[]>((resolve) => {
      finish = resolve;
    });
    call.mockImplementation(accepted).mockImplementationOnce(() => slow);
    const first = limitChat(request());
    for (let i = 0; i < 9; i++)
      expect((await limitChat(request())).success).toBe(true);
    expect((await limitChat(request())).success).toBe(false);
    expect(call).toHaveBeenCalledTimes(10);
    finish([-1, 99]);
    expect((await first).success).toBe(false);
    expect(await limitChat(request())).toMatchObject({
      success: true,
      remaining: 0,
    });
    expect((await limitChat(request())).success).toBe(false);
  });

  it("初始化失败时本机窗口仍然工作", async () => {
    configured();
    redis.mockImplementation(() => {
      throw new Error("invalid configuration");
    });
    const { limitChat } = await import("@/lib/rate-limit");
    for (let i = 0; i < 5; i++)
      expect((await limitChat(request(), true)).success).toBe(true);
    expect((await limitChat(request(), true)).success).toBe(false);
    expect(call).not.toHaveBeenCalled();
  });
});
