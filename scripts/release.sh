#!/bin/sh
# Publishes a GitHub release for the version in plugin.json, unless that version already has one. The notes always have the
# same form: the subjects of the feat and fix commits since the last release. GitHub Actions runs it after the checks pass.
set -eu
version=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' .claude-plugin/plugin.json)
# The form that Claude Code looks for: https://code.claude.com/docs/en/plugins/dependencies#create-a-release-tag
tag=gyu-kit--v$version
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "$version is already released."
  exit 0
fi
last=$(git describe --tags --abbrev=0 --match 'gyu-kit--v*' 2>/dev/null || true)

# section <heading> <commit type>
section() {
  items=$(git log --reverse --format=%s "$last..HEAD" | sed -nE "s/^$2(\([^)]*\))?!: /- **Breaking:** /p; s/^$2(\([^)]*\))?: /- /p")
  [ -z "$items" ] || printf '## %s\n\n%s\n\n' "$1" "$items"
}

if [ -z "$last" ]; then
  notes='First release.'
else
  notes=$(section New feat; section Fixed fix)
  notes="${notes:-Maintenance only, nothing changes for you.}

Update with \`claude plugin update gyu-kit@catsmiaow\`, then run \`/reload-plugins\` in open sessions.

**All changes:** https://github.com/$GITHUB_REPOSITORY/compare/$last...$tag"
fi
printf '%s\n' "$notes" | gh release create "$tag" --target "$GITHUB_SHA" --title "gyu-kit $version" --notes-file -
