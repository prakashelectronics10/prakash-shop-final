const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: String,
  blockedAt: Date,
  deletedThrough: Date,
  lastDeletedMessageHashes: { type: [String], default: undefined },
  marketingAccount: mongoose.Schema.Types.ObjectId,
  marketingNumber: String,
  marketingName: String,
  marketingManualConsentAt: Date,
  marketingConsentRecordedBy: mongoose.Schema.Types.ObjectId,
  marketingOptInAt: Date,
  marketingOptOutAt: Date,
}, { versionKey: false });

schema.index({ marketingAccount: 1 }, { sparse: true });

module.exports = mongoose.model("WhatsAppCustomerState", schema);
