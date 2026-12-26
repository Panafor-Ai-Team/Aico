# syntax=docker/dockerfile:1
# Empty ENV names (*_API_KEY, AUTH_SECRET, …) document runtime config; real
# values come from compose/host at start. Dummy builder placeholders are not
# production secrets. BuildKit flags the names anyway.
# check=skip=SecretsUsedInArgOrEnv

## Set global build ENV
ARG NODEJS_VERSION="24"
ARG PREVIEW_RUNTIME=scratch

## Base image for all building stages
FROM node:${NODEJS_VERSION}-slim AS base

ARG USE_CN_MIRROR

ENV DEBIAN_FRONTEND="noninteractive"

RUN set -e && \
    if [ "${USE_CN_MIRROR:-false}" = "true" ]; then \
        sed -i "s/deb.debian.org/mirrors.ustc.edu.cn/g" "/etc/apt/sources.list.d/debian.sources"; \
    fi && \
    apt update && \
    apt install ca-certificates proxychains-ng -qy && \
    mkdir -p /distroless/bin /distroless/etc /distroless/etc/ssl/certs /distroless/lib && \
    cp /usr/lib/$(arch)-linux-gnu/libproxychains.so.4 /distroless/lib/libproxychains.so.4 && \
    cp /usr/lib/$(arch)-linux-gnu/libdl.so.2 /distroless/lib/libdl.so.2 && \
    cp /usr/bin/proxychains4 /distroless/bin/proxychains && \
    cp /etc/proxychains4.conf /distroless/etc/proxychains4.conf && \
    cp /usr/lib/$(arch)-linux-gnu/libstdc++.so.6 /distroless/lib/libstdc++.so.6 && \
    cp /usr/lib/$(arch)-linux-gnu/libgcc_s.so.1 /distroless/lib/libgcc_s.so.1 && \
    cp /usr/lib/$(arch)-linux-gnu/librt.so.1 /distroless/lib/librt.so.1 && \
    cp /usr/local/bin/node /distroless/bin/node && \
    cp /etc/ssl/certs/ca-certificates.crt /distroless/etc/ssl/certs/ca-certificates.crt && \
    find /distroless -exec touch -h -d @0 {} + && \
    rm -rf /tmp/* /var/lib/apt/lists/* /var/tmp/*

## Workspace manifests only: the install layer below stays cached across
## source-only commits, which keeps runtime node_modules byte-identical and
## lets `docker pull` reuse that layer on deploy.
FROM base AS manifests

WORKDIR /src

COPY packages ./packages

RUN set -e && \
    mkdir -p /out && \
    find packages \( -name package.json -o -path '*/scripts/build-native.mjs' \) -not -path '*/node_modules/*' -exec cp --parents {} /out/ \;

## Builder image, install all the dependencies and build the app
FROM base AS build-input

ARG USE_CN_MIRROR
ARG NEXT_PUBLIC_BASE_PATH
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_ANALYTICS_UMAMI
ARG NEXT_PUBLIC_UMAMI_SCRIPT_URL
ARG NEXT_PUBLIC_UMAMI_WEBSITE_ID
ARG FEATURE_FLAGS

ENV NEXT_PUBLIC_BASE_PATH="${NEXT_PUBLIC_BASE_PATH}" \
    FEATURE_FLAGS="${FEATURE_FLAGS}"

ENV APP_URL="http://app.com" \
    DATABASE_DRIVER="node" \
    DATABASE_URL="postgres://postgres:password@localhost:5432/postgres" \
    KEY_VAULTS_SECRET="use-for-build" \
    AUTH_SECRET="use-for-build"

# Sentry
ENV NEXT_PUBLIC_SENTRY_DSN="${NEXT_PUBLIC_SENTRY_DSN}" \
    SENTRY_ORG="" \
    SENTRY_PROJECT=""

# Umami
ENV NEXT_PUBLIC_ANALYTICS_UMAMI="${NEXT_PUBLIC_ANALYTICS_UMAMI}" \
    NEXT_PUBLIC_UMAMI_SCRIPT_URL="${NEXT_PUBLIC_UMAMI_SCRIPT_URL}" \
    NEXT_PUBLIC_UMAMI_WEBSITE_ID="${NEXT_PUBLIC_UMAMI_WEBSITE_ID}"

# Node
ENV NODE_OPTIONS="--max-old-space-size=8192"

WORKDIR /app

COPY package.json pnpm-workspace.yaml ./
COPY .npmrc ./
COPY --from=manifests /out/packages ./packages
COPY patches ./patches
# workspace manifests must exist before pnpm i so --filter can resolve them
COPY apps/desktop/src/main/package.json ./apps/desktop/src/main/package.json
COPY apps/share/package.json ./apps/share/package.json
COPY apps/workbench/package.json ./apps/workbench/package.json

# @neondatabase/serverless is required at load time by drizzle-orm/neon-serverless, which the
# bundled Elasticsearch sync CLI imports through the shared server DB factory even when
# DATABASE_DRIVER=node selects the pg driver; without it the sync container crash-loops.
RUN set -e && \
    if [ "${USE_CN_MIRROR:-false}" = "true" ]; then \
        export SENTRYCLI_CDNURL="https://npmmirror.com/mirrors/sentry-cli"; \
        npm config set registry "https://registry.npmmirror.com/"; \
        echo 'canvas_binary_host_mirror=https://npmmirror.com/mirrors/canvas' >> .npmrc; \
    fi && \
    export COREPACK_NPM_REGISTRY=$(npm config get registry | sed 's/\/$//') && \
    npm i -g corepack@latest && \
    corepack enable && \
    corepack use $(sed -n 's/.*"packageManager": "\(.*\)".*/\1/p' package.json) && \
    pnpm i && \
    mkdir -p /deps && \
    cd /deps && \
    echo '{"name":"deps","private":true}' > package.json && \
    pnpm add pg drizzle-orm @neondatabase/serverless

