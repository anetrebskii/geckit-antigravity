// geckit-plugin.json
var geckit_plugin_default = {
  apiVersion: 1,
  entry: "index.mjs",
  provider: {
    id: "plugin:antigravity",
    family: "plugin:antigravity",
    name: "Antigravity CLI",
    shortName: "Antigravity",
    icon: "antigravity",
    iconPath: "M14.1452 14.6818C14.9937 15.3182 16.2664 14.894 15.0997 13.7273C11.5998 10.3333 12.3421 1 7.99366 1C3.64518 1 4.3876 10.3333 0.887603 13.7273C-0.385123 15 0.993664 15.3182 1.84215 14.6818C5.13002 12.4545 4.9179 8.5303 7.99366 8.5303C11.0694 8.5303 10.8573 12.4545 14.1452 14.6818Z",
    browser: "none",
    loginCommand: "agy",
    planName: "",
    resumeCommand: "agy --conversation {id}",
    localOnly: true,
    source: "https://github.com/anetrebskii/geckit-antigravity",
    instructions: "own",
    modes: [
      {
        mode: "manual",
        says: "Asks before edits and commands, per your Antigravity permission settings."
      },
      {
        mode: "auto",
        says: "Antigravity's auto mode: approves edits and safe commands, asks before irreversible actions."
      },
      {
        mode: "plan",
        says: "Plans carefully before it executes a task."
      }
    ]
  }
};

// src/guide.mjs
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
var cli = () => join(homedir(), ".geckit", "bin", "geckit").replaceAll("\\", "/");
var guidePath = () => join(homedir(), ".gemini", "config", "rules", "geckit.md");
var FRONT = '---\ntrigger: always_on\ndescription: "How to work inside GeckIt, the desktop app running this conversation."\n---\n\n';
var guideText = (path = cli()) => `# Working in GeckIt

This conversation is run by GeckIt, a desktop app, rather than by somebody at a terminal. GeckIt writes this file and rewrites it when it starts, so nothing added here is kept; put your own instructions in ~/.gemini/GEMINI.md or a rule file of your own instead.

## What the person sees

Each conversation is a card on a board with the columns To do, In progress and Done. The card shows its title, its project and the first line of the last thing you said. So make the first line of every answer say where the work stands: what is finished, what is left, or what you need from the person. Explain after that line.

## Goals

The person may set a goal with \`/goal <condition>\`. You do not set or clear goals yourself. When the condition holds, say what proves it; when it cannot be met, say what stands in the way.

## Links

Every web address written in the conversation is collected on its card. Write the whole address of anything you produce or change, such as a pull request, an issue or a deployment. A file path is not a link.

## Asking GeckIt about the work

\`${path}\` reads the conversations GeckIt holds. Use it instead of reading other tools' files.

\`\`\`
${path} sessions --today
${path} show <id> --last 10
${path} instructions app
\`\`\`
`;
async function keepAgyGuide(wanted) {
  const path = guidePath();
  if (!wanted) {
    await rm(path, { force: true }).catch(() => void 0);
    return;
  }
  await mkdir(join(path, ".."), { recursive: true }).catch(() => void 0);
  await writeFile(path, `${FRONT}${guideText()}`).catch(() => void 0);
}

// src/history.mjs
import { homedir as homedir3 } from "node:os";
import { resolve as resolve2 } from "node:path";

