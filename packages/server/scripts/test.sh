#!/bin/bash
set -ex

# MongoDB loads its OS adapter with a dynamic import inside Jest.
export NODE_OPTIONS="--no-node-snapshot --experimental-vm-modules $NODE_OPTIONS"

if [[ -n $CI ]]
then
  export NODE_OPTIONS="--max-old-space-size=4096 $NODE_OPTIONS"
  worker_idle_memory_limit=2000MB
  if [[ "$DATASOURCE" == "none" ]]; then
    worker_idle_memory_limit=1000MB
  fi
  jest --maxWorkers="${JEST_MAX_WORKERS:-4}" --workerIdleMemoryLimit="$worker_idle_memory_limit" --bail "$@"
else
  # Pass --coverage when you need a coverage report.
  jest --maxWorkers=2 "$@"
fi
