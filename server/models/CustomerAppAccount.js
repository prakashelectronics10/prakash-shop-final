const mongoose = require("mongoose");

const savedAddress = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  phone: { type: String, required: true, match: /^[6-9]\d{9}$/ },
  address: { type: String, required: true, trim: true, maxlength: 500 },
  pincode: { type: String, required: true, match: /^\d{6}$/ },
  landmark: { type: String, trim: true, maxlength: 160, default: "" },
}, { _id: false });

const schema = new mongoose.Schema({
  whatsappNumber: { type: String, required: true, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  savedAddress: { type: savedAddress, default: undefined },
  avatar: { type: String, default: "", select: false },
}, { timestamps: true });

module.exports = mongoose.model("CustomerAppAccount", schema);
