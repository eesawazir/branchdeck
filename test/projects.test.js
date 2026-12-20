"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const h = require("./helpers/harness");

function setup(extra = {}) {
  const dir = h.makeWorkspace();
  const frontend = h.makeRepo(dir, "frontend", ["uat", "prod"]);
  h.writeConfig(dir, {
    root: ".",
    repos: ["frontend"],
    projects: {
      UAT: { frontend: "uat" },
      Prod: { frontend: "prod" },
      Main: { frontend: "main" },
    },
    ...extra,
  });
  return { dir, frontend };
}

/** Press a project's button in the menu, then answer the rest with `rest`. */
async function pressButton(projectName, action, rest = () => undefined) {
  h.ui.respond = (call) => {
    if (call.kind !== "quickPick") return rest(call);
    const item = call.items.find((entry) => entry.projectName === projectName);
    return { item, button: item.buttons.find((button) => button.action === action) };
  };
  await h.run("pick");
}

test("Rename keeps the project's place and its protection, and leaves other keys alone", async () => {
  const { dir } = setup({ protected: ["Prod"] });

  await pressButton("Prod", "rename", (call) => (call.kind === "input" ? "  Live  " : undefined));

  const config = h.readConfig(dir);
  assert.deepEqual(Object.keys(config.projects), ["UAT", "Live", "Main"]);
  assert.deepEqual(config.projects.Live, { frontend: "prod" });
  assert.deepEqual(config.protected, ["Live"]);
  assert.equal(config.root, ".");
  assert.deepEqual(config.repos, ["frontend"]);
});

test("Rename refuses a name another project already has", async () => {
  const { dir } = setup();
  let validation;

  await pressButton("Prod", "rename", (call) => {
    if (call.kind !== "input") return undefined;
    validation = call.options.validateInput("UAT");
    return "UAT";
  });

  assert.equal(validation, '"UAT" already exists');
  assert.deepEqual(Object.keys(h.readConfig(dir).projects), ["UAT", "Prod", "Main"]);
});

test("Delete asks first, removes only that project, and changes no branches", async () => {
  const { dir, frontend } = setup({ protected: ["Prod"] });
  h.git(frontend, "checkout", "-q", "prod");

  await pressButton("Prod", "delete"); // dismissed
  assert.ok(h.readConfig(dir).projects.Prod);

  await pressButton("Prod", "delete", (call) => (call.kind === "warning" ? "Delete" : undefined));

  const config = h.readConfig(dir);
  assert.deepEqual(Object.keys(config.projects), ["UAT", "Main"]);
  assert.equal(config.protected, undefined);
  assert.equal(h.branchOf(frontend), "prod");
});

test("The Command Palette commands choose a project first", async () => {
  const { dir } = setup();
  h.ui.respond = (call) => {
    if (call.kind === "quickPick") return call.items.find((item) => item.label === "UAT");
    if (call.kind === "warning") return "Delete";
  };

  await h.run("deleteProject");

  assert.deepEqual(Object.keys(h.readConfig(dir).projects), ["Prod", "Main"]);
});

test("Protect turns the button red on that project; Unprotect turns it back", async () => {
  const { dir, frontend } = setup();
  h.git(frontend, "checkout", "-q", "prod");

  await pressButton("Prod", "protect");
  assert.deepEqual(h.readConfig(dir).protected, ["Prod"]);
  await h.run("refresh");
  assert.equal(h.statusItem().text, "$(lock) Prod");
  assert.equal(h.statusItem().backgroundColor.id, "statusBarItem.errorBackground");
  assert.match(h.statusItem().tooltip.value, /\*\*BranchDeck:\*\* Prod \(protected\)/);

  await pressButton("Prod", "protect");
  assert.equal(h.readConfig(dir).protected, undefined);
  await h.run("refresh");
  assert.equal(h.statusItem().text, "$(layers) Prod");
  assert.equal(h.statusItem().backgroundColor, undefined);
});

test("The menu marks protected projects", async () => {
  setup({ protected: ["Prod"] });
  let menu;
  h.ui.respond = (call) => {
    if (call.kind === "quickPick") menu = call.items;
  };

  await h.run("pick");

  const prod = menu.find((item) => item.projectName === "Prod");
  assert.equal(prod.description, "$(lock) protected · 1 repo to switch");
  assert.equal(prod.buttons.find((button) => button.action === "protect").tooltip, "Unprotect");
});

test("Switching to a protected project goes straight through, with no extra dialog", async () => {
  const { frontend } = setup({ protected: ["Prod"] });

  await h.switchTo("Prod");

  assert.equal(h.branchOf(frontend), "prod");
  assert.equal(h.ui.calls.filter((call) => call.kind === "warning").length, 0);
  await h.run("refresh");
  assert.equal(h.statusItem().backgroundColor.id, "statusBarItem.errorBackground");
});

test("A protected list that isn't a list of names is reported", async () => {
  const { dir } = setup();
  const file = path.join(dir, ".vscode", "branchdeck.json");
  fs.writeFileSync(file, JSON.stringify({ projects: {}, protected: "Prod" }));

  await h.run("refresh");

  assert.equal(h.statusItem().text, "$(warning) BranchDeck");
  assert.match(h.statusItem().tooltip, /"protected" in .* must be a list of project names/);
});
