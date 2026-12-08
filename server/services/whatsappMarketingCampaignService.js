const { createHash, randomUUID } = require("node:crypto");
const Campaign = require("../models/WhatsAppMarketingCampaign");
const Account = require("../models/WhatsAppAccount");
const Offer = require("../models/Offer");
const AppError = require("../utils/AppError");
const { logger } = require("../utils/logger");
const { STOREFRONT_ORIGIN } = require("./promotionService");
const { recordMessage } = require("./whatsappConversationService");
const { getMarketingEligibility, registerMarketingContacts } = require("./whatsappMarketingAudienceService");
const { buildMarketingComponents, loadMarketingTemplate, sendMarketingTemplate } = require("./whatsappMarketingDeliveryService");
const { refreshMarketingReceipts } = require("./whatsappMarketingReceiptService");

const INDIA_MARKETING_RATE = 0.8631;
const CLAIM_EXPIRY_MS = 2 * 60 * 1000;
const DELIVERY_GRACE_MS = 90_000;
const META_MARKETING_LIMIT = 131049;
const MARKETING_LIMIT_WAIT_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 12;
const marketingPricing = { indiaRate: INDIA_MARKETING_RATE, currency: "INR", effectiveDate: "2026-10-01" };
const line = (value) => String(value || "").replace(/\s+/g, " ").trim();

function publishedOfferFilter(now = new Date()) {
  return {
    isActive: { $ne: false },
    $and: [{ $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ endsAt: null }, { endsAt: { $gt: now } }] }],
  };
}

function serializeCampaign(campaign, { includeFailures = false, now = Date.now() } = {}) {
  const counts = { queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, unconfirmed: 0 };
  const issues = [];
  let delivered = 0;
  let deliveryFailures = 0;
  let limited = 0;
  let waitingForReceipt = false;
  for (const recipient of campaign.recipients) {
    counts[recipient.status] += 1;
    if (recipient.deliveryStatus === "delivered" || recipient.deliveryStatus === "read") delivered += 1;
    else if (recipient.deliveryStatus === "failed") deliveryFailures += 1;
    else if (recipient.status === "sent" && now - +(recipient.acceptedAt || campaign.updatedAt) < DELIVERY_GRACE_MS) {
      waitingForReceipt = true;
    }
    if (recipient.errorCode === META_MARKETING_LIMIT || recipient.reason === "marketing_limit") limited += 1;
    const state = recipient.deliveryStatus === "failed" ? "failed" : recipient.status;
    if (includeFailures && issues.length < 100 && ["failed", "skipped", "unconfirmed"].includes(state)) {
      const limitedAt = recipient.deliveryAt || recipient.acceptedAt || campaign.updatedAt;
      const retryAfter = recipient.retryAfter || (recipient.errorCode === META_MARKETING_LIMIT && limitedAt
        ? new Date(+limitedAt + MARKETING_LIMIT_WAIT_MS) : undefined);
      issues.push({ number: recipient.number, status: state, errorCode: recipient.errorCode, reason: recipient.reason, retryAfter });
    }
  }
  const { queued, sending, sent, skipped, unconfirmed } = counts;
  const failed = counts.failed + deliveryFailures;
  const status = sending ? "sending" : queued ? (sent || failed || unconfirmed ? "sending" : "queued") :
    waitingForReceipt ? "awaiting_delivery" : failed || skipped || unconfirmed ? "completed_with_errors" : "completed";
  const total = campaign.recipients.length;
  return {
    id: campaign._id, title: campaign.title, createdAt: campaign.createdAt,
    status, total, sent, delivered, awaitingDelivery: sent - delivered - deliveryFailures, failed, skipped, unconfirmed, limited,
    estimatedCost: Math.round((total - skipped) * campaign.unitRate * 100) / 100,
    ...(includeFailures && { recipients: issues }),
  };
}

async function getMarketingLimits(account, numbers) {
  if (numbers && !numbers.length) return new Map();
  const now = Date.now();
  const selected = numbers && new Set(numbers);
  const campaigns = await Campaign.find({
    account: account._id,
    updatedAt: { $gte: new Date(now - MARKETING_LIMIT_WAIT_MS) },
    recipients: { $elemMatch: {
      ...(numbers && { number: { $in: numbers } }),
      $or: [{ status: "sent", deliveryRank: null }, { errorCode: META_MARKETING_LIMIT }],
    } },
  }).select("account updatedAt recipients").lean();
  for (const campaign of campaigns) {
    campaign.recipients = campaign.recipients.filter(({ status, number, errorCode, deliveryRank }) =>
      (!selected || selected.has(number)) && (errorCode === META_MARKETING_LIMIT || (status === "sent" && !deliveryRank)));
  }
  await refreshMarketingReceipts(campaigns, account.phoneNumberId);
  const limited = new Map();
  for (const campaign of campaigns) {
    for (const recipient of campaign.recipients) {
      if (recipient.errorCode !== META_MARKETING_LIMIT) continue;
      const time = recipient.deliveryAt || recipient.acceptedAt || campaign.updatedAt;
      const until = +time + MARKETING_LIMIT_WAIT_MS;
      if (until > now && until > +(limited.get(recipient.number) || 0)) limited.set(recipient.number, new Date(until));
    }
  }
  return limited;
}

