/**
 * 灵答浮窗 SDK
 * <script src="https://kf.keorigin.com/widget.js" data-channel="ch_xxx" async></script>
 * window.LingDa.open() / close() / toggle() / identify({ id, name, email, hash })
 */
(function () {
  const w = window as any;
  if (w.LingDa?.__loaded) return;

  const script =
    (document.currentScript as HTMLScriptElement | null) ??
    (document.querySelector("script[data-channel][src*='widget.js']") as HTMLScriptElement | null);
  if (!script) return;
  const channel = script.dataset.channel;
  if (!channel) return console.warn("[LingDa] 缺少 data-channel");
  const origin = new URL(script.src).origin;

  let iframe: HTMLIFrameElement | null = null;
  let opened = false;
  let expanded = false;
  let hidden = false;
  let tipTimer: number | undefined;
  let identity: Record<string, any> | null = null;
  let color = script.dataset.color || "#2563EB";
  let position: "left" | "right" = script.dataset.position === "left" ? "left" : "right";
  const posStoreKey = `lingda_pos_${channel}`;
  let savedPos: { side: "left" | "right"; bottom: number } | null = null;
  try {
    const rawPos = localStorage.getItem(posStoreKey);
    if (rawPos) {
      const parsed = JSON.parse(rawPos);
      if ((parsed?.side === "left" || parsed?.side === "right") && Number.isFinite(Number(parsed?.bottom))) {
        savedPos = { side: parsed.side, bottom: Number(parsed.bottom) };
        position = parsed.side;
      }
    }
  } catch {
    /* ignore */
  }
  let welcomeHint = "";
  let cachedCfg: any = null;
  let currentLang = (script?.dataset.lang || document.documentElement.lang || "").trim();
  let exitIntentBound = false;
  let lastPathChecked = typeof location !== "undefined" ? location.pathname + location.search : "";
  let unreadCount = 0;

  function parseRgb(hex: string): [number, number, number] {
    const raw = hex.trim().replace(/^#/, "");
    const full =
      /^[0-9a-f]{3}$/i.test(raw)
        ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
        : /^[0-9a-f]{6}$/i.test(raw)
          ? raw
          : "4f46e5";
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function isLightColor(r: number, g: number, b: number) {
    const [sr, sg, sb] = [r, g, b].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * sr + 0.7152 * sg + 0.0722 * sb > 0.42;
  }

  function darken(hex: string, ratio = 0.15) {
    const [r, g, b] = parseRgb(hex);
    const f = 1 - ratio;
    const dr = Math.max(0, Math.round(r * f));
    const dg = Math.max(0, Math.round(g * f));
    const db = Math.max(0, Math.round(b * f));
    return `#${((1 << 24) + (dr << 16) + (dg << 8) + db).toString(16).slice(1)}`;
  }

  const chatSvg =
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M12 3C6.6 3 2.5 6.8 2.5 11.4c0 2.3 1 4.4 2.7 5.8L4.5 21l4.4-2c1 .3 2 .4 3.1.4 5.4 0 9.5-3.8 9.5-8S17.4 3 12 3Z" fill="var(--ld-fg, #ffffff)"/><circle cx="8.5" cy="11.4" r="1.3" fill="currentColor"/><circle cx="12" cy="11.4" r="1.3" fill="currentColor"/><circle cx="15.5" cy="11.4" r="1.3" fill="currentColor"/></svg>';
  const closeSvg =
    '<svg width="24" height="24" viewBox="0 0 24 24" fill="none"><path d="M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5" stroke="var(--ld-fg, #ffffff)" stroke-width="2.2" stroke-linecap="round"/></svg>';

  const styleEl = document.createElement("style");
  styleEl.textContent = `
    @keyframes ld-pulse{0%{box-shadow:0 8px 24px rgba(15,23,42,.22),0 0 0 0 var(--ld-ring,rgba(79,70,229,.38))}70%{box-shadow:0 8px 24px rgba(15,23,42,.22),0 0 0 14px var(--ld-ring0,rgba(79,70,229,0))}100%{box-shadow:0 8px 24px rgba(15,23,42,.22),0 0 0 0 var(--ld-ring0,rgba(79,70,229,0))}}
    .ld-w-btn{position:fixed;bottom:24px;width:60px;height:60px;border-radius:30px;border:0;cursor:pointer;z-index:2147483000;display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;transition:transform .26s cubic-bezier(0.34,1.56,0.64,1),box-shadow .25s ease,left .24s cubic-bezier(.22,1,.36,1),top .24s cubic-bezier(.22,1,.36,1),bottom .24s cubic-bezier(.22,1,.36,1)}
    .ld-w-btn:hover{transform:scale(1.07) translateY(-1px)}
    .ld-w-btn:active{transform:scale(.96)}
    .ld-w-btn.ld-w-drag{cursor:grabbing!important;transform:scale(1.09)!important;animation:none!important;transition:box-shadow .15s ease,transform .15s ease!important;box-shadow:0 16px 36px rgba(15,23,42,.3),0 0 0 4px var(--ld-ring,rgba(79,70,229,.32))!important}
    .ld-w-btn.ld-w-idle{animation:ld-pulse 2.6s ease-out infinite}
    .ld-w-tip{position:fixed;bottom:98px;max-width:min(264px,calc(100vw - 48px));background:#fff;color:#1e293b;padding:11px 32px 11px 14px;border-radius:14px;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;box-shadow:0 12px 32px rgba(15,23,42,.15);border:1px solid rgba(15,23,42,.06);z-index:2147482999;cursor:pointer;opacity:0;transform:translateY(10px) scale(.96);transition:opacity .28s ease,transform .32s cubic-bezier(0.34,1.56,0.64,1)}
    .ld-w-tip::after{content:"";position:absolute;bottom:-6px;width:12px;height:12px;background:#fff;transform:rotate(45deg);border-right:1px solid rgba(15,23,42,.06);border-bottom:1px solid rgba(15,23,42,.06)}
    .ld-w-tip[data-pos="right"]::after{right:24px}
    .ld-w-tip[data-pos="left"]::after{left:24px}
    .ld-w-frame{transition:opacity .26s ease,transform .32s cubic-bezier(0.34,1.56,0.64,1),width .28s cubic-bezier(0.22,1,0.36,1),height .28s cubic-bezier(0.22,1,0.36,1)}
    @media (max-width: 520px){.ld-w-btn{width:50px;height:50px}.ld-w-tip{max-width:calc(100vw - 32px)}}
  `;
  (document.head || document.documentElement).appendChild(styleEl);

  const btn = document.createElement("button");
  btn.className = "ld-w-btn ld-w-idle";
  btn.setAttribute("aria-label", "打开在线客服");
  const iconWrap = document.createElement("span");
  iconWrap.style.cssText = "display:flex;align-items:center;justify-content:center;transition:transform .28s cubic-bezier(0.34,1.56,0.64,1)";
  iconWrap.innerHTML = chatSvg;
  btn.appendChild(iconWrap);

  const badge = document.createElement("span");
  badge.style.cssText =
    "position:absolute;top:-3px;right:-3px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#ef4444;color:#fff;font:600 11px/20px -apple-system,sans-serif;text-align:center;box-shadow:0 2px 6px rgba(239,68,68,.45);display:none;box-sizing:border-box";
  btn.appendChild(badge);

  let tooltip: HTMLDivElement | null = null;

  function getBtnMetrics() {
    const mobile = window.innerWidth < 520;
    const margin = mobile ? 16 : 24;
    const size = mobile ? 50 : 60;
    const maxBottom = Math.max(margin, window.innerHeight - size - margin);
    const bottom = savedPos ? Math.min(Math.max(margin, savedPos.bottom), maxBottom) : margin;
    return { mobile, margin, size, bottom };
  }

  function applyBtnStyle() {
    const [r, g, b] = parseRgb(color);
    const light = isLightColor(r, g, b);
    const c2 = light
      ? `#${((1 << 24) + (Math.round(r * 0.98) << 16) + (Math.round(g * 0.91) << 8) + Math.round(b * 0.78)).toString(16).slice(1)}`
      : darken(color, 0.15);
    btn.style.background = `linear-gradient(135deg,${color},${c2})`;
    btn.style.color = color;
    btn.style.setProperty("--ld-fg", light ? "#182940" : "#ffffff");
    btn.style.setProperty("--ld-ring", `rgba(${r},${g},${b},.34)`);
    btn.style.setProperty("--ld-ring0", `rgba(${r},${g},${b},0)`);
    btn.style.border = light ? "1px solid rgba(24,41,64,.14)" : "none";
    const { margin, size, bottom } = getBtnMetrics();
    btn.style.top = "auto";
    btn.style.bottom = `${bottom}px`;
    btn.style.left = position === "left" ? `${margin}px` : "auto";
    btn.style.right = position === "right" ? `${margin}px` : "auto";
    if (tooltip) {
      tooltip.dataset.pos = position;
      tooltip.style.bottom = `${Math.min(Math.max(margin, window.innerHeight - 90), bottom + size + 14)}px`;
      tooltip.style.left = position === "left" ? `${margin}px` : "auto";
      tooltip.style.right = position === "right" ? `${margin}px` : "auto";
    }
  }
  applyBtnStyle();

  function updateIcon() {
    btn.classList.toggle("ld-w-idle", !opened);
    iconWrap.style.transform = opened ? "rotate(90deg) scale(.92)" : "rotate(0deg) scale(1)";
    iconWrap.innerHTML = opened ? closeSvg : chatSvg;
    btn.setAttribute("aria-label", opened ? "关闭在线客服" : "打开在线客服");
  }

  function updateBadge() {
    if (unreadCount > 0 && !opened) {
      badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
      badge.style.display = "block";
    } else {
      badge.style.display = "none";
    }
  }

  function hideTooltip(remember: boolean) {
    if (tooltip) {
      tooltip.remove();
      tooltip = null;
    }
    if (remember) {
      try {
        sessionStorage.setItem(`lingda_tip_closed_${channel}`, "1");
      } catch {
        /* ignore */
      }
    }
  }

  function stripMd(s: string) {
    return s
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[`*_~>#]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function showTooltip(customText?: string) {
    if (hidden || opened || tooltip) return;
    try {
      if (sessionStorage.getItem(`lingda_tip_closed_${channel}`) === "1") return;
    } catch {
      /* ignore */
    }
    const clean = stripMd(customText || welcomeHint);
    if (!clean) return;
    const chars = Array.from(clean);
    const text = chars.length > 34 ? chars.slice(0, 34).join("") + "…" : clean;
    const { margin, size, bottom } = getBtnMetrics();
    const tip = document.createElement("div");
    tip.className = "ld-w-tip";
    tip.dataset.pos = position;
    tip.style.bottom = `${Math.min(Math.max(margin, window.innerHeight - 90), bottom + size + 14)}px`;
    tip.style.left = position === "left" ? `${margin}px` : "auto";
    tip.style.right = position === "right" ? `${margin}px` : "auto";
    const span = document.createElement("span");
    span.textContent = text;
    const closeX = document.createElement("button");
    closeX.type = "button";
    closeX.textContent = "×";
    closeX.setAttribute("aria-label", "关闭提示");
    closeX.style.cssText =
      "position:absolute;top:6px;right:8px;border:0;background:none;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer;padding:2px";
    closeX.onclick = (e) => {
      e.stopPropagation();
      hideTooltip(true);
    };
    tip.onclick = () => {
      hideTooltip(true);
      open();
    };
    tip.appendChild(span);
    tip.appendChild(closeX);
    document.body.appendChild(tip);
    tooltip = tip;
    requestAnimationFrame(() => {
      tip.style.opacity = "1";
      tip.style.transform = "translateY(0) scale(1)";
    });
  }

  function applyFrameSize() {
    if (!iframe) return;
    const mobile = window.innerWidth < 520;
    if (mobile) {
      iframe.style.top = "0";
      iframe.style.left = "0";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.borderRadius = "0";
      return;
    }
    const { margin, size, bottom } = getBtnMetrics();
    const frameH = expanded
      ? Math.min(820, Math.max(360, window.innerHeight - 116))
      : Math.min(660, Math.max(360, window.innerHeight - 116));
    const idealBottom = bottom + size + 14;
    const clampedBottom = Math.min(idealBottom, Math.max(16, window.innerHeight - frameH - 16));
    iframe.style.top = "auto";
    iframe.style.bottom = `${clampedBottom}px`;
    iframe.style.left = position === "left" ? `${margin}px` : "auto";
    iframe.style.right = position === "right" ? `${margin}px` : "auto";
    iframe.style.borderRadius = "18px";
    if (expanded) {
      iframe.style.width = "min(780px, calc(100vw - 48px))";
      iframe.style.height = `${frameH}px`;
    } else {
      iframe.style.width = "440px";
      iframe.style.height = `${frameH}px`;
    }
  }

  function ensureFrame() {
    if (iframe) return iframe;
    iframe = document.createElement("iframe");
    iframe.className = "ld-w-frame";
    let tz = "";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      /* ignore */
    }
    const rawPageLang = (currentLang || script?.dataset.lang || document.documentElement.lang || "").trim();
    const qs = new URLSearchParams({
      embed: "1",
      from: (location.href || "").slice(0, 500),
      pt: (document.title || "").slice(0, 120),
      lang: (rawPageLang || navigator.language || "").slice(0, 32),
      plang: rawPageLang ? "1" : "",
      tz: tz.slice(0, 64),
      scr: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    });
    iframe.src = `${origin}/c/${channel}?${qs.toString()}`;
    iframe.title = "在线客服";
    iframe.allow = "clipboard-write";
    iframe.style.cssText =
      "position:fixed;border:1px solid rgba(9,9,11,.08);z-index:2147483001;display:none;box-shadow:0 24px 60px rgba(9,9,11,.18);background:#fff;opacity:0;transform:translateY(16px) scale(.96)";
    applyFrameSize();
    document.body.appendChild(iframe);
    return iframe;
  }

  function post(msg: unknown) {
    iframe?.contentWindow?.postMessage({ source: "lingda-host", ...(msg as object) }, origin);
  }

  function syncHostEnv() {
    post({ type: "host_env", desktop: window.innerWidth >= 520 });
  }

  function open() {
    hideTooltip(true);
    const f = ensureFrame();
    f.style.display = "block";
    opened = true;
    unreadCount = 0;
    updateIcon();
    updateBadge();
    requestAnimationFrame(() => {
      f.style.opacity = "1";
      f.style.transform = "translateY(0) scale(1)";
    });
    post({ type: "opened" });
    syncHostEnv();
    if (identity) post({ type: "identify", user: identity });
  }

  function close() {
    opened = false;
    updateIcon();
    updateBadge();
    post({ type: "closed" });
    if (iframe) {
      const f = iframe;
      f.style.opacity = "0";
      f.style.transform = "translateY(14px) scale(.96)";
      setTimeout(() => {
        if (!opened) f.style.display = "none";
      }, 260);
    }
  }

  let holdTimer: number | undefined;
  let dragging = false;
  let holding = false;
  let suppressClickUntil = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragInitLeft = 0;
  let dragInitTop = 0;
  let activePointerId = -1;

  btn.addEventListener("contextmenu", (e) => {
    if (dragging || holding) e.preventDefault();
  });

  btn.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    clearTimeout(holdTimer);
    holding = true;
    dragging = false;
    activePointerId = e.pointerId;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    const rect = btn.getBoundingClientRect();
    dragInitLeft = rect.left;
    dragInitTop = rect.top;
    holdTimer = window.setTimeout(() => {
      if (!holding) return;
      dragging = true;
      btn.classList.add("ld-w-drag");
      hideTooltip(false);
      btn.style.left = `${dragInitLeft}px`;
      btn.style.top = `${dragInitTop}px`;
      btn.style.right = "auto";
      btn.style.bottom = "auto";
      try {
        btn.setPointerCapture(activePointerId);
      } catch {
        /* ignore */
      }
    }, 240);
  });

  btn.addEventListener("pointermove", (e) => {
    if (!holding) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (!dragging) {
      if (Math.hypot(dx, dy) > 12) {
        holding = false;
        clearTimeout(holdTimer);
      }
      return;
    }
    e.preventDefault();
    const { margin, size } = getBtnMetrics();
    const minCoord = Math.min(8, margin);
    const maxX = Math.max(minCoord, window.innerWidth - size - minCoord);
    const maxY = Math.max(minCoord, window.innerHeight - size - minCoord);
    const nx = Math.min(Math.max(minCoord, dragInitLeft + dx), maxX);
    const ny = Math.min(Math.max(minCoord, dragInitTop + dy), maxY);
    btn.style.left = `${nx}px`;
    btn.style.top = `${ny}px`;
  });

  const endDrag = () => {
    clearTimeout(holdTimer);
    if (!holding && !dragging) return;
    holding = false;
    if (!dragging) return;
    dragging = false;
    suppressClickUntil = Date.now() + 280;
    btn.classList.remove("ld-w-drag");
    const rect = btn.getBoundingClientRect();
    const { margin, size } = getBtnMetrics();
    const snapSide: "left" | "right" = rect.left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right";
    const maxBottom = Math.max(margin, window.innerHeight - size - margin);
    const snapBottom = Math.min(Math.max(margin, Math.round(window.innerHeight - rect.bottom)), maxBottom);
    position = snapSide;
    savedPos = { side: snapSide, bottom: snapBottom };
    try {
      localStorage.setItem(posStoreKey, JSON.stringify(savedPos));
    } catch {
      /* ignore */
    }
    const targetLeft = snapSide === "left" ? margin : window.innerWidth - size - margin;
    const targetTop = window.innerHeight - snapBottom - size;
    btn.style.left = `${targetLeft}px`;
    btn.style.top = `${targetTop}px`;
    window.setTimeout(() => {
      if (!dragging) {
        applyBtnStyle();
        applyFrameSize();
      }
    }, 250);
  };

  btn.addEventListener("pointerup", endDrag);
  btn.addEventListener("pointercancel", endDrag);

  btn.onclick = () => {
    if (Date.now() < suppressClickUntil) return;
    opened ? close() : open();
  };

  window.addEventListener("resize", () => {
    applyBtnStyle();
    if (!iframe) return;
    applyFrameSize();
    syncHostEnv();
  });

  window.addEventListener("message", (e) => {
    if (e.origin !== origin || e.data?.source !== "lingda-chat") return;
    if (e.data.type === "close") close();
    if (e.data.type === "expand") {
      expanded = Boolean(e.data.expanded);
      applyFrameSize();
    }
    if (e.data.type === "ready") {
      syncHostEnv();
      if (opened) post({ type: "opened" });
      if (identity) post({ type: "identify", user: identity });
    }
    if (e.data.type === "appearance") {
      color = e.data.color || color;
      if (!savedPos) position = e.data.position === "left" ? "left" : "right";
      applyBtnStyle();
      applyFrameSize();
    }
    if (e.data.type === "unread") {
      unreadCount = Number(e.data.count ?? 0);
      updateBadge();
    }
  });

  function hide() {
    hidden = true;
    clearTimeout(tipTimer);
    close();
    hideTooltip(false);
    btn.style.display = "none";
  }

  function show() {
    hidden = false;
    btn.style.display = "flex";
  }

  function resolveLocalizedWelcome(cfg: any, langRaw: string): string {
    const s = String(langRaw || "").trim().toLowerCase();
    const map = cfg?.appearance?.i18n ?? {};
    const key = s.startsWith("zh") ? (/-(tw|hk|mo|hant)/.test(s) ? "zh-TW" : "zh-CN") : s.startsWith("ja") ? "ja" : s.startsWith("ko") ? "ko" : s ? "en" : "";
    if (key && map[key]?.welcome) return String(map[key].welcome);
    if (key && !key.startsWith("zh") && map["en"]?.welcome) return String(map["en"].welcome);
    return cfg?.welcome ? String(cfg.welcome) : "";
  }

  function evaluateProactive(cfg: any) {
    const proactive = cfg?.proactive;
    clearTimeout(tipTimer);
    if (proactive && proactive.enabled === false) return;

    const path = `${location.pathname || ""}${location.search || ""}`.toLowerCase();
    const rules = Array.isArray(proactive?.rules) ? proactive.rules : [];
    const matchedRule = rules.find(
      (r: any) => r?.pathContains && path.includes(String(r.pathContains).trim().toLowerCase()),
    );
    const delaySec = Number(matchedRule?.delaySeconds ?? proactive?.delaySeconds ?? 3);
    const msg = String(matchedRule?.message || proactive?.defaultMessage || "").trim();
    // 路由切换后若上一条提示仍在显示，直接替换为当前页面匹配的话术
    if (tooltip && !opened && msg) {
      const span = tooltip.querySelector("span");
      const clean = stripMd(msg);
      if (span && clean) {
        const chars = Array.from(clean);
        span.textContent = chars.length > 34 ? chars.slice(0, 34).join("") + "…" : clean;
      }
    } else if (!hidden && delaySec >= 0) {
      tipTimer = window.setTimeout(() => showTooltip(msg || undefined), Math.min(60, Math.max(0, delaySec)) * 1000);
    }

    if (proactive?.exitIntent && !exitIntentBound && window.innerWidth >= 520) {
      exitIntentBound = true;
      let exitShown = false;
      document.addEventListener("mouseout", (e: MouseEvent) => {
        if (!exitShown && !e.relatedTarget && e.clientY <= 12 && !opened && !hidden) {
          exitShown = true;
          showTooltip(String(proactive?.exitMessage || matchedRule?.message || proactive?.defaultMessage || "").trim() || undefined);
        }
      });
    }
  }

  function setLang(nextLang: string) {
    currentLang = String(nextLang || "").trim();
    if (script && currentLang) script.dataset.lang = currentLang;
    if (cachedCfg) {
      welcomeHint = resolveLocalizedWelcome(cachedCfg, currentLang);
      if (tooltip && !opened) {
        const span = tooltip.querySelector("span");
        const clean = stripMd(welcomeHint);
        if (span && clean) {
          const chars = Array.from(clean);
          span.textContent = chars.length > 34 ? chars.slice(0, 34).join("") + "…" : clean;
        }
      }
    }
    post({ type: "set_lang", lang: currentLang });
  }

  fetch(`${origin}/api/public/channels/${channel}`)
    .then((r) => r.json())
    .then((cfg) => {
      cachedCfg = cfg;
      if (cfg?.appearance?.color) color = cfg.appearance.color;
      if (!savedPos && cfg?.appearance?.position === "left") position = "left";
      welcomeHint = resolveLocalizedWelcome(cfg, currentLang || navigator.language || "");
      applyBtnStyle();
      evaluateProactive(cfg);
      if (Array.isArray(cfg?.proactive?.rules) && cfg.proactive.rules.length > 0) {
        const onNav = () => {
          const cur = `${location.pathname || ""}${location.search || ""}`;
          if (cur !== lastPathChecked) {
            lastPathChecked = cur;
            evaluateProactive(cfg);
          }
        };
        window.addEventListener("popstate", onNav);
        window.addEventListener("hashchange", onNav);
        window.setInterval(onNav, 2500);
      }
    })
    .catch(() => {});

  const mount = () => {
    if (hidden) btn.style.display = "none";
    document.body.appendChild(btn);
  };
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  w.LingDa = {
    __loaded: true,
    open,
    close,
    hide,
    show,
    setLang,
    toggle: () => (opened ? close() : open()),
    identify(user: Record<string, any>) {
      identity = user;
      post({ type: "identify", user });
    },
  };
})();
