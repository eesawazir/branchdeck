# BranchDeck

**Multi-Repo Branch Switcher.** Put every repo in your workspace on the right branch in two clicks.

Monday: the client wants a fix on UAT. That's `frontend` on `uat`, `backend` on `uat`, and
`shared` on `client-a-uat`. Tuesday it's production, and all three change again. Somewhere around
the fourth `git checkout` you forget one, and spend twenty minutes wondering why nothing works.

BranchDeck remembers the combinations for you. Save each one as a project, click the button in the
status bar, and pick where you're going. Every repo moves, and none of them move until all of them
are safe to.

![Demo](images/demo.gif)

## Two clicks

1. Click the BranchDeck button in the status bar: <img src="images/button.png" alt="BranchDeck status bar button" height="24" align="absmiddle">
2. Pick a project.

The button shows the project your repos are currently on, or `mixed` if they don't match any
project. Hover over it to see each repo's branch and any uncommitted changes.

You can also run these from the Command Palette (<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd>):

| Command                                      | What it does                                        |
| -------------------------------------------- | --------------------------------------------------- |
| BranchDeck: Switch Project                   | Same as clicking the button                         |
| BranchDeck: Save Current Branches as Project | Saves the branch each repo is on now, under a name  |
| BranchDeck: Edit Projects File               | Opens the config, or creates one if there isn't one |
| BranchDeck: Refresh Status                   | Reads the repos again and updates the button        |

## Config file

Projects live in a JSON file. BranchDeck uses the first one it finds:

1. The path in the `branchdeck.configPath` setting (`~` is allowed).
2. `.vscode/branchdeck.json` in an open workspace folder.
3. `~/.config/branchdeck/projects.json`.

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
  }
}
```

- `projects` maps each project name to the branch each repo should be on. A project only touches
  the repos it lists, so "Release 2" above leaves `shared` alone.
- `root` (optional) is the folder the repo paths start from. A relative `root` starts from the
  workspace folder. For a file set with `configPath` it starts from the file's own folder, and for
  the global file it starts from `~`.
- `repos` (optional) lists the repos to show in the tooltip and to save with "Save Current Branches
  as Project". Leave it out and BranchDeck finds the git repos under `root` itself, up to two levels
  deep.

BranchDeck reads the file again on every click, so your edits take effect straight away.

## How it keeps your repos safe

Before switching anything, BranchDeck checks every repo in the project. Each one must be a git
repository with no merge, rebase, cherry-pick or revert in progress, and its target branch must
exist. If the branch is only on `origin`, BranchDeck creates a local branch that tracks it, after
one `git fetch` if needed. If any check fails, nothing is switched and you see every problem at
once.

If a repo has uncommitted changes to tracked files, you can cancel or choose **Stash & Switch**.
You then type a stash message (<kbd>Esc</kbd> cancels the whole switch), and each repo with changes gets a
stash named `branchdeck: <old branch> | <your message>`. Untracked files are left where they are.

The repos are then switched one at a time. If one fails, the switch stops and offers **Roll Back**,
which puts the repos already switched back on their previous branches. BranchDeck never deletes a
stash on its own.

When you later switch back to a branch you stashed changes on, BranchDeck offers **Restore Stashed
Changes**, which runs `git stash pop` for you.

Every git command that changes something is logged in the "BranchDeck" output channel.

## Install

BranchDeck has no build step and no dependencies, so the downloaded source runs as it is.

### From the ZIP

1. On the GitHub page, click **Code**, then **Download ZIP**, and extract it. You get a folder
   called `branchdeck-main`.
2. Move that folder into your VS Code extensions folder:
   - Windows: `%USERPROFILE%\.vscode\extensions`
   - macOS and Linux: `~/.vscode/extensions`
3. Restart VS Code. The `BranchDeck` button appears in the status bar.

To uninstall, delete the folder and restart VS Code.

### As a .vsix package

If you have Node.js 20 or later, you can build a package and install it like any other extension.
In the extracted folder, run:

```sh
npx @vscode/vsce@2 package
code --install-extension branchdeck-0.1.0.vsix
```

You can also install the `.vsix` from inside VS Code: open the Command Palette with
<kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> and run **Extensions: Install from VSIX...**.

## What it doesn't do

BranchDeck switches branches and stops there. It won't pull, push, build, migrate or restart your
server. It gets you to the right branches; the rest is up to you.
