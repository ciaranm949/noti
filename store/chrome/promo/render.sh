#!/bin/sh
# Renders the small promo tile (440x280) from tile.html with headless Chrome.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$chrome" --headless=new --disable-gpu --hide-scrollbars --window-size=440,280 \
    --screenshot="$here/../promo-small.png" "file://$here/tile.html" 2> /dev/null
echo "Wrote $here/../promo-small.png"