COPY . .

# Next can bundle auth into the server. Check the actual install before
# bundling as well as any standalone copies found by docker-smoke.
RUN node -e "const actual = require('./node_modules/better-auth/package.json').version; \
    const pinned = require('./package.json').dependencies['better-auth']; \
    if (actual !== pinned || !require('semver').satisfies(actual, '>=1.7.16')) throw new Error('Check the better-auth install and pin')"

# Prebuild: env checks (checkDeprecatedAuth, checkRequiredEnvVars, printEnvInfo) then remove desktop-only code
RUN pnpm exec tsx scripts/dockerPrebuild.mts
RUN rm -rf src/app/desktop "src/app/(backend)/trpc/desktop"

# Preview-only stages. BuildKit skips both for the normal production target.
FROM build-input AS preview-ui
RUN pnpm run build:spa && pnpm run build:spa:mobile && \
    PREVIEW_TEMPLATE_DIR=/templates pnpm run build:spa:copy

FROM ${PREVIEW_RUNTIME} AS fast-preview
COPY --chown=1001:1001 --from=preview-ui /app/public/_spa /app/public/_spa
COPY --chown=1001:1001 --from=preview-ui /templates /app/preview-templates
ENV PANACHAT_PREVIEW_TEMPLATES=1

FROM build-input AS builder
# run build standalone for docker version
RUN npm run build:docker \
    && node scripts/docker/assert-server-artifacts.mjs .next/standalone .next/static public/_spa public/_spa-auth public/_spa-share public/_spa-workbench
