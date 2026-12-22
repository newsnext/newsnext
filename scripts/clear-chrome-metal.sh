#!/bin/bash
# Restart Chrome with a cold Metal cache on macOS. --check is read-only.
set -eu

if (( $# == 0 )); then
  set -- --metal
fi
if (( $# != 1 )) || [[ "$1" != --metal && "$1" != --fresh && "$1" != --check ]]; then
  printf 'Usage: %s [--metal | --fresh | --check]\n' "${0##*/}" >&2
  exit 2
fi

app="/Applications/Google Chrome.app"
if [[ "$OSTYPE" != darwin* || ! -x "$app/Contents/MacOS/Google Chrome" ]]; then
  echo "This script requires Google Chrome on macOS." >&2
  exit 1
fi
if [[ "$1" == --fresh && ( ! -d "${TMPDIR:-}" || ! -O "${TMPDIR:-}" ) ]]; then
  echo "Invalid temporary directory." >&2
  exit 1
fi

root=$(getconf DARWIN_USER_CACHE_DIR)
root=${root%/}
if [[ "$root" != /* || -L "$root" || ! -d "$root" || ! -O "$root" ]]; then
  echo "Invalid user cache directory." >&2
  exit 1
fi

chrome_running() {
  local result=0
  pgrep -u "$UID" -f '^(/.+/)?Google Chrome[.]app/Contents/|^Google Chrome( Helper)?$' >/dev/null || result=$?
  # Only status 1 means that no processes matched.
  (( result <= 1 )) || exit "$result"
  return "$result"
}

find_metal_caches() {
  local id base cache
  caches=()
  for id in com.google.Chrome com.google.Chrome.helper; do
    base="$root/$id"
    cache="$base/com.apple.metal"
    if [[ -L "$base" || -L "$cache" ||
          ( -e "$cache" && ( ! -d "$cache" || ! -O "$cache" || ! -O "$base" || ! -w "$base" ) ) ]]; then
      printf 'Refusing to clear unsafe path: %s\n' "$cache" >&2
      exit 1
    fi
    if [[ -d "$cache" ]]; then
      caches+=("$cache")
    fi
  done
}

find_metal_caches
if [[ "$1" != --check ]] && chrome_running; then
  echo "Quitting Google Chrome..."
  osascript <<'APPLESCRIPT'
if application id "com.google.Chrome" is running then
  ignoring application responses
    tell application id "com.google.Chrome" to quit
  end ignoring
end if
APPLESCRIPT
  deadline=$((SECONDS + 15))
  while chrome_running; do
    if (( SECONDS >= deadline )); then
      echo "Chrome is still running. Cache left untouched." >&2
      exit 1
    fi
    sleep 0.2
  done
  # Chrome may write caches while quitting. Recheck both paths before deletion.
  find_metal_caches
fi

# Bash 3.2 treats an empty array as unset under set -u.
if (( ${#caches[@]} == 0 )); then
  echo "No Chrome Metal caches found."
elif [[ "$1" == --check ]]; then
  printf 'Found %s\n' "${caches[@]}"
else
  for cache in "${caches[@]}"; do
    rm -rf -- "$cache"
    printf 'Cleared %s\n' "$cache"
  done
fi

if [[ "$1" == --fresh ]]; then
  profile=$(mktemp -d "${TMPDIR%/}/chrome-profile.XXXXXXXX")
  printf 'Temporary profile: %s\n' "$profile"
  open -n -a "$app" --args "--user-data-dir=$profile" --no-first-run --no-default-browser-check http://localhost:2333/
elif [[ "$1" == --metal ]]; then
  open -a "$app"
fi
