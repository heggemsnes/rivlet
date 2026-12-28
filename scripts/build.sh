#!/bin/sh
# Builds everything that is not in git, and checks that the wasm modules import nothing.
#   packages/rivlet/dist/      the npm package, with rivlet-player.wasm
#   build/rivlet-editor.wasm   the whole engine, with SVG import and JSON export, for Rivlet Studio
#   packages/rivlet-cli/dist/  the command line and MCP server, with rivlet-render.wasm: the editor's
#                              module and a rasterizer
# Usage: scripts/build.sh
set -eu
cd "$(dirname "$0")/.."
root=$PWD
export PATH="$HOME/.blood/bin:/opt/homebrew/opt/lld/bin:/opt/homebrew/opt/llvm/bin:$PATH"

wasm() { blood build rivlet_wasm.rivlet_abi -o "$1" --emit cdylib --target wasm32-unknown-unknown --opt z --lto full; }

# Blood has no build flag for leaving out a file, so the smaller modules are built from copies
# without some. Usage: without <name of the copy> <file.wasm> <file in wasm/ to leave out>...
without() {
  copy=target/$1 out=$root/$2
  shift 2
  mkdir -p "$copy/engine" "$copy/render" "$copy/wasm"
  cp workspace.blood "$copy/"
  for folder in engine render wasm; do rsync -a --delete --include='*.blood' --exclude='*' "$folder/" "$copy/$folder/"; done
  for file in "$@"; do rm "$copy/wasm/$file"; done
  (cd "$copy" && wasm "$out")
}

# One at a time: two Blood builds at once abort each other.
mkdir -p build packages/rivlet/dist packages/rivlet-cli/dist
wasm packages/rivlet-cli/dist/rivlet-render.wasm
without editor build/rivlet-editor.wasm render.blood
without slim packages/rivlet/dist/rivlet-player.wasm render.blood editor.blood

[ -d node_modules/rivlet-cli ] || bun install
bun scripts/build-package.mjs
bun scripts/build-cli.mjs
bun scripts/sizes.mjs
