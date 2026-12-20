// Process hygiene for the Core container.
//
// On Railway the service starts with "node src/server.js", so Node is PID 1. Node only reaps the
// children it spawned itself. Helper processes that double-fork (Chrome crashpad/zygote helpers,
// Xvfb under xvfb-run, background shell jobs) get re-parented to PID 1 when their parent exits and
// stay there as zombies forever. Every zombie counts toward the container PID limit, so after enough
// inspect_creation calls every fork fails with "Resource temporarily unavailable".
//
// Fix: when this Node process is PID 1 and tini is installed, replace ourselves with tini (same PID),
// which runs the server as its child and reaps every orphan. Plus process-group cleanup for tool
// subprocesses and a pre-session sweep of stray Chrome/Blender/Xvfb processes.
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";

const IS_LINUX = process.platform === "linux";

export function ensureInitReaper() {
  if (!IS_LINUX || process.pid !== 1 || process.env.MIND_INIT_REAPER === "1") return false;
  if (typeof process.execve !== "function") return false;
  const tini = ["/usr/bin/tini", "/usr/local/bin/tini", "/sbin/tini", "/usr/sbin/tini", "/usr/bin/dumb-init", "/sbin/dumb-init"].find((p) => existsSync(p));
  if (!tini) return false;
  try {
    process.execve(tini, [tini, "--", process.execPath, ...process.execArgv, ...process.argv.slice(1)], { ...process.env, MIND_INIT_REAPER: "1" });
  } catch (e) {
    console.error("[mind-server] could not hand PID 1 to init reaper:", String(e && e.message || e));
  }
  return false;
}

export function readProcTable() {
  const rows = [];
  if (!IS_LINUX) return rows;
  let names = [];
  try { names = readdirSync("/proc"); } catch { return rows; }
  for (const d of names) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = readFileSync("/proc/" + d + "/status", "utf8");
      const stat = readFileSync("/proc/" + d + "/stat", "utf8");
      const m = /^\d+ \((.*)\) (\S) (\d+) (\d+)/.exec(stat);
      let cmd = "";
      try { cmd = readFileSync("/proc/" + d + "/cmdline", "utf8").replace(/\0/g, " ").trim(); } catch {}
      rows.push({
        pid: Number(d),
        name: (/^Name:\s*(.+)$/m.exec(st) || [])[1] || (m ? m[1] : ""),
        state: m ? m[2] : "",
        ppid: m ? Number(m[3]) : 0,
        pgid: m ? Number(m[4]) : 0,
        threads: Number((/^Threads:\s*(\d+)/m.exec(st) || [])[1] || 1),
        cmd,
      });
    } catch {}
  }
  return rows;
}

export function processSnapshot() {
  const rows = readProcTable();
  let zombies = 0, threads = 0;
  for (const r of rows) { if (r.state === "Z") zombies++; threads += r.threads; }
  let pid1 = "";
  try { pid1 = readFileSync("/proc/1/comm", "utf8").trim(); } catch {}
  let pidsMax = null, pidsCurrent = null;
  try { pidsMax = readFileSync("/sys/fs/cgroup/pids.max", "utf8").trim(); } catch {}
  try { pidsCurrent = readFileSync("/sys/fs/cgroup/pids.current", "utf8").trim(); } catch {}
  return { pid1, processes: rows.length, zombies, threads, pidsMax, pidsCurrent };
}

// ---------- process groups ----------
export function killGroup(pid, signal = "SIGKILL") {
  if (!pid) return;
  if (IS_LINUX) {
    try { process.kill(-pid, signal); return; } catch {}
  }
  try { process.kill(pid, signal); } catch {}
}

// Async replacement for execFileSync that runs the command in its own process group and kills the
// whole group (background jobs and grandchildren included) when it exits, times out, or errors.
export function runCaptured(bin, args, { cwd, env, timeout = 30000, maxBuffer = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env, detached: IS_LINUX, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      resolve({ ok: false, code: null, signal: null, timedOut: false, stdout: "", stderr: "", error: err });
      return;
    }
    let stdout = "", stderr = "";
    let timedOut = false;
    let done = false;
    const cap = (s, d) => { s += d.toString("utf8"); return s.length > maxBuffer ? s.slice(-maxBuffer) : s; };
    child.stdout.on("data", (d) => { stdout = cap(stdout, d); });
    child.stderr.on("data", (d) => { stderr = cap(stderr, d); });
    let killTimer = null;
    const timer = timeout > 0 ? setTimeout(() => {
      timedOut = true;
      killGroup(child.pid, "SIGTERM");
      killTimer = setTimeout(() => killGroup(child.pid, "SIGKILL"), 1500);
    }, timeout) : null;
    const finish = (code, signal, error) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      killGroup(child.pid, "SIGKILL");
      resolve({ ok: !error && !timedOut && code === 0, code, signal, timedOut, stdout, stderr, error: error || null });
    };
    child.on("error", (err) => finish(null, null, err));
    // "exit" fires when the direct child ends even if a background grandchild still holds the pipes.
    child.on("exit", (code, signal) => { setTimeout(() => finish(code, signal, null), 50); });
    child.on("close", (code, signal) => finish(code, signal, null));
  });
}

export function describeFailure(bin, args, res) {
  const cmdline = [bin, ...args].join(" ");
  if (res.error) return "Command failed: " + cmdline + "\n" + String(res.error.message || res.error);
  if (res.timedOut) return "Command timed out after " + "limit: " + cmdline;
  return "Command failed: " + cmdline;
}

// Stop a browser launched with detached:true: SIGTERM its group, then SIGKILL the whole group.
export async function stopDetachedTree(proc, { graceMs = 1500 } = {}) {
  if (!proc || !proc.pid) return;
  const exited = proc.exitCode !== null || proc.signalCode !== null;
  if (!exited) {
    killGroup(proc.pid, "SIGTERM");
    await Promise.race([
      new Promise((r) => proc.once("exit", r)),
      new Promise((r) => setTimeout(r, graceMs)),
    ]);
  }
  killGroup(proc.pid, "SIGKILL");
}

// ---------- stray process sweep ----------
export function cleanupStrayProcesses({ log = () => {} } = {}) {
  if (!IS_LINUX) return { killed: 0, zombies: 0 };
  const rows = readProcTable();
  const protect = new Set([1, process.pid]);
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  let p = process.pid;
  while (p && byPid.has(p)) { protect.add(p); p = byPid.get(p).ppid; if (protect.has(p)) break; }
  // Also protect descendants of this process that are not browser/blender helpers? The sweep only runs
  // when no session is active, so any headless Chrome/Blender/Xvfb left alive is an orphan.
  const zombies = rows.filter((r) => r.state === "Z").length;
  let killed = 0;
  for (const r of rows) {
    if (protect.has(r.pid) || r.state === "Z") continue;
    const text = (r.cmd || "") + " " + (r.name || "");
    const isHeadlessChrome = /chrom/i.test(text) && (/--headless/.test(text) || /crashpad/.test(text) || /--type=/.test(text));
    const isBlender = /(^|\/|\s)blender(\s|$)/.test(r.cmd || "") || r.name === "blender";
    const isXvfb = r.name === "Xvfb" || /(^|\/)xvfb-run(\s|$)/.test(r.cmd || "");
    if (!(isHeadlessChrome || isBlender || isXvfb)) continue;
    try { process.kill(r.pid, "SIGKILL"); killed++; } catch {}
  }
  if (killed || zombies) log("process sweep: killed " + killed + " stray process(es), zombies present " + zombies);
  return { killed, zombies };
}
