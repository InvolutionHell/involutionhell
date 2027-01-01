import { join } from "node:path";
import fg from "fast-glob";
import matter from "gray-matter";
import { docs } from "@/source.config";

// 用仓库原文和生产 schema 驱动真实的 Fumadocs 路由、语言回退和可见性检查。
export function docFiles() {
  const schema = docs.docs.schema;
  if (!schema || typeof schema === "function") {
    throw new Error("此测试需要静态文档元数据校验规则");
  }
  return fg.sync("**/*.{md,mdx}", { cwd: "content/docs" }).map((path) => ({
    type: "page",
    path,
    data: schema.parse(matter.read(join("content/docs", path)).data),
  }));
}
