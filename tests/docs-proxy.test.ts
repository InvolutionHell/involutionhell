import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { proxy } from "@/proxy";

it("文档详情只由页面生成 hreflang，其他路由保留 next-intl 的 Link", () => {
  const links = (path: string) =>
    proxy(new NextRequest("https://example.org" + path)).headers.get("link");
  expect(links("/en/docs/guide/intro")).toBeNull();
  expect(links("/zh/docs/guide/intro")).toBeNull();
  expect(links("/en/docs")).toContain('hreflang="zh"');
  expect(links("/zh/rank")).toContain('hreflang="en"');
});
