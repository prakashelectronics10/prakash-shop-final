const { availableStockQuantity } = require("../utils/inventory");
const { productHasVariants, resolveSelectedCombination, resolveVariantStock, resolveVariantAvailability } = require("../utils/productVariants");

const COLLECTIONS = new Set(["shop-products", "project-parts"]);

function normalizeProductReference(value) {
  if (!value || typeof value.id !== "string" || !/^[a-f0-9]{24}$/i.test(value.id)
      || !COLLECTIONS.has(value.collection)) return null;
  return { id: value.id.toLowerCase(), collection: value.collection };
}

const clean = (value) => String(value || "").toLowerCase().trim().replace(/[?!।.,]+$/g, "").trim();
const startupQuestion = (text) => /^tell me about .+\. what are its key features, price and availability\?$/i.test(String(text || "").trim());

// Only use the selected listing for unambiguous short follow-ups when the
// conversation has not changed topics. Explicit new requests use normal search.
function detailFollowUp(text) {
  const value = clean(text);
  return /^(?:(?:what is|what are|how much is|how about|tell me|show me|give me|please tell me|please|its|this product'?s|is it|does it have|iska|iski|iske|is ka|is ki|is ke)\s+)*(?:price|cost|mrp|warranty|guarantee|stock|availability|available|in stock|features?|specifications?|specs|details?|brand|model|model number|kitna(?: ka)?|kitne ka|daam|kimat|keemat)(?:\s+(?:please|pls|kya|hai|hoga|batao|batayein|bataiye|kitna|kitni|milta hai|milti hai|is it|does it have))*$/i.test(value)
    || /^(?:इसका |इसकी |इसके )?(?:कीमत|दाम|वारंटी|गारंटी|फीचर्स|स्टॉक|ब्रांड|मॉडल)(?: क्या है| बताओ| कितना है| कितनी है)?$/.test(value);
}

function isFocusedDetailsFollowUp(message, history, firstQuestion) {
  if (!detailFollowUp(message)) return false;
  const turns = history.filter((entry) => entry?.role === "user");
  if (!turns.length) return false;
  const initial = startupQuestion(turns[0].text);
  if (!initial && !startupQuestion(firstQuestion)) return false;
  return turns.slice(initial ? 1 : 0).every((entry) =>
    !entry.images?.length && !entry.imageBase64 && detailFollowUp(entry.text));
}

function focusedProductFacts(product) {
  const hasVariants = productHasVariants(product);
  const defaultVariant = hasVariants ? resolveSelectedCombination(product) : null;
  const unavailable = /not available/i.test(product.availability || "");
  const stock = unavailable ? 0 : hasVariants ? resolveVariantStock(product, defaultVariant)
    : availableStockQuantity(product, product.sourceCollection === "project-parts" ? "stock" : "quantity");
  const price = product.price == null || product.price === "" || !Number.isFinite(Number(product.price))
    ? null : Number(product.price);
  const availability = unavailable ? "Not Available" : hasVariants
    ? resolveVariantAvailability(product, defaultVariant) + " (default option; other variants may differ)"
    : stock === 0 ? "Out of Stock" : product.availability || "In Stock";
  return { stock, price, availability };
}

function formatFocusedProductReply(product) {
  if (!product) return "I couldn't verify this exact product in the current catalogue. Please reopen its product page to check its latest details.";
  const { price, availability } = focusedProductFacts(product);
  const specs = (Array.isArray(product.specifications) ? product.specifications : [])
    .filter((item) => item?.label && item?.value).slice(0, 8)
    .map((item) => `- ${item.label}: ${item.value}`).join("\n");
  const info = [
    `**${product.name}**`,
    String(product.shortDescription || product.description || "").trim().slice(0, 1400),
    `**Price:** ${price === null ? "Price on request" : "₹" + price.toLocaleString("en-IN")}${product.hasVariants ? " (base price; options may vary)" : ""}`,
    `**Availability:** ${availability}`,
    product.brand && `**Brand:** ${product.brand}`,
    product.modelNumber && `**Model:** ${product.modelNumber}`,
    product.warranty && `**Warranty:** ${product.warranty}`,
    specs && `**Key specifications**\n${specs}`,
    "You can ask me more about this product.",
  ];
  return info.filter(Boolean).join("\n\n");
}

module.exports = { normalizeProductReference, isFocusedDetailsFollowUp, focusedProductFacts, formatFocusedProductReply };
