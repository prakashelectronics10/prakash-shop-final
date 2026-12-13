const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerAppAccount" },
  title: { type: String, required: true },
  body: { type: String, required: true },
  image: String,
  data: { type: mongoose.Schema.Types.Mixed, required: true },
  deliveredBindings: { type: [String], default: [] },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: Date,
  lockUntil: Date,
  finishedAt: Date,
  expireAt: Date,
}, { timestamps: true });

schema.index({ nextAttemptAt: 1, lockUntil: 1 });
schema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("CustomerPushEvent", schema);
