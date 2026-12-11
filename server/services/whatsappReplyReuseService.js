const WhatsAppMessage = require("../models/WhatsAppMessage");
const Order = require("../models/Order");
const cloud = require("./whatsappCloudApiService");
const { recordMessage } = require("./whatsappConversationService");
const { formatINR } = require("../utils/productPricing");
const { logger } = require("../utils/logger");
const { createHash } = require("node:crypto");
const intent = require("./whatsappIntentService");

const SENT = ["sent", "delivered", "read"];
const PRODUCT_RESULTS = ["product_carousel", "product"];
const PAYMENT_RESULTS = ["payment_request", "awaiting_payments", "order_details_with_product_list", "order_details"];
const same = (a, b) => String(a || "") === String(b || "");
const ids = (values) => [...new Set((values || []).filter(Boolean).map(String))];

function chatScope(account, conversation) {
  return { account: account._id, conversation: conversation._id, customerWaId: conversation.customerWaId,
    direction: "outbound", status: { $in: SENT }, waMessageId: { $gt: "" } };
}

function validPriorMessage(message, account, conversation) {
  return same(message.account, account._id) && same(message.conversation, conversation._id) &&
    same(message.customerWaId, conversation.customerWaId) && message.direction === "outbound" &&
    SENT.includes(message.status) && /^wamid\.[^\s]+$/.test(message.waMessageId || "") &&
    message.meta?.kind !== "quoted_reply";
}

async function priorMessages(account, conversation, condition = {}, limit = 80) {
  const messages = await WhatsAppMessage.find({ ...chatScope(account, conversation), ...condition })
    .sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  // Also enforce isolation on the hydrated records before any model selection.
  return messages.filter((message) => validPriorMessage(message, account, conversation));
}

// Inbound WhatsApp context.id is the customer's explicit selection. Resolve it
// by the full chat scope, not by proximity in the recent-message window.
function validMessageId(value) {
  return typeof value === "string" && /^wamid\.[^\s]+$/.test(value) && value.length <= 512;
}

async function resolveInboundQuote({ account, conversation, replyToMessageId }) {
  let id = replyToMessageId;
  const seen = new Set();
  for (let depth = 0; depth < 5 && validMessageId(id) && !seen.has(id); depth++) {
    seen.add(id);
    const message = await WhatsAppMessage.findOne({
      account: account._id, conversation: conversation._id, customerWaId: conversation.customerWaId, waMessageId: id,
    }).lean();
    if (!message || !same(message.account, account._id) || !same(message.conversation, conversation._id) ||
      !same(message.customerWaId, conversation.customerWaId) || !same(message.waMessageId, id) ||
      message.status === "failed") return { requestedId: replyToMessageId, message: null };
    if (message.meta?.kind === "quoted_reply" && validMessageId(message.meta.replyToMessageId)) {
      id = message.meta.replyToMessageId;
      continue;
    }
    return { requestedId: replyToMessageId, message };
  }
  return { requestedId: replyToMessageId, message: null };
}

// Punctuation, emoji-only messages and short acknowledgements are not
// requests to repeat a catalog result or permission to initiate a payment.
function noMeaningfulText(input) {
  return !/[\p{L}\p{N}]/u.test(String(input || ""));
}

function unclearQuotedRequest(input) {
  const text = String(input || "").trim().normalize("NFKC");
  return noMeaningfulText(text) ||
    /^(?:h+m+|m+h+m+|h+a+n*|h+a+a+n+|yes|yep|ok(?:ay)?|acha|achha|accha|theek(?: hai)?|thanks|thank you|ji|huh|हाँ|हां|अच्छा|ठीक(?: है)?|जी|धन्यवाद)[\s\p{P}\p{S}\p{M}]*$/iu.test(text);
}

function contextualRequest(input) {
  const text = String(input || "").trim();
  if (unclearQuotedRequest(text)) return true;
  if (wantsNewOptions(text)) return false;
  return /\b(?:ye|yeh|yah|ise|isse|iska|iski|iske|iss|uska|wahi|wohi|this|that|it|same|quoted|above|link|card|payment|pay|refund|cancel|status)\b|ये|यह|इस|उस|वही|लिंक|कार्ड|पेमेंट|भुगतान|रिफंड|रद्द/i.test(text) ||
    /^(?:price|details?|kitna|kitne|available|availability|amount|कीमत|कितना|डिटेल)(?:\s+(?:hai|please|batao|batayein|है|बताओ))?[?.!]*$/i.test(text) ||
    (/\b(?:again|fir|phir|dobara|dubara|resend)\b|दोबारा|दुबारा|फिर/i.test(text) && paymentItemTerms(text).length === 0);
}

