// Lightweight analytics helper for standalone-playground (www.colab.indevs.in) with strict GDPR Consent Gate.
(function () {
  var DEFAULT_ENDPOINT = "https://stats.colab.indevs.in/collect";
  var DEFAULT_SECRET = null;
  var SESSION_KEY = "analytics_lab_session_id";
  var CONSENT_KEY = "gj_consent_v1";
  var pendingInitOptions = null;
  var initialized = false;

  function readConsent() {
    try {
      var raw = localStorage.getItem(CONSENT_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    } catch (e) {}
    return null;
  }

  function hasAnalyticsConsent() {
    if (typeof window !== "undefined" && window.SiteConsent && window.SiteConsent.__isCookieConsentManager) {
      return !!window.SiteConsent.hasAnalytics();
    }
    var c = readConsent();
    return !!(c && c.analytics === true);
  }

  function saveConsent(state) {
    var payload = {
      necessary: true,
      analytics: !!(state && state.analytics),
      media: !!(state && state.media),
      version: 1,
      ts: new Date().toISOString()
    };
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(payload));
      if (!payload.analytics) {
        localStorage.removeItem(SESSION_KEY);
      }
    } catch (e) {}
    if (payload.analytics && pendingInitOptions && !initialized) {
      startAnalyticsNow(pendingInitOptions);
    }
    return payload;
  }

  function ensureConsentUI() {
    if (typeof document === "undefined" || !document.body) return;
    if (typeof window !== "undefined" && window.SiteConsent && window.SiteConsent.__isCookieConsentManager) return;
    if (document.querySelector('script[src*="consent.js"]')) return;
    if (document.getElementById("gdpr-consent-root")) return;

    var root = document.createElement("div");
    root.id = "gdpr-consent-root";
    root.style.cssText = "position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483640;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;pointer-events:none;";

    var banner = document.createElement("div");
    banner.id = "gdpr-consent-banner";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", "Cookie and Privacy Consent");
    banner.style.cssText = "max-width:720px;margin:0 auto;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,0.28);border-radius:14px;padding:14px 16px;box-shadow:0 16px 40px rgba(0,0,0,0.45);pointer-events:auto;font-size:13px;line-height:1.45;";

    banner.innerHTML =
      '<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;">' +
        '<div style="flex:1 1 280px;">' +
          '<strong style="font-size:14px;display:block;margin-bottom:4px;">Privacy &amp; Telemetry Preferences</strong>' +
          '<span style="color:#cbd5e1;">Essential state only runs on click. Analytics &amp; external media stay disabled unless you opt in.</span>' +
        '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">' +
          '<button type="button" id="gdpr-btn-essential" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:#1e293b;color:#f8fafc;cursor:pointer;font-weight:600;font-size:12px;">Essential Only</button>' +
          '<button type="button" id="gdpr-btn-prefs" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:transparent;color:#cbd5e1;cursor:pointer;font-weight:600;font-size:12px;">Preferences</button>' +
          '<button type="button" id="gdpr-btn-accept" style="padding:7px 14px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;cursor:pointer;font-weight:700;font-size:12px;">Accept All</button>' +
        '</div>' +
      '</div>' +
      '<div id="gdpr-prefs-panel" style="display:none;margin-top:12px;padding-top:12px;border-top:1px solid rgba(148,163,184,0.2);">' +
        '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;color:#e2e8f0;">' +
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;"><span><strong>Strictly Necessary</strong> — Saves your consent selection locally</span><input type="checkbox" checked disabled /></label>' +
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;"><span><strong>Analytics &amp; Telemetry</strong> — Anonymous visit telemetry</span><input type="checkbox" id="gdpr-chk-analytics" /></label>' +
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;"><span><strong>External Widgets &amp; Media</strong> — Remember media preferences</span><input type="checkbox" id="gdpr-chk-media" /></label>' +
        '</div>' +
        '<div style="text-align:right;"><button type="button" id="gdpr-btn-save" style="padding:6px 14px;border-radius:8px;border:none;background:#10b981;color:#022c22;cursor:pointer;font-weight:700;font-size:12px;">Save Preferences</button></div>' +
      '</div>';

    var pill = document.createElement("button");
    pill.type = "button";
    pill.id = "gdpr-consent-pill";
    pill.textContent = "Privacy";
    pill.title = "Manage Cookie & Privacy Consent";
    pill.style.cssText = "position:fixed;left:14px;bottom:14px;z-index:2147483639;padding:5px 11px;border-radius:999px;border:1px solid rgba(148,163,184,0.3);background:rgba(15,23,42,0.88);color:#cbd5e1;font-size:11px;font-weight:600;cursor:pointer;backdrop-filter:blur(8px);";

    root.appendChild(banner);
    document.body.appendChild(root);
    document.body.appendChild(pill);

    var existing = readConsent();
    banner.style.display = existing ? "none" : "block";
    pill.style.display = existing ? "inline-block" : "none";

    function hideBanner() {
      banner.style.display = "none";
      pill.style.display = "inline-block";
    }

    pill.addEventListener("click", function () {
      var cur = readConsent() || { analytics: false, media: false };
      var ca = document.getElementById("gdpr-chk-analytics");
      var cm = document.getElementById("gdpr-chk-media");
      if (ca) ca.checked = !!cur.analytics;
      if (cm) cm.checked = !!cur.media;
      banner.style.display = "block";
      pill.style.display = "none";
    });
    document.getElementById("gdpr-btn-prefs").addEventListener("click", function () {
      var p = document.getElementById("gdpr-prefs-panel");
      if (p) p.style.display = p.style.display === "none" ? "block" : "none";
    });
    document.getElementById("gdpr-btn-essential").addEventListener("click", function () {
      saveConsent({ analytics: false, media: false });
      hideBanner();
    });
    document.getElementById("gdpr-btn-accept").addEventListener("click", function () {
      saveConsent({ analytics: true, media: true });
      hideBanner();
    });
    document.getElementById("gdpr-btn-save").addEventListener("click", function () {
      var ca = document.getElementById("gdpr-chk-analytics");
      var cm = document.getElementById("gdpr-chk-media");
      saveConsent({ analytics: !!(ca && ca.checked), media: !!(cm && cm.checked) });
      hideBanner();
    });
  }

  function isStorageAvailable() {
    try {
      if (typeof navigator !== "undefined" && navigator.cookieEnabled === false) return false;
      localStorage.setItem("__sp_gdpr__", "1");
      localStorage.removeItem("__sp_gdpr__");
      return true;
    } catch (e) {
      return false;
    }
  }

  function requireFeatureConsent(category, featureTitle, reason, onAllow, onDeny) {
    if (!isStorageAvailable()) {
      if (typeof onDeny === "function") onDeny();
      return;
    }
    var cur = readConsent() || { necessary: true, analytics: false, media: false };
    if (category === "analytics" && cur.analytics === true) {
      if (typeof onAllow === "function") onAllow();
      return;
    }
    if (category !== "analytics" && cur.media === true) {
      if (typeof onAllow === "function") onAllow();
      return;
    }
    var existing = document.getElementById("gdpr-feature-prompt");
    if (existing) existing.remove();
    var box = document.createElement("div");
    box.id = "gdpr-feature-prompt";
    box.setAttribute("role", "dialog");
    box.style.cssText = "position:fixed;right:18px;bottom:76px;z-index:2147483644;max-width:340px;width:calc(100% - 36px);background:#0f172a;color:#f8fafc;border:1px solid rgba(56,189,248,0.45);border-radius:14px;padding:14px 16px;box-shadow:0 20px 48px rgba(0,0,0,0.55);font-family:system-ui,sans-serif;font-size:12.5px;";
    var h = document.createElement("strong");
    h.style.cssText = "display:block;font-size:13.5px;color:#38bdf8;margin-bottom:6px;";
    h.textContent = "Allow " + (featureTitle || "Optional Feature") + "?";
    var p = document.createElement("p");
    p.style.cssText = "color:#cbd5e1;margin:0 0 12px 0;";
    p.textContent = (reason || "Requires optional storage or external widgets.") + " Disabled under Essential-Only mode.";
    var row = document.createElement("div");
    row.style.cssText = "display:flex;justify-content:flex-end;gap:8px;";
    var noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.textContent = "Keep Blocked";
    noBtn.style.cssText = "padding:6px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:#1e293b;color:#e2e8f0;cursor:pointer;font-size:12px;";
    var yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.textContent = "Allow & Continue";
    yesBtn.style.cssText = "padding:6px 12px;border-radius:8px;border:none;background:#0284c7;color:#fff;cursor:pointer;font-weight:700;font-size:12px;";
    row.appendChild(noBtn);
    row.appendChild(yesBtn);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(row);
    document.body.appendChild(box);
    noBtn.addEventListener("click", function () {
      box.remove();
      if (typeof onDeny === "function") onDeny();
    });
    yesBtn.addEventListener("click", function () {
      var next = {
        analytics: category === "analytics" ? true : !!cur.analytics,
        media: category === "analytics" ? !!cur.media : true
      };
      saveConsent(next);
      box.remove();
      if (typeof onAllow === "function") onAllow();
    });
  }

  if (typeof window === "undefined" || !window.SiteConsent || !window.SiteConsent.__isCookieConsentManager) {
    window.SiteConsent = {
      get: readConsent,
      hasAnalytics: hasAnalyticsConsent,
      hasMedia: function () {
        var c = readConsent();
        return !!(c && c.media === true);
      },
      set: saveConsent,
      open: function () {
        ensureConsentUI();
        var b = document.getElementById("gdpr-consent-banner");
        var p = document.getElementById("gdpr-consent-pill");
        if (b) b.style.display = "block";
        if (p) p.style.display = "none";
      },
      isStorageAvailable: isStorageAvailable,
      requireConsent: requireFeatureConsent
    };
  }

  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("gj:consent-changed", function (ev) {
      var detail = ev && ev.detail;
      if (detail && detail.analytics && pendingInitOptions && !initialized) {
        startAnalyticsNow(pendingInitOptions);
      }
    });
  }

  function generateSessionId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "s-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function getSessionId() {
    var existing = null;
    try { existing = localStorage.getItem(SESSION_KEY); } catch (e) {}
    if (existing) return existing;
    var id = generateSessionId();
    try { localStorage.setItem(SESSION_KEY, id); } catch (e) {}
    return id;
  }

  var CONSENT_ORIGIN_KEY = "gj_consent_origin_v1";

  function buildConsentMeta() {
    var existing = null;
    try {
      var rawO = window.localStorage ? window.localStorage.getItem(CONSENT_ORIGIN_KEY) : null;
      if (rawO) existing = JSON.parse(rawO);
    } catch (e) {}
    if ((!existing || !existing.origin) && hasAnalyticsConsent()) {
      existing = {
        origin: (window.location && window.location.origin) || null,
        host: (window.location && window.location.hostname) || null,
        path: (window.location && window.location.pathname) || "/",
        source: "site_consent",
        ts: new Date().toISOString()
      };
      try {
        if (window.localStorage) window.localStorage.setItem(CONSENT_ORIGIN_KEY, JSON.stringify(existing));
      } catch (e) {}
    }
    return {
      analytics: hasAnalyticsConsent(),
      media: !!(window.SiteConsent && window.SiteConsent.hasMedia && window.SiteConsent.hasMedia()),
      origin: (existing && existing.origin) || (window.location && window.location.origin) || null,
      host: (existing && existing.host) || (window.location && window.location.hostname) || null,
      path: (existing && existing.path) || (window.location && window.location.pathname) || "/",
      source: (existing && existing.source) || "site_consent",
      ts: (existing && existing.ts) || null,
      version: 1
    };
  }

  function sendAnalyticsEvent(config, eventName, extra) {
    if (!hasAnalyticsConsent()) return;
    var payload = {
      site: config.site || "analytics-lab",
      event: eventName,
      sessionId: config.sessionId,
      ts: new Date().toISOString(),
      path: window.location.pathname + window.location.search,
      referrer: document.referrer || null,
      language: navigator.language || null,
      consent: buildConsentMeta(),
      device: {
        width: window.innerWidth || null,
        height: window.innerHeight || null
      }
    };
    if (extra && typeof extra === "object") {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) payload[k] = extra[k];
      }
    }
    var body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(config.endpoint, new Blob([body], { type: "application/json" }));
      } else {
        fetch(config.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body,
          keepalive: true,
          credentials: "omit"
        }).catch(function () {});
      }
    } catch (e) {}
  }

  function startAnalyticsNow(options) {
    if (initialized || !hasAnalyticsConsent()) return;
    initialized = true;
    try {
      var pageLoadMs = Date.now();
      var cfg = {
        site: (options && options.site) || "analytics-lab",
        baseEvent: (options && options.baseEvent) || "page",
        endpoint: (options && options.endpoint) || DEFAULT_ENDPOINT || null,
        secret: (options && options.secret) || DEFAULT_SECRET || null,
        sessionId: getSessionId()
      };
      if (!cfg.endpoint) return;
      sendAnalyticsEvent(cfg, cfg.baseEvent + "_visit");
      window.addEventListener("beforeunload", function () {
        if (!hasAnalyticsConsent()) return;
        var durationMs = Date.now() - pageLoadMs;
        if (durationMs >= 0 && durationMs < 24 * 60 * 60 * 1000) {
          sendAnalyticsEvent(cfg, cfg.baseEvent + "_unload", { durationMs: durationMs });
        }
      });
    } catch (e) {}
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", ensureConsentUI);
    } else {
      ensureConsentUI();
    }
  }

  window.initAnalyticsTracking = function initAnalyticsTracking(options) {
    pendingInitOptions = options || {};
    ensureConsentUI();
    if (hasAnalyticsConsent()) {
      startAnalyticsNow(pendingInitOptions);
    }
  };
})();
