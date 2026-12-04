const mongoose = require("mongoose");

module.exports = mongoose.model("SpaceImage", new mongoose.Schema({
  _id: String,
  publicId: { type: String, required: true, index: true },
  url: { type: String, required: true },
}, { timestamps: true }));
