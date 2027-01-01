#!/usr/bin/env bash
# 从控制器提供的独立目录冷构建。凭据、宿主目录和 Docker 套接字都不进入构建容器。
set -euo pipefail
umask 077
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
sha=$1
job=$2
[[ $sha =~ ^[0-9a-f]{40}$ && $(id -u) != 0 ]]
[[ $job == "${PWD##*/}" && $job =~ ^ih-build-${sha:0:12}-[0-9a-f]{32}$ ]]
[[ -d source/.git && ! -L source/.git && ! -e cache && ! -e image.id ]]
test "$(git -C source rev-parse HEAD)" = "$sha"
test -z "$(git -C source status --porcelain --ignored)"
# 只将控制器核对过的公开项目地址传给浏览器构建。旧版源代码不具备监控入口时停止发布。
export NEXT_PUBLIC_SENTRY_DSN="${IH_VERIFIED_SENTRY_DSN:-}"
if [[ -n "$NEXT_PUBLIC_SENTRY_DSN" ]]; then
  for part in instrumentation-client.ts lib/telemetry-privacy.ts scripts/verify-public-sentry-build.mjs; do
    if [[ ! -s "source/$part" ]]; then
      echo "当前版本缺少浏览器监控入口、脱敏模块或核验脚本，保留在线版本" >&2
      exit 1
    fi
  done
fi
mkdir cache
# 构建镜像含 Git，读取只读历史以便生成文档更新日期和 RSS。运行镜像只含独立产物。
# 标记和完整容器 ID 留在挂载范围之外。启动中断且没有 ID 时不能假定守护进程已放弃创建。
: > launching
docker run --rm --init --name "$job" --label "io.involutionhell.build=$job" --cidfile "$PWD/build.cid" \
  --user "$(id -u):$(id -g)" --cpus=2.15 --memory=7950m --memory-swap=8450m \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit=650 \
  --mount "type=bind,src=$PWD/source,dst=/app" \
  --mount "type=bind,src=$PWD/source/.git,dst=/app/.git,readonly" \
  --mount "type=bind,src=$PWD/cache,dst=/cache" -w /app \
  -e HOME=/cache -e CI=true -e HUSKY=0 -e NEXT_TELEMETRY_DISABLED=1 \
  -e NODE_OPTIONS=--max-old-space-size=4300 -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -e IH_BUILD_SHA="$sha" -e IH_STANDALONE=1 -e RAYON_NUM_THREADS=2 \
  -e CIRCLE_NODE_TOTAL=3 -e UV_THREADPOOL_SIZE=4 \
  -e NEXT_PUBLIC_SITE_URL=https://involutionhell.com -e BACKEND_URL=https://api.involutionhell.com \
  -e NEXT_PUBLIC_SENTRY_DSN -e SENTRY_DSN= \
  -e LEADERBOARD_API_URL=http://127.0.0.1:37917/api/public/leaderboard \
  node@sha256:9e8b1147e80ab337b0f2f41bfac690fea276ca07260da6131096cee403152d63 bash -euc '
    mkdir /cache/bin
    export PATH=/cache/bin:$PATH
    corepack enable --install-directory /cache/bin
    test "$(git rev-parse HEAD)" = "$IH_BUILD_SHA"
    node scripts/check-pnpm-version.mjs
    pnpm install --frozen-lockfile --store-dir /cache/store
    pnpm build
    git diff --exit-code HEAD -- pnpm-lock.yaml
    test -s .next/standalone/server.js
    grep -Fq "$IH_BUILD_SHA" .next/routes-manifest.json
    # 在隔离容器里核对浏览器产物及 CSP。全程不请求外部监控服务。
    if [[ -n "$NEXT_PUBLIC_SENTRY_DSN" ]]; then
      node scripts/verify-public-sentry-build.mjs
    fi
    for check in rss cards search; do
      script="scripts/verify-doc-$check.mjs"
      if test -f "$script"; then node "$script"; fi
    done
  '
rm -- launching
# 只打包三处静态或可执行产物。Dockerfile 来自已安装的控制器。
for part in source/.next source/.next/standalone source/.next/static source/public; do
  [[ -d $part && ! -L $part ]]
done
tar -cf - -C "$here" Runtime.Dockerfile -C "$PWD/source" .next/standalone .next/static public |
  docker build --network=none --file Runtime.Dockerfile --iidfile "$PWD/image.id" \
    --label "org.opencontainers.image.revision=$sha" --tag "involutionhell-frontend:main-$sha" -
