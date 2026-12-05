import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import terminalStatusTitle from "./index.js";

const agentDir = new URL(`file://${process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent")}/`);
const release = readFileSync(new URL("install/current-version", agentDir), "utf8").trim();
const { createEventBus } = await import(new URL(`install/releases/${release}/node_modules/@earendil-works/pi-coding-agent/dist/index.js`, agentDir));
const events = createEventBus();
const handlers = new Map();
const titles = [];
let sessionId = "first";
let sessionName;
const fixture = mkdtempSync(join(tmpdir(), "pi-title-"));
const repo = join(fixture, "project");
const worktree = join(fixture, "b54948d0-67d0-4dd6-a7de-b6f95973a859");
const git = (...args) => execFileSync("git", args, { cwd: fixture, stdio: "ignore" });

const ctx = {
  mode: "tui",
  cwd: "/repo",
  sessionManager: { getSessionId: () => sessionId },
  ui: { setTitle: title => titles.push(title) },
};
const fire = (name, event = {}, context = ctx) => handlers.get(name)(event, context);
const child = (status) => ({ id: `child-${status}`, taskId: "task", status, coordinator: false, startedAt: 0, turns: 0 });
const activity = (active, id = sessionId, commands = 0) =>
  events.emit("dev/work-view", {
    sessionId: id,
    children: active ? [child("completed"), child("waiting")] : [child("completed"), child("failed")],
    commands: { running: commands },
    blocks: { agentsBlocked: false, reactivationSuspended: false },
  });
const last = () => titles.at(-1);
const spinning = () => assert.match(last(), /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] \| repo$/u);

mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
try {
  terminalStatusTitle({
    on: (name, handler) => handlers.set(name, handler),
    getSessionName: () => sessionName,
    events,
  });
  await fire("session_start", {}, { ...ctx, mode: "print" });
  await fire("agent_start", {}, { ...ctx, mode: "print" });
  await fire("agent_settled", {}, { ...ctx, mode: "print" });
  assert.equal(titles.length, 0, "non-TUI sessions never write titles");
  activity(true);
  await fire("session_start");
  mock.timers.tick(0);
  spinning();
  await fire("agent_start");
  await fire("agent_settled");
  spinning();
  const frame = last();
  mock.timers.tick(120);
  spinning();
  assert.notEqual(last(), frame);
  activity(false, "another-session");
  spinning();
  const beforeNoopViews = titles.length;
  activity(true);
  activity(true);
  assert.equal(titles.length, beforeNoopViews, "unchanged active dev/work-view events do not rewrite the title");
  activity(false);
  assert.equal(last(), "✓ | repo");
  const beforeNoopIdleViews = titles.length;
  activity(false);
  activity(false);
  assert.equal(titles.length, beforeNoopIdleViews, "unchanged idle dev/work-view events do not rewrite the title");
  activity(true);
  spinning();
  await fire("agent_start");
  activity(false);
  spinning();
  await fire("agent_settled");
  assert.equal(last(), "✓ | repo");
  await fire("session_shutdown");
  const written = titles.length;
  mock.timers.tick(1000);
  assert.equal(titles.length, written);
  sessionId = "second";
  const beforeSecondStart = titles.length;
  await fire("session_start");
  assert.equal(titles.length, beforeSecondStart + 1, "session_start writes initial title");
  mock.timers.tick(0);
  assert.equal(titles.length, beforeSecondStart + 2, "session_start deferred write still overrides Pi startup title");
  assert.equal(last(), "○ | repo");
  activity(true, "first");
  assert.equal(last(), "○ | repo");
  await fire("agent_start");
  await fire("agent_settled");
  assert.equal(last(), "✓ | repo");
  await fire("agent_start");
  const whileLeadWorking = titles.length;
  activity(true);
  assert.equal(titles.length, whileLeadWorking, "starting background work while already working does not rewrite the same title");
  await fire("agent_settled", { aborted: true });
  spinning();
  activity(false);
  assert.equal(last(), "○ | repo");
  await fire("agent_start");
  activity(false, sessionId, 1);
  await fire("agent_settled");
  spinning();
  activity(false, "another-session", 0);
  spinning();
  activity(false, sessionId, 0);
  assert.equal(last(), "✓ | repo");
  events.emit("dev/work-view", { sessionId, children: [], commands: { running: "one" } });
  assert.equal(last(), "✓ | repo");
  console.log("ok - a running local command keeps the title spinning after the lead settles, until it ends");
  await fire("agent_start");
  await fire("agent_settled", { aborted: true });
  events.emit("dev/work-view", { sessionId, children: "not a list" });
  events.emit("dev/work-view", null);
  assert.equal(last(), "○ | repo");
  console.log("ok - malformed views are ignored");
  console.log("ok - title spins for lead or work children, distinguishes cancellation from completion, filters sessions and stops timers at shutdown");

  git("init", repo);
  git("-C", repo, "-c", "user.name=Title Test", "-c", "user.email=title@example.invalid", "-c", "core.hooksPath=/dev/null", "commit", "--allow-empty", "-m", "fixture");
  git("-C", repo, "-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", worktree);
  const nested = join(worktree, "nested");
  mkdirSync(nested);
  const plain = join(fixture, "notes");
  mkdirSync(plain);
  for (const cwd of [repo, worktree, nested]) {
    ctx.cwd = cwd;
    await fire("agent_start");
    await fire("agent_settled");
    assert.equal(last(), "✓ | project");
  }
  sessionName = "Titoli delle sessioni";
  await fire("agent_start");
  await fire("agent_settled");
  assert.equal(last(), "✓ | Titoli delle sessioni");
  sessionName = " ";
  await fire("agent_start");
  await fire("agent_settled");
  assert.equal(last(), "✓ | project");
  ctx.cwd = plain;
  await fire("session_shutdown");
  await fire("session_start");
  mock.timers.tick(0);
  assert.equal(last(), "○ | notes");
  console.log("ok - repository name survives worktree and subdirectory changes, manual names win, non-Git folders retain their name");
} finally {
  await fire("session_shutdown");
  events.clear();
  mock.timers.reset();
  rmSync(fixture, { recursive: true, force: true });
}
