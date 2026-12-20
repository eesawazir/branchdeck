#!/usr/bin/env bash
# Builds the three throwaway git repos in demo/apps/ used by the demo projects in
# .vscode/branchdeck.json at the project root, each with its own "origin" in demo/remotes/.
# Re-run it any time to reset the repos to their starting state. Then, from the project root,
# start VS Code with the extension loaded:
#   code --extensionDevelopmentPath="$PWD" "$PWD"
#
# Waiting on origin, so switching offers a pull:
#   Client A Live  frontend/production is 2 commits behind, backend/production 1 behind
#   Client B       shared/client-b has diverged (1 commit on each side), so it is not pulled
# demo/apps/ also holds two folders that must not be detected as repos: docs/ (an empty .git)
# and scratch/ (a repo with no commits).
set -euo pipefail

DEMO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPS_DIR="$DEMO_DIR/apps"
REMOTES_DIR="$DEMO_DIR/remotes"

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

# Give a repo an origin holding all its branches, as if it had been cloned from a shared server.
add_origin() {
  local repo="$1"
  git init -q --bare -b main "$REMOTES_DIR/$repo.git"
  g "$APPS_DIR/$repo" remote add origin "$REMOTES_DIR/$repo.git"
  g "$APPS_DIR/$repo" push -q -u origin --all
}

# Push commits to origin from a scratch clone, as a teammate would.
teammate_push() {
  local repo="$1" branch="$2" count="$3" tmp
  tmp="$(mktemp -d)"
  git clone -q -b "$branch" "$REMOTES_DIR/$repo.git" "$tmp" 2>/dev/null
  for i in $(seq "$count"); do
    g "$tmp" commit -q --allow-empty -m "Teammate change $i on $branch"
  done
  g "$tmp" push -q origin "$branch"
  rm -rf "$tmp"
}

rm -rf "$APPS_DIR" "$REMOTES_DIR"
mkdir -p "$APPS_DIR" "$REMOTES_DIR"

make_repo frontend config.toml \
  develop uat production release-2.0 frontend-client-b
make_repo backend settings.toml \
  develop uat production release-2.0 backend-client-b
make_repo shared version.toml \
  develop client-a-uat client-a client-b

for repo in frontend backend shared; do add_origin "$repo"; done
teammate_push frontend production 2
teammate_push backend production 1
teammate_push shared client-b 1
g "$APPS_DIR/shared" checkout -q client-b
g "$APPS_DIR/shared" commit -q --allow-empty -m "Local change on client-b"

mkdir -p "$APPS_DIR/docs/.git" "$APPS_DIR/scratch"
g "$APPS_DIR/scratch" init -q

# Start on "Client A UAT" so the status bar shows a project name.
g "$APPS_DIR/frontend" checkout -q uat
g "$APPS_DIR/backend" checkout -q uat
g "$APPS_DIR/shared" checkout -q client-a-uat

echo "Demo ready in $DEMO_DIR (starting project: Client A UAT)."
