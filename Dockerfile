# One container = the agent server, the two keyless workers and the web app on :8787.
#   docker compose up --build
FROM node:26-slim AS build
WORKDIR /app
RUN npm install -g pnpm@10.29.2
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/sdk/package.json packages/sdk/
COPY packages/solver-sdk/package.json packages/solver-sdk/
COPY packages/runner/package.json packages/runner/
COPY packages/node/package.json packages/node/
COPY packages/trader/package.json packages/trader/
COPY packages/cli/package.json packages/cli/
COPY packages/pay/package.json packages/pay/
COPY packages/agent/package.json packages/agent/
COPY packages/mcp/package.json packages/mcp/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile
COPY . .
# the page talks to the server that serves it
RUN pnpm run build:node && VITE_JARI_API=same-origin pnpm --filter @jari/web run build
RUN rm -rf node_modules packages/*/node_modules packages/contracts packages/web/src packages/web/public \
  && pnpm install --frozen-lockfile --prod --filter "@jari/agent..."

FROM node:26-slim
ENV NODE_ENV=production PORT=8787 JARI_WEB_DIR=/app/packages/web/dist JARI_LOCAL_DIR=/data/local
WORKDIR /app
COPY --from=build --chown=node:node /app ./
# worker keys, minted identities and Relay's books live in the /data volume
RUN mkdir -p /data/local /data/agent && chown -R node:node /data && ln -s /data/agent packages/agent/data
USER node
EXPOSE 8787
CMD ["node", "packages/agent/dist/main.js"]