RUN pnpm exec esbuild scripts/elasticsearchReindex/index.ts --bundle --platform=node --format=cjs --outfile=/app/fts-search-elasticsearch-reindex.cjs --external:pg --external:drizzle-orm '--external:drizzle-orm/*'
RUN pnpm exec esbuild scripts/elasticsearchSync/cli.ts --bundle --platform=node --format=cjs --outfile=/app/fts-search-elasticsearch-sync.cjs --external:pg --external:drizzle-orm '--external:drizzle-orm/*'
RUN pnpm exec esbuild scripts/elasticsearchCleanupIneligibleMessages/cli.ts --bundle --platform=node --format=cjs --outfile=/app/fts-search-ineligible-message-cleanup.cjs --external:pg --external:drizzle-orm '--external:drizzle-orm/*'
RUN pnpm exec esbuild scripts/pgSearchCleanup/index.ts --bundle --platform=node --format=cjs --outfile=/app/fts-search-pg-search-cleanup.cjs --external:pg

# Next 16 + pnpm standalone omits @swc/helpers; the server then crashes with
# MODULE_NOT_FOUND .../next@.../node_modules/@swc/helpers/esm/_interop_require_default.js
RUN set -eux; \
    helper_src="$(find /app/node_modules/.pnpm -maxdepth 1 -type d -name '@swc+helpers@*' | head -1)"; \
    test -n "${helper_src}"; \
    next_dir="$(find /app/.next/standalone/node_modules/.pnpm -maxdepth 1 -type d -name 'next@*' | head -1)"; \
    test -n "${next_dir}"; \
    mkdir -p "${next_dir}/node_modules/@swc/helpers"; \
    cp -a "${helper_src}/node_modules/@swc/helpers/." "${next_dir}/node_modules/@swc/helpers/"

# Split the standalone tree so each part becomes its own image layer: deploys
# then re-pull only the layers whose content changed. mtimes are zeroed only on
# trees never served over HTTP (static ETags derive from size+mtime), so the
# same deps produce the same layer digest. The standalone copies of public/_spa*
# are dropped because the builder's public/_spa* are copied over them anyway.
#
# The migration deps (/deps: pg, drizzle-orm) are merged here, not by COPY in
# the final stage: in the traced tree node_modules/pg is a pnpm symlink into
# .pnpm/, and `COPY --link` does not follow destination symlinks, so it would
# replace the link with a bare directory whose siblings (pg-types, …) are
# unreachable. The trailing `/.` makes cp write through the link, as a plain
# COPY used to.
RUN set -eux; \
    mkdir -p /out; \
    mv .next/standalone/node_modules /out/node_modules; \
    mv .next/standalone/dist /out/dist; \
    rm -rf .next/standalone/public/_spa .next/standalone/public/_spa-auth .next/standalone/public/_spa-workbench; \
    mkdir -p /out/node_modules/.pnpm; \
    cp -a /deps/node_modules/.pnpm/. /out/node_modules/.pnpm/; \
    for pkg in pg drizzle-orm; do \
        mkdir -p "/out/node_modules/${pkg}"; \
        cp -a "/deps/node_modules/${pkg}/." "/out/node_modules/${pkg}/"; \
    done; \
    find /out/node_modules packages/database/migrations packages/database/migrations-aico -exec touch -h -d @0 {} +

## Production image. Not flattened: one layer per part (--link keeps each layer
## independent of the ones before it), ownership set via --chown instead of
## `chown -R`, which would duplicate the whole tree into another layer.
FROM busybox:latest AS runtime
LABEL io.panafor.preview-templates="1"
LABEL io.panafor.permission-schema="member" io.panafor.panaken="1"

COPY --link --from=base /distroless/ /

