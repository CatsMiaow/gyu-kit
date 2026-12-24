#!/bin/sh
# check-version.sh <base commit> <new commit>
# People who installed the plugin only get an update when `version` in plugin.json changes. This fails when a push to main
# changes what they run but keeps the version. READMEs, images and tests do not need a new one.
base=$1
head=$2
manifest=.claude-plugin/plugin.json

# A first push or a rewritten history has nothing to compare with.
git cat-file -e "$base^{commit}" 2>/dev/null || exit 0
changed=$(git diff --name-only "$base" "$head" -- hooks types "$manifest" ':(exclude)*.test.*') || exit 1
[ -n "$changed" ] || exit 0

version() { git show "$1:$manifest" 2>/dev/null | sed -n 's/^  "version": "\([^"]*\)".*/\1/p'; }
old=$(version "$base")
new=$(version "$head")
newest=$(printf '%s\n%s\n' "$old" "$new" | sort -V | tail -n 1)
[ -n "$new" ] && [ "$new" != "$old" ] && [ "$new" = "$newest" ] && exit 0

cat >&2 <<EOF
The plugin changed, but its version did not go up (${old:-none} -> ${new:-none}), so nobody would get the update:
$(printf '%s\n' "$changed" | sed 's/^/  /')
Raise "version" in $manifest, commit, and push again.
EOF
exit 1
