import { analyticsSection, analyticsAttribution, getAnalyticsVisitor, setAnalyticsEnabled, trackPublicPage } from "./websiteAnalytics";
const originalCrypto = Object.getOwnPropertyDescriptor(window, "crypto");
const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
beforeEach(() => {
  localStorage.clear();
  let seed = 0;
  Object.defineProperty(window, "crypto", { configurable: true, value: { getRandomValues: (bytes) => { bytes.fill(++seed); return bytes; } } });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => {
  if (originalCrypto) Object.defineProperty(window, "crypto", originalCrypto); else delete window.crypto;
  if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility); else delete document.visibilityState;
});
test("only coarse public sections are recognized, never admin or private route strings", () => {
  expect(analyticsSection("/product/bluetooth-speaker")).toBe("product_detail");
  expect(analyticsSection("/orders")).toBe("orders");
  expect(analyticsSection("/pulse-ai")).toBe("pulse_ai");
  expect(analyticsSection("/prakash-control-panel@1999/analytics")).toBe("");
  expect(analyticsSection("/not-a-page")).toBe("");
});
test("anonymous identity persists and opt-out prevents attribution", () => {
  expect(analyticsAttribution()).toEqual({});
  const first = getAnalyticsVisitor({ create: true });
  expect(first).toMatch(/^[a-f0-9]{32}$/);
  expect(getAnalyticsVisitor({ create: true })).toBe(first);
  expect(analyticsAttribution({ event: true })).toEqual({ analyticsVisitorId: first, analyticsEventId: expect.stringMatching(/^[a-f0-9]{32}$/) });
  setAnalyticsEnabled(false);
  expect(getAnalyticsVisitor({ create: true })).toBe("");
  expect(analyticsAttribution()).toEqual({});
  setAnalyticsEnabled(true);
  expect(getAnalyticsVisitor({ create: true })).not.toBe(first);
});
test("public tracking sends only the anonymous IDs and section, deduplicates document mount", () => {
  const oldFetch = global.fetch;
  const oldPath = location.pathname;
  global.fetch = jest.fn().mockResolvedValue({});
  try {
    history.replaceState({}, "", "/product/example-product?customer=private");
    trackPublicPage({ force: true }); trackPublicPage();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toContain("/analytics/page-view");
    expect(JSON.parse(opts.body)).toEqual({ visitorId: expect.stringMatching(/^[a-f0-9]{32}$/), eventId: expect.stringMatching(/^[a-f0-9]{32}$/), section: "product_detail" });
    expect(opts.credentials).toBe("omit");
    expect(opts.body).not.toContain("private");
  } finally { global.fetch = oldFetch; history.replaceState({}, "", oldPath); }
});
