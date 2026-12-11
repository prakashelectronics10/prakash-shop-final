const VISITOR_KEY = "prakash:analytics-visitor:v1";
const OPT_OUT_KEY = "prakash:analytics-disabled:v1";
const ID = /^[a-f0-9]{32}$/i;
let lastTrackedDocument = null;

export function analyticsId() {
  try {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch (_) { return ""; }
}

export function analyticsEnabled() {
  try {
    return navigator.globalPrivacyControl !== true && navigator.doNotTrack !== "1" && window.doNotTrack !== "1"
      && localStorage.getItem(OPT_OUT_KEY) !== "1";
  } catch (_) { return false; }
}
export function setAnalyticsEnabled(enabled) {
  try {
    if (enabled) localStorage.removeItem(OPT_OUT_KEY);
    else {
      localStorage.setItem(OPT_OUT_KEY, "1");
      localStorage.removeItem(VISITOR_KEY);
    }
  } catch (_) { /* blocked storage already prevents tracking */ }
}

export function getAnalyticsVisitor({ create = false } = {}) {
  if (!analyticsEnabled()) return "";
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing && ID.test(existing)) return existing;
    if (!create) return "";
    const value = analyticsId();
    if (value) localStorage.setItem(VISITOR_KEY, value);
    return value;
  } catch (_) { return ""; }
}

export function analyticsAttribution({ event = false } = {}) {
  const visitorId = getAnalyticsVisitor();
  if (!visitorId) return {};
  return { analyticsVisitorId: visitorId, ...(event && { analyticsEventId: analyticsId() }) };
}

// Coarse, allowlisted section names only. Never send paths, query strings,
// product IDs, order IDs, referrers, IP addresses or form fields.
export function analyticsSection(path = "/") {
  const normalized = path.replace(/\/+$/, "") || "/";
  const sections = {
    "/": "home", "/products": "products", "/wiring-parts": "wiring", "/projects-parts": "wiring",
    "/wiring-parts/product-detail": "product_detail", "/learn-more": "services", "/booking": "booking",
    "/pulse-ai": "pulse_ai", "/science-ai": "pulse_ai", "/cart": "cart", "/checkout": "checkout", "/orders": "orders",
    "/gallery": "gallery", "/about": "about", "/contact": "contact", "/privacy-policy": "legal",
    "/terms-and-conditions": "legal", "/shipping-policy": "legal", "/return-refund-policy": "legal",
  };
  if (Object.prototype.hasOwnProperty.call(sections, normalized)) return sections[normalized];
  if (/^\/(product|product-detail)\/[^/]+$/.test(normalized)) return "product_detail";
  if (/^\/(highlights|updates)\/[^/]+$/.test(normalized)) return "offers";
  return "";
}

export function trackPublicPage({ force = false } = {}) {
  const section = analyticsSection(window.location.pathname);
  if (!section || document.visibilityState === "hidden") return;
  const visitorId = getAnalyticsVisitor({ create: true });
  if (!visitorId) return;
  const path = window.location.pathname; // stays in memory; not transmitted
  if (!force && lastTrackedDocument === path) return;
  const eventId = analyticsId();
  if (!eventId) return;
  lastTrackedDocument = path;
  const base = process.env.REACT_APP_API_URL || process.env.VITE_API_URL || "/api";
  // Non-blocking, first-party analytics. Site navigation remains functional even if tracking fails.
  void fetch(`${base}/analytics/page-view`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visitorId, eventId, section }), keepalive: true, credentials: "omit",
  }).catch(() => {});
}
