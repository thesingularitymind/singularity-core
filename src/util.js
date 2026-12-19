// Small shared helpers: time zones, rounding, fetch with timeout.
export const nyDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
export const nyTime = (d) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(d);
export const addDays = (dateStr, n) => new Date(Date.parse(dateStr + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
export const r2 = (n) => (n == null || !isFinite(n) ? null : Math.round(n * 100) / 100);
export const r4 = (n) => (n == null || !isFinite(n) ? null : Math.round(n * 1e4) / 1e4);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// UTC instant of 00:00 New York at the start of YYYY-MM-DD (DST safe).
export function nyMidnightUtc(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  let guess = Date.UTC(y, m - 1, d, 5);
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
    const diff = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - Date.UTC(y, m - 1, d, 0, 0);
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

// fetch JSON with a hard timeout and at most `retries` extra tries (backoff). Never loops forever.
export async function getJson(url, { timeoutMs = 20000, retries = 2, fetchImpl = fetch } = {}) {
  let last;
  for (let i = 0; i <= retries; i++) {
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
      if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e; if (i < retries) await sleep(1000 * 2 ** i); }
  }
  throw last;
}
