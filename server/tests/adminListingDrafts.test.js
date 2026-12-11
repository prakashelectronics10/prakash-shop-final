const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const sharp = require("sharp");
const env = require("../config/env");
const gemini = require("../services/geminiClient");
const artwork = require("../services/voicePublicArtworkService");
const routes = require("../routes/adminRoutes");

test("admin listing drafts accept names, photos, or both, and enforce the section permission", async (t) => {
  const oldKey = env.geminiApiKey;
  env.geminiApiKey = "test-only";
  t.after(() => { env.geminiApiKey = oldKey; });
  const png = await sharp({ create: { width: 6, height: 4, channels: 3, background: "#336699" } }).png().toBuffer();
  const download = t.mock.method(artwork, "downloadPublicArtwork", async () => ({ buffer: png, mimeType: "image/png" }));
  const generate = t.mock.method(gemini, "requestGeminiWithRetry", async () => ({
    data: { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "Internal notes" }, { text: "Ceiling fan" }] } }] },
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.admin = { email: "editor@example.test", role: "staff", permissions: [req.get("x-test-permission")] }; next(); });
  app.use("/admin", routes);
  app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message }));
  const server = await new Promise((resolve) => { const http = app.listen(0, "127.0.0.1", () => resolve(http)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const post = (kind, permission, body) => fetch(`http://127.0.0.1:${server.address().port}/admin/listing-drafts/${kind}`, {
    method: "POST", headers: { "content-type": "application/json", "x-test-permission": permission }, body: JSON.stringify(body),
  });
  const imageUrl = "/seed-assets/fan.png";
  for (const [kind, permission, body] of [
    ["shop-product", "shopProducts", { field: "description", name: "Ceiling fan" }],
    ["service", "featuredRepairs", { field: "title", imageUrl }],
    ["wiring-product", "projectParts", { field: "seoTitle", name: "Ceiling fan", imageUrl }],
  ]) {
    const res = await post(kind, permission, body);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).data.draft, "Ceiling fan");
    const request = JSON.parse(generate.mock.calls.at(-1).arguments[0].requestBody);
    const parts = request.contents[0].parts;
    assert.equal(JSON.parse(parts[0].text).name, body.name || "");
    assert.equal(parts.length, body.imageUrl ? 2 : 1);
    if (body.imageUrl) assert.equal((await sharp(Buffer.from(parts[1].inlineData.data, "base64")).metadata()).format, "jpeg");
  }
  assert.equal(download.mock.callCount(), 2);
  assert.equal((await post("wiring-product", "shopProducts", { field: "name", imageUrl })).status, 403);
  assert.equal((await post("shop-product", "shopProducts", { field: "description" })).status, 400);
  assert.equal((await post("service", "services", { name: "Fan", field: "price" })).status, 400);
  download.mock.mockImplementation(async () => null);
  assert.equal((await post("shop-product", "shopProducts", { name: "Fan", field: "description", imageUrl })).status, 422);
  assert.equal(generate.mock.callCount(), 3);
  generate.mock.mockImplementation(async () => ({ error: { status: 503 } }));
  assert.equal((await post("shop-product", "shopProducts", { name: "Fan", field: "seoDescription" })).status, 503);
});

test("the deployed legacy model falls back to a distinct text-and-image model on quota failure", async (t) => {
  const { generateListingDraft } = require("../services/adminListingDraftService");
  const previous = { geminiApiKey: env.geminiApiKey, geminiModel: env.geminiModel };
  Object.assign(env, { geminiApiKey: "test-only", geminiModel: "gemini-2.5-flash" });
  t.after(() => Object.assign(env, previous));
  const models = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    models.push(new URL(url).pathname.split("/").pop().split(":")[0]);
    assert.deepEqual(JSON.parse(options.body).generationConfig, { maxOutputTokens: 1800 });
    if (models.length === 1) return Response.json({ error: { status: "RESOURCE_EXHAUSTED" } }, { status: 429 });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Polar Ceiling Fan" }] } }] });
  });
  assert.equal(await generateListingDraft("shop-product", { name: "Polar Ceiling Fan", field: "seoTitle" }), "Polar Ceiling Fan");
  assert.deepEqual(models, ["gemini-3.5-flash-lite", "gemini-3.6-flash"]);
});

test("service SEO uses saved drafts and retains defaults for older services", () => {
  const { serviceMetadata } = require("../services/storefrontSeoService");
  const service = { title: "Fan repair", slug: "fan-repair", shortDescription: "Repair ceiling fans." };
  const origin = "https://prakashelectronics.in";
  const legacy = serviceMetadata(service, origin);
  assert.match(legacy.title, /Fan repair in Chitarpur/);
  assert.equal(legacy.description, service.shortDescription);
  const custom = serviceMetadata({ ...service, seoTitle: "Ceiling fan repair", seoDescription: "Repair enquiry" }, origin);
  assert.equal(custom.title, "Ceiling fan repair");
  assert.equal(custom.description, "Repair enquiry");
  assert.equal(custom.overview, service.shortDescription);
});
