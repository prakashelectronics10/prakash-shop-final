const env = require("../config/env");
const Order = require("../models/Order");
const WhatsAppAccount = require("../models/WhatsAppAccount");
const { logger } = require("../utils/logger");
const cloud = require("./whatsappCloudApiService");
const accounts = require("./whatsappAccountService");
const transactional = require("./whatsappTransactionalService");
const { orderDetailsComponents, isRazorpayShortLink } = require("./whatsappPaymentRequestService");
const { reconcileOrderPayment, RETRYABLE_PAYMENT_STATES } = require("./orderGatewayPaymentService");
const razorpay = require("./razorpayService");

const AWAITING = { id: "1194916849722522", name: "awaiting_payments" };
const CONFIRMED = { id: "1164060856171166", name: "order_confirmed_with_details" };
const PAID_ORDER_STATES = ["confirmed", "shipped", "out_for_delivery", "delivered"];
const POLL_MS = 5000;
const RETRY_MS = 5 * 60 * 1000;
const TEMPLATE_CACHE_MS = 60000;
const templateCache = new Map();
let timer;
let running = false;

function singleLine(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function invoiceItems(items) {
  const lines = items.map((item) => `${singleLine([item.productName, item.variantSummary].filter(Boolean).join(" - ")).slice(0, 120)} × ${item.quantity}`);
  const visible = [];
  for (const line of lines) {
    if ([...visible, line].join(", ").length > 420) break;
    visible.push(line);
  }
  return visible.concat(visible.length < lines.length ? [`${lines.length - visible.length} aur products`] : []).join(", ");
}

function confirmationComponents(order) {
  const total = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(order.total);
  return [
    { type: "body", parameters: [singleLine(order.customer.name), order.orderId, invoiceItems(order.items), total]
      .map((text) => ({ type: "text", text })) },
    { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: order.orderId }] },
  ];
}

async function getWebsiteTemplate(account, expected) {
  const key = `${account.phoneNumberId}:${expected.id}`;
  let entry = templateCache.get(key);
  if (!entry || entry.expires <= Date.now()) {
    const template = await cloud.graphRequest({ businessAccountId: expected.id, path: "", method: "GET",
      accessToken: account.accessToken, query: { fields: "name,status,language,components" } });
    entry = { template, expires: Date.now() + TEMPLATE_CACHE_MS };
    templateCache.set(key, entry);
  }
  const { template } = entry;
  if (template.name !== expected.name || !["APPROVED", "ACTIVE"].includes(template.status)) {
    return null;
  }
  const body = template.components?.find((component) => component.type === "BODY")?.text || "";
  const header = template.components?.find((component) => component.type === "HEADER");
  const button = template.components?.find((component) => component.type === "BUTTONS")?.buttons?.[0];
  const variables = [...new Set(Array.from(body.matchAll(/\{\{([^}]+)\}\}/g), (match) => match[1]))].sort().join(",");
  const valid = expected === AWAITING
    ? variables === "1" && (!header || header.format === "IMAGE") && button?.type === "ORDER_DETAILS"
    : variables === "1,2,3,4" && (!header || header.format === "TEXT") && button?.type === "URL"
      && /^https:\/\/(?:www\.)?(?:prakashelectronics\.in|prakashshop\.in)\/orders\?id=\{\{1\}\}$/.test(button.url);
  if (!valid || !template.language) throw new Error(`Unexpected components for ${expected.name}`);
  return { ...template, body, header, button };
}

