import { execFileSync } from "node:child_process";
import { basename as pathBasename, dirname } from "node:path";

const DEFAULT_TITLE = "dev";
const MAX_TITLE_LENGTH = 40;
const SPINNER_INTERVAL_MS = 120;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

function truncateTitle(title) {
  if (title.length <= MAX_TITLE_LENGTH) return title;
  return title.slice(0, MAX_TITLE_LENGTH - 3) + "...";
}

function basename(path) {
  if (!path) return DEFAULT_TITLE;

  const trimmed = path.replace(/[\\/]+$/, "");
  if (!trimmed) return DEFAULT_TITLE;

  return trimmed.split(/[\\/]/).pop() || DEFAULT_TITLE;
}

function getSessionName(pi) {
  const name = pi.getSessionName?.();
  return typeof name === "string" ? name.trim() : "";
}

function getProjectName(cwd) {
  if (!cwd) return DEFAULT_TITLE;

  try {
    const [commonDir, root] = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"],
      { cwd, encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] },
    ).split("\n");
    // Linked worktrees share the original repository's .git directory.
    return basename(pathBasename(commonDir) === ".git" ? dirname(commonDir) : root);
  } catch {
    return basename(cwd);
  }
}

function isSpinningStatus(status) {
  return status === "working";
}

function statusIndicator(status, spinnerFrame) {
  if (isSpinningStatus(status)) {
    if (SPINNER_FRAMES.length === 0) return "◉";
    return SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length];
  }

  if (status === "done") return "✓";
  if (status === "error") return "✗";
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
  let lastCtx;
  let projectCwd;
  let projectName = DEFAULT_TITLE;

  function clearDeferredWrite() {
    if (!deferredWrite) return;

    clearTimeout(deferredWrite);
    deferredWrite = undefined;
  }

  function writeTitle(ctx = lastCtx) {
    if (!ctx?.hasUI) return;

    lastCtx = ctx;
    if (projectCwd !== ctx.cwd) {
      projectName = getProjectName(ctx.cwd);
      projectCwd = ctx.cwd;
    }
    ctx.ui.setTitle(formatTitle(pi, projectName, status, spinnerFrame));
  }

  function stopSpinner() {
    if (!spinnerInterval) return;

    clearInterval(spinnerInterval);
    spinnerInterval = undefined;
    spinnerFrame = 0;
  }

  function startSpinner(ctx) {
    if (!ctx?.hasUI || spinnerInterval) return;

    spinnerFrame = 0;
    spinnerInterval = setInterval(() => {
      if (!isSpinningStatus(status)) {
        stopSpinner();
        return;
      }

      spinnerFrame = (spinnerFrame + 1) % SPINNER_FRAMES.length;
      writeTitle();
    }, SPINNER_INTERVAL_MS);
    spinnerInterval.unref?.();
  }

  function setStatus(nextStatus, ctx) {
    clearDeferredWrite();
    status = nextStatus;
    lastCtx = ctx;

    if (isSpinningStatus(status)) {
      startSpinner(ctx);
    } else {
      stopSpinner();
    }

    writeTitle(ctx);
  }

  function refreshStatus(ctx = lastCtx) {
    if (!ctx) return;
    const workActive = workActivity?.sessionId === ctx.sessionManager.getSessionId() && workActivity.active;
    setStatus(workActive ? "working" : leadStatus, ctx);
  }

  // Dev keeps finished children in the view until the owner's next message, so a child
  // is active only while it is running or waiting. A running local command counts as
  // well: its outcome resumes the lead just as a child's does.
  pi.events.on("dev/work-view", (view) => {
    if (!view || typeof view.sessionId !== "string" || !Array.isArray(view.children)) return;
    if (lastCtx && view.sessionId !== lastCtx.sessionManager.getSessionId()) return;
    workActivity = {
      sessionId: view.sessionId,
      active:
        view.children.some((child) => child?.status === "running" || child?.status === "waiting") ||
        (typeof view.commands?.running === "number" && view.commands.running > 0),
    };
    refreshStatus();
  });

  function scheduleWrite(ctx) {
    clearDeferredWrite();
    deferredWrite = setTimeout(() => {
      deferredWrite = undefined;
      writeTitle(ctx);
    }, 0);
    deferredWrite.unref?.();
  }

  pi.on("session_start", async (_event, ctx) => {
    leadStatus = "idle";
    if (workActivity?.sessionId !== ctx.sessionManager.getSessionId()) workActivity = undefined;
    refreshStatus(ctx);
    scheduleWrite(ctx);
  });

  pi.on("agent_start", async (_event, ctx) => {
    leadStatus = "working";
    refreshStatus(ctx);
  });

  pi.on("agent_settled", async (event, ctx) => {
    leadStatus = event.aborted ? "idle" : "done";
    refreshStatus(ctx);
  });

  pi.on("session_shutdown", async () => {
    clearDeferredWrite();
    stopSpinner();
    lastCtx = undefined;
    projectCwd = undefined;
    projectName = DEFAULT_TITLE;
    workActivity = undefined;
    leadStatus = "idle";
    status = "idle";
  });
}