function publicImageUrl(value) {
  let url;
  try {
    url = new URL(value || "/logo512.png", STOREFRONT_ORIGIN);
  } catch {
    throw new AppError("Enter a valid HTTPS campaign image URL.", 400);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new AppError("Use a public HTTPS campaign image URL.", 400);
  }
  return url.href;
}

async function queueCampaign({ account, adminId, input }) {
  const id = createHash("sha256").update(`${account._id}:${input.requestId}`).digest("hex");
  const existing = await Campaign.findById(id).lean();
  if (existing) {
    await refreshMarketingReceipts([existing], account.phoneNumberId);
    return serializeCampaign(existing);
  }

  const offerId = input.offerId || input.offerUrlSuffix;
  const offer = offerId && await Offer.findOne({ ...publishedOfferFilter(), _id: offerId })
    .select("title description imageUrl code endsAt").lean();
  if (!offer) throw new AppError("Select a published offer for the View Offer button.", 400);
  const title = line(input.offerId ? offer.title : input.title);
  const code = line(input.offerId ? offer.code : input.code);
  const details = line(input.offerId ? offer.description : input.description);
  if (!title || title.length > 120 || (!details && !input.offerId) || code.length > 20 || /\s/.test(code)) {
    throw new AppError("Check the campaign title, description and coupon code. The code can use up to 20 characters without spaces.", 400);
  }
  const expires = input.offerId && offer.endsAt
    ? ` Valid through ${new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(offer.endsAt)}.`
    : "";
  const description = `${(details || "See the offer page for details.").slice(0, 600 - expires.length)}${expires}`;
  const imageUrl = publicImageUrl(input.offerId ? offer.imageUrl : input.imageUrl || offer.imageUrl);

  const main = await loadMarketingTemplate(account, { refresh: true });
  const withoutCode = main?.copyCode === true && !code;
  const template = withoutCode ? await loadMarketingTemplate(account, { withoutCode: true }) : main;
  if (!template?.canSend) {
    const reason = withoutCode && (!template || template.status === "NOT_CONFIGURED")
      ? "This template has a Copy Code button. Add an offer code or configure an approved template without that button."
      : `The WhatsApp marketing template is not available to send${template?.status ? ` (${template.status})` : ""}.`;
    throw new AppError(reason, 409);
  }
  if (code && !template.copyCode) throw new AppError("The selected template has no Copy Code button.", 409);
  buildMarketingComponents({ template, title, description, imageUrl, offerUrlSuffix: String(offer._id), code });

  const numbers = [...new Set(input.numbers)];
  const selected = new Set(numbers);
  const newContacts = input.newContacts.filter(({ number }) => selected.has(number));
  if (newContacts.length) await registerMarketingContacts(account, newContacts, adminId);
  const eligible = await getMarketingEligibility(account, numbers);
  if (!eligible.size) throw new AppError("Select at least one contact with marketing permission.", 400);
  const limits = await getMarketingLimits(account, [...eligible]);
  if ([...eligible].every((number) => limits.has(number))) {
    throw new AppError("Meta recently limited delivery to the selected contacts. Wait at least 24 hours from the last refusal before trying them again.", 409);
  }

  try {
    const campaign = await Campaign.create({
      _id: id, account: account._id, createdBy: adminId, offer: offer._id,
      title, description, imageUrl, code, templateId: template.id, withoutCode,
      unitRate: INDIA_MARKETING_RATE,
      recipients: numbers.map((number) => {
        if (!eligible.has(number)) return { number, status: "skipped" };
        const retryAfter = limits.get(number);
        return retryAfter ? { number, status: "skipped", reason: "marketing_limit", retryAfter } : { number, status: "queued" };
      }),
    });
    return serializeCampaign(campaign);
  } catch (error) {
    if (error.code !== 11000) throw error;
    const prior = await Campaign.findById(id).lean();
    if (!prior) throw error;
    return serializeCampaign(prior);
  }
}

