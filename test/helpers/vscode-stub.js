"use strict";

// A stand-in for the parts of the `vscode` module BranchDeck uses, so the extension runs under
// plain Node. Every dialog, quick pick and input box goes to `ui.respond`, which a test replaces
// to answer it; every call is also recorded in `ui.calls`.

const ui = {
  calls: [],
  /** @type {(call: object) => any} returns the answer, or a promise of it */
  respond: () => undefined,
  reset() {
    this.calls = [];
    this.respond = () => undefined;
  },
  ask(call) {
    this.calls.push(call);
    return Promise.resolve(this.respond(call));
  },
  /** Messages shown with the given kind ("info", "warning", "error"). */
  messages(kind) {
    return this.calls.filter((call) => call.kind === kind).map((call) => call.message);
  },
};

const disposable = () => ({ dispose() {} });
const event = () => () => disposable();

class EventEmitter {
  constructor() {
    this.listeners = [];
    this.event = (listener) => {
      this.listeners.push(listener);
      return disposable();
    };
  }
  fire(value) {
    this.listeners.forEach((listener) => listener(value));
  }
}

class MarkdownString {
  constructor(value = "") {
    this.value = value;
  }
  appendMarkdown(value) {
    this.value += value;
    return this;
  }
}

class ThemeColor {
  constructor(id) {
    this.id = id;
  }
}

class ThemeIcon {
  constructor(id) {
    this.id = id;
  }
}

class RelativePattern {
  constructor(base, pattern) {
    this.base = base;
    this.pattern = pattern;
  }
}

const Uri = { file: (fsPath) => ({ fsPath, scheme: "file" }) };

/** Split message-box arguments into options (or null) and button labels. */
function messageArgs(args) {
  const [first, ...rest] = args;
  if (first && typeof first === "object") return { options: first, buttons: rest };
  return { options: null, buttons: args };
}

const message =
  (kind) =>
  (text, ...args) => {
    const { options, buttons } = messageArgs(args);
    return ui.ask({ kind, message: text, options, buttons });
  };

/**
 * createQuickPick: when shown, asks ui.respond with kind "quickPick". The answer is an item
 * (accept it), { item, button } (press an item button), or undefined (close the pick).
 */
function createQuickPick() {
  const accept = new EventEmitter();
  const hide = new EventEmitter();
  const itemButton = new EventEmitter();
  const pick = {
    items: [],
    selectedItems: [],
    title: undefined,
    placeholder: undefined,
    matchOnDetail: false,
    onDidAccept: accept.event,
    onDidHide: hide.event,
    onDidTriggerItemButton: itemButton.event,
    hidden: false,
    show() {
      ui.ask({ kind: "quickPick", items: pick.items, options: pick }).then((answer) => {
        if (pick.hidden) return;
        if (answer && answer.button) itemButton.fire(answer);
        else if (answer) {
          pick.selectedItems = [answer];
          accept.fire();
        } else pick.hide();
      });
    },
    hide() {
      if (pick.hidden) return;
      pick.hidden = true;
      hide.fire();
    },
    dispose() {},
  };
  return pick;
}

const commandHandlers = new Map();

const vscode = {
  ui,
  StatusBarAlignment: { Left: 1, Right: 2 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  MarkdownString,
  ThemeColor,
  ThemeIcon,
  RelativePattern,
  Uri,
  EventEmitter,
  window: {
    createOutputChannel: () => ({
      lines: [],
      appendLine(line) {
        this.lines.push(line);
      },
      dispose() {},
    }),
    createStatusBarItem: () => ({
      text: "",
      tooltip: undefined,
      backgroundColor: undefined,
      command: undefined,
      show() {},
      dispose() {},
    }),
    showInformationMessage: message("info"),
    showWarningMessage: message("warning"),
    showErrorMessage: message("error"),
    showInputBox: (options) => ui.ask({ kind: "input", options }),
    showQuickPick: (items, options) => ui.ask({ kind: "quickPick", items, options }),
    createQuickPick,
    withProgress: (options, task) => task({ report() {} }, { isCancellationRequested: false }),
    showTextDocument: async () => undefined,
    onDidChangeWindowState: event(),
  },
  workspace: {
    workspaceFolders: [],
    createFileSystemWatcher: () => ({
      onDidCreate: event(),
      onDidChange: event(),
      onDidDelete: event(),
      dispose() {},
    }),
    onDidChangeWorkspaceFolders: event(),
    openTextDocument: async (uri) => ({ uri }),
  },
  commands: {
    registerCommand(id, handler) {
      commandHandlers.set(id, handler);
      return disposable();
    },
    async executeCommand(id, ...args) {
      const handler = commandHandlers.get(id);
      return handler ? handler(...args) : undefined;
    },
  },
  env: {
    clipboard: {
      text: "",
      async writeText(text) {
        this.text = text;
      },
    },
  },
};

module.exports = vscode;
