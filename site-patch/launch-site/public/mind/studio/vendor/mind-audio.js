// MindAudio: zero-dependency procedural Web Audio API soundscape & SFX engine.
(function (global) {
  let ctx = null;
  let master = null;
  let muted = false;

  function ensure() {
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.35;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  function unlockOnGesture() {
    const fn = () => { ensure(); };
    if (typeof document !== "undefined") {
      document.addEventListener("pointerdown", fn, { once: true });
      document.addEventListener("keydown", fn, { once: true });
    }
  }

  function playTone({ freq = 440, type = "sine", duration = 0.25, gain = 0.2, slideTo = null } = {}) {
    const c = ensure();
    if (!c || muted) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + duration);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function createAmbience({ baseFreq = 55, harmonics = [1, 1.5, 2.01], volume = 0.12 } = {}) {
    let nodes = [];
    let running = false;
    return {
      start() {
        if (running) return;
        const c = ensure();
        if (!c) return;
        running = true;
        const filter = c.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 320;
        const g = c.createGain();
        g.gain.value = volume;
        filter.connect(g);
        g.connect(master);
        nodes = harmonics.map((h, i) => {
          const osc = c.createOscillator();
          osc.type = i === 0 ? "sine" : "triangle";
          osc.frequency.value = baseFreq * h;
          osc.connect(filter);
          osc.start();
          return osc;
        });
      },
      stop() {
        nodes.forEach((n) => { try { n.stop(); } catch {} });
        nodes = [];
        running = false;
      },
    };
  }

  function setMuted(m) {
    muted = !!m;
    if (master && ctx) master.gain.setValueAtTime(muted ? 0 : 0.35, ctx.currentTime);
    return muted;
  }

  unlockOnGesture();
  global.MindAudio = {
    ensure,
    playTone,
    playChime: (f = 528) => playTone({ freq: f, type: "sine", duration: 0.45, gain: 0.18, slideTo: f * 1.005 }),
    playHit: () => playTone({ freq: 140, type: "sawtooth", duration: 0.18, gain: 0.22, slideTo: 42 }),
    playStep: () => playTone({ freq: 95, type: "triangle", duration: 0.07, gain: 0.1, slideTo: 55 }),
    createAmbience,
    setMuted,
    isMuted: () => muted,
  };
})(typeof window !== "undefined" ? window : globalThis);
