#!/bin/sh

if [ -z "$CLUSTER_MODE" ]; then
  exec npm run run:docker
else
  exec npm run run:docker:cluster
fi
