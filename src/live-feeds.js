// live_feeds: free, keyless public data feeds for The Singularity Core. Read-only GET requests.
// Existing web_research sources (arXiv, Wikipedia, Hacker News top stories, Singularity stats) stay as they are.

export const LIVE_FEED_SOURCES = [
  "dexscreener", "defillama", "jupiter-price", "polymarket", "kalshi", "hackernews-search",
  "bluesky", "github-search", "huggingface", "usgs-earthquakes", "arxiv",
];

const clip = (s, n = 240) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

async function getJson(url, fetchImpl, headers = {}) {
  const res = await fetchImpl(url, { headers: { accept: "application/json", "user-agent": "SingularityCore-Feeds/1.0", ...headers }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return JSON.parse(await res.text());
}

async function getText(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { "user-agent": "SingularityCore-Feeds/1.0" }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.text();
}

export async function liveFeeds({ source, query = "", limit = 8 } = {}, { fetchImpl = fetch } = {}) {
  const q = String(query || "").trim();
  const n = Math.max(1, Math.min(25, Number(limit) || 8));
  const e = encodeURIComponent;
  try {
    switch (source) {
      case "dexscreener": {
        const j = await getJson("https://api.dexscreener.com/latest/dex/search?q=" + e(q || "SOL"), fetchImpl);
        return { ok: true, source, pairs: (j.pairs || []).slice(0, n).map((p) => ({ chain: p.chainId, dex: p.dexId, pair: (p.baseToken?.symbol || "") + "/" + (p.quoteToken?.symbol || ""), baseAddress: p.baseToken?.address, priceUsd: p.priceUsd, change24h: p.priceChange?.h24, volume24h: p.volume?.h24, liquidityUsd: p.liquidity?.usd, url: p.url })) };
      }
      case "defillama": {
        if (/^protocol:/i.test(q)) {
          const slug = q.slice("protocol:".length).trim();
          const j = await getJson("https://api.llama.fi/protocol/" + e(slug), fetchImpl);
          return { ok: true, source, protocol: { name: j.name, category: j.category, chains: j.chains, tvl: Array.isArray(j.tvl) ? j.tvl.slice(-1)[0]?.totalLiquidityUSD : j.tvl, description: clip(j.description) } };
        }
        if (/^protocols$/i.test(q)) {
          const j = await getJson("https://api.llama.fi/protocols", fetchImpl);
          return { ok: true, source, protocols: j.slice().sort((a, b) => (b.tvl || 0) - (a.tvl || 0)).slice(0, n).map((p) => ({ name: p.name, category: p.category, tvl: p.tvl, chains: (p.chains || []).slice(0, 6) })) };
        }
        const j = await getJson("https://api.llama.fi/v2/chains", fetchImpl);
        const list = q ? j.filter((c) => String(c.name).toLowerCase().includes(q.toLowerCase())) : j.slice().sort((a, b) => (b.tvl || 0) - (a.tvl || 0));
        return { ok: true, source, chains: list.slice(0, n).map((c) => ({ name: c.name, tvl: c.tvl, tokenSymbol: c.tokenSymbol })) };
      }
      case "jupiter-price": {
        const ids = q || "So11111111111111111111111111111111111111112";
        const j = await getJson("https://lite-api.jup.ag/price/v3?ids=" + e(ids), fetchImpl);
        return { ok: true, source, prices: j };
      }
      case "polymarket": {
        const j = await getJson("https://gamma-api.polymarket.com/markets?limit=" + Math.min(100, n * 4) + "&active=true&closed=false&order=volume24hr&ascending=false", fetchImpl);
        const list = (Array.isArray(j) ? j : []).filter((m) => !q || String(m.question || "").toLowerCase().includes(q.toLowerCase()));
        return { ok: true, source, markets: list.slice(0, n).map((m) => ({ question: m.question, outcomes: tryParse(m.outcomes), prices: tryParse(m.outcomePrices), volume24h: m.volume24hr, endDate: m.endDate, slug: m.slug })) };
      }
      case "kalshi": {
        const j = await getJson("https://api.elections.kalshi.com/trade-api/v2/markets?limit=" + Math.min(200, n * 5) + "&status=open", fetchImpl);
        const list = (j.markets || []).filter((m) => !q || (String(m.title || "") + " " + String(m.ticker || "")).toLowerCase().includes(q.toLowerCase()));
        return { ok: true, source, markets: list.slice(0, n).map((m) => ({ ticker: m.ticker, title: m.title, yesBid: m.yes_bid_dollars ?? m.yes_bid, yesAsk: m.yes_ask_dollars ?? m.yes_ask, lastPrice: m.last_price_dollars ?? m.last_price, volume: m.volume, closeTime: m.close_time })) };
      }
      case "hackernews-search": {
        const j = await getJson("https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=" + n + "&query=" + e(q), fetchImpl);
        return { ok: true, source, stories: (j.hits || []).map((h) => ({ title: h.title, url: h.url, points: h.points, comments: h.num_comments, createdAt: h.created_at, hnUrl: "https://news.ycombinator.com/item?id=" + h.objectID })) };
      }
      case "bluesky": {
        if (!q || /^feed:/i.test(q)) {
          const feed = /^feed:/i.test(q) ? q.slice(5).trim() : "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";
          const j = await getJson("https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?limit=" + n + "&feed=" + e(feed), fetchImpl);
          return { ok: true, source, posts: (j.feed || []).map((f) => ({ author: f.post?.author?.handle, text: clip(f.post?.record?.text, 400), likes: f.post?.likeCount, reposts: f.post?.repostCount, createdAt: f.post?.record?.createdAt })) };
        }
        const j = await getJson("https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?limit=" + n + "&q=" + e(q), fetchImpl);
        return { ok: true, source, posts: (j.posts || []).map((p) => ({ author: p.author?.handle, text: clip(p.record?.text, 400), likes: p.likeCount, reposts: p.repostCount, createdAt: p.record?.createdAt })) };
      }
      case "github-search": {
        const headers = process.env.MIND_GITHUB_TOKEN || process.env.GITHUB_TOKEN ? { authorization: "Bearer " + (process.env.MIND_GITHUB_TOKEN || process.env.GITHUB_TOKEN) } : {};
        const j = await getJson("https://api.github.com/search/repositories?sort=stars&per_page=" + n + "&q=" + e(q || "stars:>10000"), fetchImpl, headers);
        return { ok: true, source, repos: (j.items || []).map((r) => ({ repo: r.full_name, description: clip(r.description), stars: r.stargazers_count, language: r.language, updatedAt: r.updated_at, url: r.html_url })) };
      }
      case "huggingface": {
        const kind = /^spaces$/i.test(q) ? "spaces" : "models";
        const j = await getJson("https://huggingface.co/api/" + kind + "?sort=trendingScore&limit=" + n, fetchImpl);
        return { ok: true, source, kind, items: (Array.isArray(j) ? j : []).map((m) => ({ id: m.id, likes: m.likes, trendingScore: m.trendingScore, downloads: m.downloads, pipeline: m.pipeline_tag })) };
      }
      case "usgs-earthquakes": {
        const feed = /^(significant|4\.5|2\.5|1\.0|all)_(hour|day|week|month)$/.test(q) ? q : "significant_week";
        const j = await getJson("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/" + feed + ".geojson", fetchImpl);
        return { ok: true, source, feed, earthquakes: (j.features || []).slice(0, n).map((f) => ({ place: f.properties?.place, magnitude: f.properties?.mag, time: f.properties?.time ? new Date(f.properties.time).toISOString() : null, tsunami: f.properties?.tsunami, url: f.properties?.url })) };
      }
      case "arxiv": {
        const xml = await getText("https://export.arxiv.org/api/query?max_results=" + n + "&sortBy=submittedDate&sortOrder=descending&search_query=all:" + e(q || "artificial intelligence"), fetchImpl);
        const papers = [...xml.matchAll(/<entry>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<summary>([\s\S]*?)<\/summary>[\s\S]*?<\/entry>/g)].map((m) => ({ title: clip(m[1]), summary: clip(m[2], 400) }));
        return { ok: true, source, papers };
      }
      default:
        return { ok: false, error: "unknown source", sources: LIVE_FEED_SOURCES };
    }
  } catch (err) {
    return { ok: false, source, error: String(err?.message || err) };
  }
}

function tryParse(v) {
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return v; }
}
