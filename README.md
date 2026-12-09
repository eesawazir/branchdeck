# BranchDeck

**Multi-Repo Branch Switcher.** Deal every repo onto the right branch in one click.

A workspace often holds more than one repo that must sit on matching branches for a given variant
of the product. BranchDeck adds a status bar button (bottom right) that shows which project
the repos are on. Click it, pick a project, and every repo listed by that project is switched
safely.

## Usage

1. Click the `$(layers) <project>` item in the status bar.
2. Pick a project. Done.

The status bar shows the matching project, or `mixed` when the repos do not match any project.
Hover it for a table of every repo, its branch, and any uncommitted changes.

Commands (Command Palette, prefix "BranchDeck"):

| Command                          | What it does                                            |
| -------------------------------- | ------------------------------------------------------- |
| Switch Project                   | Same as clicking the status bar item                    |
| Save Current Branches as Project | Saves the current branch of every repo under a name     |
| Edit Projects File               | Opens the config, creating a starter one if none exists |
| Refresh Status                   | Re-reads the repos and updates the status bar           |

## Config file

Looked up in this order (first match wins):

1. The `branchdeck.configPath` setting (absolute path, `~` allowed).
2. `.vscode/branchdeck.json` in an open workspace folder.
3. `~/.config/branchdeck/projects.json`.

```json
{
  "root": "apps",
  "repos": ["frontend", "backend", "shared"],
  "projects": {
    "Client A": { "frontend": "client-a", "backend": "client-a", "shared": "main" },
    "Release 2": { "frontend": "release-2", "backend": "release-2" }
  }
}
```

- `root` (optional): folder the repo paths are relative to. Relative values are resolved from the
  workspace folder (from the config file's folder when `configPath` is set, and from `~` for the
  global file). Defaults to that folder.
- `repos` (optional): repos shown in the tooltip and saved by "Save Current Branches". When
  omitted, git repos under `root` are discovered automatically (two levels deep).
- `projects`: project name to `{ repo path: branch }`. Repos a project leaves out are never touched.

The file is re-read on every click, so edits apply immediately.

## What "safe" means

Before anything changes, every repo in the project is checked:

- the folder exists and is a git repository;
- no merge, rebase, cherry-pick or revert is in progress;
- the target branch exists locally, or on `origin` (a tracking branch is created; one
  `git fetch origin <branch>` is tried if it is not known yet).

If any check fails, nothing is switched and all problems are listed at once.

If a repo has uncommitted changes to tracked files, you can choose **Stash & Switch** or cancel.
Stash & Switch asks for a stash message (Esc cancels the whole switch) and creates a stash named
`branchdeck: <old branch> | <your message>` in each dirty repo. Untracked files are left alone.

Repos are then checked out one at a time. If one fails, the switch stops and offers **Roll Back**,
which returns the already switched repos to their previous branches. Stashes are never dropped
automatically.

After a successful switch, if a repo has a stash from the last time you left the branch you just
switched to, you are offered **Restore Stashed Changes** (`git stash pop`).

Every git command that changes something is logged in the "BranchDeck" output channel.

## Install

No build step and no dependencies.

```sh
ln -s /path/to/branchdeck ~/.vscode/extensions/eesa.branchdeck-0.1.0
```

Then run **Developer: Reload Window**. If the symlinked folder is not picked up, package and install
it instead:

```sh
npx @vscode/vsce@2 package
code --install-extension branchdeck-0.1.0.vsix
```

## Not included

Post-switch tasks (builds, migrations, server restarts) and pushing or pulling branches.
