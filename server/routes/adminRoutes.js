const express = require("express");
const rateLimit = require("express-rate-limit");
const {
  dashboard,
  listAdmins,
  requestCreateAdminOtp,
  resendCreateAdminOtp,
  createAdmin: createAdminAccount,
  updateAdmin,
  deleteAdmin: deleteAdminAccount,
  listProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getHero,
  upsertHero,
  listOffers,
  createOffer,
  updateOffer,
  deleteOffer,
  getContact,
  upsertContact,
  listContent,
  getContent,
  upsertContent,
  listBookings,
  getBooking,
  retryBookingEmail,
  markBookingRepaired,
  deleteBooking,
} = require("../controllers/adminController");
const { deleteUploadedImage, upload, uploadImage, uploadImages } = require("../controllers/uploadController");
const spaces = require("../controllers/spacesController");
const {
  getWebSettings,
  ogImageFromSpaces,
  faviconFromSpaces,
  uploadOgImage,
  deleteOgImage,
  uploadFavicon,
  deleteFavicon,
} = require("../controllers/webSettingController");
const { updateProfileImage } = require("../controllers/mobileController");
const {
  listNotificationEmails,
  createNotificationEmail,
  updateNotificationEmail,
  deleteNotificationEmail,
} = require("../controllers/notificationEmailController");
const { requirePermission, requireSuperAdmin } = require("../middleware/auth");
const {
  listAutoSliderBanners,
  createAutoSliderBanner,
  updateAutoSliderBanner,
  deleteAutoSliderBanner,
} = require("../controllers/autoSliderBannerController");
const {
  listPulseAIInstructions,
  createPulseAIInstruction,
  updatePulseAIInstruction,
  deletePulseAIInstruction,
  getPulseAIUnavailableDemandSettings,
  updatePulseAIUnavailableDemandSettings,
} = require("../controllers/pulseAIAdminController");
const { validateBody } = require("../middleware/validate");
const {
  categorySchema,
  productSchema,
  heroSchema,
  offerSchema,
  contactSchema,
  siteContentSchema,
  adminCreateSchema,
  adminCreateVerifySchema,
  otpResendSchema,
  adminUpdateSchema,
  notificationEmailCreateSchema,
  notificationEmailUpdateSchema,
  pulseAIInstructionSchema,
  pulseAIUnavailableDemandSettingsSchema,
  couponSchema,
} = require("../validations/adminSchemas");
const {
  listAdminCoupons,
  createCoupon,
  updateCoupon,
  deleteCoupon,
} = require("../controllers/couponController");
const metaCatalogController = require("../controllers/metaCatalogController");

const { draftRequest, generateListingDraft } = require("../services/adminListingDraftService");
const asyncHandler = require("../utils/asyncHandler");
const { getWebsiteAnalytics, getWhatsAppSpend, getAppAccounts } = require("../controllers/websiteAnalyticsController");
const { listBookingMessages, sendBookingMessage } = require("../controllers/bookingMessageController");

const router = express.Router();
const analyticsLimiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
const metaCatalogLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

for (const [kind, permissions] of [
  ["shop-product", ["shopProducts"]], ["wiring-product", ["projectParts"]], ["service", ["services", "featuredRepairs"]],
]) {
  router.post(`/listing-drafts/${kind}`, requirePermission(...permissions), validateBody(draftRequest),
    asyncHandler(async (req, res) => {
      const draft = await generateListingDraft(kind, req.body);
      res.set("Cache-Control", "no-store").json({ success: true, data: { draft } });
    }));
}

router.get("/dashboard", dashboard);
router.get("/analytics/website", requireSuperAdmin, analyticsLimiter, getWebsiteAnalytics);
router.get("/analytics/whatsapp-spend", requireSuperAdmin, analyticsLimiter, getWhatsAppSpend);
router.get("/analytics/app-accounts", requireSuperAdmin, analyticsLimiter, getAppAccounts);

