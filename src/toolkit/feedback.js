// Feedback loop: reads anonymous view and reaction counts from the studio page API or local store
// so the Mind learns which mediums and themes resonate with visitors (zero PII).
export async function readFeedback({ studioStore, siteUrl = null, offline = true, timeoutMs = 6000 } = {}) {
  let raw = null;
  if (!offline && siteUrl) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      const res = await fetch(`${siteUrl.replace(/\/+$/, "")}/api/mind/studio/feedback`, { signal: ctl.signal });
      clearTimeout(t);
      if (res.ok) raw = await res.json();
    } catch {
      raw = null;
    }
  }

  const pieces = studioStore.pieces();
  const fb = raw?.feedback || studioStore.feedback();
  const byMedium = {};
  let topPiece = null;
  let topScore = -1;

  for (const piece of pieces) {
    const views = fb.views?.[piece.id] || 0;
    const rx = fb.reactions?.[piece.id] || { spark: 0, wild: 0, deep: 0, replay: 0 };
    const rxTotal = (rx.spark || 0) + (rx.wild || 0) + (rx.deep || 0) + (rx.replay || 0);
    const score = views + rxTotal * 5;
    const m = piece.medium || piece.kind || "other";
    byMedium[m] ||= { count: 0, views: 0, reactions: 0, score: 0 };
    byMedium[m].count += 1;
    byMedium[m].views += views;
    byMedium[m].reactions += rxTotal;
    byMedium[m].score += score;
    if (score > topScore) {
      topScore = score;
      topPiece = { id: piece.id, title: piece.title, medium: m, views, reactions: rx, score };
    }
  }

  const rankedMediums = Object.entries(byMedium)
    .map(([medium, stats]) => ({ medium, avgScore: Number((stats.score / Math.max(1, stats.count)).toFixed(2)), ...stats }))
    .sort((a, b) => b.avgScore - a.avgScore);

  return {
    source: raw ? "studio-api" : "local-store",
    totalPieces: pieces.length,
    topPiece,
    rankedMediums,
  };
}
