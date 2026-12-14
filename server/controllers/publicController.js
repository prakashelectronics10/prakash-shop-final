const { analyticsVisitorHash } = require("../services/websiteAnalyticsService");
const Product = require("../models/Product");
const ProjectPart = require("../models/ProjectPart");
const ShopProduct = require("../models/ShopProduct");
const Booking = require("../models/Booking");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const mongoose = require("mongoose");
const { uploadBuffer } = require("../services/cloudinaryService");
const { availableStockQuantity } = require("../utils/inventory");
const { getSitePayload, incrementFormSubmission } = require("../services/siteService");
const { currentOffers, promotionSlides, publishedPromotions } = require("../services/promotionService");
const { getAdminNotificationRecipients } = require("../services/bookingNotificationService");
const { enqueueEmail, isEmailConfigured } = require("../services/email");
const { renderContactAdminEmail } = require("../services/email/templates/contactTemplate");
const { notifyReviewCreated } = require("../services/mobileNotificationService");
const { notifyRepair } = require("../services/customerPushService");
const { resolveCustomerSession } = require("../services/customerAppSessionService");
const { normalizeService } = require("../utils/serviceListPoints");
const { validateEmailDeliverability } = require("../utils/validateEmail");
const { suggestAddresses, validateAddress } = require("../utils/validateAddress");
const { sendBookingConfirmationWhatsApp } = require("../services/whatsappTransactionalService");
const { logger } = require("../utils/logger");

const SCIENCE_PROJECTS_CATEGORY = "Wiring Accessories";
const LEGACY_SCIENCE_PROJECTS_CATEGORY = "Science Projects and Parts";

function isWiringAccessoriesCategory(category = "") {
  const value = String(category || "").trim();
  return value === SCIENCE_PROJECTS_CATEGORY || value === LEGACY_SCIENCE_PROJECTS_CATEGORY;
}

