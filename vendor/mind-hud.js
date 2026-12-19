// MindHUD: minimal obsidian + amber overlay helper for interactive 3D worlds and games.
(function (global) {
  function mount({ title = "", subtitle = "", controls = "", showMute = true } = {}) {
    if (typeof document === "undefined") return null;
    const style = document.createElement("style");
    style.textContent = `
      .mind-hud-wrap{position:fixed;inset:0;pointer-events:none;z-index:20;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#f5ede0}
      .mind-hud-top{position:absolute;top:14px;left:14px;right:14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
      .mind-hud-card{background:rgba(8,6,4,0.72);backdrop-filter:blur(8px);border:1px solid rgba(245,158,11,0.28);border-radius:10px;padding:8px 12px;pointer-events:auto}
      .mind-hud-title{font-size:13px;font-weight:700;letter-spacing:0.06em;color:#fbbf24;text-transform:uppercase}
      .mind-hud-sub{font-size:11px;color:#d6c7b2;margin-top:2px}
      .mind-hud-btn{background:rgba(8,6,4,0.78);border:1px solid rgba(245,158,11,0.35);color:#fbbf24;border-radius:8px;padding:6px 10px;font-size:11px;cursor:pointer;pointer-events:auto}
      .mind-hud-btn:hover{background:rgba(245,158,11,0.16)}
      .mind-hud-bottom{position:absolute;bottom:14px;left:14px;right:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:10px}
      .mind-hud-controls{background:rgba(8,6,4,0.68);border:1px solid rgba(245,158,11,0.22);border-radius:999px;padding:6px 14px;font-size:11px;color:#e7d8c5}
    `;
    document.head.appendChild(style);
    const wrap = document.createElement("div");
    wrap.className = "mind-hud-wrap";
    wrap.innerHTML = `
      <div class="mind-hud-top">
        <div class="mind-hud-card">
          <div class="mind-hud-title"></div>
          <div class="mind-hud-sub"></div>
        </div>
        <div class="mind-hud-actions"></div>
      </div>
      <div class="mind-hud-bottom">
        <div class="mind-hud-controls"></div>
        <div class="mind-hud-status"></div>
      </div>
    `;
    wrap.querySelector(".mind-hud-title").textContent = title;
    wrap.querySelector(".mind-hud-sub").textContent = subtitle;
    const ctrlEl = wrap.querySelector(".mind-hud-controls");
    ctrlEl.textContent = controls;
    if (!controls) ctrlEl.style.display = "none";
    if (showMute && global.MindAudio) {
      const btn = document.createElement("button");
      btn.className = "mind-hud-btn";
      btn.textContent = "Sound: On";
      btn.onclick = () => {
        const m = global.MindAudio.setMuted(!global.MindAudio.isMuted());
        btn.textContent = m ? "Sound: Off" : "Sound: On";
      };
      wrap.querySelector(".mind-hud-actions").appendChild(btn);
    }
    document.body.appendChild(wrap);
    return {
      el: wrap,
      setStatus(text) {
        const s = wrap.querySelector(".mind-hud-status");
        s.innerHTML = "";
        if (!text) return;
        const pill = document.createElement("div");
        pill.className = "mind-hud-controls";
        pill.textContent = text;
        s.appendChild(pill);
      },
    };
  }
  global.MindHUD = { mount };
})(typeof window !== "undefined" ? window : globalThis);
