# BranchDeck

[![Tests](https://img.shields.io/github/actions/workflow/status/eesawazir/branchdeck/test.yml?branch=main&label=Tests)](https://github.com/eesawazir/branchdeck/actions/workflows/test.yml)
[![Version](https://img.shields.io/github/v/release/eesawazir/branchdeck?label=Version)](https://github.com/eesawazir/branchdeck/releases/latest)
[![Install from the VS Marketplace](https://img.shields.io/badge/VS%20Marketplace-Install-007ACC)](https://marketplace.visualstudio.com/items?itemName=eesawazir.branchdeck)
[![Install from Open VSX](https://img.shields.io/badge/Open%20VSX-Install-A60EE5)](https://open-vsx.org/extension/eesawazir/branchdeck)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/eesawazir/branchdeck?label=Open%20VSX%20downloads)](https://open-vsx.org/extension/eesawazir/branchdeck)
[![License: MIT](https://img.shields.io/github/license/eesawazir/branchdeck?label=License)](LICENSE)

**Multi-Repo Branch Switcher.** Put every repo in your workspace on the right branch in two clicks.

Monday: the client wants a fix on UAT. That's `frontend` on `uat`, `backend` on `uat`, and
`shared` on `client-a-uat`. Tuesday it's production, and all three change again. Somewhere around
the fourth `git checkout` you forget one, and spend twenty minutes wondering why nothing works.

BranchDeck remembers the combinations for you. Save each one as a project, click the button in the
status bar, and pick where you're going. Every repo moves, and none of them move until all of them
are safe to.

![Demo](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/demo.gif)

## Two clicks

1. Click the BranchDeck button in the status bar: <img src="https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/button.png" alt="BranchDeck status bar button" height="24" align="absmiddle">
2. Pick a project.

![The BranchDeck menu, listing each project with the branch every repo will move to](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/menu.png)

Each project in the menu shows where every repo will go and how many repos actually have to move.
The project you're on is ticked, protected projects show a lock, and **Pull** appears when your
repos are behind origin.

The button shows the project your repos are currently on, or `mixed` if they don't match any
project. Hover over it to see each repo's branch and any uncommitted changes.

![The button's tooltip, showing each repo's branch and the commits waiting to be pulled](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/tooltip.png)

You can also run these from the Command Palette (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd>):

| Command                                      | What it does                                        |
| -------------------------------------------- | --------------------------------------------------- |
| BranchDeck: Switch Project                   | Same as clicking the button                         |
| BranchDeck: Save Current Branches as Project | Saves the branch each repo is on now, under a name  |
| BranchDeck: Rename Project                   | Renames a project                                   |
| BranchDeck: Delete Project                   | Removes a project; no repos or branches change      |
| BranchDeck: Protect or Unprotect Project     | Turns the button red on a project, or back          |
| BranchDeck: Edit Projects File               | Opens the config, or creates one if there isn't one |
| BranchDeck: Copy AI Setup Prompt             | Copies a prompt that lets your AI write the config  |
| BranchDeck: Refresh Status                   | Reads the repos again and updates the button        |

## Manage projects

Hover over a project in the BranchDeck menu to see its buttons:

- **Rename** gives the project a new name. It keeps its place in the menu.
- **Protect** marks a project you need to be careful on, such as production. When your repos are
  on a protected project, the button turns red and shows a lock. Press the button again to
  unprotect it.
- **Delete** removes the project from `branchdeck.json`, after asking. Your repos and branches
  aren't touched.

The same actions are in the Command Palette.

## Set up with AI

Writing out every project by hand is tedious. Let your AI assistant do it instead:

1. Run **BranchDeck: Copy AI Setup Prompt**, or pick **Set up projects with AI...** from the
   BranchDeck menu.
2. Paste the prompt into an AI assistant that can work in your workspace, such as Claude Code,
   Copilot Chat or Cursor.

The prompt contains the instructions in [AI_SETUP.md](AI_SETUP.md), plus the repos BranchDeck found
and every branch in each one. The assistant suggests projects from matching branch names, asks you to
confirm them, writes `.vscode/branchdeck.json`, and checks that every repo and branch exists. It
doesn't check out or change anything in your repos.

Your assistant can also read [AI_SETUP.md](AI_SETUP.md) directly from this repository. VS Code
underlines mistakes in `branchdeck.json`, whoever wrote it.

## Config file

Projects live in `.vscode/branchdeck.json` in your workspace folder. In a multi-root workspace,
BranchDeck uses the first folder that has one.

If there isn't one yet, **Edit Projects File** creates it for you, with the repos it finds saved as a
project called "Current".

```json
{
  "root": "apps",
  "repos": ["frontend", "backend", "shared"],
  "projects": {
    "Client A": { "frontend": "client-a", "backend": "production", "shared": "main" },
    "Client B": {
      "frontend": "frontend-client-b",
      "backend": "backend-client-b",
      "shared": "client-b"
    },
    "Release 2": { "frontend": "release-2", "backend": "release-2" }
  },
  "protected": ["Client A"]
}
```

- `projects` maps each project name to the branch each repo should be on. A project only touches
  the repos it lists, so "Release 2" above leaves `shared` alone.
- `root` (optional) is the folder the repo paths start from. A relative `root` starts from the
  workspace folder; `~` is allowed.
- `repos` (optional) lists the repos to show in the tooltip and to save with "Save Current Branches
  as Project". Leave it out and BranchDeck finds the git repos under `root` itself, up to two levels
  deep.
- `protected` (optional) lists the projects to be careful on, such as production. The button turns
  red on them.

BranchDeck reads the file again on every click, so your edits take effect straight away. VS Code
checks the file as you type and explains anything BranchDeck can't use:

![A mistake in branchdeck.json underlined, with VS Code explaining what it expected](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/config-error.png)

## How it keeps your repos safe

Before switching anything, BranchDeck checks every repo in the project. Each one must be a git
repository with no merge, rebase, cherry-pick or revert in progress, and its target branch must
exist. If the branch is only on `origin`, BranchDeck creates a local branch that tracks it, after
one `git fetch` if needed. If any check fails, nothing is switched and you see every problem at
once.

The repos are then switched one at a time. If one fails, the switch stops and offers **Roll Back**,
which puts the repos already switched back on their previous branches.

Every git command that changes something is logged in the "BranchDeck" output channel.

### Uncommitted changes

If a repo has uncommitted changes to tracked files, you can cancel or choose **Stash & Switch**.

![The Stash & Switch prompt, listing each repo with uncommitted changes](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/stash.png)

You then type a stash message (<kbd>Esc</kbd> cancels the whole switch), and each repo with changes
gets a stash named `branchdeck: <old branch> | <your message>`. Untracked files are left where they
are. BranchDeck never deletes a stash on its own.

When you later switch back to a branch you stashed changes on, BranchDeck offers **Restore Stashed
Changes**, which runs `git stash pop` for you. A repo that has moved to another branch since then
is skipped, so a stash is never restored onto the wrong branch.

![The offer to restore the changes stashed when the branches were last left](https://raw.githubusercontent.com/eesawazir/branchdeck/main/images/restore.png)

### Pulling

After every switch, BranchDeck fetches the upstream of each repo's branch. When repos are behind,
the button shows how many commits there are to pull (`↓3`), the tooltip shows each repo's count,
and the BranchDeck menu has a **Pull** item below the projects, which fast-forwards them. A repo
that also has local commits is marked as diverged and never pulled for you; merge or rebase it
yourself. Nothing is pulled unless you choose **Pull**.

## Install

### From the Marketplace

Open the Extensions view (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd>), search
for **BranchDeck**, and click **Install**.

BranchDeck is published to both the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=eesawazir.branchdeck)
and [Open VSX](https://open-vsx.org/extension/eesawazir/branchdeck), so it shows up in VS Code and
in editors that use Open VSX instead.

### From a .vsix file

1. Download the `.vsix` file from the latest
   [release](https://github.com/eesawazir/branchdeck/releases/latest).
2. In VS Code, open the Command Palette (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> +
   <kbd>P</kbd>) and run **Extensions: Install from VSIX...**, then pick the file.

Either way, the `BranchDeck` button appears in the status bar. Uninstall it from the Extensions view
like any other extension.
