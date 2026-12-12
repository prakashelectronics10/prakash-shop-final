const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  whatsappNumber: { type: String, required: true, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  avatar: { type: String, default: "", select: false },
}, { timestamps: true });

module.exports = mongoose.model("CustomerAppAccount", schema);
