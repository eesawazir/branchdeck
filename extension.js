"use strict";

const vscode = require("vscode");
const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CONFIG_REL_PATH = path.join(".vscode", "branchdeck.json");
const NO_FOLDER_MESSAGE =
  "Open a folder first. BranchDeck keeps its projects in .vscode/branchdeck.json inside it.";
const AI_SETUP_FILE = "AI_SETUP.md";
const AI_PROMPT_MAX_BRANCHES = 200;
const STASH_PREFIX = "branchdeck:";
const GIT_TIMEOUT_MS = 60000;
const DISCOVERY_DEPTH = 2;
const IN_PROGRESS_MARKERS = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
];

let output;
let statusItem;
let refreshTimer;
let switching = false;
let extensionPath;
let headWatchers = [];
let headWatcherKey = "";

/* ------------------------------------------------------------------ */
/* Activation                                                          */
/* ------------------------------------------------------------------ */

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  extensionPath = context.extensionPath;
  output = vscode.window.createOutputChannel("BranchDeck");

  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusItem.command = {
    command: "branchdeck.pick",
    title: "Switch Project",
    arguments: [{ fromStatusBar: true }],
  };
  statusItem.text = "$(layers) BranchDeck";
  statusItem.show();

  const workspaceConfigWatcher = vscode.workspace.createFileSystemWatcher(
    "**/.vscode/branchdeck.json",
  );
  workspaceConfigWatcher.onDidCreate(scheduleRefresh);
  workspaceConfigWatcher.onDidChange(scheduleRefresh);
  workspaceConfigWatcher.onDidDelete(scheduleRefresh);

  context.subscriptions.push(
    output,
    statusItem,
    workspaceConfigWatcher,
    vscode.commands.registerCommand("branchdeck.pick", pickProject),
    vscode.commands.registerCommand("branchdeck.saveCurrent", saveCurrentAsProject),
    vscode.commands.registerCommand("branchdeck.renameProject", () =>
      chooseAndManage("rename", "Rename project"),
    ),
    vscode.commands.registerCommand("branchdeck.deleteProject", () =>
      chooseAndManage("delete", "Delete project"),
    ),
    vscode.commands.registerCommand("branchdeck.protectProject", () =>
      chooseAndManage("protect", "Protect or unprotect project"),
    ),
    vscode.commands.registerCommand("branchdeck.openConfig", openConfig),
    vscode.commands.registerCommand("branchdeck.copyAiPrompt", copyAiPrompt),
    vscode.commands.registerCommand("branchdeck.refresh", refreshStatus),
    vscode.window.onDidChangeWindowState((state) => state.focused && scheduleRefresh()),
    vscode.workspace.onDidChangeWorkspaceFolders(scheduleRefresh),
    { dispose: disposeHeadWatchers },
  );

  refreshStatus();
}

function deactivate() {
  disposeHeadWatchers();
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function log(message) {
  output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
}

function expandHome(filePath) {
  if (filePath === "~") return os.homedir();
  if (filePath.startsWith("~/")) return path.join(os.homedir(), filePath.slice(2));
  return filePath;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Run a git command. Never rejects: the result carries ok/stdout/stderr.
 * Read-only calls are logged only when they fail, to keep the output channel readable.
 */
function git(cwd, args, { logAlways = false, quiet = false } = {}) {
  return new Promise((resolve) => {
    const options = {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    };
    cp.execFile("git", args, options, (error, stdout, stderr) => {
      const result = {
        ok: !error,
        stdout: String(stdout || "").trim(),
        stderr: String(stderr || "").trim() || (error ? error.message : ""),
      };
      if (logAlways || (!result.ok && !quiet)) {
        log(`${path.basename(cwd)}$ git ${args.join(" ")} -> ${result.ok ? "ok" : "FAILED"}`);
        const detail = result.ok ? result.stdout : result.stderr;
        if (detail) log(detail.replace(/^/gm, "    "));
      }
      resolve(result);
    });
  });
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshStatus, 300);
}

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */

/**
 * Find the config file: .vscode/branchdeck.json in the first workspace folder that has one.
 * @returns {{ file: string, baseDir: string } | null}
 */
function locateConfig() {
  for (const folder of vscode.workspace.workspaceFolders || []) {
    const file = path.join(folder.uri.fsPath, CONFIG_REL_PATH);
    if (fs.existsSync(file)) return { file, baseDir: folder.uri.fsPath };
  }
  return null;
}

/** Where a new config is created when none exists yet, or null when no folder is open. */
function defaultConfigLocation() {
  const folder = (vscode.workspace.workspaceFolders || [])[0];
  if (!folder) return null;
  return { file: path.join(folder.uri.fsPath, CONFIG_REL_PATH), baseDir: folder.uri.fsPath };
}

/**
 * Load and validate the config. Returns null when no config exists; throws on invalid JSON.
 */
async function loadConfig() {
  const location = locateConfig();
  if (!location || !fs.existsSync(location.file)) return null;

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(location.file, "utf8"));
  } catch (error) {
    throw new Error(`Cannot parse ${location.file}: ${error.message}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${location.file} must contain a JSON object.`);
  }

  const projects = raw.projects || {};
  if (typeof projects !== "object" || Array.isArray(projects)) {
    throw new Error(`"projects" in ${location.file} must be an object.`);
  }
  for (const [name, branches] of Object.entries(projects)) {
    const valid =
      branches &&
      typeof branches === "object" &&
      !Array.isArray(branches) &&
      Object.values(branches).every((branch) => typeof branch === "string" && branch.trim());
    if (!valid) {
      throw new Error(`Project "${name}" must map repo paths to branch names.`);
    }
  }
  const protectedList = raw.protected === undefined ? [] : raw.protected;
  if (!Array.isArray(protectedList) || !protectedList.every((name) => typeof name === "string")) {
    throw new Error(`"protected" in ${location.file} must be a list of project names.`);
  }

  const root = path.resolve(location.baseDir, expandHome(raw.root || "."));
  const listedRepos = Array.isArray(raw.repos) ? raw.repos.map(String) : await discoverRepos(root);
  const projectRepos = Object.values(projects).flatMap((branches) => Object.keys(branches));
  const repos = [...new Set([...listedRepos, ...projectRepos])];

  return { ...location, raw, root, repos, projects, protectedNames: new Set(protectedList) };
}

