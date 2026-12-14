#!/bin/sh

if [ -z "$CLUSTER_MODE" ]; then
  exec npm run --silent run:docker
else
  exec npm run --silent run:docker:cluster
fi
