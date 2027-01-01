# 前端发布和回滚

主机从公开的 `InvolutionHell/involutionhell` 拉取已合并的 `main`。CI 负责构建与回归，主机负责创建镜像、切换容器、检查公网和回退。CI 不持有生产密钥，不接受 PR 提供的镜像或部署地址。运行时控制程序由管理员在主机独立安装，拉取新站点不会自动更新控制程序。代码合并本身不会启用定时器。

## 发布条件

1. GitHub 已验证主线提交签名，分支仍禁止强推，必须严格通过指定 GitHub Actions 提供的 `P0 CI`，且保持独立审批、推送后重新审批、讨论解决要求。
2. 主线提交能对应到唯一已经合并的 PR，最新 PR 提交有作者之外的用户批准，撤回或后续要求修改会使旧批准失效。仓库规则负责校验审批权限和最后推送人。
3. 同一仓库、同一主线 SHA 的两项 push 工作流 `P0 CI`、`Build Check` 与所属检查套件均成功。如果 GitHub 限流、返回多页、重定向、工作流被重建或审批证据不足，停止发版。工作流 ID、仓库 ID 和预期路径在 `github_gate.py` 固定。
4. 当前在线版本必须是新提交的祖先。主机克隆完整主线历史，在带 Git 的固定版本构建容器中生成文档时间和订阅源。每次用新目录，不复用 Next 缓存。运行镜像仅复制 standalone、静态资源和 public 文件，使用 node 用户。
5. 先在随机本机端口检查版本、安全响应头、中英文页面、CSS 和匿名会话，再核验旧服务并重新检查第 1 至 3 项。切换后再从源站和官网复测。旧容器保留，切换采用同一回环端口，重启窗口可能暂时影响请求。

## 主机维护窗口

