const WhatsAppConversation = require("../models/WhatsAppConversation");
const WhatsAppMessage = require("../models/WhatsAppMessage");
const WhatsAppVoiceCall = require("../models/WhatsAppVoiceCall");
const { safeVoicePreferences } = require("./whatsappVoicePreferences");
const { sanitizeConversationMemory } = require("./pulseAIConversationMemoryService");
const {
  publishConversationUpsert,
  publishMessage,
  publishReaction,
} = require("./whatsappRealtimeService");

function previewFromPayload({ text, type, mediaFilename }) {
  if (text) return String(text).slice(0, 240);
  if (type === "image") return "📷 Image";
  if (type === "document") return `📄 ${mediaFilename || "Document"}`;
  if (type === "interactive") return "Interactive message";
  return type ? String(type) : "Message";
}

function safeVoiceChatText(value, max, allowNumbers = false) {
  const text = String(value ?? "").trim().replace(
    /\b(?:otp(?: code)?|verification code|security code|upi pin|card pin)\s*(?:(?:is|hai)\s+)?[:=-]?\s*[\d -]{4,12}\b/gi,
    "[private code]",
  ).replace(/\b(?:\d[ -]?){13,19}\b/g, "[private number]").replace(/https?:\/\/\S+/gi, "[link]");
  return !allowNumbers && /^\d{4,8}$/.test(text) ? "[private code]" : text.slice(0, max);
}

function voiceChatFields(source, fields) {
  return Object.fromEntries(Object.entries(fields)
    .filter(([key]) => typeof source?.[key] === "string" || typeof source?.[key] === "number")
    .map(([key, max]) => [key, safeVoiceChatText(source[key], max, key === "pincode")])
    .filter(([, value]) => value));
}

async function loadVoiceChatContext({ accountId, customerWaId, page = 1 }) {
  if (!accountId || !/^91[6-9]\d{9}$/.test(customerWaId || "")) return null;
  const conversation = await WhatsAppConversation.findOne({
    account: accountId, customerWaId, blockedAt: null, awaitingCustomerMessage: { $ne: true },
  }).select("voicePreferences conversationMemory checkout.items checkout.customer checkout.orderId checkout.updatedAt repairDraft.data lastCopyCodes")
    .maxTimeMS(1500).lean();
  if (!conversation) return null;

  const pageSize = 16;
  const messages = await WhatsAppMessage.find({
    account: accountId, customerWaId, conversation: conversation._id,
    type: { $in: ["text", "interactive", "button", "audio", "image", "document"] },
    text: { $nin: ["", null] }, status: { $ne: "failed" }, "meta.isWelcomeRequest": { $ne: true },
  }).select("sender text createdAt direction waMessageId meta.kind meta.replyToMessageId meta.orderId meta.bookingId meta.productIds meta.imageId").sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * pageSize).limit(pageSize + 1).maxTimeMS(1500).lean();
  const scopedId = value => typeof value === "string" && /^wamid\.[^\s]{1,500}$/.test(value) ? value : undefined;
  const selectedIds = [...new Set(messages.map(item => scopedId(item.meta?.replyToMessageId)).filter(Boolean))];
  const selectedMessages = selectedIds.length ? await WhatsAppMessage.find({
    account: accountId, customerWaId, conversation: conversation._id, waMessageId: { $in: selectedIds }, status: { $ne: "failed" },
  }).select("waMessageId text meta.kind meta.orderId meta.bookingId meta.productIds meta.imageId").maxTimeMS(1500).lean() : [];
  const selected = new Map(selectedMessages.map(item => [item.waMessageId, item]));
  const safeReference = item => ({
    referenceId: scopedId(item.waMessageId),
    kind: item.meta?.kind,
    orderId: /^PE[A-Z0-9]{10}$/i.test(item.meta?.orderId || "") ? item.meta.orderId : undefined,
    bookingId: /^[a-f0-9]{24}$/i.test(item.meta?.bookingId || "") ? item.meta.bookingId : undefined,
    productIds: (Array.isArray(item.meta?.productIds) ? item.meta.productIds : item.meta?.kind === "product" ? [item.meta.imageId] : []).filter(id => /^[a-f0-9]{24}$/i.test(String(id))).map(String).slice(0, 4),
  });
  const recentMessages = messages.slice(0, pageSize).reverse().map((item) => {
    const targetId = scopedId(item.meta?.replyToMessageId);
    const target = selected.get(targetId);
    return { speaker: item.sender, text: safeVoiceChatText(item.text, 550), at: item.createdAt,
      ...safeReference(item), ...(targetId && { replyTo: target
        ? { ...safeReference(target), text: safeVoiceChatText(target.text, 550) } : { referenceId: targetId, unavailable: true } }) };
  }).filter(({ text }) => text);
  if (page > 1) return { page, hasMore: messages.length > pageSize, recentMessages };

  const { summary, importantFacts, openTopics } = sanitizeConversationMemory(conversation.conversationMemory || {});
  const { checkout, repairDraft } = conversation;
  const delivery = voiceChatFields(checkout?.customer, {
    name: 100, phone: 20, address: 500, pincode: 6, landmark: 160, message: 500,
  });
  const repair = voiceChatFields(repairDraft?.data, {
    fullName: 120, phoneNumber: 20, repairType: 200, message: 550, address: 500, pincode: 6, landmark: 160,
  });
  const items = Array.isArray(checkout?.items) ? checkout.items.filter(Boolean).slice(0, 20).map((item) => ({
    ...voiceChatFields(item, { sourceType: 30, sourceId: 24, variantCombinationId: 100 }),
    quantity: item.quantity,
  })) : [];
  return {
    page, hasMore: messages.length > pageSize,
    voicePreferences: safeVoicePreferences(conversation.voicePreferences),
    summary: safeVoiceChatText(summary, 2000),
    importantFacts: importantFacts.slice(0, 10).map((item) => safeVoiceChatText(item, 280)),
    openTopics: openTopics.slice(0, 6).map((item) => safeVoiceChatText(item, 240)),
    references: voiceChatFields(conversation.lastCopyCodes, { orderId: 100, bookingId: 100 }),
    ...(checkout && { checkout: { ...voiceChatFields(checkout, { orderId: 100 }), items, delivery, updatedAt: checkout.updatedAt } }),
    ...(Object.keys(repair).length && { repairDraft: repair }),
    recentMessages,
  };
}

