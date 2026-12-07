#!/bin/bash
set -e

cd "$(dirname "$0")/.."
yarn build:apps

docker build \
  -f hosting/single/Dockerfile \
  -t "${BUDIBASE_IMAGE_TAG:-budibase:latest}" \
  --build-arg "BUDIBASE_VERSION=${BUDIBASE_IMAGE_VERSION:-0.0.0+local}" \
  --build-arg TARGETBUILD=single \
  .
