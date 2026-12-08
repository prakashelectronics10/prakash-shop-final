const AppError = require("../utils/AppError");
const { graphRequest, sendTemplateMessage } = require("./whatsappCloudApiService");
const { toHttpsUrl } = require("./metaCatalogMapper");

const DEFAULT_TEMPLATE_ID = "1629431965178624";
const STOREFRONT = "https://prakashshop.in";
const APPROVED_STATUSES = new Set(["APPROVED", "ACTIVE"]);
const COMPONENT_TYPES = new Set(["HEADER", "BODY", "FOOTER", "BUTTONS"]);
const templateCache = new Map();

function getLayout(components) {
  if (!Array.isArray(components) || components.some(({ type }) => !COMPONENT_TYPES.has(type))) return null;
  const header = components.find(({ type }) => type === "HEADER");
  const body = components.find(({ type }) => type === "BODY");
  const footer = components.find(({ type }) => type === "FOOTER");
  const buttons = components.find(({ type }) => type === "BUTTONS")?.buttons;
  if (header?.format !== "IMAGE" || typeof body?.text !== "string" || !Array.isArray(buttons)) return null;
  const parameters = [...new Set(Array.from(body.text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g), (match) => match[1]))].sort();
  if (parameters.join(",") !== "1,2" || buttons.some(({ type }) => !["URL", "COPY_CODE"].includes(type))) return null;
  if (buttons.filter(({ type }) => type === "URL").length !== 1 || buttons.length > 2) return null;

  const urlIndex = buttons.findIndex(({ type }) => type === "URL");
  const copyCodeIndex = buttons.findIndex(({ type }) => type === "COPY_CODE");
  // WhatsApp Manager appended its URL variable to an already entered placeholder on the approved offer template.
  if (!/^https:\/\/(?:www\.)?prakashshop\.in\/updates\/(?:%7b%7b1%7d%7d)?\{\{1\}\}$/i.test(buttons[urlIndex].url || "")) return null;
  return { bodyText: body.text, footerText: footer?.text, urlIndex, copyCodeIndex,
    urlButtonText: buttons[urlIndex].text, copyCodeButtonText: buttons[copyCodeIndex]?.text };
}

function unavailableTemplate(id, status = "NOT_FOUND") {
  return { id, status, copyCode: false, canSend: false };
}

async function queryTemplate(account, id) {
  const fields = "id,name,language,status,category,components";
  if (!account.businessAccountId || !account.accessToken || !/^\d+$/.test(id)) return unavailableTemplate(id, "NOT_CONFIGURED");
  const options = { accessToken: account.accessToken, method: "GET", timeoutMs: 5000 };
  try {
    const identity = await graphRequest({ ...options, businessAccountId: id, path: "", query: { fields: "id,name" } });
    if (String(identity.id) !== id || !identity.name) return unavailableTemplate(id);
    const accountTemplates = await graphRequest({
      ...options, businessAccountId: account.businessAccountId, path: "message_templates",
      query: { name: identity.name, fields, limit: 100 },
    });
    const resolved = accountTemplates.data?.find((item) => String(item.id) === id);
    if (!resolved) return unavailableTemplate(id, "NOT_IN_ACCOUNT");
    const layout = getLayout(resolved.components);
    const approved = APPROVED_STATUSES.has(resolved.status);
    const compatible = resolved.category === "MARKETING" && Boolean(layout && resolved.name && resolved.language);
    return {
      id, name: resolved.name, language: resolved.language, category: resolved.category,
      status: approved && !compatible ? "INCOMPATIBLE" : resolved.status,
      businessAccountId: String(account.businessAccountId), copyCode: Boolean(layout && layout.copyCodeIndex >= 0),
      canSend: approved && compatible, layout,
    };
  } catch (error) {
    if (error.status === 404 || error.payload?.error?.error_subcode === 33) return unavailableTemplate(id);
    throw new AppError("Could not check the WhatsApp marketing template in Meta.", 502);
  }
}