function resendReferencedMessage(input) {
  const text = String(input || "").trim();
  if (intent.reject(text) || intent.replace(text) || intent.paymentProblem(text) || wantsNewOptions(text) || /\b(?:price|cost|details?|specs?|warranty|status|why|how|kitna|kaise|cancel|refund|issue|not working|expired|paid)\b|कीमत|कितना|कैसे|स्टेटस|रद्द/i.test(text)) return false;
  return /\b(?:send|resend|share|give|show|display|bhej\w*|dikha\w*|do|de|dijiye|chahiye)\b|भेज|दिखा|दीजिए|दो|चाहिए/i.test(text) &&
    (contextualRequest(text) || /\b(?:again|repeat|fir|phir|dobara|dubara)\b|दोबारा|दुबारा|फिर/i.test(text));
}

function isPaymentMessage(message) {
  const meta = message?.meta || {};
  return PAYMENT_RESULTS.includes(meta.kind) || PAYMENT_RESULTS.includes(meta.template) ||
    Boolean(meta.orderId && /(?:payment|razorpay|pay now|review and pay|पेमेंट|भुगतान)/i.test(String(message?.text || ""))) ||
    (message?.buttons || []).some((button) => /(?:rzp\.io|rzpy\.in|razorpay\.me)/i.test(String(button.url || "")));
}

function productIdsOf(message) {
  if (message.meta?.kind === "product_carousel") return ids(message.meta.productIds);
  if (message.meta?.kind === "product" && message.meta.model === "voice_chat" && Array.isArray(message.meta.productIds)) return ids(message.meta.productIds);
  if (message.meta?.kind === "product" && message.meta.imageId) return [String(message.meta.imageId)];
  return [];
}

function sameProductUrl(a, b) {
  try {
    const x = new URL(a), y = new URL(b);
    return x.protocol === "https:" && y.protocol === "https:" && x.origin === y.origin &&
      x.pathname === y.pathname && x.search === y.search && x.hash === y.hash;
  } catch { return false; }
}

function validProductResult(message, liveProducts) {
  const productIds = productIdsOf(message);
  if (!productIds.length) return null;
  const products = productIds.map((id) => liveProducts.get(id));
  if (products.some((product) => !product?.available || !product.productUrl || !product.imageUrl)) return null;
  const urls = (message.buttons || []).filter((button) => button.type === "url").map((button) => button.url);
  if (message.meta.model === "voice_chat" && message.meta.kind === "product") {
    const snapshot = message.meta.voiceProductSnapshot;
    if (!Array.isArray(snapshot) || snapshot.length !== products.length || products.some((p, i) => {
      const old = snapshot[i];
      return old.id !== p.id || old.name !== p.name || old.price !== p.price || !sameProductUrl(old.productUrl, p.productUrl);
    })) return null;
  } else if (message.meta.kind === "product_carousel") {
    // Existing carousel records predate snapshots; their recorded text contains
    // the exact product names and prices, and all cards must still be current.
    if (message.text !== products.map(({ name, price }) => `${name} · ${formatINR(price)}`).join("\n")) return null;
    if (products.some((product) => !urls.some((url) => sameProductUrl(url, product.productUrl)))) return null;
  } else {
    const product = products[0];
    if (message.text !== product.name && message.text !== `${product.name}\n\nView product: ${product.productUrl}`) return null;
    if (!urls.some((url) => sameProductUrl(url, product.productUrl)) && !message.text.includes(product.productUrl)) return null;
  }
  return { message, productIds, kind: "product", summary: products.map(({ name, price }) => `${name} · ${formatINR(price)}`).join("; ") };
}

