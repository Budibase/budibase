#!/bin/bash
set -e

version="$1"
echo "Setting version $version"
npm version --workspaces --workspaces-update=false --no-git-tag-version --package-lock=false "$version"
echo "Updating dependencies"
node scripts/syncLocalDependencies.js "$version"
echo "Syncing yarn workspace"
yarn install
