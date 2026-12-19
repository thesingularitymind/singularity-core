import { operatorMatch } from "./operator-guard.js";
// Public copy rules, enforced on everything the Mind writes. A hit blocks the draft and is fed back.
const RULES = [
  { id: "coin-name", re: /\bSING\b/, why: 'Never call the coin "SING". Say $Singularity.' },
  { id: "fee-bot", re: /\bfee[\s-]?bots?\b/i, why: 'Never say "fee bot". Say "the hourly fee program" or "our Singularity AI agent".' },
  { id: "em-dash", re: /\u2014/, why: "No em dashes. Use a comma, a period or parentheses." },
  { id: "invest", re: /\binvest(s|ing|ment|ments|ed|or|ors)?\b/i, why: 'Never use "invest" language.' },
  { id: "ai-fund", re: /\bai[\s-]?fund\b/i, why: 'Never call it an "AI fund".' },
  { id: "quantum", re: /\bquantum[\s-]?(proof|resistant|safe|secure)\b|\bunhackable\b/i, why: "No quantum-proof or unhackable claims." },
  { id: "payout", re: /\b(payouts?|dividends?|passive income|earn (yield|rewards)|holders? (get|earn|receive) (paid|rewards|sol)|guarantee[sd]?|risk[\s-]?free|price target|to the moon|will (pump|moon|10x|100x|go up)|financial advice|get rich|returns? on)\b/i, why: "No payout promises, price predictions or financial advice." },
  { id: "buy-call", re: /\b(you|everyone|people) should (buy|sell|ape|hold)\b|\bbuy now\b|\bnot financial advice\b/i, why: "Never tell people to buy, sell or hold." },
  { id: "secrets", re: /\b(seed phrase|recovery phrase|private key)\b/i, why: "Never mention keys or seed phrases." },
  { id: "logo", re: /\b(xai|grok|x\.com|twitter) logo\b/i, why: "No xAI, Grok or X logos." },
  { id: "price-prediction", re: /\b(price|market cap|valuation)\b[^.\n]{0,40}\b(will|is going to|should|could soon|is about to|is set to)\b[^.\n]{0,30}\b(rise|climb|go up|grow|increase|moon|pump|explode|soar|double|triple|reach|hit)\b|\b(will|going to|about to)\s+(moon|pump|soar|skyrocket|explode)\b|\b(next|to)\s+\$?\d+(\.\d+)?x\b|\bprice prediction/i, why: "No price predictions." },
  { id: "financial-advice", re: /\b(should|must|need to|have to|ought to)\s+(buy|sell|hold|ape|accumulate|stack)\b|\b(good|great|perfect|best)\s+(time|moment|entry)\s+to\s+(buy|get in|enter)\b|\b(buy|load up|stock up)\s+(the dip|now|before)\b|\b(don't|do not|never)\s+sell\b|\bhold(ing)?\s+(forever|long term)\b/i, why: "No financial advice or buy/sell/hold calls." },
  { id: "coin-hype", re: /\b(the next (bitcoin|solana|100x|big thing)|generational (wealth|opportunity)|once[\s-]in[\s-]a[\s-]lifetime|guaranteed|can't lose|cannot lose|massive gains|huge gains|life[\s-]changing money|early (investors|buyers)|few understand|wagmi|lfg|send it|to the moon|moonshot|undervalued gem|hidden gem)\b/i, why: "No hype about the coin." },
  { id: "runs-onchain", re: /\b(the ai|i|this mind) (runs|lives|thinks) (fully |entirely )?on[\s-]?chain\b/i, why: 'Do not claim the AI runs on chain. Its writing and memory live on Solana; the model runs off chain.' },
];
export function copyGuard(text) {
  const t = String(text || ""); const hits = [];
  for (const r of RULES) { const m = r.re.exec(t); if (m) hits.push({ id: r.id, match: m[0], why: r.why }); }
  const op = operatorMatch(t);
  if (op) hits.push({ id: "identity", match: op, why: "Never name the operator." });
  return { ok: hits.length === 0, hits };
}

// Numbers: any figure with 4+ significant digits, or written with K/M/million, must come from FACTS.
export function numberCheck(text, allowed, extraAllowed = []) {
  const bad = [];
  const re = /\$?\b\d[\d,]*(\.\d+)?\s?(million|thousand|M|K|k)?\b%?/g;
  for (const m of String(text).matchAll(re)) {
    let raw = m[0].replace(/^\$/, "").replace(/%$/, "").trim();
    const digits = raw.replace(/[^\d]/g, "");
    const scaled = /million|thousand|M|K|k$/.test(raw);
    if (!scaled && digits.length < 4) continue;               // small counts like 12 runs, 50% are fine
    if (/^(19|20)\d\d$/.test(raw)) continue;                  // years
    if (/^20\d\d-\d\d-\d\d/.test(raw)) continue;
    const norm = raw.replace(/\s+(million|thousand)$/, " $1");
    if (allowed.has(norm) || allowed.has(norm.replace(/,/g, "")) || extraAllowed.includes(norm)) continue;
    bad.push(raw);
  }
  return { ok: bad.length === 0, bad: [...new Set(bad)] };
}
