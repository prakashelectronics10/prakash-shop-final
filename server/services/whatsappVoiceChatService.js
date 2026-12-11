const env = require("../config/env");
const Conversation = require("../models/WhatsAppConversation");
const catalog = require("../controllers/shopProductController");
const { getCustomerState } = require("./whatsappCustomerService");
const { hasVoiceCustomerServiceWindow, recordMessage } = require("./whatsappConversationService");
const { sendTextMessage, sendInteractiveMessage } = require("./whatsappCloudApiService");
const { sendProductCarousel } = require("./whatsappProductCarouselService");
const { getWebsiteSection } = require("./voiceWebsiteKnowledgeService");
const { readCallerOrder } = require("./voiceOrderLookupService");
const { resolveProductPricing, formatINR } = require("../utils/productPricing");
const { productHasVariants, resolveVariantStock, resolveVariantPricing } = require("../utils/productVariants");
const { productDetailPath } = require("./productMetadataService");
const { toHttpsUrl } = require("./metaCatalogMapper");
const { logger } = require("../utils/logger");
const intent = require("./whatsappIntentService");

const sendWords = /\b(?:send|resend|share|message|text|forward|bhej\w*|dikha\w*|show)\b|भेज|सेंड|शेयर|दिखा|मेसेज|मैसेज/iu;
function directChatRequest(transcript) {
  const words = intent.normalize(transcript);
  if (intent.reject(words) || /\b(?:not send|not share|not forward)\b/iu.test(words) || !sendWords.test(words) ||
      /\b(?:how (?:can|do|to)|did you|have you|already sent|what did you|why did|kaise (?:bhej|send)|bheja tha|bhej diya|sent me|show me how)\b|कैसे भेज|भेजा था|भेज दिया|क्यों भेज/iu.test(words)) return null;
  // "text" alone isn't a request, and "show" alone might be conversational.
  if (!/\b(?:send|resend|share|forward|bhej\w*|dikha\w*|show (?:me|the|some|more))\b|भेज|सेंड|शेयर|दिखा/iu.test(words)
    && !/\b(?:message|text) me\b|चैट में|व्हाट्सऐप पर/iu.test(words)) return null;
  if (intent.paymentRequest(words)) return "payment";
  if (/\b(?:order status|tracking|invoice|receipt|order details|order confirmation|my order)\b|ऑर्डर स्टेटस|ऑर्डर की जानकारी|ऑर्डर डिटेल|इनवॉइस|रसीद/iu.test(words)) return "order";
  return "general";
}
function trustedPage(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || /[\\\r\n]/.test(path)) return "";
  const url = toHttpsUrl(path, env.productionUrl);
  return url && new URL(url).origin === new URL(env.productionUrl).origin ? url : "";
}
const clean = (value, max = 500) => String(value || "").replace(/<[^>]*>/g, " ").replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, max);
function formatPublicProduct(product, includeDetails) {
  const variants = productHasVariants(product);
  const available = product.isActive !== false && !/out of stock|not available|unavailable|discontinued/i.test(product.availability || "") &&
    (variants ? product.variantCombinations.some((row) => resolveVariantStock(product, row) > 0) : product.stockQuantity > 0);
  const prices = variants ? product.variantCombinations.filter((row) => resolveVariantStock(product, row) > 0).map((row) => resolveVariantPricing(product, row).price).filter(Number.isFinite) : [];
  const price = variants ? (prices.length ? Math.min(...prices) : null) : resolveProductPricing(product).price;
  const label = price == null ? "Price on request" : (variants ? "From " : "") + formatINR(price);
  const productUrl = trustedPage(productDetailPath(product));
  const name = clean(product.name, 160);
  const text = [`*${name}* — ${label}`, available ? "Available" : "Currently unavailable",
    includeDetails && clean(product.description || product.shortDescription, 420), includeDetails && product.warranty && "Warranty: " + clean(product.warranty, 100), productUrl].filter(Boolean).join("\n");
  return { id: String(product.sourceId || product._id), name, price, available, imageUrl: product.imageUrl, productUrl, text };
}

async function prepareVoiceChatContent(plan, { ownership, Order, getProduct = catalog.getPublicProductDetail, websiteSection = getWebsiteSection }) {
  if (plan.kind === "products") {
    const products = await Promise.all(plan.products.map(({ sourceId, sourceType }) => getProduct(sourceId, sourceType)));
    if (products.some((product) => !product)) return null;
    const results = products.map((product) => formatPublicProduct(product, plan.includeDetails));
    if (results.some((product) => !product.productUrl || !product.name)) return null;
    return { text: results.map((product) => product.text).join("\n\n"), products: results, includeDetails: plan.includeDetails };
  }
  if (plan.kind === "website") {
    const result = await websiteSection({ section: plan.section, query: plan.query, page: plan.page || 1 });
    if (!result || result.status || result.source === "website_fallback") return null;
    const selected = plan.url && result.items?.find((item) => item.url === plan.url);
    if (plan.url && !selected) return null;
    if (selected) {
      const url = trustedPage(selected.url);
      if (!url) return null;
      const text = [clean(selected.title || selected.name, 200), clean(selected.description, 650), url].filter(Boolean).join("\n\n");
      return { text };
    }
    const paths = { home: "/", services: "/#services", featured_repairs: "/#featured-repairs", shop_highlights: "/#shop-highlights", recent_updates: "/#offers",
      testimonials: "/#testimonials", gallery: "/gallery", about: "/about", contact: "/contact", top_products: "/#top-products", trending_products: "/#trending" };
    const url = trustedPage(paths[plan.section]);
    if (!url) return null;
    const detail = plan.section === "contact" ? [result.phone, result.whatsappNumber, result.email, result.address].filter(Boolean).join("\n") : clean(result.description || result.heading?.description || result.about?.description, 500);
    return { text: [detail, url].filter(Boolean).join("\n\n") };
  }
  if (plan.kind === "order") {
    const order = await readCallerOrder(Order, ownership, plan.reference.toUpperCase(), "status", 1);
    if (!order.reference) return null;
    return { text: [`Order: ${order.reference}`, `Status: ${order.status.replace(/_/g, " ")}`, `Payment: ${order.paymentStatus}`,
      order.placedAtIndia && `Confirmed: ${order.placedAtIndia}`, `Total: ${formatINR(order.totalINR)}`, trustedPage("/orders?id=" + encodeURIComponent(order.reference))].filter(Boolean).join("\n") };
  }
  if (plan.kind === "information") {
    // Free text is for public explanatory/support information, never raw links,
    // financial/transactional claims or private codes/contact details.
    const text = plan.text.trim();
    if (/https?:|www\.|\b(?:otp|upi|razorpay|password|pin|bank account|payment|paid|refund|invoice|order id|booking id)\b|पेमेंट|भुगतान|ओटीपी|रिफंड|[\w.+-]+@[\w.-]+|(?:\d[ -]?){6,}/iu.test(text)) return null;
    return { text };
  }
  return null;
}

