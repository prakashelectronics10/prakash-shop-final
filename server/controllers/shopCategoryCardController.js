const { z } = require("zod");
const ShopCategoryCard = require("../models/ShopCategoryCard");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const asyncHandler = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");
const { withContentImageCleanup } = require("../services/contentImageCleanupService");
const { WIRING_CATEGORY } = require("../services/customerPushService");

function safeImageUrl(value) {
  if (!value || /^\/(?![\/\\])[^\s\\]+$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !value.includes("\\");
  } catch (_error) {
    return false;
  }
}

const cardInput = z.object({
  name: z.string().trim().min(1).max(120),
  imageUrl: z.string().trim().max(2048).refine(safeImageUrl, "Use an HTTPS or site image URL.").default(""),
  imagePublicId: z.string().trim().max(500).default(""),
}).strict();

const categoryKey = (name) => name.toLowerCase();

async function listCards({ admin = false } = {}) {
  const filter = admin ? {} : { isActive: true };
  const [productCategories, hasWiring, saved] = await Promise.all([
    ShopProduct.distinct("category", filter),
    ProjectPart.exists(filter),
    ShopCategoryCard.find({}, "name imageUrl imagePublicId").lean(),
  ]);
  const cards = new Map(saved.map((record) => [record._id, record]));
  for (const value of [...productCategories, hasWiring ? WIRING_CATEGORY : ""]) {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) continue;
    const key = categoryKey(name);
    if (!cards.has(key)) cards.set(key, { name });
  }
  return [...cards.values()].map((record) => ({
    name: record.name,
    imageUrl: record.imageUrl || "",
    ...(admin && { imagePublicId: record.imagePublicId || "" }),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

const listPublicCategoryCards = asyncHandler(async (_req, res) => {
  const data = await listCards();
  res.set("Cache-Control", "no-cache").json({ success: true, data });
});

const listAdminCategoryCards = asyncHandler(async (_req, res) => {
  const data = await listCards({ admin: true });
  res.set("Cache-Control", "no-store").json({ success: true, data });
});

const saveAdminCategoryCard = asyncHandler(async (req, res) => {
  const parsed = cardInput.safeParse(req.body);
  if (!parsed.success) throw new AppError(parsed.error.issues[0].message, 400);
  const { name, imageUrl, imagePublicId } = parsed.data;
  const key = categoryKey(name);
  const existing = await ShopCategoryCard.findById(key).lean();
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const productNames = existing ? [] : await ShopProduct.distinct("category", {
    category: new RegExp(`^${escapedName}$`, "i"),
  });
  const values = {
    name: existing?.name || productNames.find((value) => categoryKey(value) === key) || name,
    imageUrl,
    imagePublicId: imageUrl ? imagePublicId : "",
  };
  const data = await withContentImageCleanup(ShopCategoryCard, existing, values, () => (
    ShopCategoryCard.findByIdAndUpdate(key, { $set: values }, {
      new: true, upsert: true, runValidators: true,
    }).lean()
  ));
  res.set("Cache-Control", "no-store").json({ success: true, data });
});

module.exports = { listPublicCategoryCards, listAdminCategoryCards, saveAdminCategoryCard };
