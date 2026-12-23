#!/bin/sh
# Copy exactly the files listed in app-files.json into a folder and stamp the service worker.
# usage: build-site.sh <folder> <version>
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
site=$(cd "$1" && pwd)
cd "$root"
node -p '[...JSON.parse(fs.readFileSync("app-files.json")), "app-files.json", "sw.js"].join("\n")' > "$site/.list"
while read -r file; do
  mkdir -p "$site/$(dirname "$file")"
  cp "$file" "$site/$file"
done < "$site/.list"
rm "$site/.list"
sed "s/VERSION = 'dev'/VERSION = '$2'/" sw.js > "$site/sw.js"
grep -q "VERSION = '$2'" "$site/sw.js"
