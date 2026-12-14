#!/bin/bash
set -e

if [[ -n $CI ]]
then
  # Running in ci, where resources are limited
  echo "jest --maxWorkers=2 --forceExit --bail $@"
  yarn jest --maxWorkers=2 --forceExit --bail "$@"
else
  # --maxWorkers performs better in development
  echo "jest --coverage --detectOpenHandles $@"
  yarn jest --coverage --detectOpenHandles "$@"
fi