router.get("/meta-catalog/status", requireSuperAdmin, metaCatalogController.getStatus);
router.post("/meta-catalog/test", requireSuperAdmin, metaCatalogLimiter, metaCatalogController.testConnection);
router.post("/meta-catalog/sync-all", requireSuperAdmin, metaCatalogLimiter, metaCatalogController.syncAll);
router.post("/meta-catalog/retry-failed", requireSuperAdmin, metaCatalogLimiter, metaCatalogController.retryFailed);
router.post("/meta-catalog/products/:sourceType/:id/sync", requireSuperAdmin, metaCatalogLimiter, metaCatalogController.syncProduct);

router.get("/pulse-ai-instructions", requirePermission("pulseAI"), listPulseAIInstructions);
router.post("/pulse-ai-instructions", requirePermission("pulseAI"), validateBody(pulseAIInstructionSchema), createPulseAIInstruction);
router.put("/pulse-ai-instructions/:id", requirePermission("pulseAI"), validateBody(pulseAIInstructionSchema), updatePulseAIInstruction);
router.delete("/pulse-ai-instructions/:id", requirePermission("pulseAI"), deletePulseAIInstruction);
router.get("/pulse-ai-demand-settings", requireSuperAdmin, getPulseAIUnavailableDemandSettings);
router.put("/pulse-ai-demand-settings", requireSuperAdmin, validateBody(pulseAIUnavailableDemandSettingsSchema), updatePulseAIUnavailableDemandSettings);

router.get("/coupons", requirePermission("coupons"), listAdminCoupons);
router.post("/coupons", requirePermission("coupons"), validateBody(couponSchema), createCoupon);
router.put("/coupons/:id", requirePermission("coupons"), validateBody(couponSchema), updateCoupon);
router.delete("/coupons/:id", requirePermission("coupons"), deleteCoupon);

router.get("/admins", requireSuperAdmin, listAdmins);
router.post("/admins", requireSuperAdmin, validateBody(adminCreateSchema), requestCreateAdminOtp);
router.post("/admins/verify-create", requireSuperAdmin, validateBody(adminCreateVerifySchema), createAdminAccount);
router.post("/admins/resend-create-otp", requireSuperAdmin, validateBody(otpResendSchema), resendCreateAdminOtp);
router.put("/admins/:id", requireSuperAdmin, validateBody(adminUpdateSchema), updateAdmin);
router.delete("/admins/:id", requireSuperAdmin, deleteAdminAccount);

router.get("/notification-emails", requireSuperAdmin, listNotificationEmails);
router.post("/notification-emails", requireSuperAdmin, validateBody(notificationEmailCreateSchema), createNotificationEmail);
router.put("/notification-emails/:id", requireSuperAdmin, validateBody(notificationEmailUpdateSchema), updateNotificationEmail);
router.delete("/notification-emails/:id", requireSuperAdmin, deleteNotificationEmail);

router.get("/bookings", requirePermission("bookings"), listBookings);
router.get("/bookings/:id", requirePermission("bookings"), getBooking);
router.get("/bookings/:id/messages", requirePermission("bookings"), listBookingMessages);
router.post("/bookings/:id/messages", requirePermission("bookings"), sendBookingMessage);
router.post("/bookings/:id/retry-email", requirePermission("bookings"), retryBookingEmail);
router.patch("/bookings/:id/repaired", requirePermission("bookings"), markBookingRepaired);
router.delete("/bookings/:id", requirePermission("bookings"), deleteBooking);

router.get("/products", requirePermission("services", "featuredRepairs"), listProducts);
router.post("/products", requirePermission("services", "featuredRepairs"), validateBody(productSchema), createProduct);
router.put("/products/:id", requirePermission("services", "featuredRepairs"), validateBody(productSchema), updateProduct);
router.delete("/products/:id", requirePermission("services", "featuredRepairs"), deleteProduct);

router.get("/categories", requirePermission("services", "featuredRepairs"), listCategories);
router.post("/categories", requirePermission("services", "featuredRepairs"), validateBody(categorySchema), createCategory);
router.put("/categories/:id", requirePermission("services", "featuredRepairs"), validateBody(categorySchema), updateCategory);
router.delete("/categories/:id", requirePermission("services", "featuredRepairs"), deleteCategory);