async function resolveVoiceChat({ account, call, customerWaId, getConversation, customerState = getCustomerState, Model = Conversation, serviceWindow = hasVoiceCustomerServiceWindow }) {
  if (!account?.phoneNumberId || !account.accessToken || account.phoneNumberId !== call.phoneNumberId || call.phone !== customerWaId) return null;
  const state = await customerState(account.phoneNumberId, customerWaId);
  if (state?.blockedAt) return null;
  const saved = await getConversation(account, customerWaId);
  if (!saved?._id) return null;
  const conversation = await Model.findOne({ _id: saved._id, account: account._id, customerWaId,
    blockedAt: null, humanTakeover: { $ne: true }, aiEnabled: { $ne: false } }).lean();
  if (!conversation || !await serviceWindow({ callId: call._id, account, conversationId: conversation._id, customerWaId })) return null;
  return conversation;
}

async function deliverVoiceChat({ account, conversation, callId, content, sendText = sendTextMessage, sendInteractive = sendInteractiveMessage, sendCarousel = sendProductCarousel, record = recordMessage }) {
  const creds = { phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: conversation.customerWaId };
  const save = async (response, payload) => {
    const waMessageId = response?.messages?.[0]?.id;
    if (!waMessageId) throw new Error("WhatsApp did not acknowledge the message");
    try { await record({ accountId: account._id, conversationId: conversation._id, customerWaId: conversation.customerWaId,
      direction: "outbound", sender: "ai", waMessageId, ...payload, meta: { ...payload.meta, voiceCallId: String(callId), model: "voice_chat" } }); }
    catch (error) { logger.warn("whatsapp.voice.chat_history_write_failed", { code: error.code }); }
    return { status: "sent" };
  };
  const products = content.products || [];
  // Approved carousel for multiple verified, available products with valid
  // prices/images; otherwise send the full current links/details as one text.
  if (!content.includeDetails && products.length >= 2 && products.every((item) => item.available && item.imageUrl && item.price != null)) {
    try {
      const carousel = await sendCarousel({ account, creds, products, category: "products" });
      if (carousel) return await save(carousel.result, { type: "interactive", text: products.map((item) => `${item.name} · ${formatINR(item.price)}`).join("\n"),
        mediaUrl: toHttpsUrl(products[0].imageUrl, env.productionUrl), buttons: carousel.buttons,
        meta: { kind: "product_carousel", productIds: products.map((item) => item.id), template: carousel.templateName } });
    } catch (error) {
      // An acknowledged-but-unrecorded delivery never triggers a second attempt.
      // Ambiguous network failure is not retried automatically.
      if (!error.carouselStage || error.carouselStage === "template_send" && !error.status) throw error;
      logger.warn("whatsapp.voice.carousel_unavailable", { stage: error.carouselStage, status: error.status });
    }
  }
  if (products.length === 1 && products[0].imageUrl) {
    const p = products[0], mediaUrl = toHttpsUrl(p.imageUrl, env.productionUrl);
    if (mediaUrl && p.text.length <= 1024) {
      try {
        const result = await sendInteractive({ ...creds, interactive: { type: "cta_url", header: { type: "image", image: { link: mediaUrl } },
          body: { text: p.text }, action: { name: "cta_url", parameters: { display_text: "View product", url: p.productUrl } } } });
        return await save(result, { type: "interactive", text: p.text, mediaUrl, buttons: [{ type: "url", label: "View product", url: p.productUrl }],
          meta: { kind: "product", imageId: p.id, voiceProductSnapshot: !content.includeDetails ? [{ id: p.id, name: p.name, price: p.price, productUrl: p.productUrl }] : undefined } });
      } catch (error) { if (error.status !== 400) throw error; }
    }
  }
  return save(await sendText({ ...creds, text: content.text.slice(0, 4000) }), { type: "text", text: content.text.slice(0, 4000),
    meta: products.length ? { kind: "product", productIds: products.map((item) => item.id), voiceProductSnapshot: !content.includeDetails ? products.map(({ id, name, price, productUrl }) => ({ id, name, price, productUrl })) : undefined } : {} });
}
module.exports = { directChatRequest, trustedPage, prepareVoiceChatContent, resolveVoiceChat, deliverVoiceChat };
