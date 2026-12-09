const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const env = require("../config/env");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const Coupon = require("../models/Coupon");
const ProductReview = require("../models/ProductReview");
const { chatWithScienceAI } = require("../controllers/scienceAIController");

function runChat(body) {
  const events = [];
  const req = { body, get: (name) => name === "accept" ? "application/x-ndjson" : "" };
  return new Promise((resolve, reject) => {
    const res = {
      headersSent: false,
      set() {},
      write(line) {
        this.headersSent = true;
        events.push(JSON.parse(line));
      },
      end(line) {
        this.write(line);
        resolve(events);
      },
    };
    chatWithScienceAI(req, res, reject);
  });
}

test("a quota-limited follow-up still answers and skips the cooling model on the next turn", async (t) => {
  const originalKey = env.geminiApiKey;
  env.geminiApiKey = "test-key";
  t.after(() => { env.geminiApiKey = originalKey; });
  const models = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const model = /models\/([^:]+)/.exec(url)[1];
    models.push(model);
    const { contents } = JSON.parse(options.body);
    if (models.length === 1) {
      assert.deepEqual(contents.map(({ role }) => role), ["user"]);
      return Response.json({ candidates: [{ content: { parts: [{ text: "How can I help?" }] } }] });
    }
    assert.deepEqual(contents.map(({ role }) => role), ["user", "model", "user"]);
    if (models.length === 2) {
      return Response.json({ error: { status: "RESOURCE_EXHAUSTED" } }, { status: 429 });
    }
    return Response.json({}, { status: 404 });
  });

  const first = (await runChat({ message: "Hello" })).at(-1);
  assert.equal(first.payload.data.response, "How can I help?");

  const followUp = {
    message: "products",
    conversationHistory: [
      ...first.payload.data.conversationHistory,
      null,
      { role: "ai", text: "" },
    ],
  };
  const second = (await runChat(followUp)).at(-1);
  assert.equal(second.type, "result");
  assert.equal(second.payload.data.model, "local-fallback");
  assert.match(second.payload.data.response, /browse the shop catalog/);
  assert.equal(second.payload.data.linkCards[0].url, "/products");
  assert.equal(models.filter((model) => model === models[0]).length, 2);

  const firstModel = models[0];
  models.length = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    models.push(/models\/([^:]+)/.exec(url)[1]);
    return Response.json({ candidates: [] });
  });
  const third = (await runChat(followUp)).at(-1);
  assert.ok(models.length > 0);
  assert.ok(!models.includes(firstModel));
  assert.equal(third.payload.data.model, "local-fallback");
});

test("returns verified chips for multiline metadata and links embedded in the reply", async (t) => {
  const originalKey = env.geminiApiKey;
  env.geminiApiKey = "test-key";
  t.after(() => { env.geminiApiKey = originalKey; });
  const replies = [
    [
      "Here is the shop catalog.",
      "**WEBSITE_LINKS:**",
      "```json",
      '[{"title":"Browse catalog",',
      '"url":"https://www.prakashshop.in/products/"},',
      '{"title":"Unknown site","url":"https://unverified.example.com/"}]',
      "```",
    ].join("\n"),
    "Use [Book Repair](/booking) or go to /contact.",
    "Here you go.",
  ];
  t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{ content: { parts: [{ text: replies.shift() }] } }],
  }));

  const first = (await runChat({ message: "Okay" })).at(-1).payload.data;
  assert.equal(first.response, "Here is the shop catalog.");
  assert.deepEqual(first.linkCards.map(({ url }) => url), ["/products"]);
  const second = (await runChat({ message: "Sure" })).at(-1).payload.data;
  assert.deepEqual(second.linkCards.map(({ url }) => url), ["/booking", "/contact"]);
  const third = (await runChat({
    message: "link bhejo",
    conversationHistory: [{ role: "user", text: "How do I book a repair?" }],
  })).at(-1).payload.data;
  assert.deepEqual(third.linkCards.map(({ url }) => url), ["/booking"]);
});

