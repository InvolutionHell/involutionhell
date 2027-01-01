---
title: CSP 本地观察与上线验收
---

# CSP 本地观察与上线验收

全站使用 `Content-Security-Policy-Report-Only`。保留 `report-to csp` 供浏览器生成报告，不设置上传端点。SSO 授权页额外强制 `frame-ancestors 'none'` 和 `X-Frame-Options: DENY`。

## 构建与验收

先执行 `pnpm test tests/security-headers.test.ts tests/url-safety.test.ts` 离线回归。用相同配置分别构建基线和待验提交，比较构建输出中的路由及静态、动态标记。

在自托管服务器上，构建前将 `IH_BUILD_SHA` 设为实际检出提交的完整 40 位 Git SHA。未设置时可读取 `VERCEL_GIT_COMMIT_SHA`。构建值必须是完整提交号，否则响应中省略 `X-IH-Revision`。启动后再设置变量不会改变已生成的响应头。

在干净的待验提交上可用以下命令启动本地构建。

```sh
IH_BUILD_SHA="$(git rev-parse HEAD)" pnpm build
pnpm start --hostname 127.0.0.1 --port 3471
```

在同一提交的另一个终端执行本地验收。线上发布后，在已核实的发布提交上执行第二条命令。若工作区已经前进，请改用发布记录中的提交号。

```sh
IH_EXPECTED_REVISION="$(git rev-parse HEAD)" node scripts/verify-security-headers.mjs http://127.0.0.1:3471
IH_EXPECTED_REVISION="$(git rev-parse HEAD)" node scripts/verify-security-headers.mjs https://involutionhell.com
```

脚本只向指定的本地构建或官网发送无凭据的 `HEAD` 请求，固定检查 `/zh`、`/en`、`/zh/feed`、`/en/docs`、`/zh/editor`、`/zh/sso/authorize` 和 `/en/sso/authorize`。每页限时 10 秒，只允许一次同源补尾斜线的重定向。要求最终响应是 HTTP 200 的 HTML，检查六项全站响应头、SSO 强制防嵌入和 CSP 报告设置。脚本不会登录、读取页面正文或提交浏览器报告。

退出码 `0` 表示检查通过，`1` 表示请求、响应头或版本不符，`2` 表示参数错误。未指定 `IH_EXPECTED_REVISION` 时仍检查各页版本是否一致，但全部缺失版本标志也能通过。此时只记录响应头检查结果，不能确认发布版本。若版本不符，先核对构建记录、代理响应头和缓存，确认七页均为目标版本后再开始观察。

## 浏览器本地复现

GA 和 Umami 只在文档初始化时判断是否加载。同一文档内改变路径或查询参数不会卸载已执行的脚本，因此从公开页进入登录、管理和设置页须整页导航。新增敏感入口时也要核对这一点。

P0 CI 的 `scripts/verify-client-policy.mjs` 在本地模拟会话和统计脚本。除直接访问敏感页外，还会在中英文公开页确认两个脚本各请求并执行一次，再通过账号菜单进入设置，检查新文档没有继承统计脚本，也没有发起新的统计脚本请求。此检查不验证线上第三方服务。

在支持 [ReportingObserver](https://developer.mozilla.org/en-US/docs/Web/API/CSPViolationReport) 的浏览器打开本地 `/zh/feed`。确认文档响应含上述只报告策略，在开发者工具中运行以下本地检查。纯文本测试帧不请求外部资源。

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

确认测试帧可见，等浏览器回调后检查 `directives` 含 `frame-src`。执行 `frame.remove()` 和 `observer.disconnect()`。若收不到事件，记录为观察未验证，不能据此判断没有违规。

## 发布后的七天

1. 在发布记录中填入目标提交、部署完成时间及时区、七页检查结果、浏览器本地复现结果和线上评级。响应头检查与浏览器功能抽查分别记录。
2. 每天复核版本，并在中英文页面抽查登录授权、Giscus、AI 助手、活动回放、分享封面、R2 图片和 GA、Umami、Sentry 请求。整页导航后需重新启动观察。只记录指令名、资源类型和结果，不粘贴完整地址、查询参数、Cookie、账号信息、密钥、报告正文或网络抓包。
3. 逐日追加下表，缺少实测证据的项标为「未验证」。发现异常时写明受影响的功能及复测结果；期间若再次部署，注明变更时间及新提交。

| 日期及时区                      | 部署提交 | 七页检查               | 浏览器、语言和页面类型                                | 功能及资源类型                                                                                                                                                                   | 指令与观察结果                                                                     | 后续复测                                                                                 |
| ------------------------------- | -------- | ---------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 2027-01-01 04:01–07:34（UTC+8） | 0de1dde  | 七页均通过，外部评级 A | Chrome 中英文匿名访问，含授权页、文档、分享墙和活动页 | 授权页禁止嵌入。Giscus、助手输入框、R2 图片和分享封面可见。回放链接可见，未验证登录、模型回复或第三方播放。另一次正常访问中，GA 和 Umami 采集分别返回 204、200，报表入库未验证。 | 文档有 `script-src` 动态求值报告，分享封面有 `img-src` 报告。全站 CSP 仍为只报告。 | 生产前端未检测到 Sentry 接收地址，真实上报未验证。部署兼容性改动后复核脚本、封面与监控。 |

另行核对线上响应头评级是否达到 A−。本地观察只覆盖抽查会话。未完成观察或仍有误报时保留只报告模式，任何强制策略变更单独评审。

### 监控复核

- 浏览器入口使用 `instrumentation-client.ts`，正式构建只有提供有效的公开项目地址 `NEXT_PUBLIC_SENTRY_DSN` 时才加载 SDK。该值会进入浏览器代码，只允许监控平台提供的公开项目地址。禁止使用私有令牌、密码或包含查询参数的地址。
- 项目未配置时标记为未验证。构建时配置的变更要重新生成前端产物。Node.js 和 Edge 优先使用 `SENTRY_DSN`，未设置时为兼容旧部署沿用公开地址。设为空字符串可显式停用这两端。
- P0 CI 使用合成项目地址和隔离的 Chrome 接收请求，在回环服务上验证错误事件仅产生一次、来源策略正确且不含测试隐私标记。不会发送给真实监控项目。正式观察仍需核对已授权的监控后台。
