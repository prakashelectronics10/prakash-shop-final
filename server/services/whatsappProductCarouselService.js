const sharp = require("sharp");
const { graphRequest, sendTemplateMessage } = require("./whatsappCloudApiService");
const { downloadPublicArtwork } = require("./voicePublicArtworkService");
const { formatINR } = require("../utils/productPricing");

const templateCache = new Map();
const mediaCache = new Map();

function cachedRequest(cache, key, ttl, load) {
  const existing = cache.get(key);
  if (existing?.expiresAt > Date.now()) return existing.result;
  if (cache.size >= 256) cache.delete(cache.keys().next().value);
  const entry = { expiresAt: Date.now() + ttl };
  entry.result = load().then((result) => {
    if (!result) entry.expiresAt = Date.now() + 30_000;
    return result;
  }).catch((error) => {
    if (cache.get(key) === entry) cache.delete(key);
    throw error;
  });
  cache.set(key, entry);
  return entry.result;
}

function variables(text) {
  return [...new Set(Array.from(String(text || "").matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g), (match) => match[1]))].sort().join(",");
}

function carouselSchema(template, count) {
  if (!["APPROVED", "ACTIVE"].includes(template.status) || template.category !== "MARKETING") return null;
  const body = template.components?.find((component) => component.type === "BODY");
  const cards = template.components?.find((component) => component.type === "CAROUSEL")?.cards;
  if (!body || !["", "1"].includes(variables(body.text)) || cards?.length !== count) return null;

  const cardLayouts = cards.map(({ components = [] }) => {
    const header = components.find((component) => component.type === "HEADER");
    const cardBody = components.find((component) => component.type === "BODY");
    const buttons = components.find((component) => component.type === "BUTTONS")?.buttons;
    const button = buttons?.[0];
    if (header?.format !== "IMAGE" || variables(cardBody?.text) !== "1,2" ||
      buttons?.length !== 1 || button?.type !== "URL" || !button.url?.endsWith("{{1}}")) return null;
    return { body: cardBody.text, button };
  });
  return cardLayouts.every(Boolean) ? { ...template, body, cardLayouts } : null;
}

async function findTemplate(account, count) {
  const base = `pulse_product_carousel_${count}`;
  const names = count === 2 ? [base, `_${base}`] : [`_${base}`, base];
  for (const name of names) {
    const response = await graphRequest({
      businessAccountId: account.businessAccountId, accessToken: account.accessToken,
      method: "GET", path: "message_templates", timeoutMs: 3000,
      query: { name, fields: "name,language,status,category,components" },
    });
    const candidates = (response.data || []).filter((template) => template.name === name && /^en(?:_|$)/.test(template.language));
    for (const template of candidates) {
      const accepted = carouselSchema(template, count);
      if (accepted) return accepted;
    }
  }
  return null;
}

async function uploadCardImage(creds, imageUrl) {
  return cachedRequest(mediaCache, `${creds.phoneNumberId}:${imageUrl}`, 60 * 60_000, async () => {
    // The storefront may serve AVIF via Cloudinary f_auto. Keep that
    // optimization for the website, but normalize carousel media for WhatsApp.
    const image = await downloadPublicArtwork(imageUrl, { allowAvif: true });
    if (!image) throw new Error("Product photo could not be downloaded");
    let jpeg = null;
    if (["image/webp", "image/avif"].includes(image.mimeType)) {
      const pipeline = sharp(image.buffer, { limitInputPixels: 25_000_000 }).rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (image.mimeType === "image/avif") pipeline.flatten({ background: "#ffffff" });
      jpeg = await pipeline.jpeg().toBuffer();
    }
    const mimeType = jpeg ? "image/jpeg" : image.mimeType;
    const body = new FormData();
    body.set("messaging_product", "whatsapp");
    body.set("type", mimeType);
    body.set("file", new Blob([jpeg || image.buffer], { type: mimeType }), mimeType === "image/png" ? "product.png" : "product.jpg");
    const { id } = await graphRequest({
      phoneNumberId: creds.phoneNumberId, accessToken: creds.accessToken, path: "media", body, timeoutMs: 5000,
    });
    if (!id) throw new Error("WhatsApp did not return a product image ID");
    return id;
  });
}

function cardValues(product, layout) {
  const productUrl = new URL(product.productUrl);
  const prefix = layout.button.url.slice(0, -"{{1}}".length);
  const templateUrl = new URL(prefix);
  if (templateUrl.origin !== productUrl.origin || templateUrl.pathname !== "/product/" ||
    templateUrl.search || templateUrl.hash || templateUrl.username || templateUrl.password ||
    !/^\/product\/[^/]+$/.test(productUrl.pathname)) throw new Error("Carousel template URL does not match the storefront");

  const price = formatINR(product.price);
  const bodyPrice = /(?:₹|Rs\.?|INR)\s*\{\{\s*2\s*\}\}/i.test(layout.body) ? price.replace(/^₹\s*/, "") : price;
  const nameLimit = 160 - layout.body.replace(/\{\{\s*[12]\s*\}\}/g, "").length - bodyPrice.length;
  if (nameLimit < 1) throw new Error("Carousel template card body exceeds the WhatsApp limit");
  const name = String(product.name).replace(/\s+/g, " ").trim();
  return {
    name: name.length > nameLimit ? `${name.slice(0, nameLimit - 1).trimEnd()}…` : name,
    price: bodyPrice,
    suffix: productUrl.pathname.slice("/product/".length),
    button: { type: "url", label: layout.button.text || "View product", url: productUrl.href },
  };
}

const textParameter = (text) => ({ type: "text", text });

async function sendProductCarousel({ account, creds, products, category }) {
  const selected = products.slice(0, 4);
  if (selected.length < 2 || !account.businessAccountId) return null;
  const template = await cachedRequest(templateCache, `${account.businessAccountId}:${selected.length}`, 5 * 60_000,
    () => findTemplate(account, selected.length));
  if (!template) return null;

  const values = selected.map((product, index) => cardValues(product, template.cardLayouts[index]));
  const media = await Promise.all(selected.map((product) => uploadCardImage(creds, product.imageUrl)));
  const productCategory = String(category || "product").replace(/[^\p{L}\p{M}\p{N} &'’/-]+/gu, " ").trim().slice(0, 60) || "product";
  const result = await sendTemplateMessage({
    ...creds, templateName: template.name, languageCode: template.language,
    components: [
      ...(variables(template.body.text) ? [{ type: "body", parameters: [textParameter(productCategory)] }] : []),
      { type: "carousel", cards: values.map((value, index) => ({
        card_index: index,
        components: [
          { type: "header", parameters: [{ type: "image", image: { id: media[index] } }] },
          { type: "body", parameters: [textParameter(value.name), textParameter(value.price)] },
          { type: "button", sub_type: "url", index: 0, parameters: [textParameter(value.suffix)] },
        ],
      })) },
    ],
  });
  if (!result?.messages?.[0]?.id) throw new Error("WhatsApp did not acknowledge the carousel");
  return { result, products: selected, buttons: values.map((value) => value.button), templateName: template.name };
}

module.exports = { sendProductCarousel };
