// Reference Cloudflare Worker for analytics logging.
// This file is not executed by your site directly; copy/paste it into your
// Cloudflare Worker (analytics) in the dashboard.
//
// --- Future additions (commented; do not implement without requirement) ---
// - More dashboard alias paths: e.g. /history, /events, /activity.
// - Additional site filters: e.g. a fourth site (mobile app, docs site) with ?site=... and a new toggle in the dashboard.
// - New ingest paths: e.g. /api/v2/events, /beacon for different client SDKs.
// - Retention / aggregation: periodic job to prune or aggregate old events (e.g. daily rollups).
// - Export: CSV/JSON export of filtered events from the dashboard.
// - Rate limiting or per-origin quotas for ingest to avoid abuse.
// -------------------------------------------------------------------------

// CORS is kept simple: JSON POSTs, usable from any origin.
// When a concrete Origin is present, we echo it back and allow credentials
// so that fetch() calls using credentials: "include" also work.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Vary": "Origin"
};

function withCors(request, extraHeaders) {
  const origin = request.headers.get("Origin");
  const base = { ...CORS_HEADERS };
  if (origin) {
    base["Access-Control-Allow-Origin"] = origin;
    base["Access-Control-Allow-Credentials"] = "true";
  }
  return extraHeaders ? { ...base, ...extraHeaders } : base;
}

// Convert a millisecond duration into a compact human-readable string,
// e.g. 1234 -> "1s234ms", 90543 -> "1m30s543ms", 3723000 -> "1h2m3s".
function formatDurationMs(ms) {
  if (ms == null || isNaN(ms)) return "";
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const remMs = total % 1000;

  const parts = [];
  if (hours > 0) parts.push(hours + "h");
  if (minutes > 0 || hours > 0) parts.push(minutes + "m");
  if (seconds > 0 || (!hours && !minutes)) parts.push(seconds + "s");
  if (remMs > 0) parts.push(remMs + "ms");

  return parts.join("");
}

