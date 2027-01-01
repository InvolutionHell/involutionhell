FROM node@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
# 公开项目只供浏览器使用，服务端不回退到浏览器地址。
ENV SENTRY_DSN=""
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 BACKEND_URL=https://api.involutionhell.com NEXT_PUBLIC_SITE_URL=https://involutionhell.com
COPY --chown=node:node .next/standalone ./
COPY --chown=node:node .next/static ./.next/static
COPY --chown=node:node public ./public
USER node
EXPOSE 3000
CMD ["node","server.js"]
