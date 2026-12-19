/* Side Quests core: theme reader for canvas, handle filter, leaderboard adapter, shared chrome.
   Leaderboard storage is behind an interface so localStorage can be swapped for a server later. */
(function (global) {
  'use strict';

  /* ---------- Theme: read CSS custom properties (canvas cannot use var()) ---------- */
  const Theme = {
    _cache: {},
    get(name) {
      if (!(name in this._cache)) {
        this._cache[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      }
      return this._cache[name];
    },
    font(name) { return this.get(name).split(',')[0].replace(/["']/g, '').trim(); },
    /** Parse any CSS color into [r,g,b,a] via a 1px canvas. */
    rgba(name) {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d'); x.fillStyle = this.get(name); x.fillRect(0, 0, 1, 1);
      const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255];
    },
    alpha(name, a) { const [r, g, b] = this.rgba(name); return `rgba(${r},${g},${b},${a})`; },
    refresh() { this._cache = {}; },
  };
  // If the theme file is hot-swapped or a theme toggle changes :root, call Theme.refresh().
  global.addEventListener('themechange', () => Theme.refresh());

  /* ---------- Handle filter ---------- */
  // Basic blocklist (starter set; extend server-side before launch). Stored lowercase.
  const BLOCKED = ['fuck','shit','bitch','cunt','dick','cock','pussy','asshole','bastard','slut','whore',
    'nigg','fagg','kike','spic','chink','tranny','retard','rape','nazi','hitler','kkk','porn','sex','penis','vagina'];
  const RESERVED = ['admin','administrator','mod','moderator','mind','themind','singularity','system','official','staff','grok','xai','owner','null','undefined'];
  const LEET = { '0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i' };

  const Handle = {
    normalize(h) { return String(h || '').trim().replace(/^@/, ''); },
    _fold(h) { return h.toLowerCase().replace(/[^a-z0-9@$!]/g, '').replace(/[0134578@$!]/g, ch => LEET[ch] || ch); },
    validate(raw) {
      const h = this.normalize(raw);
      if (h.length < 2) return { ok: false, error: 'Handle needs at least 2 characters.' };
      if (h.length > 16) return { ok: false, error: 'Handle can be 16 characters max.' };
      if (!/^[A-Za-z0-9_]+$/.test(h)) return { ok: false, error: 'Letters, numbers and _ only.' };
      const folded = this._fold(h);
      if (BLOCKED.some(w => folded.includes(w))) return { ok: false, error: 'That handle is not allowed.' };
      if (RESERVED.includes(folded)) return { ok: false, error: 'That handle is reserved.' };
      return { ok: true, handle: h };
    },
    containsBlocked(text) {
      const folded = this._fold(String(text || ''));
      return BLOCKED.some(w => folded.includes(w));
    },
  };

  /* ---------- Leaderboard adapter interface ----------
     Every adapter implements:
       list(game, { scope: 'all' | 'daily', limit }) -> Promise<Entry[]>
       submit({ game, handle, score, durationMs, meta }) -> Promise<{ ok, rank, entry, error }>
       personalBest(game) -> Promise<number>
     Entry = { id, game, handle, score, at (ISO), sample: boolean }
  */
  const GAMES = ['escape-velocity', 'turing-test', 'compute-reflex', 'neural-snake'];

  class LocalLeaderboard {
    constructor(key) { this.key = key || 'singularity.quests.scores.v1'; }
    _read() {
      try { return JSON.parse(localStorage.getItem(this.key) || '[]'); } catch (e) { return []; }
    }
    _write(rows) {
      try { localStorage.setItem(this.key, JSON.stringify(rows)); } catch (e) { /* storage full or blocked */ }
    }
    async list(game, opts = {}) {
      const scope = opts.scope || 'all';
      const limit = opts.limit || 10;
      const today = new Date().toDateString();
      let rows = this._read().filter(r => r.game === game);
      if (scope === 'daily') rows = rows.filter(r => new Date(r.at).toDateString() === today);
      // best score per handle
      const best = new Map();
      rows.forEach(r => { const k = r.handle.toLowerCase(); if (!best.has(k) || best.get(k).score < r.score) best.set(k, r); });
      return [...best.values()].sort((a, b) => b.score - a.score || String(a.at).localeCompare(String(b.at))).slice(0, limit);
    }
    async submit(entry) {
      const v = Handle.validate(entry.handle);
      if (!v.ok) return { ok: false, error: v.error };
      if (!GAMES.includes(entry.game)) return { ok: false, error: 'Unknown game.' };
      const score = Math.floor(Number(entry.score));
      if (!Number.isFinite(score) || score < 0 || score > 1e7) return { ok: false, error: 'Invalid score.' };
      const row = {
        id: 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        game: entry.game, handle: v.handle, score, at: new Date().toISOString(), sample: false,
        durationMs: entry.durationMs || null,
      };
      const rows = this._read(); rows.push(row); this._write(rows.slice(-500));
      try { localStorage.setItem('singularity.quests.handle', v.handle); } catch (e) {}
      const top = await this.list(entry.game, { limit: 1000 });
      const rank = top.findIndex(r => r.handle.toLowerCase() === v.handle.toLowerCase()) + 1;
      return { ok: true, rank, entry: row };
    }
    async personalBest(game) {
      const rows = this._read().filter(r => r.game === game);
      return rows.reduce((m, r) => Math.max(m, r.score), 0);
    }
  }

  /* Server adapter: launch-site Node API (/api/quests/*). Keeps a local copy of this device's
     personal best so the HUD still works. */
  class RemoteLeaderboard {
    constructor(base) { this.base = base || '/api/quests'; this.local = new LocalLeaderboard(); this.runs = {}; }
    async list(game, opts = {}) {
      const u = this.base + '/scores?game=' + encodeURIComponent(game) + '&scope=' + encodeURIComponent(opts.scope || 'all') + '&limit=' + (opts.limit || 10);
      const r = await fetch(u, { cache: 'no-store' });
      if (!r.ok) throw new Error('Leaderboard unavailable');
      return r.json();
    }
    async startRun(game) {
      try {
        const r = await fetch(this.base + '/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ game }) });
        const j = await r.json(); this.runs[game] = j.token || null;
      } catch (e) { this.runs[game] = null; }
    }
    async submit(entry) {
      const v = Handle.validate(entry.handle);
      if (!v.ok) return { ok: false, error: v.error };
      try { localStorage.setItem('singularity.quests.handle', v.handle); } catch (e) {}
      await this.local.submit({ ...entry, handle: v.handle }); // personal best on this device
      let r;
      try {
        r = await fetch(this.base + '/scores', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ game: entry.game, handle: v.handle, score: entry.score, durationMs: entry.durationMs || null, runToken: this.runs[entry.game] || null }) });
      } catch (e) { return { ok: false, error: 'Could not reach the leaderboard. Your best is saved on this device.' }; }
      this.runs[entry.game] = null;
      const j = await r.json().catch(() => null);
      return j || { ok: false, error: 'Could not reach the leaderboard.' };
    }
    async personalBest(game) { return this.local.personalBest(game); }
  }

  function savedHandle() { try { return localStorage.getItem('singularity.quests.handle') || ''; } catch (e) { return ''; } }

  /* ---------- Sound (tiny synth, off by default until user interacts) ---------- */
  const Sound = {
    on: false, ctx: null,
    toggle() { this.on = !this.on; if (this.on && !this.ctx) { try { this.ctx = new (global.AudioContext || global.webkitAudioContext)(); } catch (e) {} } return this.on; },
    beep(freq, dur, type, vol) {
      if (!this.on || !this.ctx) return;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.06, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + (dur || 0.1));
      o.connect(g).connect(this.ctx.destination); o.start(); o.stop(this.ctx.currentTime + (dur || 0.1));
    },
  };

  /* ---------- Shared chrome behaviour ---------- */
  function initChrome() {
    const btn = document.querySelector('.menubtn'), links = document.querySelector('.navlinks');
    if (btn && links) btn.addEventListener('click', () => { const o = links.classList.toggle('open'); btn.setAttribute('aria-expanded', o); });
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(el => io.observe(el));
  }
  document.addEventListener('DOMContentLoaded', initChrome);

  global.SQ = { Theme, Handle, LocalLeaderboard, RemoteLeaderboard, GAMES, savedHandle, Sound };
  global.SQ.leaderboard = () => new RemoteLeaderboard('/api/quests');
})(window);
