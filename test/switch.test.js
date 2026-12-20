"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const h = require("./helpers/harness");

/** Two repos, frontend and backend, each with uat and prod branches, and two projects. */
function setup({ origin = false } = {}) {
  const dir = h.makeWorkspace();
  const frontend = h.makeRepo(dir, "frontend", ["uat", "prod"], { origin });
  const backend = h.makeRepo(dir, "backend", ["uat", "prod"], { origin });
  h.writeConfig(dir, {
    repos: ["frontend", "backend"],
    projects: {
      UAT: { frontend: "uat", backend: "uat" },
      Prod: { frontend: "prod", backend: "prod" },
    },
  });
  return { dir, frontend, backend };
}

test("switches every repo to the project's branches and shows it in the status bar", async () => {
  const { frontend, backend } = setup();

  await h.switchTo("UAT");

  assert.equal(h.branchOf(frontend), "uat");
  assert.equal(h.branchOf(backend), "uat");
  assert.deepEqual(h.ui.messages("info"), ["Switched to UAT: 2 repos changed."]);
  await h.run("refresh");
  assert.equal(h.statusItem().text, "$(layers) UAT");
});

test("shows mixed when no project matches", async () => {
  const { frontend } = setup();
  h.git(frontend, "checkout", "-q", "uat");

  await h.run("refresh");

  assert.equal(h.statusItem().text, "$(layers) mixed");
});

test("changes nothing when one repo is missing the branch", async () => {
  const { dir, frontend, backend } = setup();
  h.writeConfig(dir, { projects: { Broken: { frontend: "uat", backend: "nope" } } });

  await h.switchTo("Broken");

  assert.equal(h.branchOf(frontend), "main");
  assert.equal(h.branchOf(backend), "main");
  const [error] = h.ui.calls.filter((call) => call.kind === "error");
  assert.equal(error.message, "Cannot switch to Broken. Nothing was changed.");
  assert.match(error.options.detail, /backend: branch "nope" not found locally or on origin/);
});

test("changes nothing when a repo is in the middle of a merge", async () => {
  const { frontend, backend } = setup();
  fs.writeFileSync(path.join(backend, ".git", "MERGE_HEAD"), h.git(backend, "rev-parse", "uat"));

  await h.switchTo("UAT");

  assert.equal(h.branchOf(frontend), "main");
  const [error] = h.ui.calls.filter((call) => call.kind === "error");
  assert.match(error.options.detail, /backend: merge in progress/);
});

test("creates a local branch tracking origin when the branch is only on origin", async () => {
  const { frontend } = setup({ origin: true });
  h.git(frontend, "branch", "-D", "uat");

  await h.switchTo("UAT");

  assert.equal(h.branchOf(frontend), "uat");
  assert.equal(h.git(frontend, "rev-parse", "--abbrev-ref", "uat@{upstream}"), "origin/uat");
});

test("stashes uncommitted changes with a named stash, then offers them back", async () => {
  const { frontend, backend } = setup();
  fs.writeFileSync(path.join(frontend, "file.txt"), "work in progress\n");

  await h.switchTo("UAT", (call) => {
    if (call.kind === "warning") return "Stash & Switch";
    if (call.kind === "input") return "login fix";
  });

  assert.equal(h.branchOf(frontend), "uat");
  assert.equal(h.branchOf(backend), "uat");
  assert.equal(
    h.git(frontend, "stash", "list", "--format=%s"),
    "On main: branchdeck: main | login fix",
  );

  // Going back to main through a project offers the stash, and restoring pops it.
  h.writeConfig(path.dirname(frontend), {
    projects: { UAT: { frontend: "uat" }, Main: { frontend: "main" } },
  });
  await h.switchTo("Main", (call) =>
    call.kind === "info" && call.buttons.includes("Restore Stashed Changes")
      ? "Restore Stashed Changes"
      : undefined,
  );

  assert.equal(h.branchOf(frontend), "main");
  assert.equal(fs.readFileSync(path.join(frontend, "file.txt"), "utf8"), "work in progress\n");
  assert.equal(h.git(frontend, "stash", "list"), "");
});

