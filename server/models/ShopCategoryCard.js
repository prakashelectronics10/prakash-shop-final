const mongoose = require("mongoose");

// Catalog products already store their category as a name. Key the artwork
// record by that name so existing products do not need a migration.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true, trim: true },
  imageUrl: { type: String, default: "" },
  imagePublicId: { type: String, default: "" },
}, { timestamps: true });

module.exports = mongoose.model("ShopCategoryCard", schema);
