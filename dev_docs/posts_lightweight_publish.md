# 轻量发文（Posts 模块）

用户可在 `/editor` 写 Markdown 文章，直接 `POST /api/posts` 落后端数据库，
无需走 Git PR 流程。文章发布后可在 `/feed` 原创 Tab、个人主页 `/u/{username}/posts`
和详情页 `/u/{username}/posts/{slug}` 查看。作者还可以从详情页向知识库投稿，并记录 GitHub PR 链接。

## 数据流

```
浏览器（/editor）
  → POST /api/posts  (next.config.mjs rewrite 透传到后端)
  → Spring Boot /api/posts  (sa-token 鉴权，返回 PostView)
  → 跳转 /u/{username}/posts/{slug}
```

图片上传走独立路径：

```
浏览器粘贴图片
  → POST /api/upload  (Next API Route，非 rewrite)
  → 后端预签名 R2 URL
  → 浏览器 PUT 直传 R2
```

## 关键约束

**Auth Header**：所有 `/api/posts*` 的 fetch 用 `satoken: token`（rewrite 透传，
后端 `sa-token.token-name=satoken` 直接读这个 header 名）。
`/api/upload` 是 Next API Route，客户端用 `x-satoken`，由 route handler 内部翻译。

**BACKEND_URL**：`fetchPosts()`、`fetchPost()` 在 Server Component 里直接调后端，
必须配置 `BACKEND_URL` 环境变量。本地 dev 用 `http://localhost:8081`，
生产用 `https://api.involutionhell.com`。next.config.mjs 的 rewrite fallback 是
`:8080`（生产镜像端口），但 posts 模块只在新后端部署，不依赖 fallback。

## 文件结构

| 文件                                               | 职责                                                  |
| -------------------------------------------------- | ----------------------------------------------------- |
| `app/types/post.ts`                                | PostView / PostSummaryView / PostRequest 类型定义     |
| `app/components/PostContent.tsx`                   | UGC Markdown 渲染（react-markdown + rehype-sanitize） |
| `app/components/PromoteToDocsButton.tsx`           | 投稿目录选择、PR 链接保存与重试                       |
| `lib/post-promotion.ts`                            | 生成 GitHub 草稿、提示摘要长度、保存 PR 链接          |
| `app/[locale]/editor/EditorPageClient.tsx`         | 通过发文接口直接发布文章                              |
| `app/[locale]/feed/components/FeedTabSwitcher.tsx` | 原创文章 / 分享链接 Tab 切换（client 组件）           |
| `app/[locale]/feed/components/PostCard.tsx`        | 文章卡片，`showAuthor` prop 控制作者显示              |
| `app/[locale]/feed/page.tsx`                       | /feed 页，默认 Tab=posts，`fetchPosts()` 三次退避     |
| `app/[locale]/u/[username]/posts/`                 | 个人文章列表页（client）+ 详情页（SSR）               |
| `app/[locale]/u/[username]/PostsLinkOnProfile.tsx` | 个人主页文章入口计数                                  |

## /feed Tab 行为

- 无 `?tab` 或 `?tab=posts` → 原创文章（默认）
- `?tab=links` → 分享链接（原有逻辑不变）
- 切换 Tab 时：posts → links 保留 `?category`；links → posts 清空 `?category`

## 向知识库投稿

1. 作者在文章详情页选择投稿目录，打开预填文档元数据和正文的 GitHub 新建文件页。此时不写入投稿记录，取消后可换目录重试。
2. 普通文档的 `description` 去除两端空白后至少需要 60 个字符。摘要过短时页面会提示作者在 GitHub 提交前补足，仍可打开草稿。提示与文档检查共用同一套豁免规则。
3. 作者在 GitHub 创建 PR 后，将本仓库的 PR 链接粘贴到文章详情页，点击「保存 PR 链接」。前端校验地址并通过 `POST /api/posts/{id}/promote` 保存。失败或请求超过 30 秒时保留输入，作者可以重试。

保存成功后，作者可以查看 PR 或重新投稿。详情页会忽略旧版保存的 `/new` 草稿链接。后端没有提供 PR 合并状态，详情页和文章卡片均不根据 `promotedAt` 或 `promoted` 显示「已收录」。

## 路由分类

| 路由                                  | 类型      | 原因                                         |
| ------------------------------------- | --------- | -------------------------------------------- |
| `/[locale]/u/[username]/posts`        | ƒ Dynamic | 客户端组件，读 localStorage token 判定 owner |
| `/[locale]/u/[username]/posts/[slug]` | ƒ Dynamic | SSR，`cache: "no-store"`，内容随时更新       |

两条新路由都是预期的 ƒ Dynamic，不影响已有路由分类。

## 上线检查清单

1. 后端 `feat/posts-module` 和前端 `feat/posts-lightweight-publish` 同步上线
2. 后端 SaTokenConfigure 公开读白名单包含 `GET /api/posts/feed`、
   `GET /api/posts/*/*`（否则匿名用户访问 /feed 和详情页会 401）
3. 生产环境变量 `BACKEND_URL=https://api.involutionhell.com`（Vercel 配置）
4. posts 表随 `SPRING_SQL_INIT_MODE=always` 首次启动自动建表
