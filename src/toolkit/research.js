// Read-only public web/news context loader for creative inspiration.
// Strictly GET-only, strips HTML, caps bytes, and falls back cleanly offline.
const DEFAULT_FEEDS = [
  "https://hnrss.org/frontpage?count=5",
];

function parseRssItems(xml) {
  const items = [];
  const re = /<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < 6) {
    const title = m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
    if (title) items.push({ title, topic: "tech" });
  }
  return items;
}

export async function loadResearchContext({ feeds = DEFAULT_FEEDS, timeoutMs = 6000, offline = false } = {}) {
  if (offline) {
    return {
      source: "offline-brief",
      fetchedAt: new Date().toISOString(),
      headlines: [
        { title: "Autonomous agent swarms scale past human headcount in frontier labs", topic: "ai" },
        { title: "Long-horizon software engineering tasks reach 40-hour autonomous runs", topic: "ai" },
        { title: "Generative shaders and real-time procedural worlds run natively in browser sandboxes", topic: "creative-tech" },
      ],
    };
  }
  const headlines = [];
  for (const url of feeds) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      const res = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "SingularityMindResearch/1.0" } });
      clearTimeout(t);
      if (!res.ok) continue;
      const text = (await res.text()).slice(0, 60000);
      headlines.push(...parseRssItems(text));
    } catch {
      // ignore individual feed errors
    }
  }
  if (!headlines.length) {
    return loadResearchContext({ offline: true });
  }
  return {
    source: "live-rss",
    fetchedAt: new Date().toISOString(),
    headlines: headlines.slice(0, 6),
  };
}
