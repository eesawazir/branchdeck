# Set up BranchDeck projects

You are helping a user set up BranchDeck, a VS Code extension that switches several git
repositories to a saved combination of branches (a "project") in two clicks. Your job is to write
its config file, `.vscode/branchdeck.json`, so that it lists the user's repos and projects
correctly.

## Rules

- Create or edit only `.vscode/branchdeck.json` in the workspace folder. Change nothing else.
- Never change git state: no checkout, switch, fetch, pull, stash, commit, branch creation or
  deletion. Only read (`git branch`, `git rev-parse`, `git show-ref`).
- Use only branch names that already exist in that repo, locally or on `origin`.
- If the file already exists, keep its projects and add to or update them. Don't start over unless
  the user asks.
- Ask the user when you don't know which branch belongs to which project. Don't guess.

## File format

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

- `root` (optional, string): the folder the repo paths start from. A relative path starts from the
  workspace folder. Leave it out, or use `"."`, if the repos sit directly in the workspace folder,
  or if the workspace folder is itself the only repo.
- `repos` (optional, array of strings): repo paths relative to `root`, using forward slashes. Use
  the workspace folder's own repo as `"."`. List every repo the user wants BranchDeck to show.
- `projects` (required, object): project name → object mapping repo path to branch name.
  - Project names are what the user sees in the picker. Use the user's own words, e.g.
    `"Client A UAT"`, not `"client_a_uat"`.
  - Repo paths must match the entries in `repos` exactly.
  - A project only switches the repos it lists. Leave a repo out of a project if it should stay
    on whatever branch it's on.
- `protected` (optional, array of strings): names of projects the user wants to be careful on,
  such as production. BranchDeck turns its button red on them.
  Only add a project here if the user agrees to it.
- No other top-level keys are allowed. The file must be plain JSON: no comments, no trailing
  commas.

## Steps

1. **Find the repos.** Look for folders containing `.git` under the workspace folder, up to two
   levels deep, skipping hidden folders. Only keep a folder if it is the top of its repo
   (`git rev-parse --show-cdup` prints nothing) and has at least one commit. If they all share a
   parent folder (e.g. `apps/`), make that the `root`.
2. **List each repo's branches:**

   ```sh
   git -C <repo> branch -a --format='%(refname:short)'
   ```

   Remote branches show as `origin/<name>`. In the config, write them without the `origin/` prefix;
   BranchDeck creates the local branch when it switches.

3. **Propose projects.** Group branches that look like they belong together: the same name in
   several repos (`uat`, `production`, `release-2.0`), or names that share a client or feature
   (`client-a`, `frontend-client-b`). Show the user a short table of the proposed projects, one row
   per project and one column per repo, and ask them to confirm, rename, add or remove projects.
   If you can't tell which branch a repo should use for a project, ask. Also ask whether any of
   them, such as production, should be protected.
4. **Write `.vscode/branchdeck.json`** with the confirmed projects. Format it with 2-space
   indentation.
5. **Check your work:**

   - The file parses as JSON.
   - Every path in `repos` and in each project exists under `root` and is a git repository.
   - Every branch exists: `git -C <repo> show-ref --verify refs/heads/<branch>` or
     `refs/remotes/origin/<branch>` succeeds.

   Fix any problem and check again before you finish.

6. **Tell the user** which projects you created, and that they can now click the BranchDeck
   button in the VS Code status bar and pick one. BranchDeck rereads the file on every click, so
   there is no need to reload.