新版本开始构建前，以及预览通过并再次确认合并授权后，控制器用 [busctl](https://www.freedesktop.org/software/systemd/man/latest/busctl.html) 只读查询 [systemd-logind](https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.login1.html) 的 `ScheduledShutdown` 和 `PreparingForShutdown`。预留时间和 `ih-release.service` 的总超时一致，均为 60 分钟。判断基于 Unix 时间戳，避免把 UTC 当作本地时间。维护发生在一小时内、系统正在关机、时间未定或查询失败时，控制器保留在线版本并退出，不把候选版本写入失败名单。已暂停的版本仍需人工重试。若定时器原本已启用，下一轮会重新核验。也可以在维护结束后手工执行 `run`。

可在发布账号下用下列命令确认当前状态，无需安排实际关机。

```bash
busctl --system --json=short --timeout=5s get-property \
  org.freedesktop.login1 /org/freedesktop/login1 \
  org.freedesktop.login1.Manager ScheduledShutdown PreparingForShutdown
```

主机维护不会阻止中断恢复或显式回滚。控制器不修改系统更新、不延后重启。检查之后临时发生的断电和关机仍可能中断切换，恢复记录和公网验收继续生效。单机重启期间的服务可用性需要另行保障。

## 安装前提

仅适用于现有的无挂载、无附加运行密钥的 Next.js 前端容器。固定服务名 `involutionhell-frontend`，Caddy 上游 `127.0.0.1:3100`，站点 `https://involutionhell.com`。所有检查均不携带账号。若引入持久化、私有环境变量、外部工作进程或数据库迁移，先适配发布方案。控制程序不操作 DNS、反代、后端或数据库。

主机使用 Linux、systemd（含 logind 和支持 JSON 的 busctl）、Docker Engine 和 BuildKit、Python 3.10+、Git、Bash、tar 以及 `/usr/bin/node` 或 `/usr/local/bin/node`（支持 fetch 的 Node.js 版本）。构建前至少保留 12 GiB 可用磁盘和 10 GiB 可用内存。构建容器最多使用 2.15 核心和 7950 MiB 内存，使用独立非 root 用户，Git 历史只读。Docker 套接字属于高权限管理入口，只向专用服务账号开放。切勿将 PR 工作区映射到宿主控制目录。

## 可选的浏览器监控

默认关闭。只有主线已包含浏览器监控入口、脱敏模块和构建核验脚本后，才可为已确认归属的项目启用。站点使用 [Sentry 项目的公开 DSN](https://docs.sentry.io/concepts/key-terms/dsn-explainer/)，该地址会随 [Next.js 构建](https://nextjs.org/docs/app/guides/environment-variables) 一起发布给访客。

管理员可将一行公开地址放在主机的 `/etc/ih-release/sentry-public.dsn`，文件和父目录由管理员维护，发布账号只读。使用 HTTPS、32 位十六进制公开密钥、域名和正整数项目 ID，可带端口和自托管路径。禁止填入密码、管理令牌、私有 DSN 或多行环境变量。文件不存在时保持关闭，文件异常时保留在线版本。

控制器只给构建容器传入核对过的 `NEXT_PUBLIC_SENTRY_DSN`，不挂载该文件。构建和运行镜像都将 `SENTRY_DSN` 设为空，防止服务端沿用浏览器项目。启用时在构建容器内核对浏览器脚本和全站 CSP 的 `connect-src`。这一步不发送事件，实际接收情况仍需在正式项目中单独确认。

地址在构建时写入前端，不能通过重启容器改变。启用、更换或移除配置后，需等下一次经过审批的新主线构建。旧镜像用于回滚时仍沿用构建时的设置。

## 一次性安装

只从独立审核并已合并、验证过的干净主线提交执行以下步骤。预先创建专用系统用户与同名组 `ih-release`，加入 docker 组，禁止交互登录。部署目录仅允许管理员写入。不要在候选分支或 CI 中运行安装步骤。

```bash
set -euo pipefail
test -z "$(git status --porcelain)"
bash -n ops/release/build.sh
python3 -B -m unittest discover -s ops/release
systemd-analyze verify ops/release/ih-release.service ops/release/ih-release.timer
sudo install -d -o root -g root -m 0755 /opt/ih-release/{ops/release,scripts}
sudo install -o root -g root -m 0644 ops/release/{deploy.py,github_gate.py,smoke.py,build.sh,Runtime.Dockerfile} /opt/ih-release/ops/release/
sudo install -o root -g root -m 0644 scripts/verify-security-headers.mjs /opt/ih-release/scripts/
sudo install -d -o ih-release -g ih-release -m 0700 /var/lib/ih-release
sudo install -o root -g root -m 0644 ops/release/ih-release.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo -u ih-release env HOME=/var/lib/ih-release /usr/bin/python3 -B /opt/ih-release/ops/release/deploy.py check
```

确认目标与现有容器一致后，使用 `sudo systemctl enable --now ih-release.timer` 启用。首次在开机约 90 秒后检查，之后距上次结束约 10 分钟。需要立即执行时用 `sudo systemctl start ih-release.service`。使用 `journalctl -u ih-release.service` 查看记录。停用使用 `sudo systemctl disable --now ih-release.timer`，这不会中断已经开始的切换。控制程序更新前先停止定时器并等正在运行的服务完成。

## 异常处理

同一时间只能有一个进程持锁。命令中的 `SHA` 是需要重试或撤销的完整 40 位提交号。下列命令以专用用户、`HOME=/var/lib/ih-release` 运行。

- `python3 -B /opt/ih-release/ops/release/deploy.py check` 只检查。版本相同时验收在线服务，有新版本时核对发布条件。
- 构建、预览或切换验收失败会暂停该版本。先查日志和磁盘，修正环境后执行 `python3 -B /opt/ih-release/ops/release/deploy.py retry SHA`，仍需通过全部门槛。代码问题用新 PR 解决。
- 每次构建使用独立的 `ih-build-<版本前缀>-<随机标识>` 目录和同名容器。构建脚本限时 45 分钟，服务原有 60 分钟启动上限不变。收到终止信号后服务另留 90 秒清理进程组和本次构建容器。确认两者都已退出后才删除挂载目录。
- 若日志提示清理未完成，或主机断电、进程被强制结束，请核对目录名、容器的 `io.involutionhell.build` 标签、完整容器 ID（若存在则对照目录内的 `build.cid`）及挂载。确认作业已停止且目录无人使用后再清理。重试会生成新标识，不复用或自动删除旧作业。
- 上线后发现问题，执行 `python3 -B /opt/ih-release/ops/release/deploy.py rollback SHA`。仅接受记录中当前运行的版本，按容器 ID 回退到上一个版本，暂停已撤销的 SHA。首次纳管前的版本没有自动生成的回退记录。
- 切换前将新旧容器 ID 和版本写入 `/var/lib/ih-release/state.json`，验收后才清空待恢复记录。进程中断时，下次 `run` 优先还原旧服务。若发现不认识的在线容器、缺少旧容器或回退校验失败，停止操作并保留记录，先人工核对。不要删除状态文件或对 Docker 做全局清理。
- 旧版本和失败容器保留供诊断。定期核对容器 ID 与记录后清理不再引用的历史副本。预留最近一次回退容量。

外部接口依据见 [GitHub Actions 运行记录](https://docs.github.com/en/rest/actions/workflow-runs)、[GitHub Actions 安全使用指南](https://docs.github.com/en/actions/reference/security/secure-use) 和 [Docker 端口发布](https://docs.docker.com/engine/network/port-publishing/)。
