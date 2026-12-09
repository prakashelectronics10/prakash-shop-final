const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");

// Keep this regression test independent of MongoDB and live Meta credentials.
function stubModule(t, path, exports) {
  const filename = require.resolve(path);
  const previous = require.cache[filename];
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
  t.after(() => {
    if (previous) require.cache[filename] = previous;
    else delete require.cache[filename];
  });
}

test("carousel downloads AVIF artwork and uploads genuine WhatsApp-compatible images", async (t) => {
  const origin = "https://prakashelectronics.in";
  stubModule(t, "../config/env", { productionUrl: origin, cloudinary: { cloudName: "test-cloud" } });
  stubModule(t, "../services/geminiClient", {});

  const artwork = sharp({
    create: { width: 32, height: 24, channels: 4, background: { r: 60, g: 120, b: 180, alpha: 0.5 } },
  });
  const images = [
    { type: "image/avif", buffer: await artwork.clone().avif({ effort: 1 }).toBuffer() },
    { type: "image/webp", buffer: await artwork.clone().webp().toBuffer() },
    { type: "image/jpeg", buffer: await artwork.clone().jpeg().toBuffer() },
    { type: "image/png", buffer: await artwork.clone().png().toBuffer() },
  ];
  const urls = images.map((_, index) =>
    `https://res.cloudinary.com/test-cloud/image/upload/c_limit,f_auto,w_1600/v1/product-${index}`);
  const imageByUrl = new Map(urls.map((url, index) => [url, images[index]]));
  const smallUnsupportedUrl = `${origin}/seed-assets/unsupported.gif`;
  t.mock.method(global, "fetch", async (url) => {
    const image = imageByUrl.get(String(url));
    if (image) return new Response(image.buffer, { headers: { "content-type": image.type } });
    assert.equal(String(url), smallUnsupportedUrl);
    return new Response("unsupported", { headers: { "content-type": "image/gif" } });
  });

  const uploads = [];
  const sends = [];
  const makeCard = (url) => ({ components: [
    { type: "HEADER", format: "IMAGE" },
    { type: "BODY", text: "Product: {{1}}\nPrice: ₹{{2}}" },
    { type: "BUTTONS", buttons: [{ type: "URL", text: "View product", url }] },
  ] });
  const templateUrls = {
    "root": `${origin}/{{1}}`,
    "without-slash": `${origin}/product{{1}}`,
    "alias": "https://www.prakashelectronics.in/product-detail/{{1}}",
    "other-domain": "https://untrusted.example/product/{{1}}",
    "wrong-path": `${origin}/checkout/{{1}}`,
  };
  stubModule(t, "../services/whatsappCloudApiService", {
    graphRequest: async ({ path, body, query, businessAccountId }) => {
      if (path === "message_templates") {
        const card = makeCard(templateUrls[businessAccountId] || `${origin}/product/{{1}}`);
        return { data: [{
          name: query.name, language: "en_GB", status: "APPROVED", category: "MARKETING",
          components: [{ type: "BODY", text: "Here are {{1}} options." }, { type: "CAROUSEL", cards: Array(4).fill(card) }],
        }] };
      }
      assert.equal(path, "media");
      const file = body.get("file");
      const buffer = Buffer.from(await file.arrayBuffer());
      const type = body.get("type");
      assert.equal(body.get("messaging_product"), "whatsapp");
      assert.equal(file.type, type);
      assert.equal(file.name, type === "image/png" ? "product.png" : "product.jpg");
      assert.equal((await sharp(buffer).metadata()).format, type === "image/png" ? "png" : "jpeg");
      const id = `media-${uploads.length + 1}`;
      uploads.push({ id, type, buffer });
      return { id };
    },
    sendTemplateMessage: async (args) => {
      sends.push(args);
      return { messages: [{ id: "carousel-message" }] };
    },
  });

  const { downloadPublicArtwork } = require("../services/voicePublicArtworkService");
  const { sendProductCarousel } = require("../services/whatsappProductCarouselService");
  // Normal voice-artwork behavior stays the same and the URL allowlist remains in place.
  assert.equal(await downloadPublicArtwork(urls[0]), null);
  assert.equal(await downloadPublicArtwork(smallUnsupportedUrl, { allowAvif: true }), null);
  assert.equal(await downloadPublicArtwork("https://untrusted.example/image.avif", { allowAvif: true }), null);

  const input = {
    account: { businessAccountId: "test-waba", accessToken: "mock-token" },
    creds: { phoneNumberId: "test-phone", accessToken: "mock-token", to: "test-customer" },
    products: urls.map((imageUrl, index) => ({
      id: String(index), name: `Product ${index}`, price: 100 + index, imageUrl,
      productUrl: `${origin}/product/product-${index}`,
    })),
    category: "speaker",
  };
  const result = await sendProductCarousel(input);
  assert.equal(result.result.messages[0].id, "carousel-message");
  assert.equal(uploads.length, 4);
  assert.equal(sends.length, 1);
  const cards = sends[0].components.find(({ type }) => type === "carousel").cards;
  assert.equal(cards.length, 4);
  const cardUploads = cards.map(({ components }) =>
    uploads.find(({ id }) => id === components[0].parameters[0].image.id));
  assert.deepEqual(cardUploads.map(({ type }) => type), ["image/jpeg", "image/jpeg", "image/jpeg", "image/png"]);
  assert.deepEqual(cardUploads[2].buffer, images[2].buffer);
  assert.deepEqual(cardUploads[3].buffer, images[3].buffer);
  assert.notDeepEqual(cardUploads[0].buffer, images[0].buffer);
  assert.notDeepEqual(cardUploads[1].buffer, images[1].buffer);
  for (const [businessAccountId, expected] of [
    ["root", "product/product-0"],
    ["without-slash", "/product-0"],
    ["alias", "product-0"],
  ]) {
    const next = await sendProductCarousel({ ...input, account: { ...input.account, businessAccountId } });
    assert.ok(next);
    const urlComponent = sends.at(-1).components.find(({ type }) => type === "carousel").cards[0].components[2];
    assert.equal(urlComponent.parameters[0].text, expected);
    assert.equal(next.buttons[0].url, `${origin}/product/product-0`);
  }
  for (const [businessAccountId, reason] of [
    ["other-domain", "template_url_origin_or_parameters"],
    ["wrong-path", "unsupported_template_url_path"],
  ]) {
    await assert.rejects(sendProductCarousel({ ...input, account: { ...input.account, businessAccountId } }), (error) =>
      error.carouselStage === "card_values" && error.carouselCode === reason && error.carouselCardIndex === 0);
  }
  assert.equal(sends.length, 4);
});