// src/acp.mjs
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { delimiter, join as join2 } from "node:path";
var PROTOCOL_VERSION = 1;
var agyHome = () => join2(homedir2(), ".gemini", "antigravity-cli");
function agyPath(env = process.env) {
  if (env.AGY_CLI_PATH) return env.AGY_CLI_PATH;
  const windows = process.platform === "win32";
  const names = windows ? ["agy.exe", "agy.cmd", "agy.bat"] : ["agy"];
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  for (const folder of (env[key] ?? "").split(delimiter)) {
    if (folder === "") continue;
    for (const name of names) if (existsSync(join2(folder, name))) return join2(folder, name);
  }
  const known = windows ? [join2(env.LOCALAPPDATA ?? join2(homedir2(), "AppData", "Local"), "agy", "bin", "agy.exe")] : [join2(homedir2(), ".local", "bin", "agy"), "/usr/local/bin/agy", "/opt/homebrew/bin/agy"];
  return known.find((path) => existsSync(path));
}
function launchAgy(args, options = {}) {
  const path = agyPath();
  const common = { cwd: options.cwd ?? homedir2(), env: process.env, windowsHide: true, stdio: "pipe" };
  if (path !== void 0 && /\.m?js$/.test(path)) return spawn("node", [path, ...args], common);
  if (path !== void 0 && !/\.(cmd|bat)$/i.test(path)) return spawn(path, args, common);
  return spawn(path ?? "agy", args, { ...common, shell: process.platform === "win32" });
}
function agySettings() {
  try {
    return JSON.parse(readFileSync(join2(agyHome(), "settings.json"), "utf8"));
  } catch {
    return void 0;
  }
}
var usesApiKey = (env = process.env) => Boolean(env.GEMINI_API_KEY) && agySettings()?.modelProvider === "gemini";
var RpcError = class extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    this.data = data;
  }
};
var Acp = class {
  #child;
  #waiting = /* @__PURE__ */ new Map();
  #next = 0;
  #closed = false;
  #stderr = "";
  info;
  constructor(child, { notified = () => {
  }, asked, closed = () => {
  } } = {}) {
    this.#child = child;
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line === "") continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        this.#heard(message, notified, asked);
      }
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => {
      this.#stderr = `${this.#stderr}${chunk}`.slice(-4e3);
    });
    const gone = (error) => {
      if (this.#closed) return;
      this.#closed = true;
      const failure2 = error ?? new Error(this.#lastWords() || "Antigravity CLI stopped.");
      for (const waiting of this.#waiting.values()) waiting.reject(failure2);
      this.#waiting.clear();
      closed(failure2);
    };
    child.on("error", (error) => gone(error));
    child.on("close", () => gone());
    child.stdin.on("error", () => {
    });
  }
  get closed() {
    return this.#closed;
  }
  #lastWords() {
    return this.#stderr.split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(-3).join(" ");
  }
  #heard(message, notified, asked) {
    if (message.method !== void 0 && message.id !== void 0) {
      if (asked === void 0) this.refuse(message.id, -32601, `Method not found: ${message.method}`);
      else Promise.resolve().then(() => asked(message.method, message.params ?? {}, message.id)).catch((error) => this.refuse(message.id, -32603, error?.message ?? "Failed"));
      return;
    }
    if (message.method !== void 0) {
      notified(message.method, message.params ?? {});
      return;
    }
    const waiting = this.#waiting.get(message.id);
    if (waiting === void 0) return;
    this.#waiting.delete(message.id);
    if (message.error !== void 0) waiting.reject(new RpcError(message.error.code, message.error.message ?? "Antigravity CLI refused the request.", message.error.data));
    else waiting.resolve(message.result ?? null);
  }
  #write(message) {
    if (this.#closed) return false;
    this.#child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}
`);
    return true;
  }
  request(method, params) {
    if (this.#closed) return Promise.reject(new Error("Antigravity CLI is not running."));
    const id = this.#next++;
    return new Promise((resolve3, reject) => {
      this.#waiting.set(id, { resolve: resolve3, reject });
      this.#write({ id, method, params });
    });
  }
  notify(method, params) {
    this.#write({ method, params });
  }
  reply(id, result) {
    this.#write({ id, result });
  }
  refuse(id, code, message) {
    this.#write({ id, error: { code, message } });
  }
  /** What the agent said it can do in `initialize`. */
  can(capability) {
    const capabilities = this.info?.agentCapabilities ?? {};
    if (capability === "load") return capabilities.loadSession === true;
    return capabilities.sessionCapabilities?.[capability] !== void 0;
  }
  /** Lets it go: closes its input, then kills it if it has not gone within a moment. */
  async close() {
    if (this.#closed) return;
    const gone = new Promise((resolve3) => this.#child.once("close", resolve3));
    try {
      this.#child.stdin.end();
    } catch {
    }
    const timer = setTimeout(() => {
      try {
        this.#child.kill();
      } catch {
      }
    }, 2e3);
    await Promise.race([gone, new Promise((resolve3) => setTimeout(resolve3, 3e3))]);
    clearTimeout(timer);
    if (!this.#closed) try {
      this.#child.kill("SIGKILL");
    } catch {
    }
  }
  kill() {
    try {
      this.#child.kill();
    } catch {
    }
  }
};
async function openAcp({ cwd, notified, asked, closed, log = () => {
} }) {
  const started = Date.now();
  const child = launchAgy(["acp"], { cwd });
  const rpc = new Acp(child, { notified, asked, closed });
  try {
    rpc.info = await rpc.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "geckit", title: "GeckIt", version: "1" }
    });
    if (usesApiKey() && (rpc.info?.authMethods ?? []).some((one) => one.id === "gemini-api-key")) {
      await rpc.request("authenticate", { methodId: "gemini-api-key" });
      log("info", "acp.authenticated", { method: "gemini-api-key" });
    }
    log("info", "acp.ready", { ms: Date.now() - started });
    return rpc;
  } catch (error) {
    log("warn", "acp.start.failed", { errorKind: error?.name ?? "Error", code: typeof error?.code === "number" ? error.code : null });
    rpc.kill();
    throw error;
  }
}
function runAgy(args, { cwd, timeout = 6e4 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = launchAgy(args, { cwd });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Antigravity CLI did not answer in time."));
    }, timeout);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      err += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise(out);
      else {
        const error = new Error(err.trim().split("\n").slice(-2).join(" ") || `Antigravity CLI exited with ${code}.`);
        error.stdout = out;
        reject(error);
      }
    });
    child.stdin.on("error", () => {
    });
    child.stdin.end();
  });
}
var fromAgyPath = (path) => typeof path === "string" && /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path;

// src/sessions.mjs
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";
var FRESH_FOR = 10 * 6e4;
var WANTED_MODE = { manual: "default", auto: "auto", plan: "plan" };
var geckitMode = (agy) => agy === "plan" ? "plan" : agy === "accept-edits" || agy === "auto" ? "auto" : "manual";
var sameMode = (one, other) => String(one).replace(/[_-]/g, "").toLowerCase() === String(other).replace(/[_-]/g, "").toLowerCase();
var modelVersion = (name) => /\b(\d+(?:\.\d+)*)\b/.exec(name)?.[1];
function failure(error) {
  const message = String(error?.message ?? error ?? "");
  if (error?.code === 429 || /rate limit|quota|exhausted|RESOURCE_EXHAUSTED/i.test(message)) return "limit";
  if (error?.code === -32e3 || /auth|sign in|log ?in|credential|api key/i.test(message)) return "signedOut";
  return "failed";
}
var signInHelp = "Sign in to Antigravity CLI: run agy in a terminal and choose Log in with Google, or run agy acp --login.";
var textOf = (content) => content?.type === "text" && typeof content.text === "string" ? content.text : "";
var contentText = (content) => Array.isArray(content) ? content.map((one) => one?.type === "content" ? textOf(one.content) : one?.type === "diff" ? `${fromAgyPath(one.path) ?? ""}` : "").filter((one) => one !== "").join("\n") : "";
var shown = (root, path) => {
  const plain = fromAgyPath(path);
  if (typeof plain !== "string" || plain === "") return void 0;
  const inside = relative(root, resolve(root, plain));
  return inside === "" || inside.startsWith("..") || isAbsolute(inside) ? plain : inside.split(sep).join("/");
};
var toolItem = (root, call) => {
  const path = shown(root, call.locations?.[0]?.path);
  const said = contentText(call.content);
  const detail = said === fromAgyPath(call.locations?.[0]?.path) ? "" : said;
  const what = typeof call.title === "string" && call.title !== "" ? call.title.replace(/\/([A-Za-z]:\/)/g, "$1") : call.name || "Tool";
  return { kind: "did", id: `tool:${call.toolCallId}`, what, ...detail === "" ? {} : { detail }, ...path === void 0 ? {} : { path }, live: call.status === "pending" || call.status === "in_progress" };
};
function wantedOf(root, call) {
  const title = typeof call?.title === "string" ? call.title : "Tool";
  const detail = contentText(call?.content);
  const paths = [...(call?.locations ?? []).map((one) => one?.path), ...(call?.content ?? []).map((one) => one?.type === "diff" ? one.path : void 0)].filter((one) => typeof one === "string" && one !== "").map(fromAgyPath);
  switch (call?.kind) {
    // UNVERIFIED: no command ran in the live test, so the title is used as the command, as other ACP agents do.
    case "execute":
      return { kind: "command", command: title };
    case "edit":
    case "delete":
    case "move":
      return { kind: "write", paths: [...new Set(paths.length === 0 ? [root] : paths)] };
    case "fetch": {
      const url = /https?:\/\/\S+/.exec(`${title} ${detail}`)?.[0];
      return url === void 0 ? { kind: "other", tool: title, detail } : { kind: "web", url };
    }
    case "read":
    case "search":
      return { kind: "read", path: paths[0] ?? title };
    case "switch_mode":
      return { kind: "start", plan: detail || title };
    default:
      return { kind: "other", tool: call?.name || title, detail: [title, detail].filter((one) => one !== "" && one !== call?.name).join("\n") };
  }
}
function optionFor(options, answer) {
  const of = (kind) => options.filter((one) => one.kind === kind);
  if (answer === "no") return (of("reject_once")[0] ?? of("reject_always")[0])?.optionId;
  if (answer === "session") return (of("allow_always").find((one) => /session/i.test(one.name ?? "")) ?? of("allow_always")[0] ?? of("allow_once")[0])?.optionId;
  return (of("allow_once")[0] ?? of("allow_always")[0])?.optionId;
}
var modeIn = (options) => Array.isArray(options) ? options.find((one) => one?.category === "mode" || one?.id === "mode")?.currentValue : void 0;
function parseModels(out) {
  return out.split(/\r?\n/).flatMap((line) => {
    const [value, name] = line.split("	").map((one) => one?.trim());
    if (!value || name === void 0 || !/^[a-z0-9][a-z0-9._-]*$/i.test(value)) return [];
    const version = modelVersion(name);
    return [{ value, id: value, name: name || value, ...version === void 0 ? {} : { version } }];
  });
}
function parseUsage(out) {
  const data = JSON.parse(out.slice(out.indexOf("{")))?.command?.data;
  return (data?.groups ?? []).flatMap((group) => [...group?.buckets ?? []].sort((a, b) => Number(b?.window === "5h") - Number(a?.window === "5h")).flatMap((bucket) => {
    if (typeof bucket?.id !== "string" || typeof bucket.remaining_fraction !== "number") return [];
    const resets = Date.parse(bucket.reset_time ?? "");
    return [{
      id: bucket.id,
      // "Gemini 5h", "Gemini Week": the words Claude and Codex use, so every assistant reads alike; shown as the share used, as theirs is.
      name: `${String(group.name ?? "").replace(/\s+models$/i, "")} ${bucket.window === "5h" ? "5h" : bucket.window === "weekly" ? "Week" : bucket.name ?? bucket.id}`.trim(),
      part: Math.min(1, Math.max(0, 1 - bucket.remaining_fraction)),
      ...Number.isFinite(resets) && resets > 0 ? { resetsAt: resets } : {}
    }];
  }));
}
var AgySessions = class {
  #log;
  #fresh = /* @__PURE__ */ new Map();
  #live = /* @__PURE__ */ new Set();
  #models;
  #program;
  constructor(log = () => {
  }) {
    this.#log = log;
  }
  async #open(root) {
    const conn = { listener: void 0, rpc: void 0 };
    conn.rpc = await openAcp({
      cwd: root,
      log: this.#log,
      notified: (method, params) => conn.listener?.notified(method, params),
      asked: (method, params, id) => {
        if (conn.listener === void 0) conn.rpc.refuse(id, -32603, "Nobody is holding this conversation.");
        else conn.listener.asked(method, params, id);
      },
      closed: (error) => {
        this.#live.delete(conn);
        conn.listener?.closed(error);
      }
    });
    this.#live.add(conn);
    return conn;
  }
  /** Sets the permission mode and model asked for. Resolves with what it actually runs as. */
  async #configure(rpc, sessionId, started, mode, model) {
    let current = started?.modes?.currentModeId;
    const wanted = (started?.modes?.availableModes ?? []).find((one) => sameMode(one.id, WANTED_MODE[mode] ?? "default"));
    if (wanted !== void 0 && !sameMode(wanted.id, current)) {
      try {
        await rpc.request("session/set_mode", { sessionId, modeId: wanted.id });
        current = wanted.id;
      } catch (error) {
        this.#log("warn", "session.mode.refused", { mode: wanted.id, errorKind: error?.name ?? "Error" });
      }
    }
    let running = started?.models?.currentModelId;
    if (model !== void 0 && model !== "" && model !== running) {
      try {
        await rpc.request("session/set_model", { sessionId, modelId: model });
        running = model;
      } catch (error) {
        this.#log("warn", "session.model.refused", { errorKind: error?.name ?? "Error" });
      }
    }
    return { mode: geckitMode(current), model: running };
  }
  /** Whether this conversation was just made here and has not been said anything yet (agy lists it only once it has). */
  fresh(id) {
    return this.#fresh.has(id);
  }
  /**
   * Signed in is judged by `agy usage --json`, which needs the account and spends no quota.
   * UNVERIFIED: what it prints when signed out; any failure that reads like sign-in counts as signed out.
   */
  async account() {
    const program = await this.program().catch(() => void 0);
    if (program === void 0) return { here: false, signedIn: void 0 };
    const key = usesApiKey();
    let signedIn;
    try {
      await this.quotas();
      signedIn = true;
    } catch (error) {
      signedIn = failure(error) === "signedOut" || /not (logged|signed) in/i.test(String(error?.stdout ?? "")) ? false : void 0;
    }
    return { here: true, signedIn, key, program };
  }
  async program() {
    if (this.#program !== void 0) return this.#program;
    const version = (await runAgy(["--version"], { timeout: 2e4 })).trim().split("\n").pop()?.trim();
    if (!version) return void 0;
    const path = agyPath();
    this.#program = { version, ...path === void 0 ? {} : { path, from: "Antigravity CLI" } };
    return this.#program;
  }
  /** What `agy models` lists, kept for ten minutes. */
  async models() {
    if (this.#models !== void 0 && Date.now() - this.#models.at < 10 * 6e4) return this.#models.list;
    const list = parseModels(await runAgy(["models"], { cwd: tmpdir(), timeout: 3e4 }));
    this.#models = { at: Date.now(), list };
    return list;
  }
  /** The account's quota as `agy usage --json` reports it. */
  async quotas() {
    return parseUsage(await runAgy(["usage", "--json"], { cwd: tmpdir(), timeout: 3e4 }));
  }
  /** Starts a conversation now and keeps it ready for `hold`, so GeckIt knows its real id from the start. */
  async create(root, mode, model) {
    const conn = await this.#open(root);
    try {
      const started = await conn.rpc.request("session/new", { cwd: root, mcpServers: [] });
      const applied = await this.#configure(conn.rpc, started.sessionId, started, mode, model);
      const timer = setTimeout(() => {
        if (this.#fresh.get(started.sessionId)?.conn === conn) {
          this.#fresh.delete(started.sessionId);
          void conn.rpc.close();
        }
      }, FRESH_FOR);
      timer.unref?.();
      this.#fresh.set(started.sessionId, { conn, applied, timer });
      this.#log("info", "session.created");
      return started.sessionId;
    } catch (error) {
      await conn.rpc.close();
      if (failure(error) === "signedOut") throw new Error(signInHelp);
      throw error;
    }
  }
  hold(options, hear, left) {
    const sessionId = options.id;
    const root = options.root;
    let conn;
    let loading = false;
    let active = false;
    let stopped = false;
    let over = false;
    let sequence = 0;
    let message;
    let thought;
    const tools = /* @__PURE__ */ new Map();
    const asks = /* @__PURE__ */ new Map();
    const written = /* @__PURE__ */ new Set();
    const signals = (...said) => hear({ items: [], gone: [], signals: said });
    const finish = () => {
      if (message !== void 0 && message.text.trim() !== "") signals({ kind: "said", text: message.text });
      message = void 0;
    };
    const settleAsks = () => {
      for (const [ask, asked] of asks) {
        conn?.rpc.reply(asked.rpcId, { outcome: { outcome: "cancelled" } });
        hear({ items: [], gone: [`card:${ask}`], signals: [{ kind: "resolved", ask }] });
      }
      asks.clear();
    };
    const ended = (how, text) => {
      settleAsks();
      if (!active) return;
      active = false;
      signals({ kind: "ended", how, ...text === void 0 || text === "" ? {} : { text } });
    };
    const listener = {
      closed: (error) => {
        if (over) return;
        ended("failed", error?.message);
        over = true;
        left();
      },
      notified: (method, params) => {
        if (over || loading || method !== "session/update" || params.sessionId !== sessionId) return;
        const update = params.update ?? {};
        switch (update.sessionUpdate) {
          case "agent_message_chunk": {
            const text = textOf(update.content);
            thought = void 0;
            if (message === void 0) message = { kind: "theirs", id: `agy:live:${Date.now()}:${sequence++}`, text: "", at: Date.now() };
            message = { ...message, text: `${message.text}${text}` };
            hear({ items: [message], gone: [], signals: [] });
            return;
          }
          case "agent_thought_chunk": {
            finish();
            if (thought === void 0) thought = { kind: "thought", id: `agy:live:${Date.now()}:${sequence++}`, text: "" };
            thought = { ...thought, text: `${thought.text}${textOf(update.content)}` };
            hear({ items: [thought], gone: [], signals: [] });
            return;
          }
          case "tool_call":
          case "tool_call_update": {
            finish();
            thought = void 0;
            const call = { ...tools.get(update.toolCallId), ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== void 0 && value !== null)) };
            tools.set(update.toolCallId, call);
            const item = toolItem(root, call);
            const said = [];
            if (update.sessionUpdate === "tool_call") said.push({ kind: "doing", what: item.what });
            if (["edit", "delete", "move"].includes(call.kind) && (call.status === "in_progress" || call.status === "completed") && !written.has(call.toolCallId)) {
              written.add(call.toolCallId);
              const paths = wantedOf(root, call).paths ?? [];
              if (paths.length > 0) said.push({ kind: "writing", paths: paths.map((one) => resolve(root, one)) });
            }
            hear({ items: [item], gone: [], signals: said });
            return;
          }
          case "plan": {
            const entries = (update.entries ?? []).map((one) => `${one.status === "completed" ? "[x]" : "[ ]"} ${one.content}`);
            hear({ items: [{ kind: "did", id: `plan:${sessionId}`, what: "Plan", detail: entries.join("\n") }], gone: [], signals: [] });
            return;
          }
          case "usage_update":
            signals({ kind: "spend", ...typeof update.used === "number" ? { used: update.used } : {}, ...typeof update.size === "number" ? { window: update.size } : {} });
            return;
          case "current_mode_update":
            signals({ kind: "mode", mode: geckitMode(update.currentModeId) });
            return;
          case "config_option_update": {
            const mode = modeIn(update.configOptions);
            if (typeof mode === "string") signals({ kind: "mode", mode: geckitMode(mode) });
            return;
          }
          default:
        }
      },
      asked: (method, params, rpcId) => {
        if (method !== "session/request_permission" || over) {
          conn.rpc.refuse(rpcId, -32601, `GeckIt does not offer ${method}.`);
          return;
        }
        const ask = `agy-ask:${String(rpcId)}`;
        const call = params.toolCall ?? {};
        asks.set(ask, { rpcId, options: params.options ?? [] });
        signals({ kind: "asks", ask, wanted: wantedOf(root, call), ...call.toolCallId === void 0 ? {} : { line: `tool:${call.toolCallId}` } });
      }
    };
    const ready = (async () => {
      const fresh = this.#fresh.get(sessionId);
      let applied;
      if (fresh !== void 0) {
        this.#fresh.delete(sessionId);
        clearTimeout(fresh.timer);
        conn = fresh.conn;
        conn.listener = listener;
        applied = fresh.applied;
        if (fresh.applied.mode !== options.mode || options.model !== void 0 && options.model !== fresh.applied.model) {
          applied = await this.#configure(conn.rpc, sessionId, { modes: { availableModes: [{ id: WANTED_MODE[options.mode] }], currentModeId: WANTED_MODE[fresh.applied.mode] }, models: { currentModelId: fresh.applied.model } }, options.mode, options.model);
        }
      } else {
        conn = await this.#open(root);
        conn.listener = listener;
        if (over) {
          await conn.rpc.close();
          return;
        }
        loading = true;
        let started;
        try {
          started = conn.rpc.can("resume") ? await conn.rpc.request("session/resume", { sessionId, cwd: root, mcpServers: [] }) : await conn.rpc.request("session/load", { sessionId, cwd: root, mcpServers: [] });
        } finally {
          loading = false;
        }
        applied = await this.#configure(conn.rpc, sessionId, started, options.mode, options.model);
      }
      if (!over) signals({ kind: "started", session: sessionId, key: usesApiKey(), mode: applied.mode, ...applied.model === void 0 ? {} : { model: applied.model } });
    })();
    ready.catch((error) => {
      this.#log("warn", "session.hold.failed", { errorKind: error?.name ?? "Error" });
    });
    return {
      send: (text, images = [], before = []) => {
        active = true;
        stopped = false;
        void ready.then(async () => {
          if (over || stopped) {
            ended("stopped");
            return;
          }
          message = void 0;
          thought = void 0;
          const prompt = [
            { type: "text", text: [...before, text].join("\n\n") },
            ...images.filter((one) => one.data !== "").map((one) => ({ type: "image", mimeType: one.media, data: one.data }))
          ];
          const result = await conn.rpc.request("session/prompt", { sessionId, prompt });
          finish();
          switch (result?.stopReason) {
            case "cancelled":
              ended("stopped");
              return;
            case "refusal":
              ended("failed", "Antigravity declined to answer.");
              return;
            case "max_tokens":
              ended("failed", "The conversation is too long for the model to answer.");
              return;
            case "max_turn_requests":
              ended("failed", "Antigravity stopped after too many steps in one turn.");
              return;
            default:
              ended("done");
          }
        }).catch((error) => {
          const how = failure(error);
          ended(how, how === "signedOut" ? signInHelp : error?.message);
        });
      },
      answer: (ask, answer) => {
        const asked = asks.get(ask);
        if (asked === void 0 || conn === void 0) return;
        const optionId = optionFor(asked.options, answer === "no" || answer === "session" ? answer : "once");
        conn.rpc.reply(asked.rpcId, optionId === void 0 ? { outcome: { outcome: "cancelled" } } : { outcome: { outcome: "selected", optionId } });
        asks.delete(ask);
        hear({ items: [], gone: [`card:${ask}`], signals: [{ kind: "resolved", ask }] });
      },
      stop: () => {
        stopped = true;
        settleAsks();
        if (conn !== void 0 && active) conn.rpc.notify("session/cancel", { sessionId });
      },
      end: async () => {
        if (over) return;
        over = true;
        settleAsks();
        if (conn !== void 0) {
          if (active) conn.rpc.notify("session/cancel", { sessionId });
          conn.listener = void 0;
        }
        await ready.catch(() => void 0);
        if (conn !== void 0) {
          if (conn.rpc.can("close")) await Promise.race([conn.rpc.request("session/close", { sessionId }).catch(() => void 0), new Promise((wake) => setTimeout(wake, 2e3))]);
          await conn.rpc.close();
        }
        active = false;
        left();
      }
    };
  }
  /**
   * Rewrites or answers a short text with `agy -p` in headless mode, outside any project, then
   * deletes the conversation that made. `agentMode: ""` keeps it in default mode, where anything
   * that needs approval is refused rather than run.
   * UNVERIFIED on a real run (it spends quota): the docs' JSON envelope, `--settings` with agentMode "".
   */
  async correct(text, instruction, model) {
    try {
      const prompt = `${instruction}

Text:
${text}

Follow the instruction above. Answer with the resulting text only, without any comment.`;
      const args = ["--output-format", "json", "--disable-slash-commands", "--settings", JSON.stringify({ agentMode: "" })];
      if (typeof model === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(model)) args.push("--model", model);
      args.push("-p", prompt);
      const out = await runAgy(args, { cwd: tmpdir(), timeout: 12e4 });
      const answer = JSON.parse(out.slice(out.indexOf("{")));
      if (typeof answer?.conversation_id === "string" && /^[0-9a-f-]{36}$/i.test(answer.conversation_id)) {
        void runAgy(["conversations", "clean", "--yes", answer.conversation_id], { cwd: tmpdir(), timeout: 3e4 }).catch(() => void 0);
      }
      if (typeof answer?.response === "string" && (answer.status === void 0 || answer.status === "SUCCESS")) return { ok: true, text: answer.response.trim() };
      return { ok: false, error: typeof answer?.error === "string" ? answer.error : "Antigravity CLI gave no answer." };
    } catch (error) {
      return { ok: false, error: error?.message ?? "Antigravity CLI failed." };
    }
  }
  dispose() {
    for (const { timer } of this.#fresh.values()) clearTimeout(timer);
    this.#fresh.clear();
    for (const conn of this.#live) {
      conn.listener = void 0;
      conn.rpc.kill();
    }
    this.#live.clear();
  }
};

// src/history.mjs
var SAFE_ID = /^[A-Za-z0-9_-]+$/;
var LISTED_FOR = 15e3;
var SEARCHED_MOST = 40;
var samePlace = (one, other) => {
  const plain = (path) => {
    const full = resolve2(fromAgyPath(path)).replace(/[\\/]+$/, "");
    return process.platform === "win32" ? full.toLowerCase() : full;
  };
  return plain(one) === plain(other);
};
var firstLine = (text, most = 120) => {
  const line = text.split("\n").map((one) => one.trim()).find((one) => one !== "") ?? "";
  return line.length > most ? `${line.slice(0, most - 1)}\u2026` : line;
};
var textOf2 = (content) => content?.type === "text" && typeof content.text === "string" ? content.text : "";
function itemsOf(root, id, updates) {
  const items = [];
  const tools = /* @__PURE__ */ new Map();
  let current;
  let count = 0;
  for (const update of updates) {
    const kind = { user_message_chunk: "mine", agent_message_chunk: "theirs", agent_thought_chunk: "thought" }[update.sessionUpdate];
    if (kind !== void 0) {
      const text = textOf2(update.content);
      const image = update.content?.type === "image" && typeof update.content.data === "string" ? { media: update.content.mimeType, data: update.content.data } : void 0;
      if (current?.kind !== kind) {
        current = { kind, id: `agy:${id}:${count++}`, text: "" };
        items.push(current);
      }
      current.text += text;
      if (image !== void 0 && kind === "mine") current.images = [...current.images ?? [], image];
      continue;
    }
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      current = void 0;
      const call = { ...tools.get(update.toolCallId), ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== void 0 && value !== null)) };
      const at = tools.has(update.toolCallId) ? items.findIndex((one) => one.id === `tool:${update.toolCallId}`) : -1;
      tools.set(update.toolCallId, call);
      const { live: _live, ...item } = toolItem(root, call);
      if (at === -1) items.push(item);
      else items[at] = item;
    }
  }
  return items.filter((one) => one.kind === "did" || one.text.trim() !== "" || (one.images?.length ?? 0) > 0);
}
var AgyHistory = class {
  #log;
  #listed;
  #read = /* @__PURE__ */ new Map();
  constructor(log = () => {
  }) {
    this.#log = log;
  }
  /** Runs `job` against a short-lived `agy acp` started in `root`. `heard` gets every session/update. */
  async #with(root, job) {
    const box = { heard: () => {
    } };
    const rpc = await openAcp({ cwd: root, log: this.#log, notified: (method, params) => {
      if (method === "session/update") box.heard(params);
    } });
    try {
      return await job(rpc, box);
    } finally {
      await rpc.close();
    }
  }
  /**
   * Every conversation agy keeps, from one `agy acp` whatever the number of projects: each start
   * costs about 3 s, so one per project made a board of 30 projects take a minute and a half.
   * session/list without a cwd lists them all. Kept for a few seconds; callers at once share one read.
   */
  #everything() {
    const kept = this.#listed;
    if (kept !== void 0 && (kept.at === void 0 || Date.now() - kept.at < LISTED_FOR)) return kept.sessions;
    const list = () => this.#with(homedir3(), async (rpc) => {
      if (!rpc.can("list")) throw new Error("Antigravity CLI cannot list conversations.");
      const all = [];
      let cursor;
      for (let page = 0; page < 50; page++) {
        const listed = await rpc.request("session/list", cursor === void 0 ? {} : { cursor });
        if (!Array.isArray(listed?.sessions)) throw new Error("Antigravity CLI returned an invalid conversation list.");
        all.push(...listed.sessions);
        cursor = listed?.nextCursor;
        if (typeof cursor !== "string" || cursor === "") break;
      }
      return all.filter((one) => typeof one?.sessionId === "string" && typeof one.cwd === "string");
    });
    const reading = list().catch(list);
    const entry = { sessions: reading };
    this.#listed = entry;
    reading.then(() => {
      if (this.#listed === entry) entry.at = Date.now();
    }, () => {
      if (this.#listed === entry) this.#listed = void 0;
    });
    return reading;
  }
  /** This project's conversations, newest first. */
  async sessions(root) {
    return (await this.#everything()).filter((one) => samePlace(one.cwd, root)).sort((one, other) => (Date.parse(other.updatedAt ?? "") || 0) - (Date.parse(one.updatedAt ?? "") || 0));
  }
  forget() {
    this.#listed = void 0;
  }
  async find(root, id) {
    if (!SAFE_ID.test(id)) return void 0;
    return (await this.sessions(root)).find((one) => one.sessionId === id);
  }
  /** Replays each of these conversations in one `agy acp`, unless it is kept from before and unchanged since. */
  async #load(root, found) {
    const wanted = found.filter((one) => this.#read.get(one.sessionId)?.updatedAt !== one.updatedAt);
    if (wanted.length > 0) {
      await this.#with(root, async (rpc, box) => {
        for (const one of wanted) {
          const updates = [];
          box.heard = (params) => {
            if (params.sessionId === one.sessionId) updates.push(params.update ?? {});
          };
          try {
            await rpc.request("session/load", { sessionId: one.sessionId, cwd: root, mcpServers: [] });
            this.#read.set(one.sessionId, { updatedAt: one.updatedAt, items: itemsOf(root, one.sessionId, updates) });
            if (rpc.can("close")) await rpc.request("session/close", { sessionId: one.sessionId }).catch(() => void 0);
          } catch (error) {
            this.#log("warn", "history.load.failed", { errorKind: error?.name ?? "Error", code: typeof error?.code === "number" ? error.code : null });
          }
          box.heard = () => {
          };
        }
      });
      if (this.#read.size > 200) for (const key of [...this.#read.keys()].slice(0, this.#read.size - 200)) this.#read.delete(key);
    }
    return found.map((one) => this.#read.get(one.sessionId)?.items);
  }
  /** A conversation's row on the board. The last thing said is known only once it has been read. */
  rowOf(root, session) {
    const items = this.#read.get(session.sessionId)?.updatedAt === session.updatedAt ? this.#read.get(session.sessionId).items : void 0;
    const said = items === void 0 ? void 0 : [...items].reverse().find((one) => (one.kind === "theirs" || one.kind === "mine") && one.text.trim() !== "");
    const first = items?.find((one) => one.kind === "mine");
    const title = typeof session.title === "string" && session.title.trim() !== "" ? session.title : first === void 0 ? "Untitled" : first.text;
    const updated = Date.parse(session.updatedAt ?? "");
    return {
      id: session.sessionId,
      root,
      title: firstLine(title, 80),
      stands: said === void 0 ? "" : firstLine(said.text),
      at: Number.isFinite(updated) ? updated : 0,
      driven: false,
      cwd: root
    };
  }
  async read(root, id) {
    const found = await this.find(root, id);
    if (found === void 0) return void 0;
    const [items] = await this.#load(root, [found]);
    return items === void 0 ? void 0 : { items, tasks: [] };
  }
  /**
   * The conversations in which a message says every word asked for. Reading means replaying,
   * so only the most recent few dozen of each project are searched.
   */
  async search(roots, asked) {
    const words = asked.toLowerCase().split(/\s+/).filter((word) => word !== "");
    if (words.length === 0) return [];
    const found = [];
    for (const root of roots) {
      const sessions = (await this.sessions(root).catch(() => [])).slice(0, SEARCHED_MOST);
      const all = await this.#load(root, sessions).catch(() => []);
      for (const [index, session] of sessions.entries()) {
        let count = 0;
        let last = "";
        for (const item of all[index] ?? []) {
          if (item.kind !== "mine" && item.kind !== "theirs") continue;
          const lower2 = item.text.toLowerCase();
          if (!words.every((word) => lower2.includes(word))) continue;
          count += 1;
          last = item.text;
        }
        if (count === 0) continue;
        const lower = last.toLowerCase();
        const start = Math.max(0, lower.indexOf(words[0]) - 60);
        found.push({ id: session.sessionId, root, said: `${start > 0 ? "\u2026" : ""}${last.slice(start, start + 160).replace(/\s+/g, " ").trim()}`, count });
      }
    }
    return found;
  }
  /**
   * A copy of the conversation under a new id, through session/fork.
   * agy forks the whole conversation: it takes no point to fork at, so `at` cannot be honoured.
   */
  async fork(root, id) {
    if (!SAFE_ID.test(id)) throw new Error("Antigravity CLI has no record of that conversation.");
    const fresh = await this.#with(root, async (rpc) => {
      if (!rpc.can("fork")) throw new Error("This Antigravity CLI cannot fork conversations.");
      const forked = await rpc.request("session/fork", { sessionId: id, cwd: root, mcpServers: [] });
      if (rpc.can("close")) await rpc.request("session/close", { sessionId: forked.sessionId }).catch(() => void 0);
      return forked.sessionId;
    });
    this.forget(root);
    return fresh;
  }
  /** Deletes the conversation with `agy conversations clean`, which also removes its backups. */
  async delete(root, id) {
    if (await this.find(root, id) === void 0) return false;
    await runAgy(["conversations", "clean", "--yes", id], { cwd: root, timeout: 3e4 });
    this.#read.delete(id);
    this.forget(root);
    return true;
  }
};

// src/provider.mjs
var family = "plugin:antigravity";
var external = (id) => id.startsWith(`${family}:`) ? id : `${family}:${id}`;
var native = (id) => id.startsWith(`${family}:`) ? id.slice(family.length + 1) : id;
var NAMED = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
var BARE = /https?:\/\/[^\s<>"'`)\]]+/g;
function linksIn(items) {
  const found = /* @__PURE__ */ new Map();
  for (const item of [...items].reverse()) {
    if (item.kind !== "mine" && item.kind !== "theirs") continue;
    for (const [, text = "", url = ""] of item.text.matchAll(NAMED)) if (!found.has(url)) found.set(url, text === url ? { url } : { url, text });
    for (const [bare] of item.text.matchAll(BARE)) {
      const url = bare.replace(/[.,;:!?]+$/, "");
      if (!found.has(url)) found.set(url, { url });
    }
  }
  return [...found.values()];
}
function create(context = {}) {
  const log = (level, event, fields) => {
    try {
      context?.log?.write(level, event, fields);
    } catch {
    }
  };
  const agy = new AgySessions(log);
  const history = new AgyHistory(log);
  log("info", "provider.created");
  return {
    id: family,
    family,
    name: "Antigravity CLI",
    shortName: "Antigravity",
    icon: geckit_plugin_default.provider.icon,
    iconPath: geckit_plugin_default.provider.iconPath,
    browser: "none",
    loginCommand: "agy",
    planName: "",
    available: true,
    localOnly: true,
    subscriptionOnly: false,
    images: true,
    remoteControl: false,
    nativeGoals: false,
    idleMs: 10 * 6e4,
    waitForExit: true,
    account: async () => ({ ...await agy.account(), provider: family }),
    program: () => agy.program().catch(() => void 0),
    models: () => agy.models().catch((error) => {
      log("warn", "models.failed", { errorKind: error?.name ?? "Error" });
      return void 0;
    }),
    limits: async (models) => {
      const quotas = await agy.quotas().catch((error) => {
        log("warn", "quotas.failed", { errorKind: error?.name ?? "Error" });
        return void 0;
      });
      return {
        windows: new Map(models.map((id) => [id, void 0])),
        ...quotas === void 0 ? { unavailableReason: "Antigravity CLI did not report its quota (agy usage)." } : { quotas }
      };
    },
    list: async (roots, include) => {
      const rows = [];
      for (const root of roots) {
        for (const session of await history.sessions(root).catch((error) => {
          log("warn", "history.list.failed", { errorKind: error?.name ?? "Error" });
          throw error;
        })) {
          const id = external(session.sessionId);
          if (include !== void 0 && !include(id)) continue;
          rows.push({ ...history.rowOf(root, session), id });
        }
      }
      return rows;
    },
    search: async (roots, asked) => (await history.search(roots, asked)).map((row) => ({ ...row, id: external(row.id) })),
    hidden: async () => [],
    create: async ({ root, mode, model }) => {
      const id = await agy.create(root, mode, model);
      history.forget(root);
      return external(id);
    },
    fork: async (root, id) => ({ id: external(await history.fork(root, native(id))), begun: true, items: [] }),
    has: async (root, id) => agy.fresh(native(id)) || await history.find(root, native(id)).catch(() => void 0) !== void 0,
    read: (root, id) => history.read(root, native(id)),
    links: async (root, id) => linksIn((await history.read(root, native(id)))?.items ?? []),
    goal: async () => void 0,
    setGoal: async () => void 0,
    clearGoal: async () => void 0,
    hold: (options, hear, left) => {
      const session = external(options.id);
      const driver = agy.hold({ ...options, id: native(options.id) }, (heard) => {
        for (const signal of heard.signals) {
          if (signal.kind === "started") log("info", "session.started", { session });
          if (signal.kind === "ended") {
            history.forget(options.root);
            log(signal.how === "done" || signal.how === "stopped" ? "info" : "warn", "session.turn.ended", { session, outcome: signal.how });
          }
        }
        hear({ ...heard, signals: heard.signals.map((signal) => signal.kind === "started" && signal.session !== "" ? { ...signal, session: external(signal.session) } : signal) });
      }, () => {
        log("info", "session.closed", { session });
        left();
      });
      return {
        ...driver,
        send: (...args) => {
          log("info", "message.send.requested", { session });
          driver.send(...args);
        }
      };
    },
    rename: async () => void 0,
    remote: async () => {
      throw new Error("Antigravity CLI does not support remote control from GeckIt.");
    },
    mcp: async () => void 0,
    browsers: async () => void 0,
    correct: (text, instruction, model) => agy.correct(text, instruction, model),
    setInstructions: (enabled) => keepAgyGuide(enabled),
    delete: (root, id) => history.delete(root, native(id)),
    dispose: () => {
      log("info", "provider.disposed");
      agy.dispose();
    }
  };
}
export {
  create,
  external,
  linksIn,
  native
};
