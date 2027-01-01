/**
 * @description: 获取文档树
 * 该文件后期可以通过Fumadocs的API替代，但也可以保留以方便拓展
 * @returns {Promise<NextResponse>}
 */
import { NextResponse } from "next/server";
import * as fs from "node:fs";
import * as path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-static";
// 采用 force-static，使该接口在 Vercel 构建 (Build) 时直接生成静态结果，后续所有访问永远不再消耗 CPU，直到下次由于发版重新构建。

type DirNode = {
  name: string;
  path: string; // 相对于文档根目录的路径
  children?: DirNode[];
};

async function buildTree(
  root: string,
  maxDepth = 2,
  rel = "",
): Promise<DirNode[]> {
  const entries = await fs.promises.readdir(root, { withFileTypes: true });
  const dirs = entries.filter((d) => d.isDirectory());

  // 并行处理所有子目录以提高 I/O 效率
  const nodePromises = dirs.map(async (e) => {
    if (e.name.startsWith(".") || e.name.startsWith("[")) return null;
    const abs = path.join(root, e.name);
    const nodeRel = rel ? `${rel}/${e.name}` : e.name;
    const node: DirNode = { name: e.name, path: nodeRel };
    if (maxDepth > 1) {
      // 递归构建子树
      node.children = await buildTree(abs, maxDepth - 1, nodeRel);
    }
    return node;
  });

  // 等待所有并行任务完成，并过滤掉被忽略的目录
  const nodes = (await Promise.all(nodePromises)).filter(
    (n): n is DirNode => n !== null,
  );

  try {
    nodes.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans"));
  } catch {
    nodes.sort((a, b) => a.name.localeCompare(b.name));
  }
  return nodes;
}

// 目录树会随构建静态发布。响应只包含相对目录和固定错误码。
function failure(
  reason:
    | "fs-unavailable"
    | "docs-root-not-found"
    | "buildTree-failed"
    | "unhandled",
) {
  return NextResponse.json({ ok: false, reason }, { status: 500 });
}

export async function GET() {
  try {
    if (
      typeof fs.promises?.access !== "function" ||
      typeof fs.promises?.readdir !== "function"
    ) {
      return failure("fs-unavailable");
    }
    const cwd = process.cwd();
    const candidates = [
      path.join(cwd, "content", "docs"),
      path.join(cwd, "app", "docs"),
      path.join(cwd, "src", "app", "docs"),
    ];
    const available = await Promise.all(
      candidates.map(async (dir) => {
        try {
          await fs.promises.access(dir);
          return dir;
        } catch {
          return null;
        }
      }),
    );
    const root = available.find((dir) => dir !== null);
    if (!root) return failure("docs-root-not-found");
    try {
      const tree = await buildTree(root);
      return NextResponse.json({ ok: true, tree });
    } catch {
      return failure("buildTree-failed");
    }
  } catch {
    return failure("unhandled");
  }
}