# /app/.elasticsearch-reindex is the default checkpoint directory of the Elasticsearch reindex
# command. Creating it here lets a Docker named volume mounted on it inherit nextjs ownership so
# the one-off Compose service can write checkpoints without running as root.
RUN set -e && \
    addgroup -S -g 1001 nodejs && \
    adduser -D -G nodejs -H -S -h /app -u 1001 nextjs && \
    mkdir -p /app/.elasticsearch-reindex && \
    chown nextjs:nodejs /app /app/.elasticsearch-reindex /etc/proxychains4.conf

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --link --chown=1001:1001 --from=builder /out/node_modules /app/node_modules
COPY --link --chown=1001:1001 --from=builder /out/dist /app/dist
COPY --link --chown=1001:1001 --from=builder /app/.next/standalone /app/
COPY --link --chown=1001:1001 --from=builder /app/.next/static /app/.next/static
# Copy SPA assets (Vite build output)
COPY --link --chown=1001:1001 --from=builder /app/public/_spa /app/public/_spa
COPY --link --chown=1001:1001 --from=builder /app/public/_spa-auth /app/public/_spa-auth
COPY --link --chown=1001:1001 --from=builder /app/public/_spa-share /app/public/_spa-share
COPY --link --chown=1001:1001 --from=builder /app/public/_spa-workbench /app/public/_spa-workbench
# Copy database migrations
COPY --link --chown=1001:1001 --from=builder /app/packages/database/migrations /app/migrations
COPY --link --chown=1001:1001 --from=builder /app/packages/database/migrations-aico /app/migrations-aico
COPY --link --chown=1001:1001 --from=builder /app/docs/changelog /app/docs/changelog
COPY --link --chown=1001:1001 --from=builder /app/scripts/migrateServerDB/docker.cjs /app/docker.cjs
COPY --link --chown=1001:1001 --from=builder /app/scripts/migrateServerDB/errorHint.js /app/errorHint.js
COPY --link --chown=1001:1001 --from=builder /app/scripts/migrateServerDB/pgSearchGuard.js /app/pgSearchGuard.js
COPY --link --chown=1001:1001 --from=builder /app/scripts/migrateServerDB/dualJournalRunner.cjs /app/dualJournalRunner.cjs
COPY --link --chown=1001:1001 --from=builder /app/fts-search-elasticsearch-reindex.cjs /app/fts-search-elasticsearch-reindex.cjs
COPY --link --chown=1001:1001 --from=builder /app/fts-search-elasticsearch-sync.cjs /app/fts-search-elasticsearch-sync.cjs
COPY --link --chown=1001:1001 --from=builder /app/fts-search-ineligible-message-cleanup.cjs /app/fts-search-ineligible-message-cleanup.cjs
COPY --link --chown=1001:1001 --from=builder /app/fts-search-pg-search-cleanup.cjs /app/fts-search-pg-search-cleanup.cjs

# Copy server launcher and shared scripts
COPY --link --chown=1001:1001 --from=builder /app/scripts/serverLauncher/startServer.js /app/startServer.js
COPY --link --chown=1001:1001 --from=builder /app/scripts/_shared /app/scripts/_shared

# --link layers may create parent dirs (/app, /app/.next, …) as root; restore the
# previous ownership so Next can write .next/cache. Dirs only: a tiny layer.
RUN find /app -type d ! -user 1001 -exec chown nextjs:nodejs {} +

ENV NODE_ENV="production" \
    NODE_OPTIONS="--dns-result-order=ipv4first --use-openssl-ca" \
    NODE_EXTRA_CA_CERTS="" \
    SSL_CERT_FILE="/etc/ssl/certs/ca-certificates.crt"

# Make the middleware rewrite through local as default
# refs: https://github.com/lobehub/lobehub/issues/5876
ENV MIDDLEWARE_REWRITE_THROUGH_LOCAL="1"

# set hostname to localhost
ENV HOSTNAME="0.0.0.0" \
    PORT="3210"

# Panachat deploy metadata (injected by CI build-args; shown on Settings → About)
ARG GIT_SHA=""
ARG SHA=""
ARG PANACHAT_CHANNEL=""
ARG PANACHAT_VERSION=""
ARG BUILD_TIME=""
ENV GIT_SHA="${GIT_SHA}" \
    SHA="${SHA}" \
    PANACHAT_CHANNEL="${PANACHAT_CHANNEL}" \
    PANACHAT_VERSION="${PANACHAT_VERSION}" \
    BUILD_TIME="${BUILD_TIME}"

