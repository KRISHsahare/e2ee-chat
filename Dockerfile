# Antivirus programs and company proxies may replace HTTPS certificates with their own. The secret
# extra-ca, set in compose.yaml, lets npm and apk trust those too. It does not become part of the image.

# The digest names exactly one base image. A tag alone can be moved to another. Dependabot updates both.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/crypto/package.json packages/crypto/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=secret,id=extra-ca,target=/run/extra-ca.pem \
  NODE_EXTRA_CA_CERTS=/run/extra-ca.pem npm ci
COPY . .
RUN npm run build --workspaces

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
# Security updates that are newer than the base image.
RUN --mount=type=secret,id=extra-ca,target=/run/extra-ca.pem \
  cat /etc/ssl/certs/ca-certificates.crt /run/extra-ca.pem > /etc/apk/ca.pem \
  && apk upgrade --no-cache \
  && rm /etc/apk/ca.pem
WORKDIR /app
COPY LICENSE package.json package-lock.json ./
COPY packages/crypto/package.json packages/crypto/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# The server does not need npm, which brings packages with known vulnerabilities.
RUN --mount=type=secret,id=extra-ca,target=/run/extra-ca.pem \
  NODE_EXTRA_CA_CERTS=/run/extra-ca.pem npm ci --omit=dev --workspace @e2ee-chat/server \
  && rm -rf ~/.npm /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
RUN mkdir /data && chown node:node /data
USER node
ENV HOST=0.0.0.0 SERVER_PORT=3001 DATABASE_PATH=/data/chat.db
VOLUME /data
EXPOSE 3001
HEALTHCHECK --interval=30s --start-period=10s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/dist/index.js"]
