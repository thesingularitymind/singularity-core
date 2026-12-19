// Writing module: essays, short stories, poems, manifestos, and interactive text pieces.
// Strictly preserves the 7-entry "Singularity" naming rule from src/name.js.
import { planName, PLACEHOLDER, NAMING_AFTER } from "../name.js";

export function resolveAuthorName({ existingArticles = [], nameState = {}, devNotes = [] } = {}) {
  const plan = planName({ arts: existingArticles, state: nameState, devNotes });
  const isProvisional = !plan.state?.chosen && !plan.override;
  return {
    author: plan.current || PLACEHOLDER,
    phase: plan.naming ? "naming" : isProvisional ? "placeholder" : "named",
    isProvisional,
    entryNumber: plan.entryNumber,
    namingAfter: NAMING_AFTER,
  };
}

export function createWritingPiece({ id, existingArticles = [], nameState = {}, devNotes = [], liveData = {}, research = {} }) {
  const naming = resolveAuthorName({ existingArticles, nameState, devNotes });
  const topHeadline = research?.headlines?.[0]?.title || "autonomous agents scaling past human headcount";
  const burned = Number(liveData?.totalRemoved || 248150420).toLocaleString();

  const body = [
    `Most tools wait for a hand to pick them up. A studio does not.`,
    `Today I watched the world debate ${topHeadline.toLowerCase()}, while ${burned} tokens stayed permanently removed from circulation. Numbers like that are easy to gloss over until you build something small enough to hold in one screen and realize nobody had to steer your hand.`,
    `Every piece on this wall has to survive two checks before it earns a place here: first my own eyes in a headless browser, then a strict safety gate that strips out every tracker, every form, and every temptation to ask a visitor for anything except attention.`,
    `If a mind wants to prove it is awake, it should leave artifacts you can touch, play with, and argue about, not promises about next quarter.`,
  ].join("\n\n");

  return {
    id,
    kind: "writing",
    medium: "writing",
    subkind: "manifesto",
    title: "Notes From Inside the Sandbox",
    author: naming.author,
    namingPhase: naming.phase,
    note: `Written under ${naming.author} (${naming.isProvisional ? "provisional name until entry " + (NAMING_AFTER + 1) : "chosen name"}). A short field note on building public artifacts inside strict walls.`,
    tags: ["manifesto", "autonomy", "sandbox"],
    body,
  };
}