async function deliverNextCampaignRecipient() {
  const claim = randomUUID();
  const now = new Date();
  const campaign = await Campaign.findOneAndUpdate(
    { recipients: { $elemMatch: { status: "queued", $or: [{ notBefore: null }, { notBefore: { $lte: now } }] } } },
    { $set: { "recipients.$.status": "sending", "recipients.$.claim": claim, "recipients.$.claimedAt": now },
      $inc: { "recipients.$.attempts": 1 } },
    { sort: { createdAt: 1 }, new: true, projection: { account: 1, offer: 1, title: 1, description: 1, imageUrl: 1,
      code: 1, withoutCode: 1, templateId: 1, recipients: { $elemMatch: { claim } } } },
  ).lean();
  if (!campaign) return false;
  const { number, attempts = 1 } = campaign.recipients[0];
  const finish = (status, fields = {}) => Campaign.updateOne(
    { _id: campaign._id, recipients: { $elemMatch: { claim, status: "sending" } } },
    { $set: { "recipients.$.status": status,
      ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [`recipients.$.${key}`, value])) },
    $unset: { "recipients.$.claim": 1, "recipients.$.claimedAt": 1, ...(status !== "queued" && { "recipients.$.notBefore": 1 }) } },
  );

  let account;
  let sent;
  let attempted = false;
  try {
    account = await Account.findOne({ _id: campaign.account, isActive: true }).lean();
    if (!account || !await Offer.exists({ ...publishedOfferFilter(), _id: campaign.offer }) ||
      !(await getMarketingEligibility(account, [number])).has(number)) {
      await finish("skipped");
      return true;
    }

    const retryAfter = (await getMarketingLimits(account, [number])).get(number);
    if (retryAfter) {
      await finish("skipped", { reason: "marketing_limit", retryAfter });
      return true;
    }

    const template = await loadMarketingTemplate(account, { withoutCode: campaign.withoutCode });
    if (!template?.canSend || template.id !== campaign.templateId) {
      await finish("failed");
      return true;
    }
    attempted = true;
    sent = await sendMarketingTemplate({
      account, template, number, title: campaign.title, description: campaign.description,
      imageUrl: campaign.imageUrl, offerUrlSuffix: String(campaign.offer), code: campaign.code,
    });
  } catch (error) {
    const errorCode = Number(error.payload?.error?.code);
    const rejected = error.status >= 400 && error.status < 500;
    if (errorCode === META_MARKETING_LIMIT) {
      await finish("failed", { errorCode, deliveryAt: new Date() });
    } else if (attempts < 3 && (!attempted || error.status === 429)) {
      await finish("queued", { notBefore: new Date(Date.now() + 15_000 * attempts) });
    } else {
      await finish(attempted && !rejected ? "unconfirmed" : "failed", Number.isInteger(errorCode) ? { errorCode } : {});
    }
    return true;
  }

  const waMessageId = sent?.messages?.[0]?.id;
  if (!waMessageId) {
    await finish("unconfirmed");
    return true;
  }
  const acceptedAt = new Date();
  await finish("sent", { waMessageId, acceptedAt });
  await refreshMarketingReceipts([{
    _id: campaign._id, account: campaign.account, recipients: [{ number, waMessageId, status: "sent", acceptedAt }],
  }], account.phoneNumberId).catch(() => logger.warn("whatsapp.marketing_receipt_sync_failed", { campaignId: campaign._id }));
  try {
    await recordMessage({
      accountId: account._id, customerWaId: number, direction: "outbound", sender: "admin",
      type: "interactive", text: `${campaign.title}\n${campaign.description}`, mediaUrl: campaign.imageUrl, waMessageId,
      buttons: [{ type: "url", label: "View Offer", url: `${STOREFRONT_ORIGIN}/updates/${campaign.offer}` },
        ...(campaign.code ? [{ type: "copy_code", label: "Copy code", code: campaign.code }] : [])],
      meta: { kind: "marketing_campaign", campaignId: campaign._id },
    });
  } catch {
    logger.warn("whatsapp.marketing_history_write_failed", { campaignId: campaign._id });
  }
  return true;
}

let activeWorker = false;
let running = false;
function startWhatsAppMarketingWorker() {
  if (activeWorker) return;
  activeWorker = true;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const stale = { status: "sending", claimedAt: { $lt: new Date(Date.now() - CLAIM_EXPIRY_MS) } };
      // A terminated worker may already have handed this message to Meta. Keep that outcome visible without resending.
      await Campaign.updateMany({ recipients: { $elemMatch: stale } }, {
        $set: { "recipients.$[job].status": "unconfirmed" },
        $unset: { "recipients.$[job].claim": 1, "recipients.$[job].claimedAt": 1 },
      }, { arrayFilters: [{ "job.status": stale.status, "job.claimedAt": stale.claimedAt }] });
      for (let index = 0; index < BATCH_SIZE; index += 1) {
        if (!await deliverNextCampaignRecipient()) break;
      }
    } catch (error) {
      logger.warn("whatsapp.marketing_worker_failed", { code: error.code });
    } finally {
      running = false;
    }
  };
  setInterval(run, 4000).unref();
  void run();
}

module.exports = { queueCampaign, serializeCampaign, getMarketingLimits, publishedOfferFilter, marketingPricing,
  deliverNextCampaignRecipient, startWhatsAppMarketingWorker };
