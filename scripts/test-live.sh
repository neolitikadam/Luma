#!/bin/zsh
# End-to-end check of the live player, performance panel and loading stages, in test mode (no Keychain, no real data).
# Start scripts/testserver.mjs first. usage: scripts/test-live.sh [path/to/Luma.app]
here=${0:A:h}
app=${1:-$here/../build/Luma.app}
dir=$(mktemp -d -t luma-live) || exit 1
cp "$here/test-live.js" "$dir/test.js"
open -n -W --stderr "$dir/log" "$app" --args --data-dir "$dir"
grep -E '^LUMA test' "$dir/log" | sed 's/^LUMA test //'
echo "log: $dir/log"