# General Variables
ENV APP_URL="" \
    API_KEY_SELECT_MODE="" \
    DEFAULT_AGENT_CONFIG="" \
    SYSTEM_AGENT="" \
    FEATURE_FLAGS="" \
    PROXY_URL=""

# Database
ENV KEY_VAULTS_SECRET="" \
    DATABASE_DRIVER="node" \
    DATABASE_URL=""

# Better Auth
ENV AUTH_SECRET="" \
    AUTH_SSO_PROVIDERS="" \
    AUTH_ALLOWED_EMAILS="" \
    AUTH_ADDITIONAL_TRUSTED_ORIGINS="" \
    AUTH_TRUSTED_ORIGINS="" \
    AUTH_DISABLE_EMAIL_PASSWORD="" \
    AUTH_EMAIL_VERIFICATION="" \
    AUTH_ENABLE_MAGIC_LINK="" \
    # Google
    AUTH_GOOGLE_ID="" \
    AUTH_GOOGLE_SECRET="" \
    # GitHub
    AUTH_GITHUB_ID="" \
    AUTH_GITHUB_SECRET="" \
    # Microsoft
    AUTH_MICROSOFT_ID="" \
    AUTH_MICROSOFT_SECRET="" \
    AUTH_MICROSOFT_AUTHORITY_URL="" \
    AUTH_MICROSOFT_TENANT_ID=""

# Redis
ENV REDIS_URL="" \
    REDIS_PREFIX="" \
    REDIS_TLS=""

# Email
ENV EMAIL_SERVICE_PROVIDER="" \
    SMTP_HOST="" \
    SMTP_PORT="" \
    SMTP_SECURE="" \
    SMTP_USER="" \
    SMTP_PASS="" \
    SMTP_FROM="" \
    RESEND_API_KEY="" \
    RESEND_FROM=""

# S3
ENV NEXT_PUBLIC_S3_DOMAIN="" \
    S3_PUBLIC_DOMAIN="" \
    S3_ACCESS_KEY_ID="" \
    S3_BUCKET="" \
    S3_ENDPOINT="" \
    S3_SECRET_ACCESS_KEY="" \
    S3_ENABLE_PATH_STYLE="" \
    S3_SET_ACL=""

# Cloud Sandbox
ENV SANDBOX_PROVIDER="" \
    ONLYBOXES_BASE_URL="" \
    ONLYBOXES_JIT_ISSUER="" \
    ONLYBOXES_JIT_SIGNING_KEY="" \
    ONLYBOXES_JIT_TTL_SEC="" \
    ONLYBOXES_LEASE_TTL_SEC=""

