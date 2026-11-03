#!/usr/bin/env bash
#
# Build and validate the ChatGPT submission archive.
#
#   npm run package:submission        (from the repository root)
#
# Output: dist/masterai-now-chatgpt-submission.zip
# The plugin/ directory is the exact payload: plugin.json, mcp.json, skills/ and
# assets/ sit at the archive root, with no wrapper directory and no dotfiles.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_DIR="$(cd "${PACKAGE_DIR}/.." && pwd)"
PLUGIN_DIR="${PACKAGE_DIR}/plugin"
OUT_DIR="${REPO_DIR}/dist"
ARCHIVE="${OUT_DIR}/masterai-now-chatgpt-submission.zip"
CHECK_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "${CHECK_DIR}"
}
trap cleanup EXIT

if [[ ! -f "${PLUGIN_DIR}/plugin.json" || ! -f "${PLUGIN_DIR}/mcp.json" ]]; then
  echo "error: plugin/plugin.json or plugin/mcp.json is missing" >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"
rm -f "${ARCHIVE}"

# -X: no extra file attributes; dotfiles and Finder metadata are excluded.
(cd "${PLUGIN_DIR}" && zip -r -X "${ARCHIVE}" . -x '.*' -x '*/.*' -x '*.DS_Store')

echo
echo "archive: ${ARCHIVE}"
unzip -l "${ARCHIVE}"

echo
unzip -q "${ARCHIVE}" -d "${CHECK_DIR}"
node "${SCRIPT_DIR}/validate_package.mjs" "${CHECK_DIR}"
