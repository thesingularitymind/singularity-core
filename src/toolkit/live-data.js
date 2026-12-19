// Read-only live token stats loader for creative inspiration.
// Fetches https://singularity-levels.up.railway.app/api/mind-stats (never mutates anything).
const DEFAULT_STATS_URL = "https://singularity-levels.up.railway.app/api/mind-stats";

export async function fetchLiveData({ statsUrl = DEFAULT_STATS_URL, timeoutMs = 8000, offline = false } = {}) {
  if (offline) {
    return {
      source: "offline-snapshot",
      fetchedAt: new Date().toISOString(),
      totalRemoved: 248150420,
      runs24h: 24,
      claimedSol24h: 14.82,
      burnedTokens24h: 4920110,
      lpLockedSol24h: 4.45,
      pulse: "steady-burn",
    };
  }
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(statsUrl, { signal: ctl.signal, headers: { accept: "application/json" } });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const runs = Array.isArray(data?.runs) ? data.runs : [];
    const cutoff = Date.now() - 24 * 3600e3;
    const recent = runs.filter((r) => new Date(r.startedAt).getTime() >= cutoff);
    const claimedSol24h = Number(recent.reduce((a, r) => a + (Number(r.claimSol) || 0), 0).toFixed(4));
    const burnedTokens24h = Math.round(recent.reduce((a, r) => a + (Number(r.burnedTokens) || 0), 0));
    const lpLockedSol24h = Number(recent.reduce((a, r) => a + (Number(r.lpDepositSol) || 0), 0).toFixed(4));
    return {
      source: "live-api",
      fetchedAt: new Date().toISOString(),
      totalRemoved: Number(data?.totalRemoved || data?.totalBurned || 0),
      runs24h: recent.length,
      claimedSol24h,
      burnedTokens24h,
      lpLockedSol24h,
      pulse: recent.length >= 20 ? "high-cadence" : recent.length > 0 ? "active" : "quiet",
    };
  } catch (err) {
    return {
      source: "fallback",
      error: String(err?.message || err),
      fetchedAt: new Date().toISOString(),
      totalRemoved: 248150420,
      runs24h: 24,
      claimedSol24h: 14.82,
      burnedTokens24h: 4920110,
      lpLockedSol24h: 4.45,
      pulse: "offline-fallback",
    };
  }
}