# Model Variables
ENV \
    # AI21
    AI21_API_KEY="" AI21_MODEL_LIST="" \
    # Ai360
    AI360_API_KEY="" AI360_MODEL_LIST="" \
    # AiHubMix
    AIHUBMIX_API_KEY="" AIHUBMIX_MODEL_LIST="" AIHUBMIX_PROXY_URL="" \
    # Anthropic
    ANTHROPIC_API_KEY="" ANTHROPIC_CLIENT_TIMEOUT="" ANTHROPIC_MODEL_LIST="" ANTHROPIC_PROXY_URL="" \
    # Amazon Bedrock
    ENABLED_AWS_BEDROCK="" AWS_ACCESS_KEY_ID="" AWS_SECRET_ACCESS_KEY="" AWS_REGION="" AWS_BEDROCK_MODEL_LIST="" \
    # Azure OpenAI
    AZURE_API_KEY="" AZURE_API_VERSION="" AZURE_ENDPOINT="" AZURE_MODEL_LIST="" \
    # Baichuan
    BAICHUAN_API_KEY="" BAICHUAN_MODEL_LIST="" \
    # Cloudflare
    CLOUDFLARE_API_KEY="" CLOUDFLARE_BASE_URL_OR_ACCOUNT_ID="" CLOUDFLARE_MODEL_LIST="" \
    # Cohere
    COHERE_API_KEY="" COHERE_MODEL_LIST="" COHERE_PROXY_URL="" \
    # ComfyUI
    ENABLED_COMFYUI="" COMFYUI_BASE_URL="" COMFYUI_AUTH_TYPE="" \
    COMFYUI_API_KEY="" COMFYUI_USERNAME="" COMFYUI_PASSWORD="" COMFYUI_CUSTOM_HEADERS="" \
    # DeepSeek
    DEEPSEEK_API_KEY="" DEEPSEEK_MODEL_LIST="" \
    # Doubao Speech
    DOUBAOSPEECH_API_KEY="" DOUBAOSPEECH_APP_ID="" DOUBAOSPEECH_ACCESS_TOKEN="" DOUBAOSPEECH_MODEL_LIST="" DOUBAOSPEECH_PROXY_URL="" \
    # ElevenLabs
    ELEVENLABS_API_KEY="" ELEVENLABS_MODEL_LIST="" ELEVENLABS_PROXY_URL="" \
    # Fish Audio
    FISHAUDIO_API_KEY="" FISHAUDIO_MODEL_LIST="" FISHAUDIO_PROXY_URL="" \
    # Fireworks AI
    FIREWORKSAI_API_KEY="" FIREWORKSAI_MODEL_LIST="" \
    # Gitee AI
    GITEE_AI_API_KEY="" GITEE_AI_MODEL_LIST="" \
    # GitHub
    GITHUB_TOKEN="" GITHUB_MODEL_LIST="" \
    # Google
    GOOGLE_API_KEY="" GOOGLE_MODEL_LIST="" GOOGLE_PROXY_URL="" \
    # Vertex AI
    VERTEXAI_CREDENTIALS="" VERTEXAI_PROJECT="" VERTEXAI_LOCATION="" VERTEXAI_MODEL_LIST="" \
    # Groq
    GROQ_API_KEY="" GROQ_MODEL_LIST="" GROQ_PROXY_URL="" \
    # Higress
    HIGRESS_API_KEY="" HIGRESS_MODEL_LIST="" HIGRESS_PROXY_URL="" \
    # HuggingFace
    HUGGINGFACE_API_KEY="" HUGGINGFACE_MODEL_LIST="" HUGGINGFACE_PROXY_URL="" \
    # Hunyuan
    HUNYUAN_API_KEY="" HUNYUAN_MODEL_LIST="" \
    # InternLM
    INTERNLM_API_KEY="" INTERNLM_MODEL_LIST="" \
    # Jina
    JINA_API_KEY="" JINA_MODEL_LIST="" JINA_PROXY_URL="" \
    # Minimax
    MINIMAX_API_KEY="" MINIMAX_MODEL_LIST="" \
    # Mistral
    MISTRAL_API_KEY="" MISTRAL_MODEL_LIST="" \
    # ModelScope
    MODELSCOPE_API_KEY="" MODELSCOPE_MODEL_LIST="" MODELSCOPE_PROXY_URL="" \
    # Moonshot
    MOONSHOT_API_KEY="" MOONSHOT_MODEL_LIST="" MOONSHOT_PROXY_URL="" \
    # Nebius
    NEBIUS_API_KEY="" NEBIUS_MODEL_LIST="" NEBIUS_PROXY_URL="" \
    # NewAPI
    NEWAPI_API_KEY="" NEWAPI_PROXY_URL="" \
    # Novita
    NOVITA_API_KEY="" NOVITA_MODEL_LIST="" \
    # Nvidia NIM
    NVIDIA_API_KEY="" NVIDIA_MODEL_LIST="" NVIDIA_PROXY_URL="" \
    # Ollama
    ENABLED_OLLAMA="" OLLAMA_MODEL_LIST="" OLLAMA_PROXY_URL="" \
    # OpenAI
    ENABLED_OPENAI="" OPENAI_API_KEY="" OPENAI_MODEL_LIST="" OPENAI_PROXY_URL="" \
    # OpenRouter
    OPENROUTER_API_KEY="" OPENROUTER_MODEL_LIST="" \
    # Perplexity
    PERPLEXITY_API_KEY="" PERPLEXITY_MODEL_LIST="" PERPLEXITY_PROXY_URL="" \
    # PPIO
    PPIO_API_KEY="" PPIO_MODEL_LIST="" \
    # Qiniu
    QINIU_API_KEY="" QINIU_MODEL_LIST="" QINIU_PROXY_URL="" \
    # Qwen
    QWEN_API_KEY="" QWEN_MODEL_LIST="" QWEN_PROXY_URL="" \
    # SambaNova
    SAMBANOVA_API_KEY="" SAMBANOVA_MODEL_LIST="" \
    # Meta
    META_API_KEY="" META_MODEL_LIST="" META_PROXY_URL="" \
    # Search1API
    SEARCH1API_API_KEY="" SEARCH1API_MODEL_LIST="" \
    # SenseNova
    SENSENOVA_API_KEY="" SENSENOVA_MODEL_LIST="" \
    # SiliconCloud
    SILICONCLOUD_API_KEY="" SILICONCLOUD_MODEL_LIST="" SILICONCLOUD_PROXY_URL="" \
    # Spark
    SPARK_API_KEY="" SPARK_MODEL_LIST="" SPARK_PROXY_URL="" SPARK_SEARCH_MODE="" \
    # Stepfun
    STEPFUN_API_KEY="" STEPFUN_MODEL_LIST="" \
    # Taichu
    TAICHU_API_KEY="" TAICHU_MODEL_LIST="" \
    # TogetherAI
    TOGETHERAI_API_KEY="" TOGETHERAI_MODEL_LIST="" \
    # Unsloth
    UNSLOTH_API_KEY="" UNSLOTH_MODEL_LIST="" UNSLOTH_PROXY_URL="" \
    # Upstage
    UPSTAGE_API_KEY="" UPSTAGE_MODEL_LIST="" \
    # v0 (Vercel)
    V0_API_KEY="" V0_MODEL_LIST="" \
    # vLLM
    VLLM_API_KEY="" VLLM_MODEL_LIST="" VLLM_PROXY_URL="" \
    # Wenxin
    WENXIN_API_KEY="" WENXIN_MODEL_LIST="" \
    # xAI
    XAI_API_KEY="" XAI_MODEL_LIST="" XAI_PROXY_URL="" \
    # Xinference
    XINFERENCE_API_KEY="" XINFERENCE_MODEL_LIST="" XINFERENCE_PROXY_URL="" \
    # 01.AI
    ZEROONE_API_KEY="" ZEROONE_MODEL_LIST="" \
    # Zhipu
    ZHIPU_API_KEY="" ZHIPU_MODEL_LIST="" \
    # Tencent Cloud
    TENCENT_CLOUD_API_KEY="" TENCENT_CLOUD_MODEL_LIST="" \
    # Infini-AI
    INFINIAI_API_KEY="" INFINIAI_MODEL_LIST="" \
    # 302.AI
    AI302_API_KEY="" AI302_MODEL_LIST="" \
    # FAL
    ENABLED_FAL="" FAL_API_KEY="" FAL_MODEL_LIST="" \
    # BFL
    BFL_API_KEY="" BFL_MODEL_LIST="" \
    # Vercel AI Gateway
    VERCELAIGATEWAY_API_KEY="" VERCELAIGATEWAY_MODEL_LIST="" \
    # Cerebras
    CEREBRAS_API_KEY="" CEREBRAS_MODEL_LIST=""

USER nextjs

EXPOSE 3210/tcp

ENTRYPOINT ["/bin/node"]

CMD ["/app/startServer.js"]
