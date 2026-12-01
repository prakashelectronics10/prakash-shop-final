const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  publicIds: { type: [String], required: true },
  nextAttemptAt: { type: Date, required: true, index: true },
}, { timestamps: true });

module.exports = mongoose.model("ContentImageCleanup", schema);
