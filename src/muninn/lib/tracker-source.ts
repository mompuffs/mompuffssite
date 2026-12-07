// The browser tracker, served by api/tracker.ts with the site's settings in place of __MUNINN_CONFIG__.
// Kept as a string so it ships inside the plugin (no file reads at runtime).
export const TRACKER = String.raw`/*! Muninn analytics tracker */
(function (CFG) {
  "use strict";
  var script = document.currentScript;
  if (!script) return;
  var site = script.getAttribute("data-site");
  if (!site) return;
  var endpoint = new URL(script.src).origin + "/api/muninn/collect";
  var cookieDomain = script.getAttribute("data-cookie-domain");
  var needsConsent = CFG.consent === true;
  var testMode = CFG.test === true;
  // Automatic tracking (Muninn Settings): "all", "off", or a list of what to keep, e.g.
  // "downloads,forms". Options: downloads forms contact scroll video.
  var autoAttr = String(CFG.auto || "all").toLowerCase();
  function auto(feature) { return autoAttr === "all" || (autoAttr !== "off" && autoAttr.split(/[\s,]+/).indexOf(feature) >= 0); }
  var consented = !needsConsent;
  var OPTOUT = "_mun_optout";
  // Browser privacy signals; the server decides whether the site honors them.
  var gpc = navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1";

  var VISITOR = "_mun_v", SESSION = "_mun_s";
  var SESSION_MIN = 30;

  function getCookie(name) {
    var m = document.cookie.match("(?:^|; )" + name + "=([^;]*)");
    return m ? decodeURIComponent(m[1]) : null;
  }
  function setCookie(name, value, maxAgeS) {
    var c = name + "=" + encodeURIComponent(value) + "; path=/; max-age=" + maxAgeS + "; SameSite=Lax";
    if (cookieDomain) c += "; domain=" + cookieDomain;
    if (location.protocol === "https:") c += "; Secure";
    document.cookie = c;
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // Returns ids, creating/refreshing cookies. Session expires after 30 idle minutes.
  function ids() {
    var v = getCookie(VISITOR), isNew = false;
    if (!v) { v = uid(); isNew = true; }
    setCookie(VISITOR, v, 60 * 60 * 24 * 395);
    var s = getCookie(SESSION), newSession = !s;
    if (!s) s = uid();
    setCookie(SESSION, s, SESSION_MIN * 60);
    return { v: v, s: s, isNew: isNew, newSession: newSession };
  }

  function send(payload) {
    // MomPuffs' admin shares the site's layout (and this script): don't count it as visits.
    if (/^\/admin(\/|$)/.test(location.pathname)) return;
    var body = JSON.stringify(payload);
    if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: "text/plain" }))) return;
    try { fetch(endpoint, { method: "POST", body: body, keepalive: true, credentials: "include", headers: { "Content-Type": "text/plain" } }); } catch (e) {}
  }

  function optedOut() {
    try { if (localStorage.getItem(OPTOUT)) return true; } catch (e) {}
    return !!getCookie(OPTOUT);
  }

  function track(name, props, extra) {
    if (!consented || optedOut()) return;
    if (/^localhost$|^127\.|^0\.0\.0\.0$/.test(location.hostname) && !CFG.local) return;
    var i = ids();
    var p = {
      s: site, n: name, u: location.href, t: document.title,
      w: window.innerWidth, l: navigator.language,
      v: i.v, sid: i.s, nv: i.isNew, ns: i.newSession
    };
    if (gpc) p.gpc = true;
    if (testMode) p.md = "test";
    // Only the first hit of a session carries the external referrer (session source).
    if (i.newSession && document.referrer) p.r = document.referrer;
    if (props) p.p = props;
    if (extra) for (var k in extra) p[k] = extra[k];
    send(p);
  }

  // --- Engagement time for the current page ---
  var visibleSince = document.visibilityState === "visible" ? Date.now() : null;
  var engaged = 0, engagedPath = null, maxScroll = 0;
  function measureScroll() {
    var doc = document.documentElement, body = document.body;
    var height = Math.max(doc.scrollHeight, body ? body.scrollHeight : 0);
    var seen = (window.scrollY || doc.scrollTop || 0) + window.innerHeight;
    var pct = height > 0 ? Math.min(100, Math.round((seen / height) * 100)) : 100;
    if (pct > maxScroll) maxScroll = pct;
  }
  if (auto("scroll")) {
    var scrollTimer = null;
    window.addEventListener("scroll", function () {
      if (!scrollTimer) scrollTimer = setTimeout(function () { scrollTimer = null; measureScroll(); }, 200);
    }, { passive: true });
  }
  function pauseTimer() { if (visibleSince) { engaged += Date.now() - visibleSince; visibleSince = null; } }
  function flushEngagement() {
    pauseTimer();
    if (auto("scroll")) measureScroll();
    if (engagedPath && engaged >= 1000) {
      var extra = { d: Math.min(engaged, 30 * 60 * 1000), u: engagedPath };
      if (auto("scroll")) extra.sd = maxScroll;
      track("engagement", null, extra);
    }
    engaged = 0;
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flushEngagement();
    else visibleSince = Date.now();
  });
  window.addEventListener("pagehide", flushEngagement);

  // --- Pageviews, including single-page-app navigation ---
  var lastUrl = null;
  function pageview() {
    var url = location.href.split("#")[0];
    if (url === lastUrl) return;
    if (lastUrl) flushEngagement();
    lastUrl = url;
    engagedPath = location.href;
    maxScroll = 0;
    visibleSince = document.visibilityState === "visible" ? Date.now() : null;
    track("pageview");
  }
  ["pushState", "replaceState"].forEach(function (fn) {
    var orig = history[fn];
    history[fn] = function () { var r = orig.apply(this, arguments); setTimeout(pageview, 0); return r; };
  });
  window.addEventListener("popstate", pageview);

  // --- Link clicks: outbound links, file downloads, phone and email links ---
  var FILE_RE = /\.(pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|csv|txt|rtf|odt|ods|epub|mobi|mp3|wav|m4a|mp4|mov|avi|mkv|dmg|exe|msi|pkg|apk|iso|psd|ai|svg)$/i;
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || a.hasAttribute("data-muninn-ignore")) return;
    try {
      var u = new URL(a.href, location.href);
      if (u.protocol === "tel:") { if (auto("contact")) track("Phone Click", { number: decodeURIComponent(u.pathname).slice(0, 40) }); return; }
      if (u.protocol === "mailto:") { if (auto("contact")) track("Email Click", { to: decodeURIComponent(u.pathname).split("?")[0].slice(0, 120) }); return; }
      if (!/^https?:$/.test(u.protocol)) return;
      if (auto("downloads") && (FILE_RE.test(u.pathname) || a.hasAttribute("download"))) {
        track("File Download", { file: decodeURIComponent(u.pathname.split("/").pop() || u.pathname).slice(0, 200), url: u.href.split("?")[0].slice(0, 500) });
        return;
      }
      if (u.hostname !== location.hostname) track("Outbound Link", { url: u.href });
    } catch (err) {}
  }, true);

  // --- Form submissions (which form only: never what was typed) ---
  if (auto("forms")) {
    document.addEventListener("submit", function (e) {
      var f = e.target;
      if (!f || f.tagName !== "FORM" || f.hasAttribute("data-muninn-ignore")) return;
      var label = f.getAttribute("data-muninn-name") || f.getAttribute("name") || f.id || f.getAttribute("aria-label") || "";
      var action = "";
      try { action = new URL(f.getAttribute("action") || location.href, location.href).pathname; } catch (err) {}
      track("Form Submit", { form: (label || action || "form").slice(0, 120), page: location.pathname });
    }, true);
  }

  // --- HTML5 video: play and 25/50/75/100% progress ---
  if (auto("video")) {
    var videoMarks = typeof WeakMap === "function" ? new WeakMap() : null;
    var videoName = function (v) {
      var src = v.getAttribute("data-muninn-name") || v.getAttribute("title") || v.getAttribute("aria-label") || v.currentSrc || v.src || "";
      try { if (/^https?:/.test(src)) src = new URL(src).pathname.split("/").pop(); } catch (err) {}
      return (src || "video").slice(0, 150);
    };
    document.addEventListener("play", function (e) {
      var v = e.target;
      if (!v || v.tagName !== "VIDEO" || !videoMarks) return;
      if (!videoMarks.has(v)) { videoMarks.set(v, {}); track("Video Play", { video: videoName(v) }); }
    }, true);
    document.addEventListener("timeupdate", function (e) {
      var v = e.target;
      if (!v || v.tagName !== "VIDEO" || !videoMarks || !v.duration || !isFinite(v.duration)) return;
      var marks = videoMarks.get(v) || {};
      var pct = (v.currentTime / v.duration) * 100;
      [25, 50, 75, 100].forEach(function (m) {
        if (pct >= (m === 100 ? 98 : m) && !marks[m]) { marks[m] = 1; track("Video Progress", { video: videoName(v), percent: m }); }
      });
      videoMarks.set(v, marks);
    }, true);
  }

  // Money: amount is in normal units (49.99), not cents.
  function conversion(type, data) {
    data = data || {};
    var amount = Number(data.amount != null ? data.amount : data.revenue);
    if (!(amount >= 0)) amount = 0;
    var cv = { type: type, amount: amount };
    if (data.currency) cv.currency = String(data.currency);
    if (data.order_id != null) cv.order_id = String(data.order_id);
    // Same id as the server sends for this conversion, so the two reports count once.
    if (data.event_id != null) cv.event_id = String(data.event_id);
    if (data.products) cv.products = [].concat(data.products).map(String);
    return cv;
  }

  // Emails are hashed in the browser (SHA-256 of the trimmed, lowercased address): only the
  // hash is ever sent.
  function identify(email) {
    if (!email || !(window.crypto && crypto.subtle && window.TextEncoder)) return;
    var e = String(email).trim().toLowerCase();
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(e)).then(function (buf) {
      var h = Array.prototype.map.call(new Uint8Array(buf), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      track("_identify", null, { eh: h });
    }).catch(function () {});
  }

  // --- Public API ---
  // muninn('event', name, props)          custom event (add props.revenue to give it a value)
  // muninn('purchase', { amount, currency, order_id, products })
  // muninn('identify', email)             link this device to a person (hashed in the browser)
  // muninn('consent', true|false), muninn('optout'), muninn('optin')
  function api(cmd, a, b) {
    if (cmd === "event") {
      var props = b || null;
      if (props && (props.revenue != null || props.amount != null)) track(String(a), props, { cv: conversion(String(a), props) });
      else track(String(a), props);
    }
    else if (cmd === "purchase") {
      if (a && a.email) identify(a.email);
      var clean = {};
      for (var k in (a || {})) if (k !== "email") clean[k] = a[k];
      track("Purchase", clean, { cv: conversion("purchase", a) });
    }
    else if (cmd === "identify") identify(a);
    else if (cmd === "optout") {
      // Tell the server (so it's remembered on every device this id is seen), then stop.
      if (!optedOut()) track("_optout");
      try { localStorage.setItem(OPTOUT, "1"); } catch (e) {}
      setCookie(OPTOUT, "1", 60 * 60 * 24 * 3650);
      setCookie(VISITOR, "", 0); setCookie(SESSION, "", 0);
    }
    else if (cmd === "optin") {
      try { localStorage.removeItem(OPTOUT); } catch (e) {}
      setCookie(OPTOUT, "", 0);
    }
    else if (cmd === "consent") {
      consented = !!a;
      if (consented) { lastUrl = null; pageview(); }
      else { setCookie(VISITOR, "", 0); setCookie(SESSION, "", 0); }
    }
  }
  var queued = (window.muninn && window.muninn.q) || [];
  window.muninn = api;
  window.muninn.track = function (n, p) { api("event", n, p); };
  window.muninn.purchase = function (d) { api("purchase", d); };
  window.muninn.identify = function (e) { api("identify", e); };
  // Consent calls queued before load apply first, then the pageview, then queued events.
  var q;
  for (q = 0; q < queued.length; q++) if (queued[q][0] === "consent") consented = !!queued[q][1];
  pageview();
  for (q = 0; q < queued.length; q++) if (queued[q][0] !== "consent") api.apply(null, queued[q]);
})(__MUNINN_CONFIG__);
`;
