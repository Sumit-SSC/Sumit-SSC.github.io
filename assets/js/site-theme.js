/**
 * Instant zero-blocking theme bootstrap + lazy admin editor loader.
 * Eliminates blocking network fetches on public page views; only loads
 * data/site-theme.json or admin-embed-bootstrap.js when admin mode is active.
 */
(function () {
  var DEFAULTS = {
    primary: "#3B4CCA",
    accent: "#2CB1A6",
    fontFamily: "Inter, system-ui, sans-serif",
    baseFontSizePx: 16
  };

  function normalizeMode(mode) {
    var m = String(mode || "").toLowerCase();
    if (m === "dark" || m === "light" || m === "system") return m;
    return "system";
  }

  function normalizeColorTheme(name) {
    var allowed = ["theme-custom", "theme-indigo", "theme-orange", "theme-emerald", "theme-purple"];
    var n = String(name || "").toLowerCase();
    return allowed.indexOf(n) !== -1 ? n : "theme-custom";
  }

  function apply(theme) {
    if (!theme || typeof theme !== "object") return;
    var r = document.documentElement;
    if (theme.primary) r.style.setProperty("--primary", String(theme.primary));
    if (theme.accent) r.style.setProperty("--accent", String(theme.accent));
    if (theme.fontFamily) r.style.setProperty("--site-font-family", String(theme.fontFamily));
    if (theme.baseFontSizePx) r.style.setProperty("--site-base-font-size", String(theme.baseFontSizePx) + "px");
  }

  function urlFor(path) {
    var base = window.location.pathname.indexOf("/pages/") !== -1 ? "../" : "";
    return base + path.replace(/^\//, "");
  }

  // Apply built-in defaults synchronously (0ms, no network round-trip)
  apply(DEFAULTS);
  window.__SITE_THEME_DEFAULTS__ = {
    defaultMode: normalizeMode(DEFAULTS.defaultMode),
    defaultColorTheme: normalizeColorTheme(DEFAULTS.defaultColorTheme),
    customPrimary: DEFAULTS.primary,
    customAccent: DEFAULTS.accent
  };

  try {
    var qp = new URLSearchParams(window.location.search || "");
    var isAdmin = qp.get("admin_edit") === "1" || qp.get("admin_embed") === "1" || localStorage.getItem("sumit_admin_optin") === "1";

    if (isAdmin) {
      fetch(urlFor("data/site-theme.json"))
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (j && j.theme) apply(j.theme);
        })
        .catch(function () {});

      var loadAdmin = function () {
        var s = document.createElement("script");
        s.src = urlFor("assets/js/admin-embed-bootstrap.js");
        s.defer = true;
        document.body.appendChild(s);
      };
      if (document.body) loadAdmin();
      else document.addEventListener("DOMContentLoaded", loadAdmin);
    }
  } catch (e) {}
})();