async function deliverNextWebsiteCheckoutMessage(now = new Date()) {
  const lease = new Date(now.getTime() + 120000);
  const pending = { paymentStatus: { $in: RETRYABLE_PAYMENT_STATES }, orderStatus: "awaiting_payment" };
  const websitePaid = { source: "website", paymentStatus: "paid", orderStatus: { $in: PAID_ORDER_STATES },
    websiteWhatsAppConfirmationSentAt: null };
  const websitePending = { ...pending, source: "website", whatsappPaymentFailedNotifiedAt: null, $or: [
    { websitePaymentRecoveryRequestedAt: { $type: "date" } },
    { websiteCheckoutExpiresAt: { $lte: now } },
    { razorpayPaymentLinkId: { $gt: "" }, whatsappOrderGreetingOptIn: true },
  ] };
  const voicePending = { ...pending, source: "whatsapp", whatsappVoiceCall: { $gt: "" }, whatsappVoiceMessaging: true,
    paymentRequestFormat: "order_details", paymentRequestMessageId: "" };
  let order = await Order.findOneAndUpdate({
    websiteWhatsAppNextAttemptAt: { $lte: now },
    $and: [
      { $or: [{ websiteWhatsAppClaimUntil: null }, { websiteWhatsAppClaimUntil: { $lte: now } }] },
      { $or: [websitePaid, websitePending, voicePending] },
    ],
  }, { $set: { websiteWhatsAppClaimUntil: lease } }, { new: true, sort: { websiteWhatsAppNextAttemptAt: 1 }, timestamps: false });
  if (!order) return false;

  const paid = order.paymentStatus === "paid";
  const voiceOrder = order.source === "whatsapp";
  const state = voiceOrder ? voicePending : paid ? websitePaid : websitePending;
  const claimed = { _id: order._id, websiteWhatsAppClaimUntil: lease };
  const stillEligible = { ...claimed, ...state };
  const templateInfo = paid ? CONFIRMED : AWAITING;

  try {
    if (!paid && new Date(order.paymentLinkExpiresAt) <= now) {
      await Order.updateOne(stillEligible, { $unset: { websiteWhatsAppNextAttemptAt: 1 } }, { timestamps: false });
      return true;
    }
    if (order.source === "website" && !paid && !order.razorpayPaymentLinkId) {
      const direct = await reconcileOrderPayment(order);
      if (!RETRYABLE_PAYMENT_STATES.includes(direct.order.paymentStatus)) return true;
      if (direct.processing) {
        await Order.updateOne(stillEligible, { $set: { websiteWhatsAppNextAttemptAt: new Date(Date.now() + 30_000) } }, { timestamps: false });
        return true;
      }
      const { findOrCreateOrderPaymentLink } = require("./whatsappCheckoutService");
      const link = await findOrCreateOrderPaymentLink(order, {
        channel: "website", callbackUrl: new URL("/checkout?payment=resume", env.productionUrl).href,
      });
      if (!/^plink_[A-Za-z0-9]+$/.test(link.id) || !isRazorpayShortLink(link.short_url)) throw new Error("Invalid Razorpay recovery link");
      const linkedOrder = await Order.findOneAndUpdate({ ...stillEligible, razorpayPaymentLinkId: { $in: ["", null] } }, { $set: {
        razorpayPaymentLinkId: link.id, paymentLinkUrl: link.short_url,
        websitePaymentRecoveryRequestedAt: order.websitePaymentRecoveryRequestedAt || now,
        paymentLinkExpiresAt: Number(link.expire_by) > 0 ? new Date(Number(link.expire_by) * 1000) : undefined,
      } }, { new: true, timestamps: false });
      if (!linkedOrder) {
        if (await Order.exists({ _id: claimed._id, paymentStatus: "paid", razorpayPaymentLinkId: { $in: ["", null] } })) {
          await razorpay.cancelPaymentLink(link.id).catch(() => logger.warn("order.recovery_link_cancellation_failed", { orderId: link.reference_id }));
        }
        return true;
      }
      order = linkedOrder;
    }
    const account = voiceOrder
      ? await WhatsAppAccount.findOne({ _id: order.whatsappAccount, isActive: true })
      : await accounts.getActiveWhatsAppAccount();
    const template = account && await getWebsiteTemplate(account, templateInfo);
    if (!template) throw new Error(`${templateInfo.name} is not approved or WhatsApp is unavailable`);
    let components;
    let buttons = [];
    if (paid) {
      components = confirmationComponents(order);
      buttons = [{ type: "url", label: template.button.text, url: template.button.url.replace("{{1}}", encodeURIComponent(order.orderId)) }];
    } else {
      const { keyId, keySecret, webhookSecret } = env.razorpay;
      if (voiceOrder && (!keyId || !keySecret || !webhookSecret || (env.nodeEnv === "production" && !keyId.startsWith("rzp_live_")))) {
        throw new Error("Voice checkout requires Razorpay credentials and the payment webhook on the web service");
      }
      const { resumeHostedPayment } = require("./whatsappCheckoutService");
      const status = await resumeHostedPayment(order);
      if (status.expired) {
        await Order.updateOne(stillEligible, { $unset: { websiteWhatsAppNextAttemptAt: 1 } }, { timestamps: false });
        return true;
      }
      if (!RETRYABLE_PAYMENT_STATES.includes(status.order.paymentStatus)) return true;
      if (!status.paymentUrl) {
        await Order.updateOne(stillEligible, { $set: { websiteWhatsAppNextAttemptAt: new Date(Date.now() + 30000) } }, { timestamps: false });
        return true;
      }
      if (!env.metaCatalog.catalogId || order.items.some((item) => !item.retailerId)) {
        throw new Error("Order items need a connected Meta catalog and retailer IDs");
      }
      if (status.paymentUrl !== order.paymentLinkUrl) throw new Error("Razorpay returned a different checkout link");
      components = orderDetailsComponents(order, { imageHeader: Boolean(template.header), bodyParameter: "1" });
    }
    if (!accounts.toWhatsAppE164(order.customer.whatsappNumber)) throw new Error("Order has no WhatsApp number");
    const { conversation, customerWaId } = await transactional.prepareConversation(account, order.customer.whatsappNumber, order.customer.name);
    if (paid) await transactional.greetBeforeOrderUpdate({ account, conversation, customerWaId, order });
    if (!await Order.exists(stillEligible)) return true;
    const sent = await cloud.sendTemplateMessage({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken,
      to: customerWaId, templateName: template.name, languageCode: template.language, components });
    const waMessageId = sent?.messages?.[0]?.id;
    if (!waMessageId) throw new Error("Meta did not accept the order template");
    // A concurrently captured payment can replace the due date while the reminder is in flight.
    const websiteSentField = paid ? "websiteWhatsAppConfirmationSentAt" : "whatsappPaymentFailedNotifiedAt";
    const sentField = voiceOrder ? "paymentRequestMessageId" : websiteSentField;
    const sentValue = voiceOrder ? waMessageId : new Date();
    await Order.updateOne(claimed, { $set: { [sentField]: sentValue, ...(!paid && { paymentRequestMessageId: waMessageId }) } }, { timestamps: false });
    await Order.updateOne({ ...claimed, ...state, [sentField]: sentValue },
      { $unset: { websiteWhatsAppNextAttemptAt: 1 } }, { timestamps: false });
    try {
      const text = template.body.replace(/\{\{(\d+)\}\}/g, (_, key) => components.find((part) => part.type === "body")?.parameters[Number(key) - 1]?.text || "");
      await transactional.recordOutbound({ account, conversation, customerWaId, type: paid ? "text" : "interactive",
        text, buttons, waMessageId, meta: { kind: template.name, orderId: order.orderId } });
    } catch (error) {
      logger.warn("website_checkout.whatsapp_history_failed", { orderId: order.orderId, message: error.message });
    }
  } catch (error) {
    await Order.updateOne(stillEligible, { $set: { websiteWhatsAppNextAttemptAt: new Date(Date.now() + RETRY_MS) } }, { timestamps: false });
    logger.warn("website_checkout.whatsapp_retry", { template: templateInfo.name, orderId: order.orderId,
      message: error.message, metaCode: error.payload?.error?.code });
  } finally {
    await Order.updateOne(claimed, { $unset: { websiteWhatsAppClaimUntil: 1 } }, { timestamps: false });
  }
  return true;
}

function wakeWebsiteCheckoutWhatsApp() {
  if (!timer || running) return;
  running = true;
  void (async () => {
    try {
      for (let count = 0; count < 8 && await deliverNextWebsiteCheckoutMessage(); count += 1) { /* Drain due orders. */ }
    } catch (error) {
      logger.error("website_checkout.whatsapp_worker_failed", { message: error.message });
    } finally {
      running = false;
    }
  })();
}

function startWebsiteCheckoutWhatsAppWorker() {
  if (timer || !env.whatsapp.enabled) return;
  timer = setInterval(wakeWebsiteCheckoutWhatsApp, POLL_MS);
  timer.unref();
  wakeWebsiteCheckoutWhatsApp();
}

module.exports = { confirmationComponents, deliverNextWebsiteCheckoutMessage, startWebsiteCheckoutWhatsAppWorker, wakeWebsiteCheckoutWhatsApp };
