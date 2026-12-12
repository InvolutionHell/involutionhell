# 作品专栏投稿说明

作品专栏收社区成员用 AI 做出来的东西：一个工具、一个网站、一个 agent、一个小游戏都可以。
和普通文档不同，**每个作品都要带复盘**：用了什么工具和提示词、卡在哪里、怎么解决的。
复盘才是别人能学到东西的部分，只放链接的投稿不会合并。

## 怎么投稿

1. 复制 [`TEMPLATE.md`](./TEMPLATE.md)，在本目录新建 `你的作品名.mdx`
   （文件名就是网址，用小写英文和短横线，例如 `leetcode-review-bot.mdx`）。
   也可以直接点站内作品专栏页的「投稿作品」按钮，GitHub 会带着模板打开新建文件页面。
2. 按模板填好 frontmatter 和六个小节。
3. 提交 Pull Request。CI 会检查 frontmatter，格式不对会构建失败。

## frontmatter 字段

| 字段           | 必填 | 说明                                                     |
| -------------- | ---- | -------------------------------------------------------- |
| `title`        | 是   | 作品名                                                   |
| `description`  | 是   | 一句话说清楚它是什么，会显示在列表卡片上                 |
| `author`       | 是   | 你的昵称                                                 |
| `authorGithub` | 否   | GitHub 用户名，用来显示头像和主页链接                    |
| `date`         | 是   | 发布日期，格式 `YYYY-MM-DD`                              |
| `topics`       | 是   | 话题，至少一个，只能从下表里选                           |
| `tools`        | 否   | 用到的 AI 工具和模型，例如 `Claude Code`、`Cursor`、`v0` |
| `demo`         | 否   | 在线体验地址（完整 https 网址）                          |
| `repo`         | 否   | 源码地址（完整 https 网址）                              |
| `cover`        | 否   | 封面图地址，建议 16:9                                    |

## 话题

| 值          | 含义           |
| ----------- | -------------- |
| `agent`     | Agent 与自动化 |
| `fullstack` | 全栈应用       |
| `deploy`    | 部署与运维     |
| `testing`   | 测试与质量     |
| `ai-app`    | AI 应用        |
| `tooling`   | 开发者工具     |
| `game`      | 游戏与创意     |
| `data`      | 数据与分析     |

想加新话题请先开 issue 讨论，再改 `lib/works.ts` 里的 `WORK_TOPICS` 和 `messages/*.json` 的翻译。

## 英文版

和文档一样，`foo.mdx` 是中文原文，`foo.en.mdx` 是英文翻译。没有英文版时英文页面显示中文原文。

## 示例

`sample-` 开头、frontmatter 里 `sample: true` 的两篇是格式示例，在页面上带「示例」标记，
有真实投稿后可以删掉。
