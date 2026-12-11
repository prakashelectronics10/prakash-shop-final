const mongoose = require("mongoose");

const whatsAppConversationSchema = new mongoose.Schema(
  {
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "WhatsAppAccount",
      required: true,
      index: true,
    },
    customerWaId: { type: String, required: true, trim: true, index: true },
    customerName: { type: String, default: "", trim: true },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastMessagePreview: { type: String, default: "", trim: true, maxlength: 240 },
    lastDirection: { type: String, enum: ["inbound", "outbound"], default: "inbound" },
    unreadCount: { type: Number, default: 0, min: 0 },
    aiEnabled: { type: Boolean, default: true },
    humanTakeover: { type: Boolean, default: false },
    blockedAt: Date,
    awaitingCustomerMessage: Boolean,
    resetBeforeFirstInbound: Boolean,
    conversationMemory: { type: mongoose.Schema.Types.Mixed, default: {} },
    voicePreferences: {
      language: { type: String, enum: ["hi", "hinglish", "en"] },
      style: { type: String, enum: ["brief", "detailed", "simple", "formal", "friendly"] },
      updatedAt: Date,
    },
    greetingSentAt: { type: Date, default: null },
    voicePermission: {
      status: String,
      messageId: String,
      sentAt: Date,
    },
    /** When set in the future, auto-greeting is skipped (OTP / booking / order / payment flows). */
    suppressGreetingUntil: { type: Date, default: null },
    /** Last IDs for Copy-to-clipboard quick replies from transactional WhatsApp messages. */
    lastCopyCodes: {
      bookingId: { type: String, default: "" },
      orderId: { type: String, default: "" },
    },
    /**
     * Guided payment-issue flow after OTP verified but payment not completed.
     * type: payment_issue | null
     * step: ask_if_issue | awaiting_issue_details | done
     */
    flowState: { type: mongoose.Schema.Types.Mixed, default: null },
    repairDraft: { type: mongoose.Schema.Types.Mixed, default: null },
    checkout: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);

whatsAppConversationSchema.index({ account: 1, customerWaId: 1 }, { unique: true });
whatsAppConversationSchema.index({ account: 1, lastMessageAt: -1 });

module.exports = mongoose.model("WhatsAppConversation", whatsAppConversationSchema);