const productListProjection = [
  "title",
  "slug",
  "shortDescription",
  "description",
  "price",
  "originalPrice",
  "category",
  "categoryName",
  "iconName",
  "iconImageUrl",
  "badge",
  "highlights",
  "imageUrl",
  "isActive",
  "isFeatured",
  "displayOrder",
  "createdAt",
].join(" ");

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function safeString(value, maxLength = 500) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function safePrice(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function safeQuantity(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 1;
  return Math.min(99, Math.max(1, parsed));
}

function parseBookingProducts(raw) {
  if (!raw) return [];
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (_error) {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];

  return parsed
    .slice(0, 50)
    .map((item) => ({
      productId: safeString(item.productId || item._id || item.id || item.sourceId, 120),
      productSlug: safeString(item.productSlug || item.slug, 160),
      productName: safeString(item.productName || item.name, 180),
      productCategory: safeString(item.productCategory || item.category, 160),
      originalCategory: safeString(item.originalCategory, 160),
      productImageUrl: safeString(item.productImageUrl || item.imageUrl, 1000),
      productDescription: safeString(item.productDescription || item.shortDescription || item.description, 900),
      price: safePrice(item.price),
      quantity: safeQuantity(item.quantity),
      sourceType: safeString(item.sourceType || item.sourceCollection, 80),
      sourceId: safeString(item.sourceId || item.productId || item._id || item.id, 120),
    }))
    .filter((item) => item.productName);
}

function summarizeProducts(products) {
  if (!products.length) return {};
  const first = products[0];
  const names = products.map((item) => `${item.productName}${item.quantity > 1 ? ` x${item.quantity}` : ""}`);
  const categories = [...new Set(products.map((item) => item.productCategory).filter(Boolean))];
  return {
    productId: first.productId || first.sourceId || "",
    productSlug: first.productSlug || "",
    productName: products.length === 1 ? first.productName : `${products.length} products: ${names.slice(0, 4).join(", ")}${names.length > 4 ? "..." : ""}`,
    productCategory: products.length === 1 ? first.productCategory : categories.slice(0, 3).join(", ") || "Multiple products",
    productImageUrl: first.productImageUrl || "",
    repairType: products.length === 1 ? first.productName : `Multiple products: ${names.join(", ")}`,
  };
}

async function resolveBookingService(rawSlug) {
  if (rawSlug == null || rawSlug === "") return undefined;
  if (typeof rawSlug !== "string" || !rawSlug.trim() || rawSlug.length > 500) {
    throw new AppError("Invalid selected service", 400);
  }

  const slug = rawSlug.trim();
  const { products } = await getSitePayload();
  const service = products.find((product) => product.slug === slug && product.isActive !== false);
  if (!service?.title) throw new AppError("This service is no longer available. Choose another service.", 400);

  return {
    slug: service.slug,
    title: service.title,
    category: service.category?.name || service.categoryName || "",
  };
}

function bookingProductSource(item = {}) {
  const type = String(item.sourceType || "").toLowerCase();
  if (type.includes("project")) return "project-part";
  if (type.includes("shop")) return "shop-product";
  if (isWiringAccessoriesCategory(item.productCategory)) return "project-part";
  return "";
}

function lookupClauses(item = {}) {
  const clauses = [];
  const ids = [item.sourceId, item.productId].map((value) => String(value || "").trim()).filter(Boolean);
  ids.forEach((id) => {
    if (mongoose.Types.ObjectId.isValid(id)) clauses.push({ _id: id });
  });
  const slug = String(item.productSlug || "").trim();
  if (slug) clauses.push({ slug });
  return clauses;
}

async function findBookingCatalogProduct(item) {
  const clauses = lookupClauses(item);
  if (!clauses.length) return null;

  const source = bookingProductSource(item);
  if (source === "project-part") {
    const product = await ProjectPart.findOne({ $or: clauses, isActive: true }).lean();
    return product ? { product, stockField: "stock" } : null;
  }
  if (source === "shop-product") {
    const product = await ShopProduct.findOne({ $or: clauses, isActive: true }).lean();
    return product ? { product, stockField: "quantity" } : null;
  }

  const [shopProduct, projectPart] = await Promise.all([
    ShopProduct.findOne({ $or: clauses, isActive: true }).lean(),
    ProjectPart.findOne({ $or: clauses, isActive: true }).lean(),
  ]);
  if (shopProduct) return { product: shopProduct, stockField: "quantity" };
  if (projectPart) return { product: projectPart, stockField: "stock" };
  return null;
}

async function validateBookingStock(products) {
  if (!products.length) return;

  for (const item of products) {
    const match = await findBookingCatalogProduct(item);
    if (!match) {
      throw new AppError(`${item.productName || "Product"} is no longer available. Please refresh the cart and try again.`, 409);
    }

    const availableQuantity = availableStockQuantity(match.product, match.stockField);
    if (availableQuantity < 1) {
      throw new AppError(`${item.productName || match.product.name || "Product"} is out of stock.`, 409);
    }
    if (item.quantity > availableQuantity) {
      throw new AppError(`${item.productName || match.product.name || "Product"} has only ${availableQuantity} item${availableQuantity > 1 ? "s" : ""} available.`, 409);
    }
  }
}

const getSite = asyncHandler(async (req, res) => {
  const fresh = typeof req.query._homeRefresh === "string";
  const data = await getSitePayload({ fresh });
  const offers = currentOffers(data);
  const promotions = await publishedPromotions({ ...data, offers }).catch((error) => {
    logger.warn("promotions.lookup_failed", { error: error.message });
    return [];
  });
  res.set("Cache-Control", fresh || data.heroSliderAvailable === false ? "no-store" : "public, no-cache");
  res.json({ success: true, data: { ...data, offers, promotions, heroSlider: promotionSlides(data.heroSlider, promotions) } });
});

const getProducts = asyncHandler(async (req, res) => {
  const page = positiveInt(req.query.page, 1);
  const limit = Math.min(positiveInt(req.query.limit, 24), 100);
  const filter = { isActive: true };

  if (req.query.category) filter.categoryName = req.query.category;
  if (req.query.search) filter.title = { $regex: escapeRegex(req.query.search), $options: "i" };

  const [items, total] = await Promise.all([
    Product.find(filter)
      .select(productListProjection)
      .populate("category", "name slug")
      .sort({ displayOrder: 1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .maxTimeMS(5000)
      .lean(),
    Product.countDocuments(filter),
  ]);

  res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  res.json({ success: true, data: { items: items.map(normalizeService), total, page, pages: Math.ceil(total / limit) } });
});

const getProductBySlug = asyncHandler(async (req, res) => {
  const product = await Product.findOne({ slug: req.params.slug, isActive: true })
    .select(`${productListProjection} seoTitle seoDescription previousSlugs gallery.url gallery.alt detail updatedAt`)
    .populate("category", "name slug")
    .lean();
  if (!product) throw new AppError("Product not found", 404);
  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({ success: true, data: normalizeService(product) });
});

const trackFormSubmit = asyncHandler(async (_req, res) => {
  const total = await incrementFormSubmission();
  res.status(201).json({ success: true, totalFormSubmissions: total });
});

const createContactMessage = asyncHandler(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const phone = String(req.body.phone || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const message = String(req.body.message || "").trim();
  const reviewRating = Number(req.body.reviewRating || 0);

  if (!name || !phone) throw new AppError("Name and phone are required", 400);
  if (email) {
    const emailCheck = await validateEmailDeliverability(email);
    if (!emailCheck.valid) throw new AppError(emailCheck.reason || "Invalid email address", 400);
  }
  if (reviewRating && (reviewRating < 1 || reviewRating > 5)) {
    throw new AppError("Review rating must be between 1 and 5", 400);
  }

  const total = await incrementFormSubmission().catch(() => null);
  let emailQueued = false;

  if (isEmailConfigured()) {
    const recipients = await getAdminNotificationRecipients();
    if (recipients.length) {
      const template = renderContactAdminEmail({ name, phone, email, message, reviewRating });
      recipients.forEach((recipient) => {
        enqueueEmail({
          to: recipient,
          subject: template.subject,
          text: template.text,
          html: template.html,
          replyTo: email || undefined,
          tags: [{ name: "type", value: "contact_form" }],
        }, {
          idempotencyKey: `contact-${Date.now()}-${recipient}`,
        });
      });
      emailQueued = true;
    }
  }

  if (reviewRating) {
    await notifyReviewCreated({ name, phone, email, message, reviewRating }).catch((error) => {
      console.error("Mobile review notification failed:", { error: error.message });
    });
  }

  res.status(202).json({
    success: true,
    emailQueued,
    totalFormSubmissions: total,
  });
});

const suggestBookingAddresses = asyncHandler(async (req, res) => {
  const query = String(req.body.query || req.body.address || req.query.q || "").trim();
  const result = await suggestAddresses(query, 6);
  res.json({
    success: true,
    suggestions: result.suggestions || [],
    message: result.message || "",
  });
});

const validateBookingAddress = asyncHandler(async (req, res) => {
  const address = String(req.body.address || req.body.query || "").trim();
  const result = await validateAddress(address);
  if (!result.valid) {
    res.status(400).json({
      success: false,
      valid: false,
      message: result.reason || "Invalid location / address",
      suggestions: result.suggestions || [],
    });
    return;
  }

  res.json({
    success: true,
    valid: true,
    message: result.reason || "Location verified",
    address: result.address,
    place: result.place || null,
    suggestions: result.suggestions || [],
  });
});

const createBooking = asyncHandler(async (req, res) => {
  const customerSession = await resolveCustomerSession(req, { optional: true });
  const requiredFields = ["fullName", "phoneNumber", "whatsappNumber", "address", "pincode"];
  const missing = requiredFields.find((field) => !String(req.body[field] || "").trim());
  if (missing) throw new AppError(`${missing} is required`, 400);

  const bookingProducts = parseBookingProducts(req.body.products || req.body.cartProducts);
  const service = await resolveBookingService(req.body.serviceSlug);
  if (service && bookingProducts.length) throw new AppError("Book the selected service separately from products", 400);
  const productSummary = summarizeProducts(bookingProducts);
  const repairType = String(req.body.repairType || "").trim() || service?.title || productSummary.repairType || "";
  if (!repairType) throw new AppError("repairType is required", 400);

  const phoneNumber = String(req.body.phoneNumber || "").replace(/\D/g, "");
  const whatsappNumber = String(req.body.whatsappNumber || "").replace(/\D/g, "");
  if (!/^\d{10}$/.test(phoneNumber)) throw new AppError("Phone number must be exactly 10 digits", 400);
  if (!/^[6-9]\d{9}$/.test(whatsappNumber)) throw new AppError("WhatsApp number must be a valid 10-digit number", 400);

  const pincode = String(req.body.pincode || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(pincode)) throw new AppError("Pincode must be exactly 6 digits", 400);
  const landmark = safeString(req.body.landmark, 200);

  const submittedAddress = safeString(req.body.address, 500);

  await validateBookingStock(bookingProducts);

  let images = [];
  let singleImage = {};
  const productImageUrl = service ? "" : String(req.body.productImageUrl || productSummary.productImageUrl || "").trim();

  // Handle multiple images (new functionality)
  if (req.files && req.files.length > 0) {
    if (req.files.length > 8) {
      throw new AppError("Maximum 8 images allowed per booking", 400);
    }

    try {
      const uploadPromises = req.files.map(async (file) => {
        const uploaded = await uploadBuffer(file.buffer);
        return {
          url: uploaded.secure_url,
          publicId: uploaded.public_id,
          uploadedAt: new Date()
        };
      });

      images = await Promise.all(uploadPromises);
    } catch (uploadError) {
      throw new AppError(`Failed to upload images: ${uploadError.message}`, 400);
    }
  }

  if (productImageUrl && !bookingProducts.length) {
    images.unshift({
      url: productImageUrl,
      publicId: String(req.body.productImagePublicId || ""),
      source: "product",
      uploadedAt: new Date(),
    });
  }

  // Handle single image (backward compatibility)
  if (req.file) {
    try {
      const uploaded = await uploadBuffer(req.file.buffer);
      singleImage = { imageUrl: uploaded.secure_url, imagePublicId: uploaded.public_id };
    } catch (uploadError) {
      throw new AppError(`Failed to upload image: ${uploadError.message}`, 400);
    }
  }

  const visitorHash = analyticsVisitorHash(req.body.analyticsVisitorId, req);
  const booking = await Booking.create({
    ...(visitorHash && { analyticsVisitorHash: visitorHash }),
    ...(customerSession && { customerAppAccount: customerSession.account }),
    fullName: req.body.fullName,
    phoneNumber,
    whatsappNumber,
    address: submittedAddress,
    pincode,
    landmark,
    repairType,
    ...(service ? { service } : {}),
    message: req.body.message || "",
    productId: service ? "" : req.body.productId || productSummary.productId || "",
    productSlug: service ? "" : req.body.productSlug || productSummary.productSlug || "",
    productName: service ? "" : req.body.productName || productSummary.productName || "",
    productCategory: service ? "" : req.body.productCategory || productSummary.productCategory || "",
    productImage: productImageUrl,
    productImageUrl,
    products: bookingProducts,
    bookingSource: service ? "service" : req.body.bookingSource || (bookingProducts.length > 1 ? "cart" : productImageUrl ? "product-detail" : "manual"),
    adminNotificationNextAttemptAt: new Date(),
    emailNotification: { status: "queued" },
    requestedAt: new Date(),
    images: images.length > 0 ? images : [],
    ...singleImage,
  });

  await incrementFormSubmission().catch(() => undefined);
  await notifyRepair(booking, "booked");

  setImmediate(() => {
    sendBookingConfirmationWhatsApp({ booking }).catch((error) => {
      logger.error("whatsapp.booking_confirmation_failed", {
        bookingId: String(booking._id),
        message: error.message,
      });
    });
  });

  const publicBooking = booking.toObject ? booking.toObject() : { ...booking };
  delete publicBooking.analyticsVisitorHash;
  delete publicBooking.customerAppAccount;
  delete publicBooking.customerPushVerifiedWhatsApp;
  delete publicBooking.customerMessages;
  res.status(201).json({ success: true, data: publicBooking });
});

module.exports = {
  createBooking,
  createContactMessage,
  getProductBySlug,
  getProducts,
  getSite,
  trackFormSubmit,
  validateBookingAddress,
  suggestBookingAddresses,
};
