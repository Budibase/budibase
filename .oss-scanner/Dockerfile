# syntax=docker/dockerfile:1

FROM node:26.15.0-bookworm

ENV CI=true \
    HUSKY=0 \
    NX_NO_CLOUD=true \
    NX_DAEMON=false \
    NX_TUI=false

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        ca-certificates \
        curl \
        git \
        procps \
        python3 \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global yarn@1.22.22

COPY . /src
WORKDIR /src

RUN yarn --frozen-lockfile
RUN yarn build

CMD ["bash"]