test("changes nothing when the stash prompt is cancelled", async () => {
  const { frontend, backend } = setup();
  fs.writeFileSync(path.join(frontend, "file.txt"), "work in progress\n");

  await h.switchTo("UAT", (call) => (call.kind === "warning" ? "Stash & Switch" : undefined));

  assert.equal(h.branchOf(frontend), "main");
  assert.equal(h.branchOf(backend), "main");
  assert.equal(h.git(frontend, "stash", "list"), "");
});

test("offers to roll back when a checkout fails partway, and rolls back", async () => {
  const { frontend, backend } = setup();
  // An untracked file that uat would overwrite: not counted as a change, but blocks the checkout.
  fs.writeFileSync(path.join(backend, "only-on-uat.txt"), "local\n");
  h.git(backend, "checkout", "-q", "uat");
  fs.writeFileSync(path.join(backend, "only-on-uat.txt"), "tracked\n");
  h.git(backend, "add", ".");
  h.git(backend, "commit", "-q", "-m", "add file");
  h.git(backend, "checkout", "-q", "main");
  fs.writeFileSync(path.join(backend, "only-on-uat.txt"), "untracked\n");

  await h.switchTo("UAT", (call) => (call.kind === "error" ? "Roll Back" : undefined));

  const [error] = h.ui.calls.filter((call) => call.kind === "error");
  assert.match(error.message, /stopped at backend \(checkout failed\)/);
  assert.equal(h.branchOf(frontend), "main");
  assert.equal(h.branchOf(backend), "main");
  assert.deepEqual(h.ui.messages("info"), ["Rolled back 1 repo."]);
});

test("a late Restore Stashed Changes never pops onto a branch the repo has since left", async () => {
  const { dir, frontend } = setup();
  h.writeConfig(dir, {
    projects: {
      UAT: { frontend: "uat" },
      Prod: { frontend: "prod" },
      Main: { frontend: "main" },
    },
  });
  h.git(frontend, "checkout", "-q", "uat");
  fs.writeFileSync(path.join(frontend, "file.txt"), "uat work\n");
  await h.switchTo("Main", (call) => {
    if (call.kind === "warning") return "Stash & Switch";
    if (call.kind === "input") return "uat work";
  });
  assert.equal(h.branchOf(frontend), "main");

  // Back on uat: the restore offer appears, but stays unanswered while the user moves to prod.
  let answerOffer;
  const offer = new Promise((resolve) => (answerOffer = resolve));
  const firstSwitch = h.switchTo("UAT", (call) =>
    call.buttons && call.buttons.includes("Restore Stashed Changes") ? offer : undefined,
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(h.branchOf(frontend), "uat");

  h.ui.respond = h.choosing("Prod");
  await h.run("pick");
  assert.equal(h.branchOf(frontend), "prod");

  answerOffer("Restore Stashed Changes");
  await firstSwitch;

  assert.equal(h.branchOf(frontend), "prod");
  assert.equal(fs.readFileSync(path.join(frontend, "file.txt"), "utf8"), "prod\n");
  assert.equal(
    h.git(frontend, "stash", "list", "--format=%s"),
    "On uat: branchdeck: uat | uat work",
  );
  const warning = h.ui.calls.find(
    (call) => call.message === "Some stashes did not restore cleanly.",
  );
  assert.match(warning.options.detail, /frontend: no longer on uat, skipped/);
});

test("says so when already on the project", async () => {
  const { frontend, backend } = setup();
  h.git(frontend, "checkout", "-q", "uat");
  h.git(backend, "checkout", "-q", "uat");

  await h.switchTo("UAT");

  assert.deepEqual(h.ui.messages("info"), ["Already on UAT."]);
});
