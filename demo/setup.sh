#!/usr/bin/env bash
# Builds the three throwaway git repos in demo/apps/ used by the demo projects in
# .vscode/branchdeck.json at the project root. Re-run it any time to reset the repos to their
# starting state. Then, from the project root, start VS Code with the extension loaded:
#   code --extensionDevelopmentPath="$PWD" "$PWD"
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPS_DIR="$DEMO_DIR/apps"

# Fixed identity so the demo never uses your own git config.
export GIT_AUTHOR_NAME="Demo" GIT_AUTHOR_EMAIL="demo@example.com"
export GIT_COMMITTER_NAME="Demo" GIT_COMMITTER_EMAIL="demo@example.com"

g() { git -C "$1" "${@:2}" >/dev/null; }

# Create a repo with a main branch and the given extra branches.
make_repo() {
  local name="$1" file="$2"
  shift 2
  local repo="$APPS_DIR/$name"
  mkdir -p "$repo"
  g "$repo" init -q -b main
  printf '# %s\n\nPart of the BranchDeck demo.\n' "$name" >"$repo/README.md"
  printf 'branch = "main"\n' >"$repo/$file"
  g "$repo" add .
  g "$repo" commit -q -m "Initial commit"
  for branch in "$@"; do
    g "$repo" checkout -q -b "$branch" main
    printf 'branch = "%s"\n' "$branch" >"$repo/$file"
    g "$repo" commit -q -am "Configure $branch"
  done
}

rm -rf "$APPS_DIR"
mkdir -p "$APPS_DIR"

make_repo frontend config.toml \
  develop uat production release-2.0 frontend-client-b
make_repo backend settings.toml \
  develop uat production release-2.0 backend-client-b
make_repo shared version.toml \
  develop client-a-uat client-a client-b

# Start on "Client A UAT" so the status bar shows a project name.
g "$APPS_DIR/frontend" checkout -q uat
g "$APPS_DIR/backend" checkout -q uat
g "$APPS_DIR/shared" checkout -q client-a-uat

echo "Demo ready in $DEMO_DIR (starting project: Client A UAT)."
