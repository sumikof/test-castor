# syntax=docker/dockerfile:1
# Local development image (ADR-0011): Vite dev server + workerd. Debian, not Alpine (workerd needs
# glibc). Node 24.22+ is required by the void CLI. Not a production image: production runs on
# Cloudflare Workers.
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

# better-sqlite3 (a dependency of void) compiles from source when no prebuilt binary matches.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Dependencies are installed as the image's non-root `node` user (uid 1000). At run time
# docker/entrypoint.sh starts the dev server as the owner of the bind-mounted source instead
# (the host user), so a checkout owned by any uid works.
RUN mkdir -p /app/node_modules /app/.void /state && chown -R node:node /app /state
WORKDIR /app
USER node
COPY --chown=node:node package.json package-lock.json ./
# Optional extra CA for TLS-intercepting proxies: docker build --secret id=ca,src=/path/ca.crt
RUN --mount=type=secret,id=ca,required=false,uid=1000 \
  if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
  npm ci --no-audit --no-fund \
  && cp package-lock.json node_modules/.package-lock.json.installed
COPY --chown=node:node . .

# Root only until the entrypoint has switched to the owner of /app.
USER root
ENTRYPOINT ["sh", "docker/entrypoint.sh"]

ENV VITE_HOST=0.0.0.0 \
    VOID_PERSIST_TO=/state \
    SEED_DEV_DATA=1
EXPOSE 5173
HEALTHCHECK --interval=5s --timeout=3s --start-period=60s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:5173/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["sh", "db/seed/dev-start.sh"]