function cachedTemplate(account, id, refresh) {
  const key = [account.phoneNumberId, account.businessAccountId, id].join(":");
  const cached = templateCache.get(key);
  if (!refresh && cached?.expiresAt > Date.now()) return cached.promise;
  if (templateCache.size >= 128) templateCache.delete(templateCache.keys().next().value);
  const entry = { expiresAt: Date.now() + 30_000 };
  entry.promise = queryTemplate(account, id).catch((error) => {
    if (templateCache.get(key) === entry) templateCache.delete(key);
    throw error;
  });
  templateCache.set(key, entry);
  return entry.promise;
}

async function loadMarketingTemplate(account, { withoutCode = false, refresh = false } = {}) {
  const primaryId = (process.env.WHATSAPP_MARKETING_TEMPLATE_ID || DEFAULT_TEMPLATE_ID).trim();
  const primary = await cachedTemplate(account, primaryId, refresh);
  if (!withoutCode || (primary.canSend && !primary.copyCode)) return primary;
  const alternateId = (process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID || "").trim();
  if (!alternateId || primaryId === alternateId) {
    return primary.copyCode ? unavailableTemplate(alternateId, "NOT_CONFIGURED") : primary;
  }
  const alternate = await cachedTemplate(account, alternateId, refresh);
  if (alternate.copyCode) return { ...alternate, status: "INCOMPATIBLE", canSend: false };
  return alternate;
}

const textParameter = (text) => ({ type: "text", text });
const normalizeText = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

function buildMarketingComponents({ template, title, description, imageUrl, offerUrlSuffix, code }) {
  if (!template?.canSend || !template.layout) throw new AppError("An approved, compatible WhatsApp marketing template is required.", 409);
  const suffix = String(offerUrlSuffix || "").trim();
  if (!/^[a-f0-9]{24}$/i.test(suffix)) throw new AppError("Select a published offer or update for the View Offer button.", 400);
  const imageLink = toHttpsUrl(imageUrl, STOREFRONT);
  if (!imageLink || new URL(imageLink).username || new URL(imageLink).password) throw new AppError("A public HTTPS offer image is required.", 400);

  const offerTitle = normalizeText(title);
  const details = normalizeText(description);
  const { bodyText, urlIndex, copyCodeIndex } = template.layout;
  if (!offerTitle || !details) throw new AppError("Enter an offer title and description.", 400);
  const renderedBody = bodyText.replace(/\{\{\s*([12])\s*\}\}/g, (_match, parameter) => parameter === "1" ? offerTitle : details);
  if (renderedBody.length > 1024) throw new AppError("Shorten the offer title or description to fit the WhatsApp template.", 400);
  const components = [
    { type: "header", parameters: [{ type: "image", image: { link: imageLink } }] },
    { type: "body", parameters: [textParameter(offerTitle), textParameter(details)] },
    { type: "button", sub_type: "url", index: String(urlIndex), parameters: [textParameter(suffix)] },
  ];
  if (copyCodeIndex >= 0) {
    const couponCode = String(code || "").trim();
    if (!couponCode || couponCode.length > 20 || /[\r\n\t]/.test(couponCode)) {
      throw new AppError("Enter the offer's coupon code (1–20 characters), or select an approved template without Copy Code.", 400);
    }
    components.push({
      type: "button", sub_type: "copy_code", index: String(copyCodeIndex),
      parameters: [{ type: "coupon_code", coupon_code: couponCode }],
    });
  }
  return components;
}

async function sendMarketingTemplate({ account, template, number, ...offer }) {
  if (template?.businessAccountId !== String(account.businessAccountId)) {
    throw new AppError("That WhatsApp template belongs to a different business account.", 409);
  }
  return sendTemplateMessage({
    phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: number,
    templateName: template.name, languageCode: template.language, components: buildMarketingComponents({ template, ...offer }),
  });
}

module.exports = { buildMarketingComponents, loadMarketingTemplate, sendMarketingTemplate };
