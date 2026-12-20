"use strict";

// Loads extension.js against the vscode stub and builds throwaway git repos to run it on.

const cp = require("child_process");
const fs = require("fs");
const Module = require("module");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "branchdeck-test-"));

// Keep the user's git config (signing, hooks, default branch...) out of the tests. The extension
// runs git with process.env, so this applies to its commands too.
const emptyConfig = path.join(SCRATCH, "gitconfig");
fs.writeFileSync(emptyConfig, "");
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
});

const stubPath = path.join(__dirname, "vscode-stub.js");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === "vscode" ? stubPath : resolve.call(this, request, ...rest);
};

const vscode = require("vscode");
const extension = require(path.join(ROOT, "extension.js"));
const context = { extensionPath: ROOT, subscriptions: [] };
extension.activate(context);

process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

/** Run git synchronously and return its trimmed stdout. Throws on failure. */
function git(cwd, ...args) {
  return cp.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

let workspaceCount = 0;

/** A fresh folder, opened as the only workspace folder. */
function makeWorkspace() {
  workspaceCount += 1;
  const dir = path.join(SCRATCH, `ws${workspaceCount}`);
  fs.mkdirSync(dir, { recursive: true });
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(dir), name: path.basename(dir) }];
  vscode.ui.reset();
  return dir;
}

/**
 * A repo at dir/name with a commit on main, plus one branch per name in `branches`, each with its
 * own commit that writes the branch name to file.txt. Left on main.
 * With { origin: true }, it gets a bare origin under dir/.remotes holding every branch.
 */
function makeRepo(dir, name, branches = [], { origin = false } = {}) {
  const repo = path.join(dir, name);
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "file.txt"), "main\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "main");
  for (const branch of branches) {
    git(repo, "checkout", "-q", "-b", branch, "main");
    fs.writeFileSync(path.join(repo, "file.txt"), `${branch}\n`);
    git(repo, "commit", "-q", "-am", branch);
  }
  git(repo, "checkout", "-q", "main");
  if (origin) {
    const bare = path.join(dir, ".remotes", `${name}.git`);
    fs.mkdirSync(path.dirname(bare), { recursive: true });
    git(dir, "init", "-q", "--bare", "-b", "main", bare);
    git(repo, "remote", "add", "origin", bare);
    git(repo, "push", "-q", "-u", "origin", "--all");
  }
  return repo;
}

function writeConfig(dir, config) {
  const file = path.join(dir, ".vscode", "branchdeck.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return file;
}

function readConfig(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, ".vscode", "branchdeck.json"), "utf8"));
}

function branchOf(repo) {
  return git(repo, "symbolic-ref", "--short", "HEAD");
}

/** Run a BranchDeck command, as the Command Palette or status bar would. */
function run(command, ...args) {
  return vscode.commands.executeCommand(`branchdeck.${command}`, ...args);
}

/** The status bar item the extension created. */
function statusItem() {
  return context.subscriptions.find((item) => item && "text" in item && "backgroundColor" in item);
}

/** Quick pick items that are projects (not separators or actions), by name. */
function projectItems(call) {
  return call.items.filter((item) => item.projectName);
}

/**
 * Answer quick picks by choosing the project with this name, and pass everything else to `rest`.
 * @param {string} projectName
 * @param {(call: object) => any} [rest]
 */
function choosing(projectName, rest = () => undefined) {
  return (call) => {
    if (call.kind === "quickPick") {
      const item = call.items.find((entry) => entry.projectName === projectName);
      if (!item) throw new Error(`No "${projectName}" in the menu`);
      return item;
    }
    return rest(call);
  };
}

/** Switch to a project through the menu, answering any other dialog with `rest`. */
async function switchTo(projectName, rest) {
  vscode.ui.respond = choosing(projectName, rest);
  await run("pick");
}

module.exports = {
  vscode,
  ui: vscode.ui,
  git,
  makeWorkspace,
  makeRepo,
  writeConfig,
  readConfig,
  branchOf,
  run,
  statusItem,
  projectItems,
  choosing,
  switchTo,
};
