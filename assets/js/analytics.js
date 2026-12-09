// Lightweight analytics helper for all pages in this project.
// Usage in HTML:
//   <script src="./assets/js/analytics.js"></script>
//   <script>
//     initAnalyticsTracking({
//       site: 'analytics-lab',
//       baseEvent: 'playground',
//       endpoint: 'https://events.colab.indevs.in/api/events'
//     });
//   </script>

(function () {
  var DEFAULT_ENDPOINT = "https://events.colab.indevs.in/api/events";
  var DEFAULT_SECRET = null; // unused, kept for API compatibility
  var SESSION_KEY = "analytics_lab_session_id";
  var DEBUG_KEY = "analytics_debug";
  var CONSENT_KEY = "gj_consent_v1";
  var pendingInitOptions = null;
  var initialized = false;
  var lastConfig = null;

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
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;"><span><strong>Strictly Necessary</strong> — Stores your consent preference locally</span><input type="checkbox" checked disabled /></label>' +
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;"><span><strong>Analytics &amp; Diagnostics</strong> — Anonymous visit &amp; interaction telemetry</span><input type="checkbox" id="gdpr-chk-analytics" /></label>' +
          '<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;"><span><strong>External Widgets &amp; Media</strong> — Remember media/panel settings &amp; external embeds</span><input type="checkbox" id="gdpr-chk-media" /></label>' +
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
    if (existing) {
      banner.style.display = "none";
      pill.style.display = "inline-block";
    } else {
      banner.style.display = "block";
      pill.style.display = "none";
    }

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
    }
  };

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", ensureConsentUI);
    } else {
      ensureConsentUI();
    }
  }

  function isDebug() {
    try {
      if (typeof window !== "undefined" && window.location && window.location.search) {
        if (window.location.search.indexOf("analytics_debug=1") !== -1) return true;
      }
      if (typeof localStorage !== "undefined" && localStorage.getItem(DEBUG_KEY) === "1") return true;
    } catch (e) {}
    return false;
  }

  function generateSessionId() {
    if (window.crypto && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return "s-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function getSessionId() {
    var existing = null;
    try {
      existing = localStorage.getItem(SESSION_KEY);
    } catch (e) {}
    if (existing) return existing;
    var id = generateSessionId();
    try {
      localStorage.setItem(SESSION_KEY, id);
    } catch (e) {}
    return id;
  }

  function getFingerprintTraits() {
    var nav = (typeof navigator !== "undefined" && navigator) || {};
    var scr = (typeof window !== "undefined" && window.screen) || {};
    var intlOpts = {};
    try {
      if (window.Intl && Intl.DateTimeFormat) {
        intlOpts = Intl.DateTimeFormat().resolvedOptions() || {};
      }
    } catch (e) {}

    var pointerCoarse = false;
    try {
      if (window.matchMedia) {
        pointerCoarse = window.matchMedia("(pointer: coarse)").matches;
      }
    } catch (e) {}

    return {
      hardwareConcurrency: nav.hardwareConcurrency || null,
      deviceMemory: nav.deviceMemory || null, // GB on some browsers
      colorDepth: scr.colorDepth || null,
      maxTouchPoints:
        typeof nav.maxTouchPoints === "number" ? nav.maxTouchPoints : null,
      timeZone: intlOpts.timeZone || null,
      languages: nav.languages || (nav.language ? [nav.language] : null),
      pointerCoarse: pointerCoarse,
      platform: nav.platform || null,
      vendor: nav.vendor || null,
      userAgent: nav.userAgent || null
    };
  }

  function buildBasePayload(config, eventName) {
    return {
      site: config.site || "analytics-lab",
      event: eventName,
      sessionId: config.sessionId,
      ts: new Date().toISOString(),
      path: window.location.pathname + window.location.search,
      referrer: document.referrer || null,
      userAgent: navigator.userAgent || null,
      language: navigator.language || null,
      platform: navigator.platform || null,
      device: {
        width: window.innerWidth || null,
        height: window.innerHeight || null,
        screenWidth: window.screen && window.screen.width,
        screenHeight: window.screen && window.screen.height,
        pixelRatio: window.devicePixelRatio || 1,
        touch: "ontouchstart" in window || navigator.maxTouchPoints > 0
      },
      fpTraits: getFingerprintTraits()
    };
  }

  function sendAnalyticsEvent(config, eventName, extra) {
    var debug = isDebug();
    var endpointsToTry = [];
    if (Array.isArray(config.endpoints) && config.endpoints.length) {
      endpointsToTry = config.endpoints.filter(Boolean);
    } else if (config.endpoint) {
      endpointsToTry = [config.endpoint];
    }

    if (!endpointsToTry.length) {
      if (debug) console.warn("[Analytics] No endpoint configured, event not sent:", eventName);
      return;
    }
    if (debug) console.log("[Analytics] Sending:", eventName, "→", config.endpoint);

    var payload = buildBasePayload(config, eventName);
    if (extra && typeof extra === "object") {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) {
          payload[k] = extra[k];
        }
      }
    }

    var body = JSON.stringify(payload);

    // Extract base URL for fallback paths (only best-effort, for the first endpoint).
    var baseUrl = endpointsToTry[0];
    try {
      var urlObj = new URL(endpointsToTry[0]);
      baseUrl = urlObj.origin;
    } catch (e) {}

    // Fallback paths to try (same host).
    var fallbackPaths = ["/api/events", "/api/track", "/events", "/track", "/ping", "/log"];
    if (baseUrl !== endpointsToTry[0]) {
      for (var i = 0; i < fallbackPaths.length; i++) {
        endpointsToTry.push(baseUrl + fallbackPaths[i]);
      }
    }

    function tryBeaconFallback() {
      if (!navigator.sendBeacon) return false;
      try {
        for (var b = 0; b < endpointsToTry.length; b++) {
          var blob = new Blob([body], { type: "application/json" });
          if (navigator.sendBeacon(endpointsToTry[b], blob)) {
            if (debug) console.log("[Analytics] Sent via sendBeacon fallback:", endpointsToTry[b]);
            return true;
          }
        }
      } catch (e) {}
      return false;
    }

    // Fetch-first is more trustworthy for delivery status than sendBeacon.
    // Use beacon only as a backup for unload or fetch failures.
    function tryEndpoint(index) {
      if (index >= endpointsToTry.length) {
        var isUnload = /_unload$/.test(eventName);
        if (isUnload) {
          tryBeaconFallback();
        } else if (debug) {
          console.warn("[Analytics] All endpoints failed (blocked or unreachable).");
        }
        return;
      }

      var endpoint = endpointsToTry[index];
      var timeoutId = setTimeout(function() {
        tryEndpoint(index + 1);
      }, 2200);

      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body,
        keepalive: true,
        credentials: "omit"
      })
        .then(function (response) {
          clearTimeout(timeoutId);
          if (response && response.ok) {
            if (debug) console.log("[Analytics] Sent via fetch:", endpoint);
            return;
          }
          if (debug) console.warn("[Analytics] fetch failed:", endpoint, response && response.status);
          tryEndpoint(index + 1);
        })
        .catch(function (err) {
          clearTimeout(timeoutId);
          if (debug) console.warn("[Analytics] fetch error:", endpoint, err && err.message);
          tryEndpoint(index + 1);
        });
    }

    try {
      tryEndpoint(0);
    } catch (e) {
      // Never break the page
    }
  }

  window.trackEvent = function trackEvent(eventName, extra) {
    try {
      if (!hasAnalyticsConsent()) return;
      if (lastConfig && lastConfig.endpoints && lastConfig.endpoints.length && eventName) {
        sendAnalyticsEvent(lastConfig, eventName, extra);
      }
    } catch (e) {}
  };

  function startAnalyticsNow(options) {
    if (initialized || !hasAnalyticsConsent()) return;
    initialized = true;
    try {
      var pageLoadMs = Date.now();
      var sessionId = getSessionId();
      var primaryEndpoint = (options && options.endpoint) || DEFAULT_ENDPOINT || null;

      // Robust fallback:
      // - events.colab.indevs.in/api/events
      // - stats.colab.indevs.in/collect
      var fallbackEndpoint = null;
      if (primaryEndpoint && primaryEndpoint.indexOf("events.colab.indevs.in") !== -1) {
        fallbackEndpoint = "https://stats.colab.indevs.in/collect";
      } else if (primaryEndpoint && primaryEndpoint.indexOf("stats.colab.indevs.in") !== -1) {
        fallbackEndpoint = "https://events.colab.indevs.in/api/events";
      }

      var endpoints = [];
      if (Array.isArray(options && options.endpoints) && options.endpoints.length) {
        endpoints = options.endpoints.filter(Boolean);
      } else {
        if (primaryEndpoint) endpoints.push(primaryEndpoint);
        if (fallbackEndpoint && fallbackEndpoint !== primaryEndpoint) endpoints.push(fallbackEndpoint);
      }

      var cfg = {
        site: (options && options.site) || "analytics-lab",
        baseEvent: (options && options.baseEvent) || "page",
        endpoint: primaryEndpoint,
        endpoints: endpoints,
        secret: (options && options.secret) || DEFAULT_SECRET || null,
        sessionId: sessionId
      };
      lastConfig = cfg;

      if (!cfg.endpoints || !cfg.endpoints.length) return;

      if (isDebug()) console.log("[Analytics] Init (Consent Granted):", cfg.baseEvent, "site:", cfg.site, "endpoint:", cfg.endpoint);

      // Initial visit
      sendAnalyticsEvent(cfg, cfg.baseEvent + "_visit");

      // Time-on-page on unload
      window.addEventListener("beforeunload", function () {
        if (!hasAnalyticsConsent()) return;
        var durationMs = Date.now() - pageLoadMs;
        if (durationMs >= 0 && durationMs < 24 * 60 * 60 * 1000) {
          sendAnalyticsEvent(cfg, cfg.baseEvent + "_unload", {
            durationMs: durationMs
          });
        }
      });
    } catch (e) {
      // Fail silently
    }
  }

  window.initAnalyticsTracking = function initAnalyticsTracking(options) {
    pendingInitOptions = options || {};
    ensureConsentUI();
    if (hasAnalyticsConsent()) {
      startAnalyticsNow(pendingInitOptions);
    } else if (isDebug()) {
      console.log("[Analytics] Waiting for explicit GDPR analytics consent before tracking.");
    }
  };
})();
