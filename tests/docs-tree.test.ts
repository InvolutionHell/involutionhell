import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, dynamic } from "@/app/api/docs-tree/route";

const disk = vi.hoisted(() => ({
  access: vi.fn(),
  readdir: vi.fn(),
}));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, promises: { ...fs.promises, ...disk } };
});

function entry(name: string, dir = true) {
  return { name, isDirectory: () => dir };
}

describe("公开投稿目录", () => {
  const root = path.join(process.cwd(), "content", "docs");
  beforeEach(() => {
    disk.access.mockReset().mockResolvedValue(undefined);
    disk.readdir.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("静态响应只返回展示所需的两层相对目录", async () => {
    disk.readdir.mockImplementation(async (dir: string) => {
      if (dir === root) {
        return [
          entry("learn"),
          entry(".draft"),
          entry("[...slug]"),
          entry("career"),
          entry("index.mdx", false),
        ];
      }
      if (dir === path.join(root, "learn")) return [entry("ai")];
      return [];
    });
    const response = await GET();
    expect(dynamic).toBe("force-static");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["ok", "tree"]);
    expect(body).toEqual({
      ok: true,
      tree: [
        { name: "career", path: "career", children: [] },
        {
          name: "learn",
          path: "learn",
          children: [{ name: "ai", path: "learn/ai" }],
        },
      ],
    });
    expect(disk.readdir).toHaveBeenCalledTimes(3);
  });

  it("首选目录不可读时仍能从兼容目录取树", async () => {
    disk.access.mockRejectedValueOnce(new Error("不可读"));
    const body = await (await GET()).json();
    expect(disk.readdir.mock.calls[0][0]).toBe(
      path.join(process.cwd(), "app", "docs"),
    );
    expect(body.tree).toEqual([]);
    expect(Object.keys(body).sort()).toEqual(["ok", "tree"]);
  });

  it("没有文档根目录时不输出构建机检查结果", async () => {
    disk.access.mockRejectedValue(new Error("没有目录"));
    const response = await GET();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["ok", "reason"]);
    expect(body).toEqual({ ok: false, reason: "docs-root-not-found" });
    expect(disk.readdir).not.toHaveBeenCalled();
  });

  it("目录读取出错时只返回固定原因，避免异常信息进入静态文件", async () => {
    disk.readdir.mockResolvedValueOnce([entry("learn")]);
    disk.readdir.mockRejectedValue(new Error("模拟本地读取故障 " + root));
    const response = await GET();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(["ok", "reason"]);
    expect(body).toEqual({ ok: false, reason: "buildTree-failed" });
  });

  it("构建工作目录异常时仍不回显底层异常", async () => {
    vi.spyOn(process, "cwd").mockImplementationOnce(() => {
      throw new Error("模拟工作目录失效 " + root);
    });
    const response = await GET();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, reason: "unhandled" });
  });
});
