const sharp = require("sharp");
const { graphRequest, sendTemplateMessage } = require("./whatsappCloudApiService");
const { downloadPublicArtwork } = require("./voicePublicArtworkService");
const { formatINR } = require("../utils/productPricing");
const { logger } = require("../utils/logger");
const { STOREFRONT_DOMAIN } = require("../config/storefront");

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
  const reject = (reason, cardIndex, details = {}) => {
    logger.info("whatsapp.ai.carousel_template_rejected", {
      templateName: template.name, language: template.language, status: template.status,
      category: template.category, requestedCards: count, reason, cardIndex, ...details,
    });
    return null;
  };
  if (!["APPROVED", "ACTIVE"].includes(template.status)) return reject("not_approved");
  if (template.category !== "MARKETING") return reject("not_marketing");
  const body = template.components?.find((component) => component.type === "BODY");
  const cards = template.components?.find((component) => component.type === "CAROUSEL")?.cards;
  if (!body) return reject("missing_message_body");
  if (!["", "1"].includes(variables(body.text))) return reject("message_body_variables");
  if (cards?.length !== count) return reject("carousel_card_count");

  const cardLayouts = cards.map(({ components = [] }, index) => {
    const header = components.find((component) => component.type === "HEADER");
    const cardBody = components.find((component) => component.type === "BODY");
    const buttons = components.find((component) => component.type === "BUTTONS")?.buttons;
    if (header?.format !== "IMAGE") return reject("card_header_not_image", index);
    if (variables(cardBody?.text) !== "1,2") return reject("card_body_variables", index);
    if (!Array.isArray(buttons) || buttons.length < 1 || buttons.length > 2) {
      return reject("card_button_count", index, { actualButtonCount: buttons?.length, componentTypes: components.map(({ type }) => type) });
    }
    // The approved Pulse templates can include a Buy now URL and an
    // "I like this one" quick reply. Keep the approved button indices.
    const urlIndices = buttons.flatMap((button, i) => button.type === "URL" ? [i] : []);
    if (urlIndices.length !== 1 || buttons.some(({ type }) => !["URL", "QUICK_REPLY"].includes(type))) {
      return reject("card_button_types", index, { buttonTypes: buttons.map(({ type }) => type) });
    }
    const urlIndex = urlIndices[0];
    if (!buttons[urlIndex].url?.endsWith("{{1}}")) return reject("card_button_not_dynamic_url", index);
    return { body: cardBody.text, buttons, urlIndex };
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
    const exactNames = (response.data || []).filter((template) => template.name === name);
    const candidates = exactNames.filter((template) => /^en(?:_|$)/.test(template.language));
    logger.info("whatsapp.ai.carousel_template_lookup", {
      requestedName: name, requestedCards: count, exactMatches: exactNames.length,
      englishMatches: candidates.length, languages: exactNames.map(({ language }) => language),
    });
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

function carouselError(code) {
  return Object.assign(new Error(code), { carouselCode: code });
}

function productButtonSuffix(product, productUrl, templateButtonUrl) {
  const prefix = templateButtonUrl.slice(0, -"{{1}}".length);
  let templateUrl;
  try { templateUrl = new URL(prefix); }
  catch { throw carouselError("invalid_template_url"); }
  const storefrontHosts = new Set([STOREFRONT_DOMAIN, `www.${STOREFRONT_DOMAIN}`, "prakashshop.in", "www.prakashshop.in"]);
  const sameStore = templateUrl.origin === productUrl.origin ||
    (storefrontHosts.has(templateUrl.hostname) && storefrontHosts.has(productUrl.hostname));
  if (!sameStore || templateUrl.protocol !== "https:" || productUrl.protocol !== "https:" ||
      templateUrl.port || productUrl.port || templateUrl.username || templateUrl.password ||
      productUrl.username || productUrl.password || templateUrl.search || templateUrl.hash ||
      productUrl.search || productUrl.hash) {
    throw carouselError("template_url_origin_or_parameters");
  }
  const identifier = /^\/product\/([^/]+)$/.exec(productUrl.pathname)?.[1];
  if (!identifier) throw carouselError("invalid_product_url_path");

  // Fill only the missing portion of the approved URL. The template may
  // include the storefront root, the detail-route prefix, or its legacy alias.
  const path = templateUrl.pathname;
  if (path === "/") return (prefix.endsWith("/") ? "" : "/") + `product/${identifier}`;
  if (/^\/product(?:-detail)?\/$/.test(path)) return identifier;
  if (/^\/product(?:-detail)?$/.test(path)) return "/" + identifier;
  // WhatsApp Manager sometimes encodes a manually entered {{1}} and then
  // appends its actual variable. The storefront has a narrow redirect for
  // that literal placeholder followed by a real product ID.
  if (/^\/product(?:-detail)?\/%7b%7b1%7d%7d\/?$/i.test(path)) {
    if (!/^[a-f0-9]{24}$/i.test(String(product.id))) throw carouselError("invalid_product_id_for_legacy_url");
    return String(product.id).toLowerCase();
  }
  throw carouselError("unsupported_template_url_path");
}

function cardValues(product, layout) {
  let productUrl;
  try { productUrl = new URL(product.productUrl); }
  catch { throw carouselError("invalid_product_url"); }
  const urlButton = layout.buttons[layout.urlIndex];
  const suffix = productButtonSuffix(product, productUrl, urlButton.url);

  const price = formatINR(product.price);
  const bodyPrice = /(?:₹|Rs\.?|INR)\s*\{\{\s*2\s*\}\}/i.test(layout.body) ? price.replace(/^₹\s*/, "") : price;
  const nameLimit = 160 - layout.body.replace(/\{\{\s*[12]\s*\}\}/g, "").length - bodyPrice.length;
  if (nameLimit < 1) throw carouselError("card_body_exceeds_limit");
  const name = String(product.name).replace(/\s+/g, " ").trim();
  const interestPayload = `pulse-product-interest:${product.id}`;
  return {
    name: name.length > nameLimit ? `${name.slice(0, nameLimit - 1).trimEnd()}…` : name,
    price: bodyPrice,
    buttonComponents: layout.buttons.map((button, index) => button.type === "URL"
      ? { type: "button", sub_type: "url", index: String(index), parameters: [textParameter(suffix)] }
      : { type: "button", sub_type: "quick_reply", index: String(index), parameters: [{ type: "payload", payload: interestPayload }] }),
    buttons: layout.buttons.map((button) => button.type === "URL"
      ? { type: "url", label: button.text || "View product", url: productUrl.href }
      : { type: "quick_reply", label: button.text || "I like this one", payload: interestPayload }),
  };
}

const textParameter = (text) => ({ type: "text", text });

async function sendProductCarousel({ account, creds, products, category }) {
  const selected = products.slice(0, 4);
  if (selected.length < 2 || !account.businessAccountId) {
    logger.info("whatsapp.ai.carousel_skipped", {
      reason: selected.length < 2 ? "insufficient_products" : "missing_business_account",
      requestedCards: selected.length,
    });
    return null;
  }
  let stage = "template_lookup";
  try {
    const template = await cachedRequest(templateCache, `${account.businessAccountId}:${selected.length}`, 5 * 60_000,
      () => findTemplate(account, selected.length));
    if (!template) {
      logger.info("whatsapp.ai.carousel_skipped", { reason: "no_compatible_template", requestedCards: selected.length });
      return null;
    }
    logger.info("whatsapp.ai.carousel_template_selected", {
      templateName: template.name, language: template.language, requestedCards: selected.length,
    });

    stage = "card_values";
    const values = selected.map((product, index) => {
      try { return cardValues(product, template.cardLayouts[index]); }
      catch (error) { error.carouselCardIndex = index; throw error; }
    });
    stage = "media_upload";
    const media = await Promise.all(selected.map((product) => uploadCardImage(creds, product.imageUrl)));
    const productCategory = String(category || "product").replace(/[^\p{L}\p{M}\p{N} &'’/-]+/gu, " ").trim().slice(0, 60) || "product";
    stage = "template_send";
    const result = await sendTemplateMessage({
      ...creds, templateName: template.name, languageCode: template.language,
      components: [
        ...(variables(template.body.text) ? [{ type: "body", parameters: [textParameter(productCategory)] }] : []),
        { type: "carousel", cards: values.map((value, index) => ({
          card_index: index,
          components: [
            { type: "header", parameters: [{ type: "image", image: { id: media[index] } }] },
            { type: "body", parameters: [textParameter(value.name), textParameter(value.price)] },
            ...value.buttonComponents,
          ],
        })) },
      ],
    });
    if (!result?.messages?.[0]?.id) throw new Error("WhatsApp did not acknowledge the carousel");
    logger.info("whatsapp.ai.carousel_sent", { templateName: template.name, cards: selected.length });
    return { result, products: selected, buttons: values.flatMap((value) => value.buttons), templateName: template.name };
  } catch (error) {
    error.carouselStage = stage;
    throw error;
  }
}

module.exports = { sendProductCarousel };