function parseBasicAuth(request) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Basic ")) return null;
  try {
    const decoded = atob(header.slice("Basic ".length));
    const [user, pass] = decoded.split(":", 2);
    return { user, pass };
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: withCors(request)
      });
    }

    // Health check first (for uptime monitors and test page). GET /health → 200 "OK".
    if (url.pathname === "/health" && request.method === "GET") {
      return new Response("OK", {
        status: 200,
        headers: withCors(request, { "Content-Type": "text/plain" })
      });
    }

    // Aggregate-only Consent & Top-Pages Summary for Sitemap Dashboards (zero PII / no IPs or session IDs)
    if (url.pathname === "/api/consent-stats" && request.method === "GET") {
      if (!env.ANALYTICS_DB) {
        return new Response(JSON.stringify({ ok: false, error: "No DB bound" }), {
          status: 200,
          headers: withCors(request, { "Content-Type": "application/json" })
        });
      }
      try {
        const siteQ = url.searchParams.get("site") || "all";
        const q = siteQ === "all"
          ? `SELECT ts, site, event, path, duration_ms, data FROM events ORDER BY ts DESC LIMIT 300`
          : `SELECT ts, site, event, path, duration_ms, data FROM events WHERE site = ?1 ORDER BY ts DESC LIMIT 200`;
        const prep = env.ANALYTICS_DB.prepare(q);
        const { results } = siteQ === "all" ? await prep.all() : await prep.bind(siteQ).all();

        let totalDecisions = 0;
        let acceptAll = 0;
        let rejectAll = 0;
        let customChoices = 0;
        const optedOutByCategory = Object.create(null);
        const consentOrigins = Object.create(null);
        const topPagesMap = Object.create(null);

        for (const r of results || []) {
          let meta = {};
          try { meta = r.data ? JSON.parse(r.data) : {}; } catch { meta = {}; }
          const c = meta.consent || null;

          if (r.event === "consent_decision" && c) {
            totalDecisions += 1;
            if (c.action === "accept_all") acceptAll += 1;
            else if (c.action === "reject_all") rejectAll += 1;
            else customChoices += 1;

            const rejList = Array.isArray(c.rejectedCategories) ? c.rejectedCategories : [];
            for (const cat of rejList) {
              optedOutByCategory[cat] = (optedOutByCategory[cat] || 0) + 1;
            }
          }

          if (c && (c.origin || c.host)) {
            const oKey = `${c.origin || c.host} (${c.source || "consent"})`;
            consentOrigins[oKey] = (consentOrigins[oKey] || 0) + 1;
          }

          if (r.event !== "consent_decision") {
            const pKey = `${r.site || "site"}:${String(r.path || "/").split("?")[0] || "/"}`;
            if (!topPagesMap[pKey]) {
              topPagesMap[pKey] = { site: r.site || "", path: String(r.path || "/").split("?")[0] || "/", hits: 0, totalDurationMs: 0, durationSamples: 0 };
            }
            topPagesMap[pKey].hits += 1;
            if (typeof r.duration_ms === "number" && r.duration_ms > 0) {
              topPagesMap[pKey].totalDurationMs += r.duration_ms;
              topPagesMap[pKey].durationSamples += 1;
            }
          }
        }

        const topPages = Object.values(topPagesMap)
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 12)
          .map(p => ({
            site: p.site,
            path: p.path,
            hits: p.hits,
            avgDurationMs: p.durationSamples > 0 ? Math.round(p.totalDurationMs / p.durationSamples) : 0
          }));

        return new Response(JSON.stringify({
          ok: true,
          site: siteQ,
          totalDecisions,
          acceptAll,
          rejectAll,
          custom: customChoices,
          optedOutByCategory,
          consentOrigins,
          topPages
        }), {
          status: 200,
          headers: withCors(request, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, error: "Summary query failed" }), {
          status: 500,
          headers: withCors(request, { "Content-Type": "application/json" })
        });
      }
    }

    // Root redirect: only "/" → /recent (302, query preserved).
    // /logs, /stats, /dashboard, /dash do NOT redirect; they are direct dashboard paths (see dashboardPaths below).
    if (url.pathname === "/" && request.method === "GET") {
      const redirectUrl = new URL("/recent", url.origin);
      redirectUrl.search = url.search;
      return Response.redirect(redirectUrl.toString(), 302);
    }

    // Dashboard: Basic-auth HTML UI. All of these paths serve the same dashboard (no redirect).
    const dashboardPaths = ["/recent", "/logs", "/dashboard", "/dash", "/stats"];
    if (dashboardPaths.includes(url.pathname) && request.method === "GET") {
      const auth = parseBasicAuth(request);
      const expectedUser = env.ANALYTICS_DASHBOARD_USER || "";
      const expectedPass = env.ANALYTICS_DASHBOARD_PASS || "";

      const unauthorized = () =>
        new Response("Unauthorized", {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Basic realm="Analytics"',
            "Content-Type": "text/plain",
            ...CORS_HEADERS
          }
        });

      if (!auth || auth.user !== expectedUser || auth.pass !== expectedPass) {
        return unauthorized();
      }

      if (!env.ANALYTICS_DB) {
        return new Response("No DB bound", {
          status: 200,
          headers: withCors(request, { "Content-Type": "text/plain" })
        });
      }

      try {
        // site param: all | portfolio | railway-ui (or "jobs") | analytics-lab.
        // railway-ui = jobs domain (Railway deployment): job-search-api local-ui pages (index, jobspy, rssjobs) send site "railway-ui" to events.colab.indevs.in — already tracked here.
        const siteParam = url.searchParams.get("site");
        const siteFilter =
          siteParam === "all"
            ? "all"
            : siteParam === "portfolio"
            ? "portfolio"
            : siteParam === "railway-ui" || siteParam === "jobs"
            ? "railway-ui"
            : "analytics-lab";

        const stmt = siteFilter === "all"
          ? `SELECT
               ts,
               site,
               event,
               path,
               referrer,
               country,
               region,
               city,
               ua_short,
               session_id,
               duration_ms,
               ip,
               asn,
               as_org,
               colo,
               timezone,
               latitude,
               longitude,
               fingerprint,
               data
             FROM events
             ORDER BY ts DESC
             LIMIT 250`
          : `SELECT
               ts,
               site,
               event,
               path,
               referrer,
               country,
               region,
               city,
               ua_short,
               session_id,
               duration_ms,
               ip,
               asn,
               as_org,
               colo,
               timezone,
               latitude,
               longitude,
               fingerprint,
               data
             FROM events
             WHERE site = ?1
             ORDER BY ts DESC
             LIMIT 150`;

        const prepared = env.ANALYTICS_DB.prepare(stmt);
        const { results } = siteFilter === "all"
          ? await prepared.all()
          : await prepared.bind(siteFilter).all();

        const currentSiteLabel =
          siteFilter === "all"
            ? "All Sites"
            : siteFilter === "portfolio"
            ? "Portfolio"
            : siteFilter === "railway-ui"
            ? "Jobs (Railway UI)"
            : "Playground";
        const siteAllActive =
          siteFilter === "all" ? " site-toggle-btn-active" : "";
        const sitePlaygroundActive =
          siteFilter === "analytics-lab" ? " site-toggle-btn-active" : "";
        const sitePortfolioActive =
          siteFilter === "portfolio" ? " site-toggle-btn-active" : "";
        const siteJobsActive =
          siteFilter === "railway-ui" ? " site-toggle-btn-active" : "";

        // Aggregate Consent Origin, Opt-In/Opt-Out Choices & Most Visited Pages across fetched events
        const pageStatsMap = Object.create(null);
        const consentOriginMap = Object.create(null);
        const optOutCategoryCounts = Object.create(null);
        let analyticsConsentEvents = 0;
        let mediaConsentEvents = 0;
        let decisionAcceptAll = 0;
        let decisionRejectAll = 0;
        let decisionCustom = 0;

        for (const r of results) {
          let metaObj = {};
          try {
            metaObj = r.data ? JSON.parse(r.data) : {};
          } catch {
            metaObj = {};
          }
          const cObj = metaObj.consent || null;
          if (r.event === "consent_decision" && cObj) {
            if (cObj.action === "accept_all") decisionAcceptAll += 1;
            else if (cObj.action === "reject_all") decisionRejectAll += 1;
            else decisionCustom += 1;
            const rej = Array.isArray(cObj.rejectedCategories) ? cObj.rejectedCategories : [];
            for (const cat of rej) {
              optOutCategoryCounts[cat] = (optOutCategoryCounts[cat] || 0) + 1;
            }
          }
          const originKey = (cObj && cObj.origin) || r.site || "unknown";
          const sourceKey = (cObj && cObj.source) || (cObj ? "site_consent" : "legacy/unrecorded");
          const consentComboKey = `${originKey} (${sourceKey})`;
          if (!consentOriginMap[consentComboKey]) {
            consentOriginMap[consentComboKey] = {
              origin: originKey,
              source: sourceKey,
              count: 0,
              analytics: 0,
              media: 0
            };
          }
          consentOriginMap[consentComboKey].count += 1;
          if (!cObj || cObj.analytics !== false) {
            consentOriginMap[consentComboKey].analytics += 1;
            analyticsConsentEvents += 1;
          }
          if (cObj && cObj.media === true) {
            consentOriginMap[consentComboKey].media += 1;
            mediaConsentEvents += 1;
          }

          if (r.event !== "consent_decision") {
            const cleanPath = String(r.path || "/").split("?")[0] || "/";
            const pageKey = `${r.site || "site"}:${cleanPath}`;
            if (!pageStatsMap[pageKey]) {
              pageStatsMap[pageKey] = {
                site: r.site || "",
                path: cleanPath,
                hits: 0,
                sessions: new Set(),
                totalDurationMs: 0,
                durationSamples: 0
              };
            }
            const ps = pageStatsMap[pageKey];
            ps.hits += 1;
            if (r.session_id) ps.sessions.add(r.session_id);
            if (typeof r.duration_ms === "number" && r.duration_ms > 0) {
              ps.totalDurationMs += r.duration_ms;
              ps.durationSamples += 1;
            }
          }
        }

        const totalDecisionsCount = decisionAcceptAll + decisionRejectAll + decisionCustom;
        const optOutRowsHtml = Object.entries(optOutCategoryCounts)
          .sort((a, b) => b[1] - a[1])
          .map(([cat, cnt]) => `<div style="display:flex;justify-content:space-between;padding:0.25rem 0;font-size:0.78rem;"><span>Opted out of <strong>${cat}</strong></span><span class="pill">${cnt}</span></div>`)
          .join("");

        const topPagesList = Object.values(pageStatsMap)
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 12);
        const maxPageHits = topPagesList.length ? Math.max(...topPagesList.map(p => p.hits), 1) : 1;
        const topPagesRowsHtml = topPagesList.map(p => {
          const avgDur = p.durationSamples > 0 ? formatDurationMs(p.totalDurationMs / p.durationSamples) : "—";
          const pct = Math.round((p.hits / maxPageHits) * 100);
          return `
            <div style="margin-bottom:0.55rem;">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;gap:0.5rem;">
                <span><strong>${p.path}</strong> <span class="muted">(${p.site || "site"})</span></span>
                <span class="muted">${p.hits} hits · ${p.sessions.size} sessions · avg dwell ${avgDur}</span>
              </div>
              <div style="height:6px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden;margin-top:3px;">
                <div style="height:100%;width:${pct}%;background:var(--accent);border-radius:999px;"></div>
              </div>
            </div>`;
        }).join("");

        const consentOriginsList = Object.values(consentOriginMap)
          .sort((a, b) => b.count - a.count)
          .slice(0, 10);
        const consentOriginsRowsHtml = consentOriginsList.map(c => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:0.4rem 0;border-bottom:1px solid var(--border-soft);font-size:0.78rem;">
            <div>
              <div style="font-weight:600;">${c.origin}</div>
              <div class="muted">Source: ${c.source} · Analytics: ${c.analytics} · Media: ${c.media}</div>
            </div>
            <span class="pill">${c.count} events</span>
          </div>`).join("");

        const rowsHtml = results
          .map(r => {
            const durHuman =
              r.duration_ms != null ? formatDurationMs(r.duration_ms) : "";

            let meta = {};
            try {
              meta = r.data ? JSON.parse(r.data) : {};
            } catch {
              meta = {};
            }
            const dev = meta.device || {};
            const fpTraits = meta.fpTraits || {};
            const deviceSummary = [
              dev.screenWidth && dev.screenHeight
                ? `screen: ${dev.screenWidth}×${dev.screenHeight}`
                : null,
              dev.width && dev.height
                ? `viewport: ${dev.width}×${dev.height}`
                : null,
              dev.pixelRatio ? `ratio: ${dev.pixelRatio}` : null,
              typeof dev.touch === "boolean"
                ? `touch: ${dev.touch ? "yes" : "no"}`
                : null
            ]
              .filter(Boolean)
              .join(" · ");

            const lang =
              meta.language ||
              (fpTraits.languages && fpTraits.languages[0]) ||
              "";
            const plat = meta.platform || fpTraits.platform || "";

            const ipShort =
              (r.ip || "").length > 12
                ? (r.ip || "").replace(/^(.{6}).+(.{2})$/, "$1…$2")
                : r.ip || "";

            const mapUrl =
              r.latitude != null && r.longitude != null
                ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    `${r.latitude},${r.longitude}`
                  )}`
                : null;

            const ipInfoUrl = r.ip
              ? `https://whatismyipaddress.com/ip/${encodeURIComponent(r.ip)}`
              : null;

            const fpLines = [];
            if (fpTraits.hardwareConcurrency != null)
              fpLines.push(`cores: ${fpTraits.hardwareConcurrency}`);
            if (fpTraits.deviceMemory != null)
              fpLines.push(`mem: ${fpTraits.deviceMemory} GB`);
            if (fpTraits.colorDepth != null)
              fpLines.push(`colorDepth: ${fpTraits.colorDepth}`);
            if (fpTraits.maxTouchPoints != null)
              fpLines.push(`touchPoints: ${fpTraits.maxTouchPoints}`);
            if (fpTraits.pointerCoarse != null)
              fpLines.push(
                `pointer: ${fpTraits.pointerCoarse ? "coarse" : "fine"}`
              );
            if (fpTraits.timeZone)
              fpLines.push(`tz: ${fpTraits.timeZone}`);
            if (fpTraits.languages && fpTraits.languages.length)
              fpLines.push(`langs: ${fpTraits.languages.join(", ")}`);
            const fpDetailsText = fpLines.join(" · ") || "no extra traits";

            const fpSummary = r.fingerprint || "n/a";

            // Human-friendly timestamp + year progress easter egg.
            // We store the original ISO timestamp in a data attribute so
            // the client-side script can re-render in different timezones.
            // Parse as UTC: if DB returns ISO without "Z", treat as UTC to avoid wrong offset.
            const tsNorm = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(String(r.ts || ""))
              ? String(r.ts) + "Z"
              : String(r.ts || "");
            let humanTs = r.ts;
            let tsMeta = "";
            try {
              const d = new Date(tsNorm);
              if (!isNaN(d.getTime())) {
                const opts = {
                  year: "numeric",
                  month: "short",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: false
                };
                // Initial render: use UTC so first paint is consistent; client will apply local/UTC from preference.
                humanTs = d.toLocaleString(undefined, { ...opts, timeZone: "UTC" });
                const yearStart = new Date(d.getFullYear(), 0, 1);
                const yearEnd = new Date(d.getFullYear() + 1, 0, 1);
                const dayOfYear =
                  Math.floor((d - yearStart) / 86400000) + 1;
                const totalDays =
                  Math.floor((yearEnd - yearStart) / 86400000);
                const daysLeft = totalDays - dayOfYear;
                tsMeta = `Day ${dayOfYear} of ${totalDays} · ${daysLeft} days left`;
              }
            } catch (e) {}

            return `
          <tr>
            <td data-iso="${tsNorm}">
              <span class="timestamp-main">${humanTs}</span><br/>
              <span class="muted timestamp-meta">${tsMeta || r.ts}</span>
            </td>
            <td>${r.event}</td>
            <td>${r.path || ""}</td>
            <td>
              ${r.country || ""}${r.city ? ` – ${r.city}` : ""}<br/>
              <span class="muted">${r.region || ""}${
              r.timezone ? ` · ${r.timezone}` : ""
            }</span>
              ${
                mapUrl
                  ? `<br/><br/><a href="${mapUrl}" target="_blank" rel="noopener" class="mini-link">📍 Maps</a>`
                  : ""
              }
            </td>
            <td>
              ip: ${(r.ip || "").replace(/^(.{3}).+(.{2})$/, "$1…$2") || "n/a"}<br/>
              <span class="muted">asn: ${r.asn || "n/a"}${
              r.as_org ? ` · ${r.as_org}` : ""
            }${r.colo ? ` · ${r.colo}` : ""}</span>
              ${
                ipInfoUrl
                  ? `<br/><br/><a href="${ipInfoUrl}" target="_blank" rel="noopener" class="mini-link">IP details ↗</a>`
                  : ""
              }
            </td>
            <td>
              <div class="sub-label-inline">Env</div>
              <div class="sub-value-inline">
                platform: ${plat || "n/a"} · lang: ${lang || "n/a"}
              </div>
              <div class="sub-label-inline">Device</div>
              <div class="sub-value-inline">${deviceSummary || "n/a"}</div>
              <div class="sub-label-inline">FP</div>
              <div class="sub-value-inline">
                <details class="fp-details">
                  <summary>🧬 ${fpSummary}</summary>
                  <div class="muted">${fpDetailsText}</div>
                </details>
              </div>
            </td>
            <td>
              <div class="sub-label-inline">Session</div>
              <div class="sub-value-inline">
                ${(r.session_id || "").slice(0, 8) || "n/a"}
              </div>
              <div class="sub-label-inline">Duration</div>
              <div class="sub-value-inline">
                ${durHuman || "—"}
              </div>
              <div class="sub-label-inline">Consent Origin</div>
              <div class="sub-value-inline">
                ${(meta.consent && (meta.consent.host || meta.consent.origin)) ? `${meta.consent.host || meta.consent.origin} (${meta.consent.source || "site_consent"})` : (r.site || "legacy")}
              </div>
            </td>
          </tr>`;
          })
          .join("");

        // Raw JSON log; keep it only in a JS string so the <pre>
        // starts locked and won't show the payload unless unlocked.
        const encodedJson = JSON.stringify(results, null, 2).replace(
          /</g,
          "\\x3c"
        );
        const jsonPassword = env.ANALYTICS_JSON_PASS || "";

        const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Analytics · Recent events</title>
  <style>
    :root {
      /* Neutral base; accent variants override below */
      --bg: #f9fafb;
      --bg-card: #ffffff;
      --bg-table-alt: #f3f4f6;
      --text-main: #0f172a;
      --text-muted: #6b7280;
      --border-soft: #e5e7eb;
      --pill-bg: #e5e7eb;
      --pill-text: #111827;
      --accent: #3b82f6;
      --code-bg: #020617;
      --code-text: #e5e7eb;
    }

    [data-theme="dark"] {
      /* Keep overall structure, just slightly darker neutrals */
      --bg: #020617;
      --bg-card: #020617;
      --bg-table-alt: #0b1120;
      --text-main: #e5e7eb;
      --text-muted: #9ca3af;
      --border-soft: #1f2937;
      --pill-bg: #1e293b;
      --pill-text: #e5e7eb;
      --code-bg: #020617;
      --code-text: #e5e7eb;
    }

    /* Accent toggles: only change accent + pill colors, not full backgrounds */
    [data-accent="cool"] {
      --pill-bg: #3b82f6;
      --pill-text: #eff6ff;
      --accent: #1d4ed8;
    }

    [data-accent="warm"] {
      --pill-bg: #f97316;
      --pill-text: #fff7ed;
      --accent: #ea580c;
    }

    [data-accent="emerald"] {
      --pill-bg: #10b981;
      --pill-text: #ecfdf5;
      --accent: #047857;
    }

    [data-accent="rose"] {
      --pill-bg: #f43f5e;
      --pill-text: #fff1f2;
      --accent: #be123c;
    }

    [data-accent="slate"] {
      --pill-bg: #64748b;
      --pill-text: #f9fafb;
      --accent: #334155;
    }

    * { box-sizing: border-box; }
    body {
      font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
      margin: 0;
      padding: 12px 24px;
      color: var(--text-main);
      background: radial-gradient(circle at top left, #e0f2fe 0, transparent 40%), var(--bg);
    }
    .shell {
      max-width: 1320px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0.75rem 1rem;
      border-radius: 999px;
      background: rgba(15,23,42,0.05);
      border: 1px solid rgba(148,163,184,0.4);
      backdrop-filter: blur(8px);
      gap: 0.75rem;
    }
    [data-theme="dark"] .topbar {
      background: #0f172a;
      border-color: rgba(148,163,184,0.7);
    }
    .topbar-title {
      font-size: 0.95rem;
      font-weight: 600;
      color: var(--text-main);
    }
    [data-theme="dark"] .topbar-title {
      color: #e5e7eb;
    }
    .topbar-sub {
      font-size: 0.75rem;
      color: var(--text-muted);
    }
    [data-theme="dark"] .topbar-sub {
      color: #9ca3af;
    }
    .theme-toggle {
      border-radius: 999px;
      border: 1px solid var(--border-soft);
      padding: 0.25rem 0.6rem;
      font-size: 0.75rem;
      background: var(--bg-card);
      color: var(--text-main);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
    }
    .theme-toggle span {
      font-size: 0.9rem;
    }
    .site-toggle {
      display: inline-flex;
      gap: 0.25rem;
    }
    .site-toggle-btn {
      border-radius: 999px;
      border: 1px solid var(--border-soft);
      padding: 0.18rem 0.6rem;
      font-size: 0.7rem;
      background: var(--bg-card);
      color: var(--text-muted);
      text-decoration: none;
    }
    .site-toggle-btn-active {
      background: var(--accent);
      color: #f9fafb;
      border-color: var(--accent);
      font-weight: 600;
    }
    .timestamp-main {
      font-variant-numeric: tabular-nums;
    }
    h1 {
      font-size: 1.5rem;
      margin: 1rem 0 0.25rem;
    }
    .pill {
      display: inline-block;
      padding: 0.1rem 0.4rem;
      border-radius: 999px;
      background: var(--pill-bg);
      color: var(--pill-text);
      font-size: 0.7rem;
      font-weight: 600;
      margin-left: 0.4rem;
    }
    .card {
      margin-top: 1rem;
      background: var(--bg-card);
      border-radius: 0.9rem;
      border: 1px solid rgba(148,163,184,0.6);
      box-shadow: 0 12px 35px rgba(15,23,42,0.12);
      overflow: hidden;
    }
    .card-header {
      padding: 0.75rem 1rem;
      border-bottom: 1px solid var(--border-soft);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .card-header-title {
      font-size: 0.9rem;
      font-weight: 600;
    }
    .card-header-sub {
      font-size: 0.75rem;
      color: var(--text-muted);
    }
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th, td {
      padding: 0.6rem 0.85rem;
      border-bottom: 1px solid rgba(148,163,184,0.5);
      font-size: 0.8rem;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: rgba(248,250,252,0.9);
      font-weight: 600;
      color: var(--text-main);
    }
    /* Stronger header contrast in dark mode */
    [data-theme="dark"] th {
      background: #020617;
      color: #e5e7eb;
    }
    tr:nth-child(even) td {
      background: var(--bg-table-alt);
    }
    .muted { color: var(--text-muted); font-size: 0.72rem; }
    .sub-label-inline {
      font-weight: 600;
      font-size: 0.72rem;
      color: var(--text-muted);
      margin-top: 2px;
    }
    .sub-value-inline {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      font-size: 0.75rem;
    }
    .mini-link {
      font-size: 0.72rem;
      color: var(--accent);
      text-decoration: none;
    }
    .mini-link:hover {
      text-decoration: underline;
    }
    details.fp-details summary {
      cursor: pointer;
      list-style: none;
    }
    details.fp-details summary::-webkit-details-marker {
      display: none;
    }
    details.fp-details summary::after {
      content: " 🔽";
      font-size: 0.7rem;
      color: var(--text-muted);
    }
    details.fp-details[open] summary::after {
      content: " 🔼";
    }
    details.fp-details div {
      margin-top: 2px;
    }
    pre {
      margin: 1.5rem 0 0;
      padding: 1rem;
      background: var(--code-bg);
      color: var(--code-text);
      border-radius: 0.75rem;
      max-height: 360px;
      overflow: auto;
      font-size: 0.8rem;
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="topbar">
      <div>
        <div class="topbar-title">Analytics dashboard</div>
        <div class="topbar-sub">Private viewer · Basic auth protected · Viewing: ${currentSiteLabel}</div>
      </div>
      <div style="display:flex; gap:0.6rem; align-items:center;">
        <div class="site-toggle">
          <a href="?site=all" class="site-toggle-btn${siteAllActive}">All</a>
          <a href="?site=analytics-lab" class="site-toggle-btn${sitePlaygroundActive}">Playground</a>
          <a href="?site=portfolio" class="site-toggle-btn${sitePortfolioActive}">Portfolio</a>
          <a href="?site=railway-ui" class="site-toggle-btn${siteJobsActive}">Jobs</a>
        </div>
        <button class="theme-toggle" id="theme-toggle">
          <span id="theme-icon">🌙</span>
          <span id="theme-label">Dark</span>
        </button>
        <button class="theme-toggle" id="accent-toggle">
          <span id="accent-label">Cool</span>
        </button>
        <button class="theme-toggle" id="tz-toggle">
          <span id="tz-label">Time</span>
        </button>
        <button class="theme-toggle" id="timefmt-toggle">
          <span id="timefmt-label">24h</span>
        </button>
      </div>
    </div>

    <h1>Recent analytics events <span class="pill">last ${results.length}</span></h1>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:1rem;margin-top:0.75rem;">
      <div class="card" style="margin-top:0;">
        <div class="card-header">
          <div>
            <div class="card-header-title">Consent Origin &amp; Provenance</div>
            <div class="card-header-sub">Where consent was granted (${analyticsConsentEvents} analytics · ${mediaConsentEvents} media events)</div>
          </div>
        </div>
        <div style="padding:0.75rem 1rem;">
          ${consentOriginsRowsHtml || '<p class="muted">No consent provenance data in recent window yet.</p>'}
        </div>
      </div>

      <div class="card" style="margin-top:0;">
        <div class="card-header">
          <div>
            <div class="card-header-title">Consent Decisions &amp; Opt-Outs</div>
            <div class="card-header-sub">${totalDecisionsCount} recorded choices</div>
          </div>
        </div>
        <div style="padding:0.75rem 1rem;font-size:0.8rem;">
          <div style="display:flex;justify-content:space-between;padding:0.25rem 0;"><span>Accept All</span><span class="pill">${decisionAcceptAll}</span></div>
          <div style="display:flex;justify-content:space-between;padding:0.25rem 0;"><span>Reject All (Essential Only)</span><span class="pill">${decisionRejectAll}</span></div>
          <div style="display:flex;justify-content:space-between;padding:0.25rem 0;border-bottom:1px solid var(--border-soft);margin-bottom:0.35rem;"><span>Custom Preferences</span><span class="pill">${decisionCustom}</span></div>
          ${optOutRowsHtml || '<p class="muted">No category opt-outs recorded yet.</p>'}
        </div>
      </div>

      <div class="card" style="margin-top:0;">
        <div class="card-header">
          <div>
            <div class="card-header-title">Most Visited Pages</div>
            <div class="card-header-sub">Top paths by hits, unique sessions, and avg dwell time</div>
          </div>
        </div>
        <div style="padding:0.75rem 1rem;">
          ${topPagesRowsHtml || '<p class="muted">No page visit breakdown available yet.</p>'}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-header-title">Sessions & requests</div>
          <div class="card-header-sub">Location, network, device, and time on page</div>
        </div>
      </div>
      <div style="overflow-x:auto;">
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Event</th>
              <th>Path</th>
              <th>Location</th>
              <th>Network</th>
              <th>Device / Env / FP</th>
              <th>Session / Duration</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || '<tr><td colspan="7">No events yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card" style="margin-top:1rem;">
      <div class="card-header">
        <div>
          <div class="card-header-title">Raw JSON log</div>
          <div class="card-header-sub">Full payload as stored in D1</div>
        </div>
        <button class="theme-toggle" id="json-unlock-btn">
          <span id="json-unlock-label">Unlock JSON</span>
        </button>
      </div>
      <div style="max-height:360px; overflow:auto;">
        <pre id="raw-json-pre">Locked. Click "Unlock JSON" and enter password.</pre>
      </div>
    </div>
  </div>

  <script>
    // Raw JSON payload is stored only in this JS variable, not directly
    // rendered into the <pre> element until the user unlocks it.
    var RAW_JSON = ${JSON.stringify(encodedJson)};
  </script>

  <script>
    (function () {
      var root = document.documentElement;
      var themeKey = "analytics_theme";
      var accentKey = "analytics_accent";
      var tzKey = "analytics_tz_mode";
      var timeFmtKey = "analytics_timefmt_mode";
      var accentOrder = ["cool", "emerald", "rose", "warm", "slate"];
      var accentLabels = {
        cool: "Blue",
        emerald: "Green",
        rose: "Rose",
        warm: "Orange",
        slate: "Slate"
      };

      function applyTheme(theme) {
        var t = theme === "dark" ? "dark" : "light";
        root.setAttribute("data-theme", t);
        var icon = document.getElementById("theme-icon");
        var label = document.getElementById("theme-label");
        if (icon && label) {
          if (t === "dark") {
            icon.textContent = "☀️";
            label.textContent = "Light";
          } else {
            icon.textContent = "🌙";
            label.textContent = "Dark";
          }
        }
      }

      function applyAccent(accent) {
        var a = accentOrder.indexOf(accent) !== -1 ? accent : "cool";
        root.setAttribute("data-accent", a);
        var label = document.getElementById("accent-label");
        if (label) {
          label.textContent = accentLabels[a] || a;
        }
      }

      // System timezone from browser (e.g. Asia/Kolkata) — used for label only; not hardcoded.
      var localTz = "local";
      try {
        if (window.Intl && Intl.DateTimeFormat) {
          var intlOpts = Intl.DateTimeFormat().resolvedOptions() || {};
          if (intlOpts.timeZone) localTz = intlOpts.timeZone;
        }
      } catch (e) {}

      // Ensure ISO string is parsed as UTC. DB may return "2025-02-17T05:30:00" without "Z";
      // in that case JS parses as local time and display is wrong by several hours.
      function parseUtcIso(iso) {
        if (!iso) return null;
        var s = String(iso).trim();
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) s = s + "Z";
        var d = new Date(s);
        return isNaN(d.getTime()) ? null : d;
      }

      function applyTimezone(mode) {
        var m = mode === "utc" ? "utc" : "local";
        var cells = document.querySelectorAll("td[data-iso]");
        var label = document.getElementById("tz-label");
        var opts = {
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false
        };
        cells.forEach(function (td) {
          var iso = td.getAttribute("data-iso");
          var d = parseUtcIso(iso);
          if (!d) return;
          var display;
          if (m === "utc") {
            try {
              display = d.toLocaleString(undefined, Object.assign({}, opts, { timeZone: "UTC" }));
            } catch (e) {
              display = d.toISOString();
            }
          } else {
            try {
              display = d.toLocaleString(undefined, opts);
            } catch (e) {
              display = d.toString();
            }
          }
          var main = td.querySelector(".timestamp-main");
          if (main) main.textContent = display;
        });
        if (label) {
          if (m === "utc") {
            label.textContent = "UTC time";
          } else {
            label.textContent = "Local (" + localTz + ")";
          }
        }
      }

      var savedTheme = null;
      try { savedTheme = localStorage.getItem(themeKey); } catch (e) {}
      if (!savedTheme) {
        var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
        savedTheme = prefersDark ? "dark" : "light";
      }
      applyTheme(savedTheme);

      var savedAccent = null;
      try { savedAccent = localStorage.getItem(accentKey); } catch (e) {}
      if (!savedAccent || accentOrder.indexOf(savedAccent) === -1) savedAccent = "cool";
      applyAccent(savedAccent);

      var tzMode = "local";
      try { tzMode = localStorage.getItem(tzKey) || "local"; } catch (e) {}
      applyTimezone(tzMode);

      // Time format toggle (24h vs 12h)
      var timeFmtMode = "24h";
      try { timeFmtMode = localStorage.getItem(timeFmtKey) || "24h"; } catch (e) {}
      function applyTimeFormat(mode) {
        var use12 = mode === "12h";
        var cells = document.querySelectorAll("td[data-iso]");
        var label = document.getElementById("timefmt-label");
        var opts = {
          year: "numeric",
          month: "short",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: use12
        };
        cells.forEach(function (td) {
          var iso = td.getAttribute("data-iso");
          var d = parseUtcIso(iso);
          if (!d) return;
          var display;
          try {
            if (tzMode === "utc") {
              display = d.toLocaleString(undefined, Object.assign({}, opts, { timeZone: "UTC" }));
            } else {
              display = d.toLocaleString(undefined, opts);
            }
          } catch (e) {
            display = d.toString();
          }
          var main = td.querySelector(".timestamp-main");
          if (main) main.textContent = display;
        });
        if (label) {
          label.textContent = use12 ? "AM/PM" : "24h";
        }
      }
      applyTimeFormat(timeFmtMode);

      var themeBtn = document.getElementById("theme-toggle");
      if (themeBtn) {
        themeBtn.addEventListener("click", function () {
          var current = root.getAttribute("data-theme") || "light";
          var next = current === "dark" ? "light" : "dark";
          applyTheme(next);
          try { localStorage.setItem(themeKey, next); } catch (e) {}
        });
      }

      var accentBtn = document.getElementById("accent-toggle");
      if (accentBtn) {
        accentBtn.addEventListener("click", function () {
          var current = root.getAttribute("data-accent") || "cool";
          var idx = accentOrder.indexOf(current);
          if (idx === -1) idx = 0;
          var next = accentOrder[(idx + 1) % accentOrder.length];
          applyAccent(next);
          try { localStorage.setItem(accentKey, next); } catch (e) {}
        });
      }

      var timeFmtBtn = document.getElementById("timefmt-toggle");
      if (timeFmtBtn) {
        timeFmtBtn.addEventListener("click", function () {
          timeFmtMode = timeFmtMode === "12h" ? "24h" : "12h";
          applyTimeFormat(timeFmtMode);
          try { localStorage.setItem(timeFmtKey, timeFmtMode); } catch (e) {}
        });
      }

      var tzBtn = document.getElementById("tz-toggle");
      if (tzBtn) {
        tzBtn.addEventListener("click", function () {
          tzMode = tzMode === "utc" ? "local" : "utc";
          applyTimezone(tzMode);
          try { localStorage.setItem(tzKey, tzMode); } catch (e) {}
        });
      }

      // Simple client-side lock for raw JSON block.
      // NOTE: this is only a UI guard and not real security,
      // because anyone with access to the page can still view
      // source. Password value comes from a Worker env var
      // (ANALYTICS_JSON_PASS) so it is not committed in code.
      var rawJsonPre = document.getElementById("raw-json-pre");
      var rawJsonBtn = document.getElementById("json-unlock-btn");
      var rawJsonLabel = document.getElementById("json-unlock-label");
      var rawJsonContent = typeof RAW_JSON === "string" ? RAW_JSON : "";
      var rawJsonLocked = true;
      var rawJsonPassword = "${jsonPassword
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')}";

      if (rawJsonPre && rawJsonBtn) {
        rawJsonBtn.addEventListener("click", function () {
          if (!rawJsonLocked) {
            rawJsonPre.textContent = rawJsonContent;
            return;
          }
          var pw = prompt("Enter JSON viewer password");
          if (pw === null) return;
          if (pw === rawJsonPassword) {
            rawJsonPre.textContent = rawJsonContent;
            rawJsonLocked = false;
            if (rawJsonLabel) rawJsonLabel.textContent = "JSON unlocked";
          } else {
            alert("Incorrect password");
          }
        });
      }
    })();
  </script>
</body>
</html>`;

        return new Response(html, {
          status: 200,
          headers: withCors(request, {
            "Content-Type": "text/html; charset=utf-8"
          })
        });
      } catch (e) {
        console.error("D1 /recent error", e);
        return new Response("[]", {
          status: 200,
          headers: withCors(request, { "Content-Type": "application/json" })
        });
      }
    }

    // Multiple endpoint aliases to avoid ad-blocker detection
    // /collect, /signals, /api/events, /api/track, /events, /track, /ping
    const ingestPaths = [
      "/collect", "/signals", "/api/events", "/api/track", 
      "/events", "/track", "/ping", "/log"
    ];
    if (ingestPaths.includes(url.pathname) && request.method === "POST") {
      let text = "";
      try {
        text = await request.text();
      } catch {}

      let payload;
      try {
        payload = JSON.parse(text || "{}");
      } catch {
        return new Response("Bad JSON", {
          status: 400,
          headers: withCors(request, { "Content-Type": "text/plain" })
        });
      }

      const isOptedOutConsentDecision =
        String(payload.event || "") === "consent_decision" &&
        (!payload.consent || payload.consent.analytics !== true);

      const cf = request.cf || {};
      const now = new Date().toISOString();
      const ip = isOptedOutConsentDecision
        ? null
        : request.headers.get("cf-connecting-ip") ||
          request.headers.get("x-real-ip") ||
          null;

      let fingerprint = null;
      if (!isOptedOutConsentDecision) {
        try {
          const basis = [
            ip || "",
            payload.userAgent || "",
            JSON.stringify(payload.device || {}),
            JSON.stringify(payload.fpTraits || {}),
            cf.country || ""
          ].join("|");
          const enc = new TextEncoder().encode(basis);
          const buf = await crypto.subtle.digest("SHA-256", enc);
          fingerprint = Array.from(new Uint8Array(buf))
            .slice(0, 8)
            .map(b => b.toString(16).padStart(2, "0"))
            .join("");
        } catch {
          fingerprint = null;
        }
      }

      const row = {
        ts: now,
        site: String(payload.site || "analytics-lab"),
        event: String(payload.event || "unknown"),
        path: String(payload.path || ""),
        referrer: isOptedOutConsentDecision ? null : (payload.referrer ? String(payload.referrer).slice(0, 500) : null),
        country: isOptedOutConsentDecision ? null : (cf.country || null),
        region: isOptedOutConsentDecision ? null : (cf.region || null),
        city: isOptedOutConsentDecision ? null : (cf.city || null),
        ua_short: isOptedOutConsentDecision ? "" : (payload.userAgent || "").slice(0, 160),
        session_id: isOptedOutConsentDecision ? null : (payload.sessionId ? String(payload.sessionId).slice(0, 80) : null),
        duration_ms:
          typeof payload.durationMs === "number"
            ? Math.round(payload.durationMs)
            : null,
        ip,
        asn: isOptedOutConsentDecision ? null : (cf.asn || null),
        as_org: isOptedOutConsentDecision ? null : (cf.asOrganization || null),
        colo: isOptedOutConsentDecision ? null : (cf.colo || null),
        timezone: isOptedOutConsentDecision ? null : (cf.timezone || null),
        latitude: isOptedOutConsentDecision ? null : (cf.latitude ? Number(cf.latitude) : null),
        longitude: isOptedOutConsentDecision ? null : (cf.longitude ? Number(cf.longitude) : null),
        fingerprint,
        data: JSON.stringify({
          device: isOptedOutConsentDecision ? null : (payload.device || null),
          language: isOptedOutConsentDecision ? null : (payload.language || null),
          platform: isOptedOutConsentDecision ? null : (payload.platform || null),
          fpTraits: isOptedOutConsentDecision ? null : (payload.fpTraits || null),
          consent: payload.consent || null,
          cf: isOptedOutConsentDecision ? null : {
            continent: cf.continent || null,
            regionCode: cf.regionCode || null,
            postalCode: cf.postalCode || null
          },
          meta: (payload.backend || payload.query != null || payload.days != null || payload.forceRefresh != null)
            ? {
                backend: payload.backend || null,
                query: payload.query != null ? String(payload.query).slice(0, 200) : null,
                days: payload.days != null ? String(payload.days).slice(0, 20) : null,
                limit: payload.limit != null ? String(payload.limit).slice(0, 20) : null,
                forceRefresh: payload.forceRefresh === true || payload.forceRefresh === "true"
              }
            : undefined
        })
      };

      console.log("analytics event:", JSON.stringify(row).slice(0, 200));

      let insertOk = false;
      if (env.ANALYTICS_DB) {
        try {
          await env.ANALYTICS_DB
            .prepare(
              `INSERT INTO events
               (ts, site, event, path, referrer,
                country, region, city, ua_short, session_id, duration_ms,
                ip, asn, as_org, colo, timezone, latitude, longitude, fingerprint,
                data)
               VALUES
               (?1, ?2, ?3, ?4, ?5,
                ?6, ?7, ?8, ?9, ?10, ?11,
                ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19,
                ?20)`
            )
            .bind(
              row.ts,
              row.site,
              row.event,
              row.path,
              row.referrer,
              row.country,
              row.region,
              row.city,
              row.ua_short,
              row.session_id,
              row.duration_ms,
              row.ip,
              row.asn,
              row.as_org,
              row.colo,
              row.timezone,
              row.latitude,
              row.longitude,
              row.fingerprint,
              row.data
            )
            .run();
          insertOk = true;
        } catch (e) {
          console.error("D1 insert error", e);
        }
      }

      return new Response(insertOk ? null : "DB write failed", {
        status: insertOk ? 204 : 500,
        headers: withCors(request, insertOk ? undefined : { "Content-Type": "text/plain" })
      });
    }

    return new Response("Not found", {
      status: 404,
      headers: withCors(request, { "Content-Type": "text/plain" })
    });
  }
};

