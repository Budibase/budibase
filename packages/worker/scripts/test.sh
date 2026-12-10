#!/bin/bash
set -e

if [[ -n $CI ]]
then
  # Running in ci, where resources are limited
  echo "jest --maxWorkers=2 --forceExit --bail $@"
  yarn run -T jest --maxWorkers=2 --forceExit --bail "$@"
else
  # --maxWorkers performs better in development
  echo "jest --coverage --detectOpenHandles $@"
  yarn run -T jest --coverage --detectOpenHandles "$@"
fi