router.get("/hero", requirePermission("services", "featuredRepairs", "about", "footer"), getHero);
router.put("/hero", requirePermission("services", "featuredRepairs", "about", "footer"), validateBody(heroSchema), upsertHero);

router.get("/offers", requirePermission("offers"), listOffers);
router.post("/offers", requirePermission("offers"), validateBody(offerSchema), createOffer);
router.put("/offers/:id", requirePermission("offers"), validateBody(offerSchema), updateOffer);
router.delete("/offers/:id", requirePermission("offers"), deleteOffer);

router.get("/auto-slider-banners", requirePermission("autoSliderBanners", "shopProducts"), listAutoSliderBanners);
router.post("/auto-slider-banners", requirePermission("autoSliderBanners"), createAutoSliderBanner);
router.put("/auto-slider-banners/:id", requirePermission("autoSliderBanners"), updateAutoSliderBanner);
router.delete("/auto-slider-banners/:id", requirePermission("autoSliderBanners"), deleteAutoSliderBanner);

router.get("/contact", requirePermission("footer"), getContact);
router.put("/contact", requirePermission("footer"), validateBody(contactSchema), upsertContact);

router.get("/site-content", requirePermission("gallery", "shopHighlights", "testimonials", "about", "footer"), listContent);
router.get("/site-content/:key", requirePermission("gallery", "shopHighlights", "testimonials", "about", "footer"), getContent);
router.put("/site-content/:key", requirePermission("gallery", "shopHighlights", "testimonials", "about", "footer"), validateBody(siteContentSchema), upsertContent);

router.get("/web-settings", requirePermission("webSettings"), getWebSettings);
router.get("/spaces/images", requirePermission("spaces"), spaces.list);
router.post("/spaces/images", requirePermission("spaces"), upload.single("image"), spaces.add);
router.patch("/spaces/images/:id", requirePermission("spaces"), spaces.edit);
router.put("/spaces/images/:id/file", requirePermission("spaces"), upload.single("image"), spaces.replace);
router.post("/spaces/images/:id/select", requirePermission("spaces"), spaces.select);
router.post("/web-settings/og-image", requirePermission("webSettings"), upload.single("image"), uploadOgImage);
router.post("/web-settings/og-image/from-spaces", requirePermission("webSettings"), requirePermission("spaces"), ogImageFromSpaces);
router.delete("/web-settings/og-image", requirePermission("webSettings"), deleteOgImage);
router.post("/web-settings/favicon", requirePermission("webSettings"), upload.single("image"), uploadFavicon);
router.post("/web-settings/favicon/from-spaces", requirePermission("webSettings"), requirePermission("spaces"), faviconFromSpaces);
router.delete("/web-settings/favicon", requirePermission("webSettings"), deleteFavicon);

router.post("/profile-image", upload.single("image"), updateProfileImage);
router.post("/upload/image", requirePermission("offers", "coupons", "shopHighlights", "services", "featuredRepairs", "gallery", "testimonials", "about", "footer", "projectParts", "projectSliders", "brandsSlider", "shopProducts", "autoSliderBanners", "webSettings", "invoices", "manageWhatsApp"), upload.single("image"), uploadImage);
router.post("/upload/images", requirePermission("offers", "shopHighlights", "services", "featuredRepairs", "gallery", "testimonials", "about", "footer", "projectParts", "projectSliders", "brandsSlider", "shopProducts", "autoSliderBanners", "webSettings", "invoices", "manageWhatsApp"), upload.array("images", 8), uploadImages);
router.delete("/upload/image", requirePermission("offers", "coupons", "shopHighlights", "services", "featuredRepairs", "gallery", "testimonials", "about", "footer", "projectParts", "projectSliders", "brandsSlider", "shopProducts", "autoSliderBanners", "webSettings", "invoices", "manageWhatsApp"), deleteUploadedImage);

module.exports = router;
