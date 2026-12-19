// Operator privacy guard. The operator's name and handles are never stored in plaintext in this
// repository: only salted SHA-256 digests of the normalized forms are kept. Extra names can be added at
// runtime with OPERATOR_BLOCKLIST (comma separated), which lives only in the server environment.
import { createHash } from "node:crypto";

const SALT = "singularity-mind-operator:";
const DIGESTS = new Set([
  "638d732501643c0cb7434cd023fc5f4f2d217cbbcc310ec6092c7b8cab3471c7",
  "673e5a36cec79c9186f8ce092a447f8185fcf3a4f197fed59b91142be1a581da",
  "824a16e7d921fee772d8f54a519b0bc5c3e8cf6baf9f3d7185023449f54270e4",
]);

const digest = (s) => createHash("sha256").update(SALT + s).digest("hex");

function extraPhrases(env = process.env) {
  return String(env.OPERATOR_BLOCKLIST || "")
    .split(",")
    .map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim())
    .filter(Boolean);
}

// Returns the matched text if the input names the operator, otherwise null.
export function operatorMatch(text, env = process.env) {
  const tokens = String(text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const extra = extraPhrases(env).map((p) => p.split(" "));
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 1; n <= 3 && i + n <= tokens.length; n++) {
      const span = tokens.slice(i, i + n);
      const joined = span.join("");
      const spaced = span.join(" ");
      if (DIGESTS.has(digest(joined)) || DIGESTS.has(digest(spaced))) return spaced;
      for (const e of extra) {
        if (e.length === n && e.every((t, k) => t === span[k])) return spaced;
        if (e.join("") === joined) return spaced;
      }
    }
  }
  return null;
}
