import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sanitizeTelemetry } from "@/lib/telemetry-privacy";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => sdk);

const publicDsn = "https://0123456789abcdef0123456789abcdef@sentry.invalid/42";
const serverDsn = "https://0123456789abcdef@server.invalid/8";

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", publicDsn);
  vi.stubEnv("SENTRY_DSN", serverDsn);
});

afterEach(() => vi.unstubAllEnvs());

describe("浏览器按需加载监控", () => {
  it.each([
    undefined,
    "",
    "  ",
    "invalid",
    "http://key@sentry.invalid/42",
    "https://key:password@sentry.invalid/42",
    "https://sentry.invalid/42",
    publicDsn + "?state=example",
    publicDsn + "#example",
    publicDsn + "/?",
    publicDsn + "/#",
  ])("公开地址缺失或无效时不回退到私有配置（%#）", async (dsn) => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", dsn);
    const client = await import("../instrumentation-client");
    await vi.dynamicImportSettled();
    client.onRouterTransitionStart("/zh", "push");
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.captureRouterTransitionStart).not.toHaveBeenCalled();
  });

  it("自托管地址去掉项目号后多余的斜杠，保留子路径和端口", async () => {
    const url = "https://key@alerts.example.invalid:8443/team/42";
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", " " + url + "/ ");
    await import("../instrumentation-client");
    await vi.dynamicImportSettled();
    expect(sdk.init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: url }),
    );
  });

  it("开发环境不启动监控", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await import("../instrumentation-client");
    await vi.dynamicImportSettled();
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it("使用公开项目地址初始化一次并转发导航", async () => {
    const client = await import("../instrumentation-client");
    await vi.dynamicImportSettled();
    await import("../instrumentation-client");
    client.onRouterTransitionStart("/zh", "push");
    client.onRouterTransitionStart("/en", "replace");
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: publicDsn,
        sendDefaultPii: false,
        maxBreadcrumbs: 0,
        tracesSampleRate: 0.1,
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        beforeSend: expect.any(Function),
        beforeSendTransaction: expect.any(Function),
      }),
    );
    expect(sdk.captureRouterTransitionStart.mock.calls).toEqual([
      ["/zh", "push"],
      ["/en", "replace"],
    ]);
  });

  it("监控不可用时导航仍正常", async () => {
    sdk.init.mockImplementationOnce(() => {
      throw new Error("合成初始化失败");
    });
    const client = await import("../instrumentation-client");
    await vi.dynamicImportSettled();
    expect(() => client.onRouterTransitionStart("/zh", "push")).not.toThrow();
    expect(sdk.captureRouterTransitionStart).not.toHaveBeenCalled();
  });
});

describe.each([
  ["服务端", () => import("../sentry.server.config")],
  ["边缘端", () => import("../sentry.edge.config")],
] as const)("%s 的监控", (_name, load) => {
  it("回退到公开地址时移除项目编号后的斜杠", async () => {
    vi.stubEnv("SENTRY_DSN", undefined);
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", publicDsn + "/");
    await load();
    expect(sdk.init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: publicDsn, enabled: true }),
    );
  });

  it.each([
    [serverDsn, serverDsn, true],
    [undefined, publicDsn, true],
    ["", "", false],
  ] as const)(
    "保留私有优先、兼容旧配置及显式停用（%#）",
    async (privateDsn, dsn, enabled) => {
      vi.stubEnv("SENTRY_DSN", privateDsn);
      await load();
      const options = sdk.init.mock.calls[0][0];
      expect(options).toMatchObject({
        dsn,
        enabled,
        sendDefaultPii: false,
        maxBreadcrumbs: 0,
        tracesSampleRate: 0.1,
      });
      const sample = {
        request: { url: "https://example.test/zh?token=sample" },
      };
      for (const sanitize of [
        options.beforeSend,
        options.beforeSendTransaction,
      ]) {
        expect(sanitize(structuredClone(sample))).toEqual(
          sanitizeTelemetry(structuredClone(sample)),
        );
      }
    },
  );
});
