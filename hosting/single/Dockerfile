# syntax=docker/dockerfile:1
ARG BASEIMG=budibase/database:2.1.0
FROM budibase/minio:final AS minio

FROM node:26.15.0-bookworm-slim AS yarn
RUN npm install --global corepack@0.37.0 && corepack enable

FROM yarn AS lockfile
WORKDIR /app
COPY package.json yarn.lock .yarnrc.yml ./
COPY --parents packages/*/package.json ./

# Validate the full workspace lockfile before pruning the production manifests.
ARG TARGETPLATFORM
RUN --mount=type=cache,id=budibase-yarn4-${TARGETPLATFORM},target=/var/cache/yarn,sharing=locked \
    cp yarn.lock yarn.lock.original \
    && YARN_GLOBAL_FOLDER=/var/cache/yarn yarn install --mode=update-lockfile \
    && (cmp yarn.lock.original yarn.lock || { echo "The Yarn lockfile is out of date" >&2; exit 1; })

FROM yarn AS build

# Install node-gyp dependencies
RUN apt-get update && apt-get install -y --no-install-recommends g++ make python3 jq

# Copy and install dependencies
WORKDIR /app
COPY package.json .yarnrc.yml ./
COPY --from=lockfile /app/yarn.lock .

COPY packages/server/package.json packages/server/package.json
COPY packages/worker/package.json packages/worker/package.json


COPY scripts/removeWorkspaceDependencies.sh scripts/removeWorkspaceDependencies.sh
RUN chmod +x ./scripts/removeWorkspaceDependencies.sh
RUN ./scripts/removeWorkspaceDependencies.sh packages/server/package.json
RUN ./scripts/removeWorkspaceDependencies.sh packages/worker/package.json

RUN jq 'del(.scripts.postinstall)' package.json > temp.json && mv temp.json package.json
RUN ./scripts/removeWorkspaceDependencies.sh package.json
ARG TARGETPLATFORM
RUN --mount=type=cache,id=budibase-yarn4-${TARGETPLATFORM},target=/var/cache/yarn,sharing=locked \
    YARN_GLOBAL_FOLDER=/var/cache/yarn yarn workspaces focus --all --production

# Copy the actual code
COPY packages/server/dist packages/server/dist
COPY packages/server/pm2.config.js packages/server/pm2.config.js
COPY packages/server/client packages/server/client
COPY packages/server/builder packages/server/builder
COPY packages/worker/dist packages/worker/dist
COPY packages/worker/pm2.config.js packages/worker/pm2.config.js


FROM $BASEIMG AS runner
ARG TARGETARCH
ENV TARGETARCH=$TARGETARCH
ENV COUCHDB_USER="" COUCHDB_PASSWORD=""
COPY --from=build /usr/local/bin/node /usr/local/bin/node
#TARGETBUILD can be set to single (for single docker image) or aas (for azure app service)
# e.g. docker build --build-arg TARGETBUILD=aas ....
ARG TARGETBUILD=single
ENV TARGETBUILD=$TARGETBUILD

# Install base dependencies
RUN apt-get update && \
    apt-get install -y --no-install-recommends software-properties-common nginx uuid-runtime redis-server libatomic1 libaio1 gettext-base python3-pip python3-venv \
        procps \
        iproute2 \
        curl \
        dnsutils \
        netcat-openbsd \
        openssl \
        lsof \
        strace \
        jq \
        less \
        coreutils \
        tzdata \
    && rm -rf /var/lib/apt/lists/*

# Install litellm
RUN python3 -m venv /opt/venv/litellm

ARG LITELLM_PYPI_VERSION=1.109.1
RUN /opt/venv/litellm/bin/pip install "litellm[proxy]==${LITELLM_PYPI_VERSION}"
ENV PATH="/opt/venv/litellm/bin:${PATH}"
RUN mkdir -p /litellm

# This is the default litellm config file, users can mount their own
COPY hosting/litellm_config.yaml /litellm/config.yaml

# Install postgres client/server for pg_dump and LiteLLM metadata storage
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        gnupg \
        lsb-release; \
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg; \
    echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] http://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
      > /etc/apt/sources.list.d/postgresql.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-client-15; \
    apt-get install -y --no-install-recommends postgresql-15; \
    rm -rf /var/lib/apt/lists/*; \
    apt-get purge -y --auto-remove gnupg lsb-release; \
    rm -f /etc/apt/sources.list.d/postgresql.list

COPY --from=build /usr/local/bin/node /usr/local/bin/node

# We use pm2 in order to run multiple node processes in a single container
RUN npm install --global pm2

# Setup nginx
COPY hosting/single/nginx/nginx.conf /etc/nginx
COPY hosting/single/nginx/nginx-default-site.conf /etc/nginx/sites-enabled/default
RUN mkdir -p /var/log/nginx && \
    touch /var/log/nginx/error.log && \
    touch /var/run/nginx.pid && \
    usermod -a -G tty www-data

# Setup minio
WORKDIR /minio
COPY --from=minio /usr/bin/minio ./minio

COPY scripts/install-minio.sh ./install.sh
RUN chmod +x install.sh && ./install.sh

# Setup redis
COPY hosting/single/redis.conf /etc/redis/redis.conf

# Setup runner file
WORKDIR /
COPY hosting/single/runner.sh .
RUN chmod +x ./runner.sh
COPY hosting/single/healthcheck.sh .
RUN chmod +x ./healthcheck.sh
RUN /opt/venv/litellm/bin/pip install prisma
RUN LITELLM_SCHEMA_PATH=$(/opt/venv/litellm/bin/python -c "from importlib.util import find_spec; from pathlib import Path; spec = find_spec('litellm'); assert spec and spec.origin; print(Path(spec.origin).resolve().parent / 'proxy' / 'schema.prisma')") && \
    PRISMA_HIDE_UPDATE_MESSAGE=true /opt/venv/litellm/bin/prisma generate --schema "${LITELLM_SCHEMA_PATH}"

# Script below sets the path for storing data based on $DATA_DIR
# For Azure App Service install SSH & point data locations to /home
COPY hosting/single/ssh/sshd_config /etc/
COPY hosting/single/ssh/ssh_setup.sh /tmp

#  Setup letsencrypt certificate
RUN apt-get update && apt-get install -y certbot python3-certbot-nginx
COPY hosting/letsencrypt /app/letsencrypt
RUN chmod +x /app/letsencrypt/certificate-request.sh /app/letsencrypt/certificate-renew.sh

COPY --from=build /app/node_modules /node_modules
COPY --from=build /app/package.json /package.json
COPY --from=build /app/packages/server /app
COPY --from=build /app/packages/worker /worker


EXPOSE 80
EXPOSE 443
# Expose port 4000 for LiteLLM config dashboard
EXPOSE 4000
# Expose port 2222 for SSH on Azure App Service build
EXPOSE 2222
VOLUME /data

ARG BUDIBASE_VERSION
# Ensuring the version argument is sent
RUN test -n "$BUDIBASE_VERSION"
RUN jq --arg v "$BUDIBASE_VERSION" '.version = $v' /app/package.json > /tmp/pkg.json && mv /tmp/pkg.json /app/package.json
RUN jq --arg v "$BUDIBASE_VERSION" '.version = $v' /worker/package.json > /tmp/pkg.json && mv /tmp/pkg.json /worker/package.json
ENV BUDIBASE_VERSION=$BUDIBASE_VERSION

HEALTHCHECK --interval=15s --timeout=15s --start-period=300s CMD "/healthcheck.sh"

# Must set this just before running
ENV NODE_ENV=production
# This is required for isolated-vm to work on Node 20+
ENV NODE_OPTIONS="--no-node-snapshot"
WORKDIR /

CMD ["./runner.sh"]