async function hasVoiceCustomerServiceWindow({ callId, account, conversationId, customerWaId }) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if (await WhatsAppVoiceCall.exists({ _id: callId, phoneNumberId: account.phoneNumberId,
    phone: customerWaId, startedAt: { $gt: cutoff } })) return true;
  return Boolean(await WhatsAppMessage.exists({ account: account._id, conversation: conversationId, customerWaId,
    direction: "inbound", "meta.isWelcomeRequest": { $ne: true }, createdAt: { $gt: cutoff },
  }));
}

async function upsertConversation({
  accountId,
  customerWaId,
  customerName = "",
  direction,
  preview,
  bumpUnread = false,
  awaitingCustomerMessage = false,
}) {
  const update = {
    $set: {
      lastMessageAt: new Date(),
      lastMessagePreview: preview,
      lastDirection: direction,
    },
    $setOnInsert: {
      account: accountId,
      customerWaId,
      aiEnabled: true,
      humanTakeover: false,
      ...(awaitingCustomerMessage && { awaitingCustomerMessage: true, resetBeforeFirstInbound: true }),
    },
  };

  if (customerName) {
    update.$set.customerName = customerName;
  }
  if (bumpUnread) {
    update.$inc = { unreadCount: 1 };
  }
  if (direction === "inbound") update.$unset = { awaitingCustomerMessage: 1 };

  return WhatsAppConversation.findOneAndUpdate(
    { account: accountId, customerWaId },
    update,
    { upsert: true, new: true },
  );
}