test("returns chips for live product details, even when a named product is out of stock", async (t) => {
  const originalKey = env.geminiApiKey;
  const originalDb = ShopProduct.db;
  env.geminiApiKey = "test-key";
  ShopProduct.db = { readyState: 1 };
  t.after(() => { env.geminiApiKey = originalKey; ShopProduct.db = originalDb; });
  const catalog = {
    _id: "fixture-speaker", slug: "mini-pocket-speaker", name: "Mini Pocket Speaker",
    sku: "MZ-S1", price: 297, quantity: 0, availability: "Out of Stock", imageUrl: "/mini-pocket-speaker.webp",
  };
  const query = (entries) => ({ sort() { return this; }, limit() { return this; }, lean: async () => entries });
  t.mock.method(ShopProduct, "find", () => query([catalog]));
  t.mock.method(ProjectPart, "find", () => query([]));
  t.mock.method(Coupon, "find", () => query([]));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{ content: { parts: [{ text: [
      "The Mini Pocket Speaker is out of stock.",
      'WEBSITE_LINKS: [{"title":"Fake","url":"/product/unknown"},{"title":"Off-site","url":"https://example.com/product/mini-pocket-speaker"},{"title":"Open","url":"/product/mini-pocket-speaker"}]',
    ].join("\n") }] } }],
  }));

  const first = (await runChat({ message: "Can you tell me more about it?" })).at(-1).payload.data;
  assert.deepEqual(first.linkCards.map(({ kind, title, url, imageUrl }) => [kind, title, url, imageUrl]), [
    ["product", catalog.name, "/product/mini-pocket-speaker", catalog.imageUrl],
  ]);
  assert.deepEqual(first.suggestions, []);

  env.geminiApiKey = "";
  const local = (await runChat({ message: "Link bhejo", conversationHistory: [{ role: "user", text: "What about MZ-S1?" }] })).at(-1).payload.data;
  assert.equal(local.linkCards[0].url, "/product/mini-pocket-speaker");
});

test("online and fallback suggestions include the catalog's public rating summary", async (t) => {
  const originalKey = env.geminiApiKey;
  const originalDb = ShopProduct.db;
  env.geminiApiKey = "test-key";
  ShopProduct.db = { readyState: 1 };
  t.after(() => { env.geminiApiKey = originalKey; ShopProduct.db = originalDb; });

  const speaker = {
    _id: new Types.ObjectId(), name: "Mini Pocket Speaker", slug: "mini-pocket-speaker",
    price: 849, quantity: 6, availability: "In Stock", category: "Speaker",
  };
  const query = (entries) => ({ sort() { return this; }, lean: async () => entries });
  t.mock.method(ShopProduct, "find", () => query([speaker]));
  t.mock.method(ProjectPart, "find", () => query([]));
  t.mock.method(Coupon, "find", () => query([]));
  const ratingSummary = { average: 4.5, total: 12 };
  t.mock.method(ProductReview, "aggregate", () => ({ option: async () => [{
    _id: { sourceType: "shop-product", productId: speaker._id }, ...ratingSummary,
    reviewExcerpts: [{ rating: 5, text: "Clear sound" }],
  }] }));
  t.mock.method(globalThis, "fetch", async () => Response.json({
    candidates: [{ content: { parts: [{ text: "1. **Mini Pocket Speaker** 🔊\nCATALOG_MATCHES: Mini Pocket Speaker" }] } }],
  }));

  const message = "I want to buy the Mini Pocket Speaker";
  const online = (await runChat({ message })).at(-1).payload.data;
  assert.notEqual(online.model, "local-fallback");
  assert.equal(online.inlineProducts[0].productId, String(speaker._id));
  env.geminiApiKey = "";
  const offline = (await runChat({ message })).at(-1).payload.data;
  assert.equal(offline.model, "local-fallback");
  for (const data of [online, offline]) {
    assert.equal(data.suggestions[0].productId, String(speaker._id));
    assert.deepEqual(data.suggestions[0].ratingSummary, ratingSummary);
    assert.equal(data.suggestions[0].reviewExcerpts, undefined);
    assert.deepEqual(data.conversationHistory.at(-1).suggestions[0].ratingSummary, ratingSummary);
  }
});
