/**
 * @description 转义尖括号脚本
 * @author Siz Long
 * @date 2025-09-27
 */
import { promises as fs } from "node:fs";
import fg from "fast-glob";
import { escapeAngles } from "./lib/escape-angles.mjs";

const files = await fg(["content/docs/**/*.md"], { dot: false });

for (const file of files) {
  const src = await fs.readFile(file, "utf8");
  await fs.writeFile(file, escapeAngles(src), "utf8");
  console.log(`Escaped angles in ${file}`);
}
