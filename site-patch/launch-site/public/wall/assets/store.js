/* The Wall storage adapter.
   Interface (all async):
     list({ status })            -> Note[]      status: 'approved' | 'pending' | 'hidden' | undefined (all)
     submit(input)               -> { ok, note, route, errors }
     setStatus(id, status)       -> Note
     setMindRead(id, ref)        -> Note        ref: { title, url } of the article that cites it
     setMindReply(id, reply)     -> Note
     report(id)                  -> Note
   Swap LocalWallStore for a RemoteWallStore that calls the edge function (see docs/). */
(function (global) {
  'use strict';

  class LocalWallStore {
    constructor() { this.key = 'singularity.wall.notes.v1'; this.rateKey = 'singularity.wall.rate.v1'; }
    _read() { try { return JSON.parse(localStorage.getItem(this.key) || '[]'); } catch (e) { return []; } }
    _write(rows) { try { localStorage.setItem(this.key, JSON.stringify(rows)); } catch (e) {} }
    _all() {
      // local rows override samples with same id (e.g. admin hid a sample)
      return this._read();
    }
    async list(opts = {}) {
      const rows = this._all();
      return opts.status ? rows.filter(n => n.status === opts.status) : rows;
    }
    _rateTimes() { try { return JSON.parse(localStorage.getItem(this.rateKey) || '[]'); } catch (e) { return []; } }
    async submit(input) {
      const existing = this._all();
      const v = global.WallMod.validateNote(input, { existing });
      if (!v.ok) return { ok: false, errors: v.errors };
      const r = global.WallMod.rateCheck(this._rateTimes());
      if (!r.ok) return { ok: false, errors: [`Slow down. You can leave ${global.WallMod.RATE.max} notes per hour. Try again in about ${r.waitMin} min.`] };
      const nums = existing.map(n => parseInt(String(n.id).replace(/\D/g, ''), 10) || 0);
      const id = 'W-' + String(Math.max(200, ...nums) + 1).padStart(4, '0');
      const note = Object.assign({}, v.note, {
        id, status: v.route, flags: v.flags, sample: false, createdAt: new Date().toISOString(),
        color: 1 + Math.floor(Math.random() * 6), rot: +(Math.random() * 6 - 3).toFixed(1),
        reports: 0, mindRead: null, mindReply: null,
      });
      const rows = this._read(); rows.push(note); this._write(rows);
      try { localStorage.setItem(this.rateKey, JSON.stringify(r.recent.concat(Date.now()))); } catch (e) {}
      return { ok: true, note, route: v.route };
    }
    _update(id, patch) {
      const all = this._all();
      const n = all.find(x => x.id === id);
      if (!n) return null;
      const updated = Object.assign({}, n, patch);
      const rows = this._read().filter(x => x.id !== id); rows.push(updated); this._write(rows);
      return updated;
    }
    async setStatus(id, status) { return this._update(id, { status }); }
    async setMindRead(id, ref) { return this._update(id, { mindRead: ref || { title: 'Read by the Mind', url: null } }); }
    async setMindReply(id, reply) { return this._update(id, { mindReply: reply || null }); }
    async report(id) {
      const n = this._all().find(x => x.id === id);
      return this._update(id, { reports: (n ? n.reports : 0) + 1 });
    }
  }


  /* Server adapter: talks to the launch-site Node API (/api/wall/*). */
  class RemoteWallStore {
    constructor(base) { this.base = base || '/api/wall'; }
    async list(opts = {}) {
      const u = this.base + '/notes' + (opts.status && opts.status !== 'approved' ? '?status=' + encodeURIComponent(opts.status) : '');
      const r = await fetch(u, { cache: 'no-store' });
      if (!r.ok) throw new Error('The Wall could not load right now.');
      return (await r.json()).notes || [];
    }
    async submit(input) {
      let r;
      try {
        r = await fetch(this.base + '/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      } catch (e) { return { ok: false, errors: ['Could not reach the Wall. Check your connection and try again.'] }; }
      const j = await r.json().catch(() => null);
      if (!j) return { ok: false, errors: ['Could not reach the Wall. Try again in a moment.'] };
      return j;
    }
    async report(id) {
      const r = await fetch(this.base + '/notes/' + encodeURIComponent(id) + '/report', { method: 'POST' });
      return { ok: r.ok };
    }
    async setStatus() { return null; }
    async setMindRead() { return null; }
    async setMindReply() { return null; }
  }

  global.WallStore = { LocalWallStore, RemoteWallStore };

})(window);
