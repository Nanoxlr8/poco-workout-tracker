#!/bin/sh
# Copy exactly the files listed in app-files.json into a folder, leave out whole-line comments and
# stamp the service worker. The browser tests run on the result.
# usage: build-site.sh <folder> <version>
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
site=$(cd "$1" && pwd)
cd "$root"
node -p '[...JSON.parse(fs.readFileSync("app-files.json")), "app-files.json", "sw.js"].join("\n")' > "$site/.list"
while read -r file; do
  mkdir -p "$site/$(dirname "$file")"
  case "$file" in
    *.js | *.css) awk '
      !block && /^[[:space:]]*\/\// { next }
      /^[[:space:]]*\/\*/ { block = 1 }
      block { if (/\*\//) block = 0; next }
      { print }' "$file" > "$site/$file" ;;
    *) cp "$file" "$site/$file" ;;
  esac
done < "$site/.list"
rm "$site/.list"
sed "s/VERSION = 'dev'/VERSION = '$2'/" "$site/sw.js" > "$site/.sw"
mv "$site/.sw" "$site/sw.js"
grep -q "VERSION = '$2'" "$site/sw.js"
