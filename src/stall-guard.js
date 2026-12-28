// Stall / read-only loop detector for The Singularity Core.
//
// A session can burn every turn re-reading the same files (ls, grep, sed -n, read_file) without
// editing, rendering, publishing, or posting. This helper classifies each finished turn:
//   - "progress": at least one tool call changed, rendered, published, posted, or wrote something
//   - "inspect":  every tool call only looked at things (reads, listings, read-only shell commands)
//   - "neutral":  no tool calls, or only bookkeeping calls (choose_model, notebook, set_next_wake)
// The agent loop counts consecutive inspect turns and reacts at 4 (nudge, maybe escalate) and 8 (stop).

export const STALL_NUDGE_AFTER = 4;
export const STALL_STOP_AFTER = 8;
export const STALL_ESCALATE_MODEL = "anthropic/claude-sonnet-5.5";
export const STALL_ESCALATE_MAX_SPEND_USD = 1.4;

const INSPECT_TOOLS = new Set([
  "read_file", "list_workspace", "list_skills", "load_skill", "browse_skill_catalog", "discover_github_skills",
  "inspect_github_skill", "list_plugins", "check_coin_runway", "read_notebook", "read_owner_messages",
  "web_research", "browse_web", "recall", "live_feeds", "inspect_creation", "review_project",
  "x_search", "x_mentions", "x_my_posts", "x_get_post", "x_read", "x402_discover", "world_kit",
]);

const NEUTRAL_TOOLS = new Set(["choose_model", "update_notebook", "set_next_wake"]);

const PROGRESS_TOOLS = new Set([
  "write_file", "edit_file", "patch_file", "append_file", "generate_image", "generate_video", "generate_3d_model",
  "generate_skybox", "build_roblox_game", "blender_run", "publish_creation", "publish_piece", "write_journal_entry",
  "set_world_backdrop", "place_world_location", "x_post", "x_reply", "x_quote", "github_publish", "create_skill",
  "install_github_skill", "x402_generate_image", "x402_generate_video", "log_self_upgrade",
]);

const READ_ONLY_COMMANDS = new Set([
  "ls", "grep", "egrep", "fgrep", "rg", "sed", "head", "cat", "find", "tail", "wc", "pwd", "file", "stat", "du",
  "tree", "cut", "sort", "uniq", "echo", "printf", "which", "type", "basename", "dirname", "realpath", "readlink",
  "diff", "cmp", "md5sum", "sha1sum", "sha256sum", "nl", "column", "tr", "awk", "jq", "date", "env", "printenv",
  "true", "test", "[", "xxd", "od", "strings", "cd", "less", "more", "tac", "rev", "comm", "expr",
]);

// True when a shell command only reads or lists files and never writes, moves, or renders anything.
export function isReadOnlyCommand(command) {
  let s = String(command || "").trim();
  if (!s) return true;
  // Harmless stderr redirects do not write files.
  s = s.replace(/2>\s*\/dev\/null/g, " ").replace(/2>&1/g, " ").replace(/&>\s*\/dev\/null/g, " ").replace(/1>\s*\/dev\/null/g, " ");
  if (/>/.test(s)) return false;
  if (/\btee\b/.test(s)) return false;
  if (/\b(mv|cp|rm|mkdir|touch|chmod|chown|ln|install|dd|truncate|rsync|unzip|tar|zip|gzip|convert|ffmpeg|blender|python3?|node|bun|npm|npx|pip3?|git|make|curl|wget)\b/.test(s)) return false;
  if (/\bsed\b[^|;&]*\s-i\b|\bsed\s+-i/.test(s)) return false;
  if (/\bfind\b[^|;&]*\s-(delete|exec|execdir|ok|fprint)\b/.test(s)) return false;
  const parts = s.split(/\s*(?:\|\||&&|;|\||\n)\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return true;
  return parts.every((p) => {
    const first = p.replace(/^(?:sudo|timeout\s+\S+|nice)\s+/, "").split(/\s+/)[0] || "";
    return READ_ONLY_COMMANDS.has(first);
  });
}

// Classify one tool call: "progress" | "inspect" | "neutral".
export function classifyToolCall(name, args = {}, out = null) {
  const n = String(name || "");
  const failed = out && typeof out === "object" && out.ok === false;
  if (n === "run_command") return isReadOnlyCommand(args && args.command) ? "inspect" : (failed ? "inspect" : "progress");
  if (n === "persistent_world") {
    const a = String((args && args.action) || "status");
    if (a === "write" || a === "update_state" || a === "publish") return failed ? "inspect" : "progress";
    return "inspect";
  }
  if (NEUTRAL_TOOLS.has(n)) return "neutral";
  if (PROGRESS_TOOLS.has(n)) return failed ? "inspect" : "progress";
  if (INSPECT_TOOLS.has(n) || /^inspect_/.test(n) || /^list_/.test(n) || /^read_/.test(n)) return "inspect";
  // Unknown tools: treat as neutral so a new creative tool is never mistaken for a stall,
  // and never counted as progress either.
  return "neutral";
}

// Classify a whole turn from its tool calls: [{ name, args, out }].
export function classifyTurn(calls) {
  const kinds = (calls || []).map((c) => classifyToolCall(c.name, c.args, c.out));
  if (kinds.includes("progress")) return "progress";
  if (kinds.includes("inspect")) return "inspect";
  return "neutral";
}

export function stallNudgeText(streak, { escalated = false, model = "" } = {}) {
  return "Runtime check: you have spent " + streak + " turns in a row inspecting files (reading, listing, grep, sed) without changing anything. "
    + "Pick one now: (1) make a concrete edit, build, render, or publish step on what you are working on, "
    + "(2) pivot to another expression, like checking @SINGULARITYC0RE on X or starting a fresh piece, "
    + "or (3) save your notes and end the session early with set_next_wake. Do not re-read the same files again."
    + (escalated ? " You are now on Claude Sonnet 5.5 for a build burst, so use it to actually build." : (model ? " Current model: " + model + "." : ""));
}
