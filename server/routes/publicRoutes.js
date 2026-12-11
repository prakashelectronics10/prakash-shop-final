const express = require("express");
const rateLimit = require("express-rate-limit");
const {
  getSite,
  getProducts,
  getProductBySlug,
  trackFormSubmit,
  validateBookingAddress,
  suggestBookingAddresses,
  createBooking,
  createContactMessage,
} = require("../controllers/publicController");
const {
  sendWhatsAppOtp,
  verifyWhatsAppOtp,
  getWhatsAppOtpDelivery,
} = require("../controllers/customerWhatsAppOtpController");
const { upload } = require("../controllers/uploadController");

const router = express.Router();
const whatsappOtpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many WhatsApp code requests. Please try again later." },
});
const whatsappOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many verification attempts. Please try again later." },
});
const whatsappOtpDeliveryLimiter = rateLimit({
  windowMs: 60000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false,
});

router.get("/site", getSite);
router.get("/products", getProducts);
router.get("/products/:slug", getProductBySlug);
router.post("/contact", createContactMessage);
router.post("/validate-address", validateBookingAddress);
router.post("/suggest-addresses", suggestBookingAddresses);
router.post("/whatsapp-otp/send", whatsappOtpSendLimiter, sendWhatsAppOtp);
router.post("/whatsapp-otp/verify", whatsappOtpVerifyLimiter, verifyWhatsAppOtp);
router.post("/whatsapp-otp/status", whatsappOtpDeliveryLimiter, getWhatsAppOtpDelivery);
router.post("/bookings", upload.array("images", 8), createBooking);

const { trackPageView } = require("../controllers/websiteAnalyticsController");
const analyticsRouter = express.Router();
const trackingLimiter = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false });
analyticsRouter.post("/page-view", trackingLimiter, trackPageView);
analyticsRouter.post("/form-submit", trackFormSubmit);

module.exports = { publicRouter: router, analyticsRouter };
