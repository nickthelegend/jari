# The agents of this repository behind a public address: `jari start` and the trading agents, nothing else. No web app, no key inside.
# Build and run it with deploy/compose.yaml.
FROM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.29.2
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/
COPY packages/runner/package.json packages/runner/
COPY packages/node/package.json packages/node/
COPY packages/cli/package.json packages/cli/
COPY packages/trader/package.json packages/trader/
RUN pnpm install --frozen-lockfile --filter "@jari/cli..." --filter "@jari/trader..."
COPY packages/sdk packages/sdk
COPY packages/runner packages/runner
COPY packages/node packages/node
COPY packages/cli packages/cli
COPY packages/trader packages/trader
COPY agents agents
COPY deployments deployments
RUN pnpm --filter @jari/sdk run build && pnpm --filter @jari/runner run build && pnpm --filter @jari/node run build && pnpm --filter @jari/cli run build && pnpm --filter @jari/trader run build

# the same tests as on a laptop, inside the container and under the limits it will run with (.github/workflows/agents.yml)
FROM build AS test
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap && rm -rf /var/lib/apt/lists/*
RUN mkdir /data && chown node:node /data
USER node

FROM build AS ready
RUN rm -rf node_modules packages/*/node_modules packages/*/test packages/*/src && pnpm install --frozen-lockfile --prod --filter "@jari/cli..." --filter "@jari/trader..."

FROM node:26-slim
# bubblewrap is the sandbox every job and the open model run in
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production JARI_LOCAL_DIR=/data JARI_NODE_HOST=0.0.0.0 JARI_NODE_PORT=8790
WORKDIR /app
# root owns the code, so the server can't change it; its keys, books and model are in the /data volume
COPY --from=ready /app ./
# Docker makes the folder it mounts jobs on as root unless it is here already
RUN mkdir -p /data/node/jobs && chown -R node:node /data && chmod -R 700 /data
USER node
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:8790/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "packages/cli/dist/main.js"]
CMD ["start"]
