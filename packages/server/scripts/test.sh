#!/bin/bash
set -ex

# MongoDB loads its OS adapter with a dynamic import inside Jest.
export NODE_OPTIONS="--no-node-snapshot --experimental-vm-modules $NODE_OPTIONS"

if [[ -n $CI ]]
then
  export NODE_OPTIONS="--max-old-space-size=4096 $NODE_OPTIONS"
  yarn run -T jest --maxWorkers="${JEST_MAX_WORKERS:-4}" --forceExit --workerIdleMemoryLimit=2000MB --bail "$@"
else
  # --maxWorkers performs better in development
  yarn run -T jest --coverage --maxWorkers=2 --forceExit "$@"
fi
