"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { test } = require("node:test");
const h = require("./helpers/harness");

test("Edit Projects File creates a config from the repos it finds, skipping non-repos", async () => {
  const dir = h.makeWorkspace();
  const frontend = h.makeRepo(path.join(dir, "apps"), "frontend", ["uat"]);
  h.makeRepo(path.join(dir, "apps"), "backend");
  h.git(frontend, "checkout", "-q", "uat");
  fs.mkdirSync(path.join(dir, "apps", "docs", ".git"), { recursive: true }); // empty .git
  fs.mkdirSync(path.join(dir, "apps", "scratch"));
  h.git(path.join(dir, "apps", "scratch"), "init", "-q"); // no commits yet

  await h.run("openConfig");

  assert.deepEqual(h.readConfig(dir), {
    root: ".",
    repos: ["apps/backend", "apps/frontend"],
    projects: { Current: { "apps/backend": "main", "apps/frontend": "uat" } },
  });
});

test("finds repos under root when the config lists none", async () => {
  const dir = h.makeWorkspace();
  h.makeRepo(path.join(dir, "apps"), "frontend", ["uat"]);
  h.makeRepo(path.join(dir, "apps"), "backend", ["uat"]);
  h.writeConfig(dir, { root: "apps", projects: { UAT: { frontend: "uat" } } });

  await h.run("refresh");

  const tooltip = h.statusItem().tooltip.value;
  assert.match(tooltip, /`backend` \| `main`/);
  assert.match(tooltip, /`frontend` \| `main`/);
});

test("Save Current Branches as Project adds a project without touching the others", async () => {
  const dir = h.makeWorkspace();
  const frontend = h.makeRepo(dir, "frontend", ["uat"]);
  h.git(frontend, "checkout", "-q", "uat");
  h.writeConfig(dir, { repos: ["frontend"], projects: { Main: { frontend: "main" } } });
  h.ui.respond = (call) => (call.kind === "input" ? "UAT" : undefined);

  await h.run("saveCurrent");

  assert.deepEqual(h.readConfig(dir).projects, {
    Main: { frontend: "main" },
    UAT: { frontend: "uat" },
  });
});

test("an invalid config shows a warning on the button instead of failing", async () => {
  const dir = h.makeWorkspace();
  fs.mkdirSync(path.join(dir, ".vscode"));
  fs.writeFileSync(path.join(dir, ".vscode", "branchdeck.json"), "{ not json");

  await h.run("refresh");

  assert.equal(h.statusItem().text, "$(warning) BranchDeck");
  assert.match(h.statusItem().tooltip, /Cannot parse/);
});
