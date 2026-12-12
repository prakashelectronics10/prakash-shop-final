const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: "CustomerAppAccount", required: true, index: true },
}, { timestamps: true });

module.exports = mongoose.model("CustomerAppSession", schema);
