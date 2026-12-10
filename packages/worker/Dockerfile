FROM node:26.15.0-alpine

LABEL com.centurylinklabs.watchtower.lifecycle.pre-check="scripts/watchtower-hooks/pre-check.sh"
LABEL com.centurylinklabs.watchtower.lifecycle.pre-update="scripts/watchtower-hooks/pre-update.sh"
LABEL com.centurylinklabs.watchtower.lifecycle.post-update="scripts/watchtower-hooks/post-update.sh"
LABEL com.centurylinklabs.watchtower.lifecycle.post-check="scripts/watchtower-hooks/post-check.sh"


# pull latest Alpine security patches
RUN apk update && apk upgrade --no-cache

# handle node-gyp
RUN apk add --no-cache --virtual .gyp python3 make g++ \
    && apk add --no-cache \
        jq \
        procps \
        iproute2 \
        curl \
        bind-tools \
        netcat-openbsd \
        openssl \
        lsof \
        strace \
        less \
        coreutils \
        tzdata
RUN npm install --global corepack@0.37.0 pm2 && corepack enable

WORKDIR /

COPY scripts/removeWorkspaceDependencies.sh scripts/removeWorkspaceDependencies.sh
RUN chmod +x ./scripts/removeWorkspaceDependencies.sh




WORKDIR /app
COPY packages/worker/package.json .
COPY yarn.lock .yarnrc.yml ./
COPY package.json /tmp/budibase-package.json

RUN jq --slurpfile root /tmp/budibase-package.json \
    '.packageManager = $root[0].packageManager | .resolutions = $root[0].resolutions' \
    package.json > temp.json && mv temp.json package.json \
    && ../scripts/removeWorkspaceDependencies.sh package.json

ARG TARGETPLATFORM
RUN --mount=type=cache,id=budibase-yarn4-${TARGETPLATFORM},target=/var/cache/yarn,sharing=locked \
    YARN_GLOBAL_FOLDER=/var/cache/yarn yarn workspaces focus --all --production
# Remove unneeded data from file system to reduce image size
RUN apk del .gyp

COPY packages/worker/dist/ dist/
COPY packages/worker/docker_run.sh .
COPY packages/server/pm2.config.js .

EXPOSE 4001

# have to add node environment production after install
# due to this causing yarn to stop installing dev dependencies
# which are actually needed to get this environment up and running
ENV NODE_ENV=production
# this is required for isolated-vm to work on Node 20+
ENV NODE_OPTIONS="--no-node-snapshot"
ENV CLUSTER_MODE=${CLUSTER_MODE}
ENV SERVICE=worker-service
ENV POSTHOG_TOKEN=phc_bIjZL7oh2GEUd2vqvTBH8WvrX0fWTFQMs6H5KQxiUxU
ENV ACCOUNT_PORTAL_URL=https://account.budibase.app

ARG BUDIBASE_VERSION
ARG GIT_COMMIT_SHA
# Ensuring the version argument is sent
RUN test -n "$BUDIBASE_VERSION"
RUN jq --arg v "$BUDIBASE_VERSION" '.version = $v' package.json > tmp.json && mv tmp.json package.json
ENV BUDIBASE_VERSION=$BUDIBASE_VERSION
ENV DD_GIT_REPOSITORY_URL=https://github.com/budibase/budibase
ENV DD_GIT_COMMIT_SHA=$GIT_COMMIT_SHA
ENV DD_VERSION=$BUDIBASE_VERSION

CMD ["./docker_run.sh"]
