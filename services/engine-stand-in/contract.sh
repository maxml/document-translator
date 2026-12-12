#!/usr/bin/env bash
set -euo pipefail

# Builds the stand-in container and runs the adapter contract test of the engine package against it.
# Needs Docker and `pnpm install`. Every path is derived from this script's location.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$DIR/../.." && pwd -P)"
cd "$ROOT"
exec node_modules/.bin/jest --config services/engine-stand-in/contract/jest.config.cjs
