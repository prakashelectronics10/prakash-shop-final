const assert = require("node:assert/strict");
const test = require("node:test");
const env = require("../config/env");
const siteService = require("../services/siteService");

test("specific repair requests include the published service details link and its icon in AI and offline replies", async (t) => {
  t.mock.method(siteService, "getSitePayload", async () => ({ products: [
    { slug: "ac repair", title: "AC Repair", iconImageUrl: "/icons/ac.webp", iconName: "AirVent" },
    { slug: "tv repair", title: "TV reapir", iconName: "Tv" },
    { slug: "fan repair", title: "Fan Repair", iconName: "Fan" },
    { slug: "ceiling-fan-repair", title: "Ceiling Fan Repair", iconName: "Fan" },
    { slug: "fridge repair", title: "Fridge Repair", iconName: "Refrigerator", isActive: false },
  ] }));
  const originalKey = env.geminiApiKey;
  env.geminiApiKey = "service-links-fixture";
  t.after(() => { env.geminiApiKey = originalKey; });
  let modelText = 'We can help.\nWEBSITE_LINKS: [{"title":"Book a repair","url":"/booking"}]';
  t.mock.method(globalThis, "fetch", async () => Response.json({ candidates: [{ content: { parts: [{ text: modelText }] } }] }));
  const { chatWithScienceAI } = require("../controllers/scienceAIController");
  function ask(message, conversationHistory = []) {
    const req = { body: { message, conversationHistory }, get: () => "" };
    return new Promise((resolve, reject) => chatWithScienceAI(req, { json: (payload) => resolve(payload.data) }, reject));
  }

  for (const message of ["AC service kaise book karun?", "Is there an air conditioner repair service?", "मुझे एसी सर्विस बुकिंग चाहिए"]) {
    const { linkCards } = await ask(message);
    assert.deepEqual(linkCards.map((card) => card.url), ["/learn-more?service=ac%20repair", "/booking"]);
    const { kind, title, imageUrl, iconName, ctaLabel } = linkCards[0];
    assert.deepEqual({ kind, title, imageUrl, iconName, ctaLabel }, {
      kind: "service", title: "AC Repair", imageUrl: "/icons/ac.webp", iconName: "AirVent", ctaLabel: "Learn More",
    });
  }

  modelText = 'Here are the links.\nWEBSITE_LINKS: [{"title":"Duplicate AC link","url":"/learn-more?service=ac+repair"}]';
  const followUp = await ask("link bhejo", [{ role: "user", text: "AC repair ka link chahiye" }]);
  assert.deepEqual(followUp.linkCards.map((card) => card.url), ["/learn-more?service=ac%20repair"]);

  env.geminiApiKey = "";
  const fallback = await ask("LCD TV repair chahiye");
  assert.equal(fallback.model, "local-fallback");
  assert.equal(fallback.linkCards[0].url, "/learn-more?service=tv%20repair");
  assert.equal(fallback.linkCards[0].iconName, "Tv");
  const specific = await ask("Book ceiling fan repair");
  assert.deepEqual(specific.linkCards.filter((card) => card.kind === "service").map((card) => card.url), ["/learn-more?service=ceiling-fan-repair"]);
  assert.ok((await ask("Fridge repair chahiye")).linkCards.every((card) => card.kind !== "service"));
  assert.ok((await ask("I want to buy an AC repair kit")).linkCards.every((card) => card.kind !== "service"));
});
