#!/bin/bash
set -eu
cd "$(dirname "$0")"
./build.sh
app="$HOME/Applications/Lance Remote.app"
mkdir -p "$HOME/Applications"
if [[ -e "$app" ]] && [[ "$(defaults read "$app/Contents/Info" CFBundleIdentifier)" != com.dawunjung.tailremote ]]; then
    echo "Another app occupies $app." >&2
    exit 1
fi
rsync -a --delete ".build/Lance Remote.app/" "$app/"
codesign --verify --deep --strict "$app"

cli_target="$app/Contents/MacOS/LanceRemote"
if [[ -d /opt/homebrew/bin && -w /opt/homebrew/bin ]]; then
    ln -sf "$cli_target" /opt/homebrew/bin/lance-remote
    printf 'Installed %s (CLI: /opt/homebrew/bin/lance-remote)\n' "$app"
else
    mkdir -p "$HOME/.local/bin"
    ln -sf "$cli_target" "$HOME/.local/bin/lance-remote"
    printf 'Installed %s (CLI: %s/.local/bin/lance-remote)\n' "$app" "$HOME"
fi
