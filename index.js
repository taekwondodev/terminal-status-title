import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const DEFAULT_TITLE = "dev";
const MAX_TITLE_LENGTH = 40;
const SPINNER_INTERVAL_MS = 120;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function truncateTitle(title) {
  if (title.length <= MAX_TITLE_LENGTH) return title;
  return title.slice(0, MAX_TITLE_LENGTH - 3) + "...";
}

function getSessionName(pi) {
  const name = pi.getSessionName();
  return typeof name === "string" ? name.trim() : "";
}

function getProjectName(cwd) {
  if (!cwd) return DEFAULT_TITLE;

  const start = resolve(cwd);
  for (let dir = start; ; dir = dirname(dir)) {
    const dotGit = join(dir, ".git");
    let info;
    try {
      info = statSync(dotGit);
    } catch {
      info = undefined;
    }
    if (info?.isDirectory()) return basename(dir) || DEFAULT_TITLE;
    if (info?.isFile()) {
      try {
        const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"))?.[1]?.trim();
        if (pointer) {
          const gitDir = resolve(dir, pointer);
          let common = gitDir;
          try {
            const commonRef = readFileSync(join(gitDir, "commondir"), "utf8").trim();
            if (commonRef) common = resolve(gitDir, commonRef);
          } catch {}
          // Linked worktrees share the original repository's .git directory.
          return basename(basename(common) === ".git" ? dirname(common) : dir) || DEFAULT_TITLE;
        }
      } catch {}
      return basename(dir) || DEFAULT_TITLE;
    }
    const parent = dirname(dir);
    if (parent === dir) return basename(start) || DEFAULT_TITLE;
  }
}

function statusIndicator(status, spinnerFrame) {
  if (status === "working") return SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];
  if (status === "done") return "✓";
  return "○";
}

function formatTitle(pi, projectName, status, spinnerFrame) {
  const rawTitle = getSessionName(pi) || projectName;
  return `${statusIndicator(status, spinnerFrame)} | ${truncateTitle(rawTitle)}`;
}

export default function terminalStatusTitle(pi) {
  let status = "idle";
  let leadStatus = "idle";
  let workActivity;
  let spinnerFrame = 0;
  let spinnerInterval;
  let deferredWrite;
  let active;
  let projectCwd;
  let projectName = DEFAULT_TITLE;
  let lastTitle;

  function clearDeferredWrite() {
    if (!deferredWrite) return;
    clearTimeout(deferredWrite);
    deferredWrite = undefined;
  }

  function writeTitle(ctx = active, force = false) {
    if (!ctx) return;

    active = ctx;
    if (projectCwd !== ctx.cwd) {
      projectName = getProjectName(ctx.cwd);
      projectCwd = ctx.cwd;
    }
    const nextTitle = formatTitle(pi, projectName, status, spinnerFrame);
    if (!force && nextTitle === lastTitle) return;
    lastTitle = nextTitle;
    ctx.ui.setTitle(nextTitle);
  }

  function stopSpinner() {
    if (!spinnerInterval) return;
    clearInterval(spinnerInterval);
    spinnerInterval = undefined;
    spinnerFrame = 0;
  }

  function startSpinner(ctx) {
    if (!ctx || spinnerInterval) return;

    spinnerFrame = 0;
    spinnerInterval = setInterval(() => {
      if (status !== "working") {
        stopSpinner();
        return;
      }

      spinnerFrame = (spinnerFrame + 1) % SPINNER_FRAMES.length;
      writeTitle();
    }, SPINNER_INTERVAL_MS);
    spinnerInterval.unref();
  }

  function setStatus(nextStatus, ctx) {
    if (status === nextStatus && active === ctx) {
      writeTitle(ctx);
      return;
    }
    clearDeferredWrite();
    status = nextStatus;
    active = ctx;

    if (status === "working") {
      startSpinner(ctx);
    } else {
      stopSpinner();
    }

    writeTitle(ctx);
  }

  function refreshStatus(ctx = active) {
    if (!ctx) return;
    const workActive = workActivity?.sessionId === ctx.sessionManager.getSessionId() && workActivity.active;
    setStatus(workActive ? "working" : leadStatus, ctx);
  }

  // Dev keeps finished children in the view until the owner's next message, so a child
  // is active only while it is running or waiting. A running local command counts as
  // well: its outcome resumes the lead just as a child's does.
  pi.events.on("dev/work-view", (view) => {
    if (!view || typeof view.sessionId !== "string" || !Array.isArray(view.children)) return;
    if (active && view.sessionId !== active.sessionManager.getSessionId()) return;
    const nextActive =
      view.children.some((child) => child?.status === "running" || child?.status === "waiting") ||
      (typeof view.commands?.running === "number" && view.commands.running > 0);
    if (workActivity?.sessionId === view.sessionId && workActivity.active === nextActive) return;
    workActivity = { sessionId: view.sessionId, active: nextActive };
    refreshStatus();
  });

  function scheduleWrite(ctx) {
    clearDeferredWrite();
    deferredWrite = setTimeout(() => {
      deferredWrite = undefined;
      writeTitle(ctx, true);
    }, 0);
    deferredWrite.unref();
  }

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    leadStatus = "idle";
    if (workActivity?.sessionId !== ctx.sessionManager.getSessionId()) workActivity = undefined;
    refreshStatus(ctx);
    scheduleWrite(ctx);
  });

  pi.on("agent_start", (_event, ctx) => {
    if (!active) return;
    leadStatus = "working";
    refreshStatus(ctx);
  });

  pi.on("agent_settled", (event, ctx) => {
    if (!active) return;
    leadStatus = event.aborted ? "idle" : "done";
    refreshStatus(ctx);
  });

  pi.on("session_shutdown", () => {
    clearDeferredWrite();
    stopSpinner();
    active = undefined;
    projectCwd = undefined;
    projectName = DEFAULT_TITLE;
    workActivity = undefined;
    leadStatus = "idle";
    status = "idle";
    lastTitle = undefined;
  });
}
