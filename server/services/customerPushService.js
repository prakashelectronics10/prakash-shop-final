const Event = require("../models/CustomerPushEvent");
const Installation = require("../models/CustomerPushInstallation");
const Account = require("../models/CustomerAppAccount");
const Session = require("../models/CustomerAppSession");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const firebase = require("./mobilePushService");
const { ensureInstallationIndexes } = require("./customerPushInstallationService");
const { logger } = require("../utils/logger");

const PUBLIC_TOPIC = "prakash_announcements";
const WIRING_CATEGORY = "Wiring Accessories";
const PUBLIC_TYPES = new Set(["category", "service", "banner"]);
const MAX_ATTEMPTS = 5;
const DAY = 24 * 60 * 60 * 1000;
let polling;
let pollingActive = false;

function canSend() {
  return firebase.isCustomerFirebaseConfigured();
}

function urlOf(value, { relative = false } = {}) {
  if (typeof value !== "string") return "";
  const input = value.trim();
  if (relative && /^\/(?![\\/])[^\s\\]*$/.test(input)) return input;
  try {
    const url = new URL(input);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* An empty or invalid URL does not need a notification attachment. */ }
  return "";
}

async function enqueue(id, { account, title, body, image, data }) {
  if (!canSend()) return;
  await Event.updateOne({ _id: id }, { $setOnInsert: {
    account, title, body, image: urlOf(image), data,
    nextAttemptAt: new Date(), expireAt: new Date(Date.now() + 180 * DAY),
  } }, { upsert: true }).catch((error) => {
    // Concurrent publishes of the same entity share a single job.
    if (error.code !== 11000) throw error;
  });
}

async function tryQueue(task) {
  if (!canSend()) return;
  try {
    await task();
  } catch (error) {
    logger.error("customer_push.queue_failed", { code: error.code || error.name });
  }
}

async function isNewShopCategory(value, existing) {
  const category = String(value || "").trim();
  if (!category || !canSend() || (existing?.isActive &&
      String(existing.category).trim().toLowerCase() === category.toLowerCase())) return false;
  const escaped = category.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&");
  try {
    const shopProduct = await ShopProduct.exists({ isActive: true, category: new RegExp(`^${escaped}$`, "i") });
    if (shopProduct) return false;
    if (category.toLowerCase() === WIRING_CATEGORY.toLowerCase()) return !await ProjectPart.exists({ isActive: true });
    return true;
  } catch (error) {
    logger.error("customer_push.category_check_failed", { code: error.code || error.name });
    return false;
  }
}

async function announceCategory(product) {
  const category = String(product.category || "").trim();
  if (!category || product.isActive === false) return;
  await tryQueue(() => enqueue(`category:${category.toLowerCase()}`, {
    title: `New in the shop: ${category}`,
    body: `You can now shop ${category} products in the Prakash Electronics app. Tap to explore the new category.`,
    image: product.imageUrl,
    data: { type: "category", category },
  }));
}

async function announceService(service) {
  if (!service._id || !service.slug || service.isActive === false) return;
  await tryQueue(() => enqueue(`service:${service._id}`, {
    title: `New service: ${service.title}`,
    body: `${service.title} is now available at Prakash Electronics. See what is included and book from the app.`,
    image: service.imageUrl,
    data: { type: "service", serviceSlug: service.slug },
  }));
}

async function announceBanner(banner) {
  if (!banner._id || banner.isActive === false) return;
  await tryQueue(() => enqueue(`banner:${banner._id}`, {
    title: banner.title || "New at Prakash Electronics",
    body: banner.notificationMessage || "A new banner is live in the Prakash Electronics app. Tap to see what’s new.",
    image: banner.notificationIncludeImage === false ? "" : banner.imageUrl,
    data: { type: "banner", bannerId: String(banner._id), link: urlOf(banner.link, { relative: true }) },
  }));
}

