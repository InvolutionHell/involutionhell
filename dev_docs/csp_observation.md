---
title: CSP 本地观察与上线验收
---

# CSP 本地观察与上线验收

全站使用 `Content-Security-Policy-Report-Only`。保留 `report-to csp` 供浏览器生成报告，不设置上传端点。SSO 授权页额外强制 `frame-ancestors 'none'` 和 `X-Frame-Options: DENY`。

## 本地复现

1. 执行 `pnpm test tests/security-headers.test.ts tests/url-safety.test.ts`。用相同配置分别构建基线和待验版本，比较 `pnpm build` 的路由及静态、动态标记，再用 `pnpm start` 启动待验版本。
2. 在支持 [ReportingObserver](https://developer.mozilla.org/en-US/docs/Web/API/CSPViolationReport) 的浏览器打开本地 `/zh/feed`。确认文档响应含上述只报告策略，在开发者工具中运行以下本地检查。纯文本测试帧不请求外部资源。

```js
const directives = [];
const observer = new ReportingObserver(
  (reports) => {
    for (const { body } of reports) {
      if (body.disposition === "report")
        directives.push(body.effectiveDirective);
    }
  },
  { types: ["csp-violation"], buffered: true },
);
observer.observe();
const frame = document.createElement("iframe");
frame.src = "data:text/plain,csp-local-check";
document.body.append(frame);
```

3. 确认测试帧可见，等浏览器回调后检查 `directives` 含 `frame-src`。执行 `frame.remove()` 和 `observer.disconnect()`。若收不到事件，记录为观察未验证，不能据此判断没有违规。

## 发布后的七天

每天在中英文页面抽查登录授权、Giscus、AI 助手、活动回放、分享封面、R2 图片和 GA、Umami、Sentry 请求。结合浏览器控制台与网络面板，记录日期、浏览器、页面类型、规则和结果，省略完整地址、参数及个人信息。整页导航后需重新启动观察。

另行核对线上响应头评级是否达到 A−。本地观察只覆盖抽查会话。未完成观察或仍有误报时保留只报告模式，任何强制策略变更单独评审。