// Do not delegate money, confirmations, OTPs or mutable checkout/booking state
// to the language model's generic history-reference mechanism.
function stableMessage(message) {
  const meta = message.meta || {};
  if (PRODUCT_RESULTS.includes(meta.kind) || PAYMENT_RESULTS.includes(meta.kind) || meta.orderId || meta.bookingId || meta.copyCode) return null;
  if (meta.kind && !["order_history_link", "offer"].includes(meta.kind)) return null;
  if (["checkout", "repair_booking", "payment_reference"].includes(meta.model)) return null;
  if (meta.kind === "offer") return null; // offers expire; handled against active catalog below
  if (message.sender === "system" && meta.kind !== "order_history_link") return null;
  if ((message.buttons || []).some((button) => button.type !== "url")) return null;
  const text = String(message.text || "").trim();
  if (!text || /\b(?:otp|verification code|password|pin|payment|pay now|razorpay|rzp\.io|checkout|order (?:id|status|confirmed)|booking (?:id|status|confirmed)|price|in stock|out of stock|discount|offer|expires?|today|tomorrow|currently|right now)\b|₹|\b(?:rs\.?|inr)\s*\d|पेमेंट|भुगतान|कीमत|ऑर्डर|ओटीपी|आज|कल/i.test(text)) return null;
  if (!["text", "interactive", "image", "document"].includes(message.type)) return null;
  const links = [...(message.buttons || []).map((button) => button.url).filter(Boolean), ...(text.match(/https?:\/\/[^\s<>]+/gi) || [])];
  const trustedOrigin = new URL(require("../config/env").productionUrl).origin;
  if (links.some(link => { try { return new URL(link).origin !== trustedOrigin; } catch { return true; } })) return null;
  if (links.some((url) => /rzp\.io|razorpay|checkout|payment/i.test(url))) return null;
  return { message, kind: "information", summary: [text, ...links].join(" ").slice(0, 500), productIds: [] };
}

function validOfferResult(message, activeOffers) {
  if (message.meta?.kind !== "offer") return null;
  const offer = activeOffers.get(String(message.meta.imageId));
  const expected = offer && `${offer.name}${offer.code ? ` · Code: ${offer.code}` : ""}`;
  if (!offer || message.text !== expected || message.mediaUrl !== offer.imageUrl) return null;
  return { message, kind: "offer", summary: expected, productIds: [], offerId: String(offer.id) };
}

function reusableCandidates(messages, liveProducts, activeOffers = new Map()) {
  return messages.map((message) => validProductResult(message, liveProducts) ||
    validOfferResult(message, activeOffers) || stableMessage(message)).filter(Boolean);
}

function wantsNewOptions(input) {
  return (intent.replace(input) && !intent.paymentRequest(input)) || /\b(?:another|different|new options?|more (?!about\b|details?\b)(?:[\w-]+ ){0,2}(?:options?|products?|models?|speakers?|fans?|coolers?)|other (?:options?|products?|models?)|(?:dusre|doosre|dusra|doosra|alag|naye|naya|aur) (?:options?|products?|models?|speakers?|fans?|coolers?|dikhao|dikhana))\b|\b(?:show|send|suggest) (?:me )?more\b|\baur (?:[\w-]+ ){0,2}(?:dikhao|dikhana)\b|दूसर[ेाी]|अलग|नए|नया|और (?:दिखा|प्रोडक्ट|ऑप्शन)/i.test(String(input || ""));
}