async function recordMessage({
  accountId,
  conversationId,
  customerWaId,
  direction,
  sender,
  type = "text",
  text = "",
  mediaUrl = "",
  mediaMimeType = "",
  mediaFilename = "",
  mediaPublicId = "",
  buttons = [],
  waMessageId = "",
  status = "sent",
  meta = {},
  customerName = "",
}) {
  if (waMessageId) {
    const existing = await WhatsAppMessage.findOne({ account: accountId, waMessageId }).lean();
    if (existing) return { message: existing, duplicate: true };
  }
  const conversation = conversationId
    ? await WhatsAppConversation.findById(conversationId)
    : await upsertConversation({
      accountId,
      customerWaId,
      customerName,
      direction,
      preview: previewFromPayload({ text, type, mediaFilename }),
      bumpUnread: direction === "inbound",
    });

  if (!conversation) {
    throw new Error("Unable to resolve WhatsApp conversation");
  }

  if (conversationId) {
    conversation.lastMessageAt = new Date();
    conversation.lastMessagePreview = previewFromPayload({ text, type, mediaFilename });
    conversation.lastDirection = direction;
    if (customerName && !conversation.customerName) conversation.customerName = customerName;
    if (direction === "inbound") conversation.unreadCount = (conversation.unreadCount || 0) + 1;
    await conversation.save();
  }

  const message = await WhatsAppMessage.create({
    account: accountId,
    conversation: conversation._id,
    customerWaId,
    direction,
    sender,
    type,
    text,
    mediaUrl,
    mediaMimeType,
    mediaFilename,
    mediaPublicId,
    buttons,
    waMessageId,
    status,
    meta,
  });

  if (!conversation.awaitingCustomerMessage) {
    const serializedConversation = serializeConversation(conversation);
    publishConversationUpsert(serializedConversation);
    publishMessage(serializeMessage(message), serializedConversation);
  }

  return { conversation, message, duplicate: false };
}

async function applyReactionToMessage({
  targetWaMessageId,
  emoji,
  fromWaId,
  fromName = "",
}) {
  if (!targetWaMessageId) return null;
  const message = await WhatsAppMessage.findOne({ waMessageId: targetWaMessageId });
  if (!message) return null;

  // Empty emoji = remove that user's reaction (WhatsApp un-react)
  const next = (message.reactions || []).filter((item) => item.fromWaId !== fromWaId);
  if (emoji) {
    next.push({
      emoji: String(emoji),
      fromWaId: String(fromWaId),
      fromName: String(fromName || ""),
      at: new Date(),
    });
  }
  message.reactions = next;
  await message.save();

  const conversation = await WhatsAppConversation.findById(message.conversation);
  const serializedConversation = conversation ? serializeConversation(conversation) : null;
  const serializedMessage = serializeMessage(message);
  publishReaction(serializedMessage, serializedConversation);
  return { message, conversation };
}

async function markConversationRead(conversationId) {
  const conversation = await WhatsAppConversation.findOneAndUpdate(
    { _id: conversationId, unreadCount: { $gt: 0 } },
    { $set: { unreadCount: 0 } },
    { new: true },
  );
  if (conversation && !conversation.awaitingCustomerMessage) publishConversationUpsert(serializeConversation(conversation));
  return conversation;
}

function serializeConversation(doc) {
  const item = doc.toObject ? doc.toObject() : { ...doc };
  return {
    id: String(item._id),
    _id: String(item._id),
    accountId: String(item.account),
    customerWaId: item.customerWaId,
    customerName: item.customerName || "",
    lastMessageAt: item.lastMessageAt,
    lastMessagePreview: item.lastMessagePreview || "",
    lastDirection: item.lastDirection,
    unreadCount: item.unreadCount || 0,
    aiEnabled: item.aiEnabled !== false,
    humanTakeover: Boolean(item.humanTakeover),
    blockedAt: item.blockedAt || null,
    greetingSentAt: item.greetingSentAt,
    updatedAt: item.updatedAt,
  };
}

function serializeMessage(doc) {
  const item = doc.toObject ? doc.toObject() : { ...doc };
  return {
    id: String(item._id),
    _id: String(item._id),
    conversationId: String(item.conversation),
    customerWaId: item.customerWaId,
    direction: item.direction,
    sender: item.sender,
    type: item.type,
    text: item.text || "",
    mediaUrl: item.mediaUrl || "",
    mediaMimeType: item.mediaMimeType || "",
    mediaFilename: item.mediaFilename || "",
    buttons: item.buttons || [],
    reactions: Array.isArray(item.reactions) ? item.reactions : [],
    waMessageId: item.waMessageId || "",
    replyToMessageId: item.meta?.replyToMessageId || "",
    status: item.status,
    createdAt: item.createdAt,
  };
}

module.exports = {
  loadVoiceChatContext,
  hasVoiceCustomerServiceWindow,
  upsertConversation,
  recordMessage,
  applyReactionToMessage,
  markConversationRead,
  serializeConversation,
  serializeMessage,
  previewFromPayload,
};
