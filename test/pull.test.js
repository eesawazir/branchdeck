"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { test } = require("node:test");
const h = require("./helpers/harness");

/** Push `count` commits to origin's branch from a separate clone, as a teammate would. */
function teammatePush(repo, branch, count) {
  const origin = h.git(repo, "remote", "get-url", "origin");
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), "branchdeck-teammate-"));
  h.git(clone, "clone", "-q", "-b", branch, origin, ".");
  for (let i = 1; i <= count; i += 1) {
    h.git(clone, "commit", "-q", "--allow-empty", "-m", `teammate ${i}`);
  }
  h.git(clone, "push", "-q", "origin", branch);
  fs.rmSync(clone, { recursive: true, force: true });
}

function setup() {
  const dir = h.makeWorkspace();
  const frontend = h.makeRepo(dir, "frontend", ["uat"], { origin: true });
  const backend = h.makeRepo(dir, "backend", ["uat"], { origin: true });
  h.writeConfig(dir, {
    projects: {
      UAT: { frontend: "uat", backend: "uat" },
      Main: { frontend: "main", backend: "main" },
    },
  });
  return { dir, frontend, backend };
}

test("after a switch, fetches and offers Pull below the projects; Pull fast-forwards", async () => {
  const { frontend, backend } = setup();
  teammatePush(frontend, "uat", 2);

  await h.switchTo("UAT");
  // The fetch runs after the switch; wait for it, then read the menu.
  await h.run("refresh");
  assert.equal(h.statusItem().text, "$(layers) UAT $(arrow-down)2");

  let menu;
  h.ui.respond = (call) => {
    if (call.kind !== "quickPick") return undefined;
    menu = call.items;
    return call.items.find((item) => item.action === "pull");
  };
  await h.run("pick");

  const labels = menu.map((item) => item.label);
  const pullIndex = labels.findIndex((label) => label.startsWith("$(arrow-down) Pull"));
  assert.equal(labels[pullIndex], "$(arrow-down) Pull 1 repo");
  assert.ok(menu[0].projectName, "the first menu item is a project");
  assert.ok(
    pullIndex > menu.findLastIndex((item) => item.projectName),
    "Pull comes after every project",
  );
  assert.equal(h.git(frontend, "rev-list", "--count", "uat..origin/uat"), "0");
  assert.equal(h.branchOf(backend), "uat");
});

test("clicking the button updates the pull count after a pull made outside BranchDeck", async () => {
  const { frontend } = setup();
  teammatePush(frontend, "uat", 2);
  await h.switchTo("UAT");
  await h.run("refresh");
  assert.equal(h.statusItem().text, "$(layers) UAT $(arrow-down)2");

  // Pulled from Source Control or a terminal: HEAD doesn't change, so nothing refreshes the button.
  h.git(frontend, "pull", "-q", "--ff-only");
  assert.equal(h.statusItem().text, "$(layers) UAT $(arrow-down)2");

  let menu;
  h.ui.respond = (call) => {
    if (call.kind !== "quickPick") return undefined;
    menu = call.items;
    // The button is already up to date while the menu is open.
    assert.equal(h.statusItem().text, "$(layers) UAT");
    return undefined;
  };
  await h.run("pick", { fromStatusBar: true });

  assert.ok(menu, "the menu opened");
  assert.equal(
    menu.find((item) => item.action === "pull"),
    undefined,
  );
  assert.equal(h.statusItem().text, "$(layers) UAT");
});

test("never offers to pull a repo that has diverged from origin", async () => {
  const { frontend } = setup();
  teammatePush(frontend, "uat", 1);
  await h.switchTo("UAT");
  h.git(frontend, "commit", "-q", "--allow-empty", "-m", "local");

  let menu;
  h.ui.respond = (call) => {
    if (call.kind === "quickPick") menu = call.items;
  };
  await h.run("pick");

  assert.equal(
    menu.find((item) => item.action === "pull"),
    undefined,
  );
  await h.run("refresh");
  assert.match(h.statusItem().tooltip.value, /↑1 ↓1 \(diverged\)/);
});