function productRequestKey(input) {
  if (wantsNewOptions(input) || intent.reject(input) || intent.orderSupport(input) || intent.repairRequest(input) || !intent.meaningfulTerms(input).length) return "";
  const normalized = String(input || "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .replace(/\b(?:show|send|display|list|suggest|me|please|again|dobara|dubara|phir|dikhao|dikhana|bhejo|mujhe|karo)\b|दिखाओ|भेजो|दुबारा|दोबारा|मुझे/gu, " ")
    .replace(/\s+/g, " ").trim();
  if (normalized.length < 3 || normalized.length > 200 || /^(?:products?|options?|same|this|that|ye|yeh|woh|similar|similar products|प्रोडक्ट|ऑप्शन)$/.test(normalized)) return "";
  return createHash("sha256").update(normalized).digest("hex");
}

function planQuotes({ selectedProducts, selectedOffers, candidates, requestedRefs, customerMessage, replyText }) {
  const requested = new Set(selectedProducts.map(({ id }) => String(id)));
  const requestedOffers = new Set(selectedOffers.map(({ id }) => String(id)));
  const explicitNew = wantsNewOptions(customerMessage) || intent.reject(customerMessage) || intent.orderSupport(customerMessage) || intent.repairRequest(customerMessage) || intent.paymentProblem(customerMessage);
  const chosen = [];
  const covered = new Set();
  const coveredOffers = new Set();
  if (!explicitNew) {
    // Prefer a single carousel covering the most requested products. Never
    // quote a carousel with even one no-longer-current card.
    const remaining = candidates.filter((candidate) => !candidate.productIds.length || candidate.productIds.every((id) => requested.has(id)));
    while (requested.size > covered.size && chosen.length < 5) {
      const ranked = remaining.map((candidate) => [candidate,
        candidate.productIds.filter((id) => requested.has(id) && !covered.has(id)).length]).sort((a, b) => b[1] - a[1]);
      const [candidate, count] = ranked[0] || [];
      if (!count) break;
      chosen.push(candidate);
      candidate.productIds.filter((id) => requested.has(id)).forEach((id) => covered.add(id));
      remaining.splice(remaining.indexOf(candidate), 1);
    }
    for (const candidate of candidates) {
      if (candidate.offerId && requestedOffers.has(candidate.offerId) && !coveredOffers.has(candidate.offerId)) {
        chosen.push(candidate); coveredOffers.add(candidate.offerId);
      }
    }
    // A model can point directly at the provided opaque history references,
    // e.g. "show the products you sent earlier" or "send that address again".
    for (const candidate of requestedRefs) {
      if (!candidate || !intent.repeatIntent(customerMessage) || !intent.matchesSubject(customerMessage, candidate.summary || candidate.message.text) || chosen.some((entry) => entry.message.waMessageId === candidate.message.waMessageId)) continue;
      if (candidate.productIds.length && (!requested.size || !candidate.productIds.every((id) => requested.has(id)))) continue;
      if (candidate.offerId && requestedOffers.size && !requestedOffers.has(candidate.offerId)) continue;
      if (candidate.kind === "information" && (requested.size || requestedOffers.size)) continue;
      if (chosen.length < 5) chosen.push(candidate);
    }
    if (!chosen.length && !requested.size && !requestedOffers.size && String(replyText).length >= 40) {
      const identical = candidates.find((candidate) => candidate.kind === "information" &&
        candidate.message.type === "text" && candidate.message.text.trim() === String(replyText).trim());
      if (identical) chosen.push(identical);
    }
  }
  return chosen;
}

function contextRejected(error) {
  const code = Number(error.payload?.error?.code);
  return error.status === 400 && ([100, 131008, 131009, 131026, 131051].includes(code) ||
    /context|message[_ ]id|quoted|reply.to/i.test(error.payload?.error?.error_data?.details || ""));
}

async function sendQuotedText({ account, conversation, target, text }) {
  const result = await cloud.sendTextMessage({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken,
    to: conversation.customerWaId, text, replyToMessageId: target.waMessageId });
  const waMessageId = result?.messages?.[0]?.id;
  if (!waMessageId) throw new Error("WhatsApp did not acknowledge the quoted reply");
  try {
    await recordMessage({ accountId: account._id, conversationId: conversation._id, customerWaId: conversation.customerWaId,
      direction: "outbound", sender: "ai", type: "text", text, waMessageId,
      meta: { kind: "quoted_reply", replyToMessageId: target.waMessageId } });
  } catch (error) { logger.warn("whatsapp.ai.quote_history_write_failed", { code: error.code }); }
  return result;
}

function paymentLinkRequested(input) {
  const text = String(input || "").trim();
  if (intent.reject(text) || intent.paymentProblem(text) || intent.replace(text) || /\b(?:new order|different order|cancel|refund|status|failed|not working|expired|paid|payment done|amount change|buy|purchase|kharid\w*|naya order)\b|नया ऑर्डर|खरीद|रद्द|भुगतान हो गया|₹\s*\d/i.test(text)) return false;
  return /\b(?:payment|pay|razorpay|upi)\s*(?:link|card)\b|\b(?:link|card)\s*(?:for|to)\s*(?:pay|payment)\b|\b(?:link|card)\s+(?:bhejo|do|de do|dijiye)\s+(?:payment|pay)\b|(?:पेमेंट|पेमैंट|भुगतान|यूपीआई)\s*(?:का\s*)?(?:लिंक|कार्ड)/i.test(text);
}

function sameCustomerNumber(number, waId) {
  const normalize = (value) => String(value || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^\d{10}$/.test(normalize(waId)) && normalize(number) === normalize(waId);
}

function paymentItemTerms(input) {
  const requestWords = new Set([
      "payment", "pay", "razorpay", "upi", "link", "card", "please", "pls", "send", "share", "show", "give", "me",
      "the", "a", "my", "for", "of", "to", "this", "that", "same", "previous", "old", "again", "order", "id",
      "can", "could", "would", "you", "i", "want", "need", "provide", "kindly", "resend", "once", "more",
      "mujhe", "mera", "mere", "do", "de", "dijiye", "bhejo", "bhej", "karo", "kar", "ka", "ki", "ke", "liye", "se", "dikhao", "dikhana",
      "dobara", "dubara", "fir", "phir", "firse", "phirse", "pehle", "wala", "wali", "waala", "hai", "chahiye", "chahie", "dena", "dijiye", "ko",
      "ye", "yeh", "yah", "ise", "isse", "iska", "iss", "wahi", "wohi", "woh", "wo", "us", "uska", "it",
      "पेमेंट", "पेमैंट", "भुगतान", "यूपीआई", "लिंक", "कार्ड", "मुझे", "दो", "दे", "भेजो", "भेज", "करो", "का", "की",
      "के", "लिए", "दुबारा", "दोबारा", "फिर", "से", "को", "पहले", "वाला", "ऑर्डर", "इस", "उस", "मेरा", "चाहिए", "दीजिए", "ये", "यह", "इसे", "वही", "दिखाओ",
  ]);
  return String(input || "").toLowerCase().normalize("NFKC")
    .replace(/\bpe[a-z0-9]{10}\b/gi, " ")
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .split(/\s+/).filter((word) => word && !requestWords.has(word));
}

async function previousPaymentReply({ account, conversation, customerMessage }) {
  if (!paymentLinkRequested(customerMessage)) return null;
  const history = await priorMessages(account, conversation, { "meta.kind": { $in: PAYMENT_RESULTS } }, 40);
  const explicitOrder = /\bPE[A-Z0-9]{10}\b/i.exec(String(customerMessage))?.[0]?.toUpperCase();
  const itemTerms = explicitOrder ? [] : paymentItemTerms(customerMessage);
  const preferredOrder = explicitOrder || (!itemTerms.length && conversation.checkout?.orderId);
  const candidates = history.filter((message) => PAYMENT_RESULTS.includes(message.meta?.kind) && message.meta.orderId &&
    (!preferredOrder || same(message.meta.orderId, preferredOrder)));
  if (!candidates.length) return explicitOrder ? { text: "Is Order ID ka pehle bheja hua payment link is chat mein nahi mila. Please order status check karein." } : null;
  const orders = await Order.find({ orderId: { $in: ids(candidates.map((message) => message.meta.orderId)) },
    paymentRequestMessageId: { $in: candidates.map((message) => message.waMessageId) } }).lean();
  const owned = orders.filter((order) => candidates.some((message) => same(message.meta.orderId, order.orderId) &&
    same(message.waMessageId, order.paymentRequestMessageId)) &&
    (order.source === "whatsapp" ? same(order.whatsappAccount, account._id) && same(order.whatsappConversation, conversation._id)
      : order.source === "website" && sameCustomerNumber(order.customer?.whatsappNumber, conversation.customerWaId)));
  const relevant = itemTerms.length ? owned.filter((order) => {
    const itemNames = (order.items || []).map((item) => `${item.productName || ""} ${item.variantSummary || ""}`.toLowerCase());
    return itemTerms.every((term) => itemNames.some((name) => name.includes(term)));
  }) : owned;
  if (itemTerms.length && owned.length && !relevant.length) return { text: "Is product ke liye purana payment request match nahi hua. Sahi Order ID bhejein." };
  const pending = relevant.filter((order) => order.paymentMethod === "online" && order.orderStatus === "awaiting_payment" && ["pending", "failed"].includes(order.paymentStatus));
  if (pending.length > 1 && !preferredOrder) return { text: "Aapke ek se zyada unpaid orders hain. Kis order ka payment link chahiye? Order ID bhejein." };
  const order = pending[0] || relevant[0];
  if (!order) return null;
  const target = candidates.find((message) => same(message.waMessageId, order.paymentRequestMessageId));
  return paymentReplyForOrder(order, target);
}

function isPendingPayment(order) {
  return order.paymentMethod === "online" && order.orderStatus === "awaiting_payment" && ["pending", "failed"].includes(order.paymentStatus);
}

async function paymentReplyForOrder(order, target) {
  const unavailable = (text) => ({ text });
  if (order.paymentStatus === "paid") return unavailable(`Order ${order.orderId} ka payment pehle hi complete ho chuka hai. Dobara payment karne ki zaroorat nahi hai.`);
  if (order.paymentStatus === "refunded") return unavailable(`Order ${order.orderId} ka payment refund ho chuka hai. Purana link dobara use na karein.`);
  if (!isPendingPayment(order)) return unavailable(`Order ${order.orderId} ka purana payment link ab payable nahi hai. Order status check karein; dobara payment na karein.`);
  if (!target || !same(target.waMessageId, order.paymentRequestMessageId)) {
    return unavailable(`Order ${order.orderId} ka yeh purana payment card current payment request se match nahi karta. Please current order status check karein.`);
  }
  if (!order.razorpayPaymentLinkId || !order.paymentLinkUrl || (order.paymentLinkExpiresAt && new Date(order.paymentLinkExpiresAt) <= new Date())) {
    return unavailable(`Order ${order.orderId} ka purana payment link ab valid nahi hai. Naya payment request ke liye shop team se contact karein.`);
  }
  try {
    // Read only: never create another payment link for a repeated request.
    const razorpay = require("./razorpayService");
    const link = await razorpay.getPaymentLink(order.razorpayPaymentLinkId);
    if (link.id === order.razorpayPaymentLinkId && link.reference_id === order.orderId &&
      link.currency === "INR" && Number(link.amount) === Math.round(order.total * 100) &&
      link.status === "paid" && Number(link.amount_paid) === Number(link.amount)) {
      return unavailable(`Order ${order.orderId} ka payment gateway par complete dikh raha hai. Dobara payment na karein; order status verify hone dein.`);
    }
    if (link.id !== order.razorpayPaymentLinkId || link.reference_id !== order.orderId ||
      link.short_url !== order.paymentLinkUrl || link.currency !== "INR" ||
      Number(link.amount) !== Math.round(order.total * 100) || link.status !== "created" ||
      Number(link.amount_paid || 0) !== 0 || (Number(link.expire_by) > 0 && Number(link.expire_by) * 1000 <= Date.now())) {
      return unavailable(`Order ${order.orderId} ka purana payment link ab payable nahi hai. Payment status verify karein; dobara payment na karein.`);
    }
    for (const gatewayOrderId of ids([order.razorpayOrderId, link.order_id])) {
      const attempts = await razorpay.getRazorpayOrderPayments(gatewayOrderId);
      if (!Array.isArray(attempts.items) || attempts.items.some((payment) => ["created", "authorized", "captured"].includes(payment.status))) {
        return unavailable("Payment ka status abhi processing ho sakta hai. Dobara payment karne se pehle status check karein.");
      }
    }
    const url = new URL(link.short_url);
    if (url.protocol !== "https:" || url.username || url.password || !["rzp.io", "rzpy.in", "razorpay.me"].includes(url.hostname)) {
      return unavailable("Purana payment link verify nahi ho paya. Please shop team se contact karein.");
    }
    // Recheck the local order after the gateway calls to reduce payment races.
    const stillPending = await Order.exists({ _id: order._id, paymentRequestMessageId: order.paymentRequestMessageId,
      razorpayPaymentLinkId: order.razorpayPaymentLinkId, paymentLinkUrl: order.paymentLinkUrl,
      orderStatus: "awaiting_payment", paymentStatus: { $in: ["pending", "failed"] } });
    if (!stillPending) return unavailable("Payment status badal gaya hai. Please order status check karein; dobara payment na karein.");
    return { target, text: `Order ${order.orderId} ka payment request yeh raha. Quoted message par tap karke payment card kholein. Payment verify hone par order confirm hoga.`,
      fallback: `Order ${order.orderId} ka existing payment link: ${url.href}\nPayment verify hone par order confirm hoga.` };
  } catch (error) {
    logger.warn("whatsapp.ai.payment_quote_verification_failed", { errorType: error.name });
    return unavailable("Purana payment link abhi verify nahi ho paya. Please thodi der baad payment status check karein.");
  }
}


function unanchoredLinkRequest(input) {
  return /\blink\b|लिंक/i.test(String(input || "")) && !paymentLinkRequested(input) &&
    resendReferencedMessage(input) && paymentItemTerms(input).length === 0;
}

async function quotedPaymentReply({ account, conversation, quotedContext, customerMessage }) {
  const message = quotedContext?.message;
  const waMessageId = message?.waMessageId || quotedContext?.requestedId;
  if (!validMessageId(waMessageId) || !contextualRequest(customerMessage) && !/\b(?:date|created|create|creation|kab|when|placed)\b|तारीख|कब|बनाया|क्रिएट/i.test(customerMessage)) return null;
  const recognized = isPaymentMessage(message);
  if (message && !recognized && productIdsOf(message).length) return null;
  const clauses = [{ paymentRequestMessageId: waMessageId }];
  if (recognized && message?.meta?.orderId) clauses.push({ orderId: message.meta.orderId });
  const orders = await Order.find({ $or: clauses }).lean();
  const owned = orders.find((order) =>
    (same(order.paymentRequestMessageId, waMessageId) || (recognized && same(order.orderId, message?.meta?.orderId))) &&
    (order.source === "whatsapp" ? same(order.whatsappAccount, account._id) && same(order.whatsappConversation, conversation._id)
      : order.source === "website" && sameCustomerNumber(order.customer?.whatsappNumber, conversation.customerWaId)));
  if (!owned && !recognized) return null;
  const target = message && validPriorMessage(message, account, conversation) ? message
    : owned && same(owned.paymentRequestMessageId, waMessageId) ? { waMessageId } : null;
  if (!owned) return { target, text: "Is selected payment message ka order verify nahi ho paya. Please sahi Order ID bhejein; abhi dobara payment na karein." };
  // Context wins over the current checkout or any unrelated older payment.
  const explicitOrder = /\bPE[A-Z0-9]{10}\b/i.exec(String(customerMessage))?.[0]?.toUpperCase();
  const resend = resendReferencedMessage(customerMessage);
  const itemTerms = explicitOrder || !resend ? [] : paymentItemTerms(customerMessage);
  if ((explicitOrder && !same(explicitOrder, owned.orderId)) || (itemTerms.length &&
    !itemTerms.every((term) => (owned.items || []).some((item) =>
      `${item.productName || ""} ${item.variantSummary || ""}`.toLowerCase().includes(term))))) {
    return { text: "Aapne ek payment card select kiya hai, lekin message mein doosre product/order ka zikr hai. Please sahi Order ID confirm karein." };
  }
  if (/\b(?:date|created|create|creation|kab|when|placed)\b|तारीख|कब|बनाया|क्रिएट/i.test(customerMessage)) {
    const fmt = value => value && Number.isFinite(+new Date(value)) ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "available nahi";
    const creation = /\b(?:created|create|creation)\b|बनाया|क्रिएट/i.test(customerMessage);
    return { target, text: `Order ${owned.orderId}: ${creation ? "Order creation: " + fmt(owned.createdAt) : owned.paidAt ? "Payment completed: " + fmt(owned.paidAt) : owned.paymentMethod === "cod" && owned.orderStatus !== "awaiting_payment" ? "Order confirmed (COD): " + fmt(owned.createdAt) : "Payment confirmation date available nahi hai"}. Payment: ${owned.paymentStatus}.` };
  }
  if (intent.reject(customerMessage) && !intent.paymentProblem(customerMessage)) return { text: "Theek hai, payment link dobara nahi bhejunga." };
  if (intent.paymentProblem(customerMessage) || intent.orderSupport(customerMessage)) {
    const action = /refund|रिफंड/i.test(customerMessage) ? "Refund" : /cancel|रद्द/i.test(customerMessage) ? "Cancellation" : "Payment/order support";
    return { target, text: `Order ${owned.orderId}: payment ${owned.paymentStatus}, order ${owned.orderStatus}. ${action} ke liye shop team se contact karein: ${require("../config/env").productionUrl.replace(/\/$/, "")}/contact. Koi cancellation ya refund abhi initiate nahi hua hai.` };
  }
  const result = await paymentReplyForOrder(owned, target);
  // A question about payment status/amount is not permission to prompt payment.
  if (!resend && result.fallback) return { target, text: `Order ${owned.orderId} ka total ${formatINR(owned.total)} hai. Payment abhi complete nahi hua hai. Aap isi order ka status check kar sakte hain.` };
  return { ...result, target: result.target || target };
}

module.exports = { priorMessages, reusableCandidates, productIdsOf, planQuotes, wantsNewOptions, contextRejected,
  sendQuotedText, previousPaymentReply, paymentLinkRequested, validPriorMessage, sameProductUrl, productRequestKey,
  resolveInboundQuote, contextualRequest, resendReferencedMessage, unanchoredLinkRequest, quotedPaymentReply, isPaymentMessage, noMeaningfulText, unclearQuotedRequest };
