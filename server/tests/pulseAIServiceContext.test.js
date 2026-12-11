const test = require("node:test");
const assert = require("node:assert/strict");
const siteService = require("../services/siteService");
const env = require("../config/env");
const { normalizeServiceReference, resolveFocusedService, focusedServiceFacts, isFocusedServiceFollowUp } = require("../services/pulseAIServiceContext");

const ac = { slug: "ac repair", title: "AC Repair", isActive: true, iconImageUrl: "/ac.webp",
  detail: { overview: "Diagnose AC cooling.", idealFor: ["Split AC"], steps: ["Inspect appliance"], features: ["Cooling checks"] } };
const tv = { slug: "tv-repair", title: "TV Repair", isActive: true, price: 399, detail: { overview: "TV screen checks." } };
const first = "Tell me about AC Repair. What does this service cover and how can I book it?";

test("service reference preserves the exact published slug and never matches a hidden or fallback-only service", () => {
  const ref = normalizeServiceReference({ slug: "ac repair" });
  assert.deepEqual(ref, { slug: "ac repair" });
  assert.equal(normalizeServiceReference({ slug: " ac repair " }), null);
  assert.equal(normalizeServiceReference({ slug: "bad\nslug" }), null);
  assert.equal(resolveFocusedService(ref, { serviceCatalog: [ac, tv] }), ac);
  assert.equal(resolveFocusedService(ref, { serviceCatalogueUnavailable: true, serviceCatalog: [ac] }), null);
  assert.equal(resolveFocusedService(ref, { serviceCatalog: [{ ...ac, isActive: false }] }), null);
  const facts = focusedServiceFacts(ac);
  assert.equal(facts.price, null);
  assert.equal(facts.bookingUrl, "/booking?service=ac%20repair");
  assert.equal(facts.detailsUrl, "/learn-more?service=ac%20repair");
  const history = [{ role: "user", text: first }];
  assert.equal(isFocusedServiceFollowUp("Iska charge kitna hai?", history), true);
  assert.equal(isFocusedServiceFollowUp("How do I book it?", history), true);
  assert.equal(isFocusedServiceFollowUp("Show me TV repair", history), false);
  assert.equal(isFocusedServiceFollowUp("Price?", [...history, { role: "user", text: "Show me speakers" }]), false);
});

test("service Ask AI uses verified service details, links and safe price handling for provider and offline responses", async (t) => {
  let catalogue = [ac, tv];
  const seed = siteService.getFallbackSitePayload();
  t.mock.method(siteService, "getSitePayload", async () => ({ ...seed, products: catalogue }));
  // Import after the site mock so the real service knowledge builder sees the fixture.
  const { chatWithScienceAI } = require("../controllers/scienceAIController");
  const key = env.geminiApiKey;
  env.geminiApiKey = "";
  t.after(() => { env.geminiApiKey = key; });
  const chat = (body) => new Promise((resolve, reject) => {
    chatWithScienceAI({ body, get: () => "" }, { headersSent: false, json: resolve }, reject);
  });
  const serviceContext = { slug: ac.slug };
  const result = (await chat({ message: first, serviceContext })).data;
  assert.match(result.response, /Diagnose AC cooling/);
  assert.match(result.response, /cost depends on diagnosis/);
  assert.doesNotMatch(result.response, /TV screen/);
  assert.deepEqual(result.linkCards.map(({ url }) => url), ["/learn-more?service=ac%20repair", "/booking?service=ac%20repair"]);
  assert.deepEqual(result.suggestions, []);
  const follow = (await chat({ message: "Charge kitna hai?", serviceContext, conversationHistory: result.conversationHistory })).data;
  assert.match(follow.response, /cost depends on diagnosis/);
  assert.deepEqual(follow.linkCards.map(({ url }) => url), result.linkCards.map(({ url }) => url));

  env.geminiApiKey = "test-key";
  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.systemInstruction.parts[0].text, /EXACT SERVICE REQUEST/);
    const context = body.contents.at(-1).parts.find((p) => p.text.includes("exact public repair service"));
    assert.match(context.text, /"slug":"ac repair"/);
    assert.match(context.text, /"price":null/);
    assert.match(context.text, /Diagnose AC cooling/);
    return Response.json({ candidates: [{ content: { parts: [{ text: "AC cooling inspection is available. Ask for a quote." }] } }] });
  });
  const online = (await chat({ message: first, serviceContext })).data;
  assert.match(online.response, /AC cooling inspection/);
  assert.deepEqual(online.linkCards.map(({ url }) => url), result.linkCards.map(({ url }) => url));
  const calls = provider.mock.callCount();
  catalogue = [tv];
  const removed = (await chat({ message: first, serviceContext })).data;
  assert.match(removed.response, /couldn't verify this exact service/);
  assert.deepEqual(removed.linkCards, []);
  assert.equal(provider.mock.callCount(), calls);
});
