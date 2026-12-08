const { z } = require("zod");
const Account = require("../models/WhatsAppAccount");
const Offer = require("../models/Offer");
const Campaign = require("../models/WhatsAppMarketingCampaign");
const asyncHandler = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");
const { listMarketingContacts, normalizeMarketingNumber } = require("../services/whatsappMarketingAudienceService");
const { loadMarketingTemplate } = require("../services/whatsappMarketingDeliveryService");
const { getMarketingLimits, publishedOfferFilter, queueCampaign, marketingPricing, serializeCampaign } = require("../services/whatsappMarketingCampaignService");
const { refreshMarketingReceipts } = require("../services/whatsappMarketingReceiptService");

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const phone = z.string().transform(normalizeMarketingNumber)
  .refine(Boolean, "Enter a valid Indian WhatsApp mobile number");
const campaignSchema = z.object({
  accountId: objectId,
  offerId: objectId.optional(),
  offerUrlSuffix: z.union([objectId, z.literal("")]).optional(),
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(600).optional(),
  imageUrl: z.string().trim().max(2000).optional(),
  code: z.string().trim().max(20).optional(),
  numbers: z.array(phone).min(1).max(20_000),
  newContacts: z.array(z.object({ number: phone, consent: z.literal(true), name: z.string().trim().max(120).optional() })
    .strict()).max(20_000).default([]),
  requestId: z.string().uuid(),
}).strict();

function publicTemplate(template) {
  return template && {
    id: template.id, name: template.name, language: template.language,
    status: template.status, copyCode: template.copyCode === true, canSend: template.canSend === true,
    bodyText: template.layout?.bodyText, footerText: template.layout?.footerText,
    urlButtonText: template.layout?.urlButtonText, copyCodeButtonText: template.layout?.copyCodeButtonText,
  };
}

async function marketingAccount(accountId) {
  if (!objectId.safeParse(accountId).success) throw new AppError("Select a WhatsApp account.", 400);
  const account = await Account.findOne({ _id: accountId, isActive: true }).lean();
  if (!account) throw new AppError("This WhatsApp account is unavailable.", 404);
  return account;
}

async function audienceTemplate(account) {
  try {
    const template = await loadMarketingTemplate(account);
    const noCode = template?.copyCode ? await loadMarketingTemplate(account, { withoutCode: true }).catch(() => null) : null;
    return { ...publicTemplate(template), noCode: publicTemplate(noCode) };
  } catch {
    return { status: "UNAVAILABLE", canSend: false };
  }
}

const getMarketingAudience = asyncHandler(async (req, res) => {
  const activeAccounts = await Account.find({ isActive: true }).sort({ createdAt: 1 }).lean();
  const accounts = activeAccounts.map(({ _id, label }) => ({ id: String(_id), label }));
  const requested = req.query.accountId;
  const account = requested ? activeAccounts.find(({ _id }) => String(_id) === requested) : activeAccounts[0];
  if (requested && !account) throw new AppError("This WhatsApp account is unavailable.", 404);
  const [contacts, template, published] = await Promise.all([
    account ? listMarketingContacts(account) : [],
    account ? audienceTemplate(account) : null,
    Offer.find(publishedOfferFilter()).select("title description imageUrl code").sort({ updatedAt: -1 }).lean(),
  ]);
  const limits = account ? await getMarketingLimits(account, contacts.filter(({ eligible }) => eligible).map(({ number }) => number)) : new Map();
  const audience = contacts.map((contact) => {
    const retryAfter = limits.get(contact.number);
    return retryAfter ? { ...contact, eligible: false, reason: "marketing_limit", retryAfter } : contact;
  });
  const offers = published.map(({ _id, ...offer }) => ({ id: String(_id), ...offer }));
  res.json({ success: true, data: { accounts, accountId: account ? String(account._id) : "", contacts: audience, template, pricing: marketingPricing, offers } });
});

const createMarketingCampaign = asyncHandler(async (req, res) => {
  const account = await marketingAccount(req.body.accountId);
  const data = await queueCampaign({ account, adminId: req.admin._id, input: req.body });
  res.status(202).json({ success: true, data });
});

const getMarketingCampaign = asyncHandler(async (req, res) => {
  const account = await marketingAccount(req.query.accountId);
  if (!/^[a-f\d]{64}$/.test(req.params.id)) throw new AppError("Campaign not found.", 404);
  const campaign = await Campaign.findOne({ _id: req.params.id, account: account._id }).lean();
  if (!campaign) throw new AppError("Campaign not found.", 404);
  await refreshMarketingReceipts([campaign], account.phoneNumberId);
  res.json({ success: true, data: serializeCampaign(campaign, { includeFailures: true }) });
});

const listMarketingCampaigns = asyncHandler(async (req, res) => {
  const account = await marketingAccount(req.query.accountId);
  const campaigns = await Campaign.find({ account: account._id }).sort({ createdAt: -1 }).limit(15)
    .select("_id account title createdAt updatedAt unitRate recipients").lean();
  await refreshMarketingReceipts(campaigns, account.phoneNumberId);
  res.json({ success: true, data: campaigns.map((campaign) => serializeCampaign(campaign)) });
});

module.exports = { campaignSchema, getMarketingAudience, createMarketingCampaign, getMarketingCampaign, listMarketingCampaigns };
