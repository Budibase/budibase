#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
export PYTHONDONTWRITEBYTECODE=1

if (( $# > 0 )); then
  if [[ $# == 1 && ( $1 == --plan || $1 == --help || $1 == -h ) ]]; then
    exec python3 scripts/performance/run.py "$1"
  fi
  echo "Usage: yarn test:performance [--plan]" >&2
  exit 2
fi

echo "Preparing the local performance benchmark…"
if ! release=$(git describe --tags --match 'v[0-9]*' --abbrev=0 2>/dev/null); then
  echo "The benchmark image needs a release tag matching v[0-9]* reachable from HEAD. Check that the release tags and commit history have been fetched." >&2
  exit 1
fi
revision=$(git rev-parse --short=8 HEAD)
python3 scripts/performance/run.py --plan >/dev/null
docker info >/dev/null

benchmark_env=$(mktemp -d)
trap 'rm -rf "$benchmark_env"' EXIT
python3 -m venv "$benchmark_env"
"$benchmark_env/bin/python" -m pip install -r scripts/performance/requirements.txt
"$benchmark_env/bin/python" -m playwright install chromium

echo "Building the Budibase benchmark image…"
BUDIBASE_IMAGE_TAG=budibase:performance \
  BUDIBASE_IMAGE_VERSION="${release#v}+perf.${revision}" \
  yarn build:docker:single

"$benchmark_env/bin/python" scripts/performance/run.py --progress
