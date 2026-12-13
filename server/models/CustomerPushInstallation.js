const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  secretHash: { type: String, required: true, select: false },
  token: { type: String, required: true, unique: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerAppAccount" },
  session: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerAppSession", index: true },
  bindingId: String,
}, { timestamps: true });

schema.index({ account: 1, updatedAt: -1 });
schema.index({ updatedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 120 });

module.exports = mongoose.model("CustomerPushInstallation", schema);
