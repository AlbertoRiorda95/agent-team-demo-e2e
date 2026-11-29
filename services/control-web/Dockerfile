# syntax=docker/dockerfile:1
# services/control-web: the control-web server (Node 24, Fastify; server/openapi.yaml),
# the built control panel UI it serves at /, and a pinned `kubectl` for the
# `kubernetes` cluster adapter (docs/design/control-panel.md).
# Build from the repository root (the context of every service image; the app
# is an npm workspace of the root package.json):
#   docker build -f services/control-web/Dockerfile -t control-web .
# Node 24 runs the server's TypeScript sources directly (type stripping).
# Built here, in the `build` stage: libs/trajectory-proto (tsc on the committed
# src/gen/, so neither buf nor proto/ is needed) and the UI (`vite build`).
# Base: node:24-alpine (the Debian images fail the CI vulnerability gate).
# Runtime: non-root (the image's `node` user, uid 1000), writes nothing
# (read-only root filesystem ok), healthcheck on GET /healthz.

ARG NODE_IMAGE=node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

# kubectl, pinned: bump the version and both checksums together. The checksums
# are https://dl.k8s.io/release/<version>/bin/linux/<arch>/kubectl.sha256
ARG KUBECTL_VERSION=v1.37.3
ARG KUBECTL_SHA256_AMD64=9a1b55af2795b25dd288dbef62387db9b5530087ab918d28c6ad067f2e3cb07c
ARG KUBECTL_SHA256_ARM64=da160b41491cc5c5e575d78bb665810fb900f70fad666d834094b24ec56d304f

# the lockfile and every workspace manifest: `npm ci` checks them all
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY services/viz-web/package.json services/viz-web/
COPY services/viz-web/server/package.json services/viz-web/server/
COPY services/control-web/package.json services/control-web/
COPY libs/trajectory-proto/package.json libs/trajectory-proto/
COPY packages/ui-tokens/package.json packages/ui-tokens/

# production dependencies of control-web only, no install scripts
FROM manifests AS deps
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w services/control-web

# the build tools (root typescript, vite), no install scripts; never shipped
FROM manifests AS build
RUN npm ci --ignore-scripts --no-audit --no-fund --include-workspace-root \
      -w libs/trajectory-proto -w @agent-team-demo-e2e/control-web
COPY tsconfig.base.json ./
COPY libs/trajectory-proto/tsconfig.build.json libs/trajectory-proto/
COPY libs/trajectory-proto/src libs/trajectory-proto/src
RUN npx --no-install tsc -p libs/trajectory-proto/tsconfig.build.json
COPY packages/ui-tokens packages/ui-tokens
COPY services/control-web/index.html services/control-web/vite.config.ts services/control-web/tsconfig.json services/control-web/
COPY services/control-web/src services/control-web/src
RUN npm run build -w @agent-team-demo-e2e/control-web

# the kubectl binary, checked against its pinned sha256 (a mismatch fails the build)
FROM ${NODE_IMAGE} AS kubectl
ARG TARGETARCH
ARG KUBECTL_VERSION
ARG KUBECTL_SHA256_AMD64
ARG KUBECTL_SHA256_ARM64
RUN set -eu; \
    case "${TARGETARCH}" in \
      amd64) sha="${KUBECTL_SHA256_AMD64}" ;; \
      arm64) sha="${KUBECTL_SHA256_ARM64}" ;; \
      *) echo "no pinned kubectl checksum for ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    wget -q -O /tmp/kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${TARGETARCH}/kubectl"; \
    printf '%s  /tmp/kubectl\n' "${sha}" > /tmp/kubectl.sha256; \
    sha256sum -c /tmp/kubectl.sha256; \
    install -m 0755 /tmp/kubectl /usr/local/bin/kubectl; \
    /usr/local/bin/kubectl version --client

FROM ${NODE_IMAGE}
# the package managers are not needed at runtime (and bring their own findings)
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
ENV NODE_ENV=production \
    CONTROL_WEB_PORT=5174
COPY --from=kubectl /usr/local/bin/kubectl /usr/local/bin/kubectl
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# node_modules/@albertoriorda95/trajectory-proto links here (npm workspace)
COPY libs/trajectory-proto/package.json libs/trajectory-proto/
COPY --from=build /app/libs/trajectory-proto/dist libs/trajectory-proto/dist
# packages/ui-tokens is a dependency of the UI only: bundled into dist/ by vite
COPY --from=build /app/services/control-web/dist services/control-web/dist
COPY services/control-web/package.json services/control-web/
COPY services/control-web/server/src services/control-web/server/src
WORKDIR /app/services/control-web
USER node
EXPOSE 5174
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.CONTROL_WEB_PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/src/main.ts"]