function writeConfig(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/** Write cfg back with new projects and protected names, leaving its other keys as they were. */
function writeProjects(cfg, projects, protectedNames) {
  const data = { ...cfg.raw, projects };
  const names = [...protectedNames];
  if (names.length) data.protected = names;
  else delete data.protected;
  writeConfig(cfg.file, data);
}

/**
 * Find git repositories under root, up to DISCOVERY_DEPTH levels deep. A folder with a .git entry
 * only counts if git confirms it is the top of a repo with at least one commit, so an empty or
 * broken .git, or a repo with no branches yet, is left out.
 */
async function discoverRepos(root) {
  const candidates = [];
  const walk = (dir, depth) => {
    if (fs.existsSync(path.join(dir, ".git"))) {
      candidates.push(dir);
      return;
    }
    if (depth >= DISCOVERY_DEPTH) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(root, 0);
  const usable = await Promise.all(candidates.map(isUsableRepo));
  return candidates
    .filter((_, index) => usable[index])
    .map((dir) => path.relative(root, dir) || ".")
    .sort();
}

/** True when dir is the top-level folder of a git repo that has at least one commit. */
async function isUsableRepo(dir) {
  const cdup = await git(dir, ["rev-parse", "--show-cdup"], { quiet: true });
  if (!cdup.ok || cdup.stdout !== "") return false;
  return (await git(dir, ["rev-parse", "--verify", "-q", "HEAD"], { quiet: true })).ok;
}

/* ------------------------------------------------------------------ */
/* Repo state                                                          */
/* ------------------------------------------------------------------ */

/** Current branch (or detached SHA) of a repo. */
async function readHead(repoPath) {
  const symbolic = await git(repoPath, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (symbolic.ok && symbolic.stdout) return { name: symbolic.stdout, detached: false };
  const sha = await git(repoPath, ["rev-parse", "HEAD"]);
  return { name: sha.ok ? sha.stdout : "", detached: true };
}

/**
 * Uncommitted changes to tracked files, plus how far the branch is ahead of and behind its
 * upstream as of the last fetch (upstream is null when the branch has none). Never fetches.
 */
async function readStatus(repoPath) {
  const status = await git(repoPath, [
    "status",
    "--porcelain=v2",
    "--branch",
    "--untracked-files=no",
  ]);
  const result = { dirty: 0, upstream: null, ahead: 0, behind: 0 };
  if (!status.ok || !status.stdout) return result;
  for (const line of status.stdout.split("\n")) {
    if (line.startsWith("# branch.upstream ")) result.upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const [ahead, behind] = line.slice(12).split(" ");
      result.ahead = Math.abs(Number(ahead));
      result.behind = Math.abs(Number(behind));
    } else if (!line.startsWith("#")) result.dirty += 1;
  }
  return result;
}

async function countChanges(repoPath) {
  return (await readStatus(repoPath)).dirty;
}

/** Read branch, dirty count, upstream counts and git dir of one repo. */
async function readRepoState(root, repo) {
  const repoPath = path.resolve(root, repo);
  if (!fs.existsSync(repoPath)) return { repo, repoPath, missing: true };
  const gitDir = await git(repoPath, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDir.ok) return { repo, repoPath, missing: true };
  const [head, status] = await Promise.all([readHead(repoPath), readStatus(repoPath)]);
  return {
    repo,
    repoPath,
    gitDir: gitDir.stdout,
    branch: head.detached ? null : head.name,
    head: head.name,
    detached: head.detached,
    ...status,
  };
}

/** Repos on a branch that is behind its upstream with no local commits of its own. */
function pullableStates(states) {
  return Object.values(states).filter(
    (state) => state.branch && state.upstream && state.behind > 0 && state.ahead === 0,
  );
}

async function readStates(cfg) {
  const states = await Promise.all(cfg.repos.map((repo) => readRepoState(cfg.root, repo)));
  return Object.fromEntries(states.map((state) => [state.repo, state]));
}

/** The project whose every listed repo is on its branch; ties go to the larger project. */
function matchProject(projects, states) {
  let best = null;
  let bestSize = 0;
  for (const [name, branches] of Object.entries(projects)) {
    const entries = Object.entries(branches);
    if (!entries.length) continue;
    const matches = entries.every(
      ([repo, branch]) => states[repo] && states[repo].branch === branch,
    );
    if (matches && entries.length > bestSize) {
      best = name;
      bestSize = entries.length;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Status bar                                                          */
/* ------------------------------------------------------------------ */

async function refreshStatus() {
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (error) {
    statusItem.text = "$(warning) BranchDeck";
    statusItem.tooltip = error.message;
    statusItem.backgroundColor = undefined;
    return;
  }

  if (!cfg) {
    statusItem.text = "$(layers) BranchDeck";
    statusItem.tooltip = "No branchdeck.json found. Click to create one.";
    statusItem.backgroundColor = undefined;
    updateHeadWatchers([]);
    return;
  }

  renderStatus(cfg, await readStates(cfg));
}

/** Show the repos' current project, commits to pull and protection on the status bar button. */
function renderStatus(cfg, states) {
  updateHeadWatchers(Object.values(states));

  const current = matchProject(cfg.projects, states);
  const isProtected = Boolean(current && cfg.protectedNames.has(current));
  const icon = isProtected ? "$(lock)" : "$(layers)";
  const toPull = pullableStates(states).reduce((sum, state) => sum + state.behind, 0);
  statusItem.text = `${icon} ${current || "mixed"}${toPull ? ` $(arrow-down)${toPull}` : ""}`;
  statusItem.tooltip = buildTooltip(cfg, states, current);
  // Status bar items only take the theme's error or warning background, so protected is red.
  statusItem.backgroundColor = isProtected
    ? new vscode.ThemeColor("statusBarItem.errorBackground")
    : undefined;
}

/** "↓2", "↑1", "↑1 ↓2 (diverged)" or "" for a repo's position against its upstream. */
function syncLabel(state) {
  if (!state || !state.upstream) return "";
  if (state.ahead && state.behind) return `↑${state.ahead} ↓${state.behind} (diverged)`;
  if (state.behind) return `↓${state.behind}`;
  if (state.ahead) return `↑${state.ahead}`;
  return "";
}

function buildTooltip(cfg, states, current) {
  const tooltip = new vscode.MarkdownString();
  const heading = current
    ? `${current}${cfg.protectedNames.has(current) ? " (protected)" : ""}`
    : "mixed (no project matches)";
  tooltip.appendMarkdown(`**BranchDeck:** ${heading}\n\n`);
  tooltip.appendMarkdown("| Repo | Branch |\n|---|---|\n");
  for (const repo of cfg.repos) {
    const state = states[repo];
    let branch;
    if (!state || state.missing) branch = "_not found_";
    else if (state.detached) branch = `detached \`${state.head.slice(0, 8)}\``;
    else branch = `\`${state.branch}\``;
    const sync = syncLabel(state) ? ` ${syncLabel(state)}` : "";
    const dirty = state && state.dirty ? ` ⚠ ${plural(state.dirty, "change")}` : "";
    tooltip.appendMarkdown(`| \`${repo}\` | ${branch}${sync}${dirty} |\n`);
  }
  if (Object.values(states).some((state) => syncLabel(state))) {
    tooltip.appendMarkdown("\n↓ commits to pull, ↑ commits to push, as of the last fetch.\n");
  }
  tooltip.appendMarkdown(`\nClick to switch project. Config: \`${cfg.file}\``);
  return tooltip;
}

/** Watch each repo's HEAD so checkouts made outside the extension update the status bar. */
function updateHeadWatchers(states) {
  const gitDirs = states.filter((state) => state.gitDir).map((state) => state.gitDir);
  const key = gitDirs.join("\n");
  if (key === headWatcherKey) return;
  headWatchers.forEach((watcher) => watcher.dispose());
  headWatcherKey = key;
  headWatchers = gitDirs.map((gitDir) => {
    const pattern = new vscode.RelativePattern(vscode.Uri.file(gitDir), "HEAD");
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    watcher.onDidChange(scheduleRefresh);
    watcher.onDidCreate(scheduleRefresh);
    return watcher;
  });
}

function disposeHeadWatchers() {
  headWatchers.forEach((watcher) => watcher.dispose());
  headWatchers = [];
  headWatcherKey = "";
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

/**
 * After a quick pick opened from the status bar closes, VS Code returns focus to the status bar
 * item, which then shows its tooltip even though the mouse is elsewhere. Move focus to the editor.
 */
async function leaveStatusBarFocus(options) {
  if (options && options.fromStatusBar) {
    await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
  }
}

/**
 * Status bar click or "Switch Project": choose a project and switch to it.
 * @param {{ fromStatusBar?: boolean }} [options] set by the status bar item
 */
async function pickProject(options) {
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (error) {
    const choice = await vscode.window.showErrorMessage(error.message, "Open Config");
    if (choice) openConfigFile(locateConfig().file);
    return;
  }
  if (!cfg) {
    if (!defaultConfigLocation()) {
      vscode.window.showInformationMessage(NO_FOLDER_MESSAGE);
      return;
    }
    const choice = await vscode.window.showInformationMessage(
      "No branchdeck.json found. Create one from the current branches, or let your AI assistant set up projects?",
      "Create",
      "Set Up with AI",
    );
    if (choice === "Create") await openConfig();
    if (choice === "Set Up with AI") await copyAiPrompt();
    return;
  }

  const states = await readStates(cfg);
  // A pull, fetch or commit made outside BranchDeck changes no file it watches, so the button
  // can be out of date. The menu has just read the repos, so bring the button up to date too.
  renderStatus(cfg, states);
  const current = matchProject(cfg.projects, states);

  const projectItems = Object.entries(cfg.projects).map(([name, branches]) => {
    const entries = Object.entries(branches);
    const changes = entries.filter(
      ([repo, branch]) => !states[repo] || states[repo].branch !== branch,
    );
    const isProtected = cfg.protectedNames.has(name);
    const status = changes.length ? `${plural(changes.length, "repo")} to switch` : "current";
    return {
      label: name === current ? `$(check) ${name}` : name,
      description: isProtected ? `$(lock) protected · ${status}` : status,
      detail: entries.map(([repo, branch]) => `${repo} → ${branch}`).join("  ·  "),
      projectName: name,
      buttons: projectButtons(isProtected),
    };
  });

  const toPull = pullableStates(states);
  // Below the projects, so the item selected when the menu opens is always a project.
  const pullItems = toPull.length
    ? [
        {
          label: `$(arrow-down) Pull ${plural(toPull.length, "repo")}`,
          description: toPull.map((state) => `${state.repo} ↓${state.behind}`).join("  ·  "),
          action: "pull",
        },
      ]
    : [];

  const items = [
    ...projectItems,
    { label: "", kind: vscode.QuickPickItemKind.Separator },
    ...pullItems,
    { label: "$(add) Save current branches as project...", action: "save" },
    { label: "$(edit) Edit projects file", action: "edit" },
    { label: "$(sparkle) Set up projects with AI...", action: "ai" },
  ];

  const result = await showMenu(items, {
    title: "BranchDeck",
    placeholder: projectItems.length
      ? "Switch all repos to the branches of a project"
      : "No projects yet: save the current branches as one",
    matchOnDetail: true,
  });
  await leaveStatusBarFocus(options);
  if (!result) return;
  if (result.button) return manageProject(result.button.action, result.item.projectName);
  const picked = result.item;
  if (picked.action === "pull") return pullRepos(toPull);
  if (picked.action === "save") return saveCurrentAsProject();
  if (picked.action === "edit") return openConfig();
  if (picked.action === "ai") return copyAiPrompt();
  await switchTo(cfg, picked.projectName);
}

/** Save the current branch of every repo as a named project. */
async function saveCurrentAsProject() {
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (error) {
    vscode.window.showErrorMessage(error.message);
    return;
  }
  if (!cfg) {
    await openConfig();
    return;
  }

  const states = await readStates(cfg);
  const name = await vscode.window.showInputBox({
    title: "Save current branches as project",
    prompt: "Project name",
    value: matchProject(cfg.projects, states) || "",
    ignoreFocusOut: true,
    validateInput: (value) => (value.trim() ? null : "Enter a name"),
  });
  if (!name) return;
  const projectName = name.trim();

  if (cfg.projects[projectName]) {
    const overwrite = await vscode.window.showWarningMessage(
      `Project "${projectName}" already exists. Overwrite it?`,
      { modal: true },
      "Overwrite",
    );
    if (!overwrite) return;
  }

  const branches = {};
  const skipped = [];
  for (const repo of cfg.repos) {
    const state = states[repo];
    if (state && state.branch) branches[repo] = state.branch;
    else skipped.push(repo);
  }

  const data = { ...cfg.raw, projects: { ...cfg.projects, [projectName]: branches } };
  writeConfig(cfg.file, data);
  log(`Saved project "${projectName}" to ${cfg.file}`);

  const note = skipped.length ? ` Skipped (detached or missing): ${skipped.join(", ")}.` : "";
  vscode.window.showInformationMessage(
    `Saved "${projectName}" with ${plural(Object.keys(branches).length, "repo")}.${note}`,
  );
  scheduleRefresh();
}

/* ------------------------------------------------------------------ */
/* Managing projects                                                   */
/* ------------------------------------------------------------------ */

/** The buttons shown on a project in the menu. `action` says what each one does. */
function projectButtons(isProtected) {
  return [
    { iconPath: new vscode.ThemeIcon("edit"), tooltip: "Rename project", action: "rename" },
    isProtected
      ? { iconPath: new vscode.ThemeIcon("unlock"), tooltip: "Unprotect", action: "protect" }
      : {
          iconPath: new vscode.ThemeIcon("lock"),
          tooltip: "Protect: the button turns red on this project",
          action: "protect",
        },
    { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Delete project", action: "delete" },
  ];
}

/**
 * A quick pick whose items can have buttons. Resolves to { item } when an item is chosen,
 * { item, button } when one of its buttons is pressed, or undefined when closed.
 */
function showMenu(items, options) {
  return new Promise((resolve) => {
    const pick = vscode.window.createQuickPick();
    Object.assign(pick, options, { items });
    let result;
    pick.onDidAccept(() => {
      if (pick.selectedItems[0]) result = { item: pick.selectedItems[0] };
      pick.hide();
    });
    pick.onDidTriggerItemButton(({ item, button }) => {
      result = { item, button };
      pick.hide();
    });
    pick.onDidHide(() => {
      pick.dispose();
      resolve(result);
    });
    pick.show();
  });
}

/** Run a project action ("rename", "delete" or "protect") on a freshly read config. */
async function manageProject(action, projectName) {
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (error) {
    vscode.window.showErrorMessage(error.message);
    return;
  }
  if (!cfg || !cfg.projects[projectName]) {
    vscode.window.showWarningMessage(`Project "${projectName}" no longer exists.`);
    return;
  }
  if (action === "rename") await renameProject(cfg, projectName);
  if (action === "delete") await deleteProject(cfg, projectName);
  if (action === "protect") await toggleProtected(cfg, projectName);
  scheduleRefresh();
}

/** Command Palette version of a project button: choose the project first. */
async function chooseAndManage(action, title) {
  let cfg;
  try {
    cfg = await loadConfig();
  } catch (error) {
    vscode.window.showErrorMessage(error.message);
    return;
  }
  const names = cfg ? Object.keys(cfg.projects) : [];
  if (!names.length) {
    vscode.window.showInformationMessage("There are no projects yet.");
    return;
  }
  const picked = await vscode.window.showQuickPick(
    names.map((name) => ({
      label: name,
      description: cfg.protectedNames.has(name) ? "$(lock) protected" : "",
      projectName: name,
    })),
    { title, placeHolder: "Choose a project" },
  );
  if (picked) await manageProject(action, picked.projectName);
}

async function renameProject(cfg, oldName) {
  const name = await vscode.window.showInputBox({
    title: `Rename "${oldName}"`,
    prompt: "New project name",
    value: oldName,
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Enter a name";
      if (trimmed !== oldName && cfg.projects[trimmed]) return `"${trimmed}" already exists`;
      return null;
    },
  });
  if (name === undefined) return;
  const newName = name.trim();
  if (!newName || newName === oldName || cfg.projects[newName]) return;

  // Rebuild the object so the project keeps its place in the menu.
  const projects = Object.fromEntries(
    Object.entries(cfg.projects).map(([key, branches]) => [
      key === oldName ? newName : key,
      branches,
    ]),
  );
  const protectedNames = [...cfg.protectedNames].map((key) => (key === oldName ? newName : key));
  writeProjects(cfg, projects, protectedNames);
  log(`Renamed project "${oldName}" to "${newName}" in ${cfg.file}`);
  vscode.window.showInformationMessage(`Renamed "${oldName}" to "${newName}".`);
}

async function deleteProject(cfg, projectName) {
  const choice = await vscode.window.showWarningMessage(
    `Delete project "${projectName}"?`,
    {
      modal: true,
      detail: "It is removed from branchdeck.json. No repos or branches are changed.",
    },
    "Delete",
  );
  if (choice !== "Delete") return;

  const projects = { ...cfg.projects };
  delete projects[projectName];
  const protectedNames = [...cfg.protectedNames].filter((key) => key !== projectName);
  writeProjects(cfg, projects, protectedNames);
  log(`Deleted project "${projectName}" from ${cfg.file}`);
  vscode.window.showInformationMessage(`Deleted "${projectName}".`);
}

async function toggleProtected(cfg, projectName) {
  const names = new Set(cfg.protectedNames);
  const nowProtected = !names.has(projectName);
  if (nowProtected) names.add(projectName);
  else names.delete(projectName);
  writeProjects(cfg, cfg.projects, names);
  log(`${nowProtected ? "Protected" : "Unprotected"} project "${projectName}" in ${cfg.file}`);
  vscode.window.showInformationMessage(
    nowProtected
      ? `"${projectName}" is protected: the button turns red on it.`
      : `"${projectName}" is no longer protected.`,
  );
}

/** Open the config, creating a starter file from the current branches when none exists. */
async function openConfig() {
  let location = locateConfig();
  if (!location) {
    location = defaultConfigLocation();
    if (!location) {
      vscode.window.showInformationMessage(NO_FOLDER_MESSAGE);
      return;
    }
    const repos = await discoverRepos(location.baseDir);
    const branches = {};
    for (const repo of repos) {
      const head = await readHead(path.resolve(location.baseDir, repo));
      if (!head.detached && head.name) branches[repo] = head.name;
    }
    writeConfig(location.file, { root: ".", repos, projects: { Current: branches } });
    log(`Created ${location.file} with ${plural(repos.length, "repo")}`);
    scheduleRefresh();
  }
  await openConfigFile(location.file);
}

async function openConfigFile(file) {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  await vscode.window.showTextDocument(document);
}

/* ------------------------------------------------------------------ */
/* AI setup prompt                                                     */
/* ------------------------------------------------------------------ */

/** Local branches and origin-only branches of one repo, for the AI prompt. */
async function describeRepo(root, repo) {
  const repoPath = path.resolve(root, repo);
  if (!fs.existsSync(repoPath) || !(await git(repoPath, ["rev-parse", "--git-dir"])).ok) {
    return `- \`${repo}\`: not found or not a git repository`;
  }
  const head = await readHead(repoPath);
  const refs = await git(repoPath, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/heads",
    "refs/remotes/origin",
  ]);
  const local = [];
  const remote = [];
  for (const ref of refs.ok && refs.stdout ? refs.stdout.split("\n") : []) {
    if (ref.startsWith("refs/heads/")) local.push(ref.slice("refs/heads/".length));
    else if (ref !== "refs/remotes/origin/HEAD")
      remote.push(ref.slice("refs/remotes/origin/".length));
  }
  const originOnly = remote.filter((branch) => !local.includes(branch));

  const list = (branches) => {
    const shown = branches.slice(0, AI_PROMPT_MAX_BRANCHES).map((branch) => `\`${branch}\``);
    const more = branches.length - shown.length;
    return shown.join(", ") + (more > 0 ? `, and ${more} more` : "") || "none";
  };
  const current = head.detached
    ? `detached at \`${head.name.slice(0, 8)}\``
    : `on \`${head.name}\``;
  return [
    `- \`${repo}\`: currently ${current}`,
    `  - Local branches: ${list(local)}`,
    `  - Only on origin: ${list(originOnly)}`,
  ].join("\n");
}

/** Copy AI_SETUP.md plus the repos and branches found in this workspace to the clipboard. */
async function copyAiPrompt() {
  const location = locateConfig() || defaultConfigLocation();
  if (!location) {
    vscode.window.showInformationMessage(NO_FOLDER_MESSAGE);
    return;
  }

  let instructions;
  try {
    instructions = fs.readFileSync(path.join(extensionPath, AI_SETUP_FILE), "utf8");
  } catch (error) {
    vscode.window.showErrorMessage(`Cannot read ${AI_SETUP_FILE}: ${error.message}`);
    return;
  }

  // An unreadable or invalid config still goes into the prompt so the AI can fix it.
  let cfg = null;
  try {
    cfg = await loadConfig();
  } catch {
    cfg = null;
  }
  const existing = fs.existsSync(location.file) ? fs.readFileSync(location.file, "utf8") : null;
  const root = cfg ? cfg.root : location.baseDir;
  const repos = cfg ? cfg.repos : await discoverRepos(location.baseDir);

  const prompt = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Reading repos for the AI prompt" },
    async () => {
      const repoLines = await Promise.all(repos.map((repo) => describeRepo(root, repo)));
      const lines = [
        instructions.trimEnd(),
        "",
        "---",
        "",
        "## Found in this workspace",
        "",
        `- Workspace folder: \`${location.baseDir}\``,
        `- Config file: \`${location.file}\` (${
          existing === null
            ? "doesn't exist yet: create it"
            : "exists: edit it and keep its projects"
        })`,
        `- Repo paths below are relative to: \`${root}\``,
        "",
      ];
      if (existing !== null) {
        lines.push("Current config:", "", "```json", existing.trimEnd(), "```", "");
      }
      lines.push("Repos:", "");
      if (repoLines.length) lines.push(...repoLines);
      else
        lines.push("- No git repos found within two levels. Ask the user where their repos are.");
      return `${lines.join("\n")}\n`;
    },
  );

  await vscode.env.clipboard.writeText(prompt);
  log(`Copied the AI setup prompt (${plural(repos.length, "repo")})`);
  vscode.window.showInformationMessage(
    "AI setup prompt copied. Paste it into your AI assistant to create your projects.",
  );
}

/* ------------------------------------------------------------------ */
/* Switching                                                           */
/* ------------------------------------------------------------------ */

/** The operation (merge, rebase...) a repo is in the middle of, or null. */
async function operationInProgress(repoPath) {
  const args = ["rev-parse", ...IN_PROGRESS_MARKERS.flatMap(([marker]) => ["--git-path", marker])];
  const result = await git(repoPath, args);
  if (!result.ok) return null;
  const markerPaths = result.stdout.split("\n");
  for (let i = 0; i < IN_PROGRESS_MARKERS.length; i += 1) {
    if (markerPaths[i] && fs.existsSync(path.resolve(repoPath, markerPaths[i]))) {
      return IN_PROGRESS_MARKERS[i][1];
    }
  }
  return null;
}

async function refExists(repoPath, ref) {
  return (await git(repoPath, ["show-ref", "--verify", "--quiet", ref])).ok;
}

/** How to reach the target branch: "local", "track" (create from origin), or null. */
async function resolveTarget(repoPath, branch) {
  if (await refExists(repoPath, `refs/heads/${branch}`)) return "local";
  if (await refExists(repoPath, `refs/remotes/origin/${branch}`)) return "track";
  const remotes = await git(repoPath, ["remote"]);
  if (!remotes.ok || !remotes.stdout.split("\n").includes("origin")) return null;
  await git(repoPath, ["fetch", "origin", branch], { logAlways: true });
  if (await refExists(repoPath, `refs/remotes/origin/${branch}`)) return "track";
  return null;
}

/** Check one repo before anything changes. Never modifies the working tree. */
async function preflight(root, repo, target) {
  const repoPath = path.resolve(root, repo);
  const plan = { repo, repoPath, target, mode: null, dirty: 0, error: null };

  if (!fs.existsSync(repoPath)) return { ...plan, error: "folder not found" };
  if (!(await git(repoPath, ["rev-parse", "--git-dir"])).ok) {
    return { ...plan, error: "not a git repository" };
  }
  if (!(await git(repoPath, ["check-ref-format", "--branch", target])).ok) {
    return { ...plan, error: `"${target}" is not a valid branch name` };
  }
  const busy = await operationInProgress(repoPath);
  if (busy) return { ...plan, error: `${busy} in progress` };

  const head = await readHead(repoPath);
  plan.previous = head.name;
  plan.previousDetached = head.detached;
  if (!head.detached && head.name === target) return { ...plan, mode: "skip" };

  plan.mode = await resolveTarget(repoPath, target);
  if (!plan.mode) return { ...plan, error: `branch "${target}" not found locally or on origin` };

  plan.dirty = await countChanges(repoPath);
  return plan;
}

function checkoutArgs(plan) {
  return plan.mode === "track"
    ? ["checkout", "-b", plan.target, "--track", `origin/${plan.target}`]
    : ["checkout", plan.target, "--"];
}

/** Ask for one stash message for all dirty repos. Returns undefined when cancelled. */
async function askStashMessage(projectName, dirtyPlans) {
  const fallback = `WIP before switching to ${projectName}`;
  const message = await vscode.window.showInputBox({
    title: "Stash uncommitted changes",
    prompt: `Stash message for: ${dirtyPlans.map((plan) => plan.repo).join(", ")}`,
    value: fallback,
    valueSelection: [0, fallback.length],
    ignoreFocusOut: true,
  });
  if (message === undefined) return undefined;
  return message.replace(/\s+/g, " ").trim() || fallback;
}

/** Switch every repo listed by the project. Checks all repos first; changes none on failure. */
async function switchTo(cfg, projectName) {
  if (switching) {
    vscode.window.showWarningMessage("A project switch is already running.");
    return;
  }
  switching = true;
  let outcome;
  try {
    outcome = await runSwitch(cfg, projectName);
  } finally {
    switching = false;
    scheduleRefresh();
  }
  if (!outcome) return;
  // Outside the switch lock: the stash offer waits on the user, and a pull takes the lock itself.
  await Promise.all([
    offerStashRestore(outcome.switched),
    fetchProject(projectName, outcome.plans),
  ]);
}

/**
 * Check, stash and check out. Returns { plans, switched } once every repo is on the project's
 * branches, or undefined when the switch was refused, cancelled or failed.
 */
async function runSwitch(cfg, projectName) {
  const entries = Object.entries(cfg.projects[projectName] || {});
  if (!entries.length) {
    vscode.window.showWarningMessage(`Project "${projectName}" lists no repos.`);
    return;
  }
  log(`Switching to "${projectName}"`);

  const plans = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Checking repos for ${projectName}` },
    () => Promise.all(entries.map(([repo, branch]) => preflight(cfg.root, repo, branch))),
  );

  const failed = plans.filter((plan) => plan.error);
  if (failed.length) {
    vscode.window.showErrorMessage(`Cannot switch to ${projectName}. Nothing was changed.`, {
      modal: true,
      detail: failed.map((plan) => `${plan.repo}: ${plan.error}`).join("\n"),
    });
    return;
  }

  const toSwitch = plans.filter((plan) => plan.mode !== "skip");
  if (!toSwitch.length) {
    vscode.window.showInformationMessage(`Already on ${projectName}.`);
    return { plans, switched: [] };
  }

  const dirtyPlans = toSwitch.filter((plan) => plan.dirty);
  let stashMessage;
  if (dirtyPlans.length) {
    const choice = await vscode.window.showWarningMessage(
      `Uncommitted changes in ${plural(dirtyPlans.length, "repo")}.`,
      {
        modal: true,
        detail: dirtyPlans
          .map((plan) => `${plan.repo}: ${plural(plan.dirty, "changed file")}`)
          .join("\n"),
      },
      "Stash & Switch",
    );
    if (!choice) return;
    stashMessage = await askStashMessage(projectName, dirtyPlans);
    if (stashMessage === undefined) return;
  }

  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Switching to ${projectName}` },
    (progress) => executeSwitch(toSwitch, dirtyPlans, stashMessage, progress),
  );

  if (result.failure) {
    await reportFailure(projectName, result);
    return;
  }

  const stashNote = result.stashed.length ? `, ${result.stashed.length} stashed` : "";
  log(`Switched to "${projectName}"`);
  vscode.window.showInformationMessage(
    `Switched to ${projectName}: ${plural(result.switched.length, "repo")} changed${stashNote}.`,
  );
  return { plans, switched: result.switched };
}

/** Stash dirty repos, then check out each repo in order. Stops at the first failure. */
async function executeSwitch(toSwitch, dirtyPlans, stashMessage, progress) {
  const stashed = [];
  const switched = [];

  for (const plan of dirtyPlans) {
    progress.report({ message: `stashing ${plan.repo}` });
    const fullMessage = `${STASH_PREFIX} ${plan.previous} | ${stashMessage}`;
    const result = await git(plan.repoPath, ["stash", "push", "-m", fullMessage], {
      logAlways: true,
    });
    if (!result.ok) return { stashed, switched, failure: { plan, stage: "stash", result } };
    stashed.push(plan);
  }

  for (let i = 0; i < toSwitch.length; i += 1) {
    const plan = toSwitch[i];
    progress.report({
      message: `(${i + 1}/${toSwitch.length}) ${plan.repo}`,
      increment: 100 / toSwitch.length,
    });
    const result = await git(plan.repoPath, checkoutArgs(plan), { logAlways: true });
    if (!result.ok) return { stashed, switched, failure: { plan, stage: "checkout", result } };
    switched.push(plan);
  }

  return { stashed, switched, failure: null };
}

/** Explain a partial switch and offer to roll the switched repos back. */
async function reportFailure(projectName, { stashed, switched, failure }) {
  const lines = [`${failure.plan.repo}: ${failure.result.stderr || "unknown error"}`];
  if (switched.length) {
    lines.push("", "Already switched:");
    switched.forEach((plan) => lines.push(`  ${plan.repo} (was ${plan.previous})`));
  }
  if (stashed.length) {
    lines.push("", "Stashed (kept, restore with git stash pop):");
    stashed.forEach((plan) => lines.push(`  ${plan.repo}`));
  }

  const buttons = switched.length ? ["Roll Back"] : [];
  const choice = await vscode.window.showErrorMessage(
    `Switch to ${projectName} stopped at ${failure.plan.repo} (${failure.stage} failed).`,
    { modal: true, detail: lines.join("\n") },
    ...buttons,
  );
  if (choice === "Roll Back") await rollBack(switched);
}

async function rollBack(switched) {
  const problems = [];
  for (const plan of [...switched].reverse()) {
    const result = await git(plan.repoPath, ["checkout", plan.previous, "--"], { logAlways: true });
    if (!result.ok) problems.push(`${plan.repo}: ${result.stderr}`);
  }
  if (problems.length) {
    vscode.window.showErrorMessage("Roll back was incomplete.", {
      modal: true,
      detail: problems.join("\n"),
    });
  } else {
    vscode.window.showInformationMessage(`Rolled back ${plural(switched.length, "repo")}.`);
  }
}

/* ------------------------------------------------------------------ */
/* Stash restore                                                       */
/* ------------------------------------------------------------------ */

/** Stash entries created by this extension when leaving the given branch, newest first. */
async function findReturnStashes(repoPath, branch) {
  const list = await git(repoPath, ["stash", "list", "--format=%gd%x00%H%x00%s"]);
  if (!list.ok || !list.stdout) return [];
  const marker = `${STASH_PREFIX} ${branch} | `;
  return list.stdout
    .split("\n")
    .map((line) => {
      const [ref, sha, subject] = line.split("\0");
      return { ref, sha, subject };
    })
    .filter((entry) => entry.subject && entry.subject.includes(marker))
    .map((entry) => ({ ...entry, message: entry.subject.split(marker).pop() }));
}

/** After a switch, offer to pop stashes left behind the last time these branches were left. */
async function offerStashRestore(switched) {
  const found = [];
  for (const plan of switched) {
    const [latest] = await findReturnStashes(plan.repoPath, plan.target);
    if (latest) found.push({ plan, stash: latest });
  }
  if (!found.length) return;

  const summary = found.map(({ plan, stash }) => `${plan.repo}: ${stash.message}`).join("; ");
  const choice = await vscode.window.showInformationMessage(
    `Stashed changes found for these branches. ${summary}`,
    "Restore Stashed Changes",
  );
  if (!choice) return;

  // The offer can be answered long after the switch, so another switch may have run since.
  if (switching) {
    vscode.window.showWarningMessage(
      "A project switch is running. Nothing was restored; the stashes are kept in git stash list.",
    );
    return;
  }
  switching = true;
  const problems = [];
  try {
    for (const { plan, stash } of found) {
      const head = await readHead(plan.repoPath);
      if (head.detached || head.name !== plan.target) {
        problems.push(`${plan.repo}: no longer on ${plan.target}, skipped`);
        continue;
      }
      const current = (await findReturnStashes(plan.repoPath, plan.target)).find(
        (entry) => entry.sha === stash.sha,
      );
      if (!current) {
        problems.push(`${plan.repo}: stash no longer exists`);
        continue;
      }
      const result = await git(plan.repoPath, ["stash", "pop", current.ref], { logAlways: true });
      if (!result.ok) problems.push(`${plan.repo}: ${result.stderr}`);
    }
  } finally {
    switching = false;
  }

  if (problems.length) {
    vscode.window.showWarningMessage("Some stashes did not restore cleanly.", {
      modal: true,
      detail: `${problems.join("\n")}\n\nA stash that hit a conflict is kept in git stash list.`,
    });
  } else {
    vscode.window.showInformationMessage(
      `Restored stashed changes in ${plural(found.length, "repo")}.`,
    );
  }
  scheduleRefresh();
}

/* ------------------------------------------------------------------ */
/* Fetch and pull                                                      */
/* ------------------------------------------------------------------ */

/** Fetch the upstream of the branch a repo was switched to. Skips branches with no upstream. */
async function fetchUpstream(plan) {
  const { repoPath, target } = plan;
  const remote = await git(repoPath, ["config", `branch.${target}.remote`], { quiet: true });
  const merge = await git(repoPath, ["config", `branch.${target}.merge`], { quiet: true });
  if (!remote.ok || !merge.ok || remote.stdout === ".") return;
  await git(repoPath, ["fetch", "--quiet", remote.stdout, merge.stdout], { logAlways: true });
}

/**
 * After a switch, fetch every repo's upstream so the status bar and menu show what can be pulled.
 * Failures are logged; the counts then reflect the previous fetch.
 */
async function fetchProject(projectName, plans) {
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: `BranchDeck: fetching ${projectName}` },
    () => Promise.all(plans.map(fetchUpstream)),
  );
  scheduleRefresh();
}

/** Fast-forward each repo to its upstream. Never merges or rebases. */
async function pullRepos(states) {
  if (switching) {
    vscode.window.showWarningMessage("A project switch is running. Pull again after it ends.");
    return;
  }
  switching = true;
  const problems = [];
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Pulling" },
      async (progress) => {
        for (const state of states) {
          progress.report({ message: state.repo });
          const head = await readHead(state.repoPath);
          if (head.detached || head.name !== state.branch) {
            problems.push(`${state.repo}: no longer on ${state.branch}, skipped`);
            continue;
          }
          const result = await git(state.repoPath, ["merge", "--ff-only", "@{upstream}"], {
            logAlways: true,
          });
          if (!result.ok) problems.push(`${state.repo}: ${result.stderr}`);
        }
      },
    );
  } finally {
    switching = false;
    scheduleRefresh();
  }

  const pulled = states.length - problems.length;
  if (problems.length) {
    vscode.window.showWarningMessage(`Pulled ${pulled} of ${plural(states.length, "repo")}.`, {
      modal: true,
      detail: problems.join("\n"),
    });
  } else {
    vscode.window.showInformationMessage(`Pulled ${plural(pulled, "repo")}.`);
  }
}

module.exports = { activate, deactivate };
