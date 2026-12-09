#!/bin/bash
set -ex

# MongoDB loads its OS adapter with a dynamic import inside Jest.
export NODE_OPTIONS="--no-node-snapshot --experimental-vm-modules $NODE_OPTIONS"

if [[ -n $CI ]]
then
  export NODE_OPTIONS="--max-old-space-size=4096 $NODE_OPTIONS"
  jest --maxWorkers="${JEST_MAX_WORKERS:-4}" --forceExit --workerIdleMemoryLimit=2000MB --bail "$@"
else
  # Pass --coverage when you need a coverage report.
  jest --maxWorkers=2 --forceExit "$@"
fi