async function accountForVerifiedNumber(value) {
  const phone = String(value || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  if (!/^[6-9]\d{9}$/.test(phone)) return undefined;
  const account = await Account.findOne({ whatsappNumber: phone }).select("_id").lean();
  return account?._id;
}

const orderUpdates = {
  confirmed: ["Order confirmed", "We’ve confirmed your Prakash Electronics order and will let you know when it ships."],
  shipped: ["Order shipped", "Your Prakash Electronics order is on its way. Tap to check the latest status."],
  out_for_delivery: ["Out for delivery", "Your Prakash Electronics order is out for delivery."],
  delivered: ["Order delivered", "Your Prakash Electronics order has been delivered. Thank you for shopping with us."],
};

async function notifyOrder(order, status) {
  const content = orderUpdates[status];
  if (!content || !order?.orderId) return;
  await tryQueue(async () => {
    const account = order.customerAppAccount || (order.source === "whatsapp" &&
      await accountForVerifiedNumber(order.customer?.whatsappNumber));
    if (!account) return;
    await enqueue(`order:${order.orderId}:${status}`, {
      account, title: content[0], body: content[1],
      data: { type: "order", orderId: order.orderId, status },
    });
  });
}

async function notifyRepair(booking, status) {
  if (!booking?._id) return;
  const repaired = status === "repaired";
  await tryQueue(async () => {
    const account = booking.customerAppAccount || (booking.customerPushVerifiedWhatsApp &&
      await accountForVerifiedNumber(booking.whatsappNumber));
    if (!account) return;
    await enqueue(`repair:${booking._id}:${status}`, {
      account, title: repaired ? "Repair completed" : "Repair request received",
      body: repaired
        ? "Your item has been marked repaired. Contact Prakash Electronics for the next step."
        : "We’ve received your repair request. Prakash Electronics will contact you about the next step.",
      data: { type: "repair", bookingId: String(booking._id), status },
    });
  });
}

function buildMessage(event, installation) {
  const data = Object.fromEntries(Object.entries({
    ...event.data, eventId: String(event._id), title: event.title, body: event.body, image: event.image,
    ...(installation && { installationId: installation._id, bindingId: installation.bindingId }),
  }).filter(([, value]) => typeof value === "string" && value));
  const android = { ttl: "172800s", priority: "HIGH" };
  if (installation) return { token: installation.token, data, android };
  if (event.account || !PUBLIC_TYPES.has(event.data.type)) {
    throw new Error("Private customer updates require a device binding");
  }

  const image = event.image ? { image: event.image } : {};
  return {
    topic: PUBLIC_TOPIC,
    notification: { title: event.title, body: event.body, ...image },
    data,
    android: { ...android, notification: { channel_id: "customer_updates", tag: String(event._id), ...image } },
  };
}

async function sendPrivate(event, installation) {
  const { _id, account, session, token, bindingId } = installation;
  if (!bindingId || !session || !await Session.exists({ _id: session, account }) ||
      !await Installation.exists({ _id, account, session, token, bindingId })) return;
  try {
    await firebase.sendCustomerFirebaseMessage(buildMessage(event, installation));
  } catch (error) {
    if (error.payload?.error?.details?.some((item) => item.errorCode === "UNREGISTERED")) {
      await Installation.deleteOne({ _id, token, bindingId });
    } else {
      throw error;
    }
  }
  await Event.updateOne({ _id: event._id, lockUntil: event.lockUntil }, { $addToSet: { deliveredBindings: bindingId } });
}

async function deliver(event) {
  if (!event.account) return firebase.sendCustomerFirebaseMessage(buildMessage(event));
  const installations = await Installation.find({
    account: event.account, bindingId: { $exists: true, $nin: event.deliveredBindings },
  }).lean();
  const result = await Promise.allSettled(installations.map((item) => sendPrivate(event, item)));
  const failure = result.find((item) => item.status === "rejected");
  if (failure) throw failure.reason;
}

async function drainCustomerPush() {
  if (!canSend() || pollingActive) return;
  pollingActive = true;
  try {
    const now = new Date();
    const event = await Event.findOneAndUpdate({ nextAttemptAt: { $lte: now }, $or: [
      { lockUntil: { $exists: false } }, { lockUntil: { $lt: now } },
    ] }, { $set: { lockUntil: new Date(Date.now() + 120000) }, $inc: { attempts: 1 } }, {
      sort: { nextAttemptAt: 1 }, new: true,
    }).lean();
    if (!event) return;
    const claim = { _id: event._id, lockUntil: event.lockUntil };
    try {
      await deliver(event);
      await Event.updateOne(claim, { $set: { finishedAt: new Date() }, $unset: { nextAttemptAt: "", lockUntil: "" } });
    } catch (error) {
      logger.warn("customer_push.send_failed", { type: event.data.type, attempts: event.attempts, code: error.code || error.name });
      await Event.updateOne(claim, event.attempts < MAX_ATTEMPTS
        ? { $set: { nextAttemptAt: new Date(Date.now() + 30000 * 2 ** (event.attempts - 1)) }, $unset: { lockUntil: "" } }
        : { $set: { finishedAt: new Date() }, $unset: { nextAttemptAt: "", lockUntil: "" } });
    }
  } finally {
    pollingActive = false;
  }
}

async function startCustomerPushWorker() {
  if (polling || !canSend()) return;
  await Promise.all([Event.createIndexes(), ensureInstallationIndexes()]);
  if (polling) return;
  const tick = () => drainCustomerPush().catch((error) => logger.error("customer_push.worker_failed", { code: error.code || error.name }));
  polling = setInterval(tick, 3000);
  polling.unref();
  void tick();
}

module.exports = {
  WIRING_CATEGORY, announceBanner, announceCategory, announceService,
  buildMessage, drainCustomerPush, isNewShopCategory, notifyOrder, notifyRepair, startCustomerPushWorker,
};
