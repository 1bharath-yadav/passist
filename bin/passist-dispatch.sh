#!/usr/bin/env bash
set -euo pipefail

TEXT="$*"
if [[ -z "$TEXT" ]]; then TEXT="$(cat)"; fi
if [[ -z "$(printf '%s' "$TEXT" | tr -d '[:space:]')" ]]; then
  printf 'No transcript received.\n' >&2
  exit 2
fi

command -v omarchy-shell >/dev/null 2>&1 || {
  printf 'omarchy-shell not found; start the Omarchy shell first.\n' >&2
  exit 127
}

exec omarchy-shell passist ask "$TEXT"
