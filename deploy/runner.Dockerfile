# The Runner's own container: one file of ours, Node, Python and the sandbox. No key, no wallet, no book of the owner's.
# Build and run it with deploy/compose.yaml.
FROM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.29.2
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/sdk/package.json packages/sdk/
COPY packages/runner/package.json packages/runner/
RUN pnpm install --frozen-lockfile --filter "@jari/runner..."
COPY packages/sdk packages/sdk
COPY packages/runner packages/runner
RUN pnpm --filter @jari/sdk run build && pnpm --filter @jari/runner run build

FROM node:26-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends bubblewrap python3 && rm -rf /var/lib/apt/lists/*
# Docker gives a new volume the owner of the folder it lies on
RUN mkdir /run/jari && chown node:node /run/jari
COPY --from=build /app/packages/runner/dist/runner.mjs /runner.mjs
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "require('http').get({ socketPath: '/run/jari/runner.sock', path: '/health' }, (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]
ENTRYPOINT ["node", "/runner.mjs", "/run/jari/runner.sock"]
