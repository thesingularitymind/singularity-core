/* The Wall: moderation helpers (client-side preview of what the server/edge function must enforce).
   Anything decided here is advisory in local mode; the proposed edge function repeats every check. */
(function (global) {
  'use strict';

  // Starter blocklist. Keep in one place; the server copy is authoritative.
  const BLOCKED = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'cock', 'pussy', 'asshole', 'bastard', 'slut', 'whore',
    'nigg', 'fagg', 'kike', 'spic', 'chink', 'tranny', 'retard', 'rape', 'nazi', 'hitler', 'kkk', 'porn'];
  const RESERVED = ['admin', 'administrator', 'mod', 'moderator', 'mind', 'themind', 'singularity', 'system', 'official', 'staff', 'owner'];
  const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };

  // Links: allowlisted domains publish as normal links (still nofollow). Others are allowed but the note
  // goes to the review queue first. Schemes other than http/https are rejected.
  const LINK_ALLOWLIST = ['singularityonsol.com', 'arxiv.org', 'wikipedia.org', 'github.com', 'solscan.io',
    'explorer.solana.com', 'huggingface.co', 'nature.com', 'science.org', 'technologyreview.com', 'x.com'];
  const LINK_DENYLIST = []; // add scam/spam domains here

  const LIMITS = { handle: 16, message: 240, hello: 80, linkText: 140, url: 300 };
  const RATE = { max: 3, windowMs: 60 * 60 * 1000 };

  const fold = s => String(s || '').toLowerCase().replace(/[^a-z0-9@$!\s]/g, '').replace(/[013457@$!]/g, ch => LEET[ch] || ch);

  function hasBlocked(text) {
    const f = fold(text).replace(/\s+/g, ' ');
    const squashed = f.replace(/\s+/g, '');
    return BLOCKED.some(w => f.includes(w) || squashed.includes(w));
  }

  function validateHandle(raw) {
    const h = String(raw || '').trim().replace(/^@/, '');
    if (!h) return { ok: true, handle: 'anon' };
    if (h.length < 2) return { ok: false, error: 'Handle needs at least 2 characters.' };
    if (h.length > LIMITS.handle) return { ok: false, error: `Handle can be ${LIMITS.handle} characters max.` };
    if (!/^[A-Za-z0-9_]+$/.test(h)) return { ok: false, error: 'Handle: letters, numbers and _ only.' };
    const f = fold(h);
    if (hasBlocked(h)) return { ok: false, error: 'That handle is not allowed.' };
    if (RESERVED.includes(f)) return { ok: false, error: 'That handle is reserved.' };
    return { ok: true, handle: h };
  }

  /** Sanitize and classify a URL. Returns { ok, url, host, allowlisted, error } */
  function sanitizeUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return { ok: false, error: 'Add a link.' };
    if (s.length > LIMITS.url) return { ok: false, error: 'Link is too long.' };
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch (e) { return { ok: false, error: 'That link is not valid.' }; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Only http and https links are allowed.' };
    if (u.username || u.password) return { ok: false, error: 'Links with login details are not allowed.' };
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host.includes('.')) return { ok: false, error: 'That link is not valid.' };
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') return { ok: false, error: 'Links to IP addresses are not allowed.' };
    if (LINK_DENYLIST.some(d => host === d || host.endsWith('.' + d))) return { ok: false, error: 'That site is blocked.' };
    // strip common tracking params
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'].forEach(p => u.searchParams.delete(p));
    const allowlisted = LINK_ALLOWLIST.some(d => host === d || host.endsWith('.' + d));
    return { ok: true, url: u.toString(), host, allowlisted };
  }

  /** Look for links typed inside the note text (so people can't sneak a link past the link field). */
  function findUrlsInText(text) {
    return (String(text || '').match(/\b(?:https?:\/\/|www\.)[^\s]+/gi) || []);
  }

  function rateCheck(timestamps, now = Date.now()) {
    const recent = (timestamps || []).filter(t => now - t < RATE.windowMs);
    if (recent.length >= RATE.max) {
      const waitMs = RATE.windowMs - (now - recent[0]);
      return { ok: false, waitMin: Math.ceil(waitMs / 60000), recent };
    }
    return { ok: true, recent };
  }

  /**
   * Validate a submission. Returns { ok, errors[], note, route: 'approved'|'pending' }
   * route 'pending' = review queue (unknown link domain, link inside text, very short, duplicates).
   */
  function validateNote(input, ctx = {}) {
    const errors = [];
    const type = ['message', 'link', 'hello'].includes(input.type) ? input.type : 'message';
    const text = String(input.text || '').replace(/\s+/g, ' ').trim();
    const h = validateHandle(input.handle);
    if (!h.ok) errors.push(h.error);

    const max = type === 'hello' ? LIMITS.hello : type === 'link' ? LIMITS.linkText : LIMITS.message;
    if (type !== 'link' && text.length < 2) errors.push('Write something first.');
    if (text.length > max) errors.push(`Keep it under ${max} characters.`);
    if (hasBlocked(text)) errors.push('This note contains language that is not allowed on the Wall.');

    let link = null;
    if (type === 'link') {
      link = sanitizeUrl(input.url);
      if (!link.ok) errors.push(link.error);
    }
    const inline = findUrlsInText(text).map(sanitizeUrl);
    if (inline.some(l => !l.ok)) errors.push('A link in your note is not allowed.');

    const flags = [];
    if (link && link.ok && !link.allowlisted) flags.push('link domain not on allowlist');
    if (inline.length) flags.push('link inside text');
    if (text.length > 0 && text.length < 4 && type !== 'link') flags.push('very short');
    const dup = (ctx.existing || []).some(n => n.text && n.text.toLowerCase() === text.toLowerCase() && text.length > 0);
    if (dup) flags.push('duplicate');

    return {
      ok: errors.length === 0,
      errors,
      route: flags.length ? 'pending' : 'approved',
      flags,
      note: {
        type, text, handle: h.ok ? h.handle : null,
        url: link && link.ok ? link.url : null,
        host: link && link.ok ? link.host : null,
      },
    };
  }

  global.WallMod = { validateNote, validateHandle, sanitizeUrl, hasBlocked, rateCheck, LIMITS, RATE, LINK_ALLOWLIST };
})(typeof window !== "undefined" ? window : globalThis);
