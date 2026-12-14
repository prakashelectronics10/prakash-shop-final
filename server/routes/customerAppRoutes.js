const express = require("express");
const { randomBytes } = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const multer = require("multer");
const sharp = require("sharp");
const Account = require("../models/CustomerAppAccount");
const { bookingCustomerMessages } = require("../utils/bookingCustomerMessages");
const Booking = require("../models/Booking");
const Session = require("../models/CustomerAppSession");
const Challenge = require("../models/CustomerWhatsAppOtp");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { hashCustomerSecret, resolveCustomerSession } = require("../services/customerAppSessionService");
const { bindInstallation, unbindInstallation, revokeSessionInstallations } = require("../services/customerPushInstallationService");
const { assertValidWhatsAppNumber, sendCustomerWhatsAppOtp, verifyCustomerWhatsAppOtp, getCustomerOtpDelivery, createAppOrderHistoryCredentials } = require("../services/customerWhatsAppOtpService");

const router = express.Router();
const purpose = "app-account";
const otpWindow = 15 * 60 * 1000;
const limit = (max) => rateLimit({ windowMs: otpWindow, limit: max, standardHeaders: "draft-7", legacyHeaders: false,
  message: { success: false, message: "Too many attempts. Please try again later." } });
const photo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

function nameOf(value) {
  if (typeof value !== "string" || value.trim().length < 2 || value.trim().length > 100) {
    throw new AppError("Enter a name between 2 and 100 characters.", 400);
  }
  return value.trim();
}

// The verified WhatsApp number stays on the account. A recipient can have
// a different contact number without changing ownership of order history.
const addressInput = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/),
  address: z.string().trim().min(1).max(500),
  pincode: z.string().trim().regex(/^\d{6}$/),
  landmark: z.string().trim().max(160).default(""),
}).strict();

const profile = (account) => ({
  name: account.name,
  phone: account.whatsappNumber,
  avatar: account.avatar || "",
  savedAddress: account.savedAddress || null,
});
const respond = (res, data) => res.json({ success: true, data });
const repairBookingFields = "status repairType createdAt updatedAt";
const repairBookingPageSize = 20;
const repairBookingDetails = (booking) => ({
  bookingId: String(booking._id),
  status: booking.status,
  repairType: booking.repairType,
  createdAt: booking.createdAt,
  updatedAt: booking.updatedAt,
});

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.post("/otp/send", limit(6), asyncHandler(async (req, res) => {
  const whatsappNumber = assertValidWhatsAppNumber(req.body?.phone);
  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId : "";
  if (challengeId && !/^[a-f0-9]{24}$/i.test(challengeId)) throw new AppError("Invalid verification session.", 400);
  const customerName = req.body?.name ? nameOf(req.body.name) : "";
  if (!challengeId && await Challenge.exists({ whatsappNumber, purpose,
    lastSentAt: { $gt: new Date(Date.now() - 45_000) } })) {
    throw new AppError("A code was requested recently. Try again in 45 seconds.", 429);
  }
  const result = await sendCustomerWhatsAppOtp({ whatsappNumber, purpose, customerName, resendChallengeId: challengeId });
  respond(res, result);
}));

router.post("/otp/status", limit(60), asyncHandler(async (req, res) => {
  const status = await getCustomerOtpDelivery({
    challengeId: req.body?.challengeId,
    whatsappNumber: req.body?.phone,
    purpose,
  });
  respond(res, { status });
}));

router.post("/otp/verify", limit(12), asyncHandler(async (req, res) => {
  const { challengeId, otp } = req.body || {};
  if (typeof challengeId !== "string" || !/^[a-f0-9]{24}$/i.test(challengeId) ||
      typeof otp !== "string" || !/^\d{6}$/.test(otp)) throw new AppError("Enter the six-digit WhatsApp code.", 400);
  const whatsappNumber = assertValidWhatsAppNumber(req.body?.phone);
  const challenge = await Challenge.findOne({ _id: challengeId, whatsappNumber, purpose }).select("customerName").lean();
  if (!challenge) throw new AppError("Request a fresh WhatsApp code.", 400);
  await verifyCustomerWhatsAppOtp({ challengeId, otp, whatsappNumber, purpose });
  let account = await Account.findOne({ whatsappNumber }).select("+avatar");
  if (!account && !challenge.customerName) throw new AppError("Create an account with your name and WhatsApp number first.", 400);
  if (!account) {
    try {
      account = await Account.findOneAndUpdate({ whatsappNumber },
        { $setOnInsert: { name: nameOf(challenge.customerName) } },
        { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }).select("+avatar");
    } catch (error) {
      if (error.code !== 11000) throw error;
      account = await Account.findOne({ whatsappNumber }).select("+avatar");
    }
  }

  const token = randomBytes(32).toString("base64url");
  await Session.create({ tokenHash: hashCustomerSecret(token), account: account._id });
  respond(res, { token, profile: profile(account) });
}));

router.put("/push-installations/:installationId", limit(120), asyncHandler(async (req, res) => {
  const session = await resolveCustomerSession(req, { optional: true });
  await bindInstallation(req.params.installationId, req.body, session);
  res.status(204).end();
}));

router.delete("/push-installations/:installationId", limit(120), asyncHandler(async (req, res) => {
  await unbindInstallation(req.params.installationId, req.body?.secret);
  res.status(204).end();
}));

router.use(asyncHandler(async (req, _res, next) => {
  req.customerSession = await resolveCustomerSession(req);
  next();
}));

router.post("/order-history", limit(20), (req, res) => {
  respond(res, createAppOrderHistoryCredentials(req.customerSession._id));
});

router.get("/profile", asyncHandler(async (req, res) => {
  const account = await Account.findById(req.customerSession.account).select("+avatar");
  if (!account) throw new AppError("Sign in to access your account.", 401);
  respond(res, profile(account));
}));

router.get("/repair-bookings", limit(120), asyncHandler(async (req, res) => {
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor))) {
    throw new AppError("Invalid repair booking page.", 400);
  }
  const customerId = req.customerSession.account;
  const account = await Account.findById(customerId).select("whatsappNumber").lean();
  if (!account) throw new AppError("Sign in to view your bookings.", 401);

  const ownership = [{ customerAppAccount: customerId }];
  const phone = account.whatsappNumber;
  if (/^[6-9]\d{9}$/.test(phone)) {
    ownership.push({
      customerAppAccount: null,
      customerPushVerifiedWhatsApp: true,
      whatsappNumber: { $in: [phone, `91${phone}`, `+91${phone}`] },
    });
  }

  const results = await Booking.find({
    $or: ownership,
    ...(cursor && { _id: { $lt: cursor } }),
  }).select(repairBookingFields).sort({ _id: -1 }).limit(repairBookingPageSize + 1).lean();
  const bookings = results.slice(0, repairBookingPageSize).map(repairBookingDetails);
  respond(res, {
    bookings,
    nextCursor: results.length > repairBookingPageSize ? bookings.at(-1).bookingId : "",
  });
}));

router.get("/repair-bookings/:bookingId", limit(120), asyncHandler(async (req, res) => {
  const bookingId = req.params.bookingId;
  if (!/^[a-f0-9]{24}$/i.test(bookingId)) throw new AppError("Repair booking not found.", 404);
  const customerId = req.customerSession.account;
  const booking = await Booking.findById(bookingId)
    .select(`customerAppAccount customerPushVerifiedWhatsApp whatsappNumber ${repairBookingFields} +customerMessages`)
    .lean();
  let ownsBooking = Boolean(booking?.customerAppAccount && String(booking.customerAppAccount) === String(customerId));
  if (!ownsBooking && !booking?.customerAppAccount && booking?.customerPushVerifiedWhatsApp) {
    const account = await Account.findById(customerId).select("whatsappNumber").lean();
    const phone = String(booking.whatsappNumber || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    ownsBooking = Boolean(account?.whatsappNumber && phone === account.whatsappNumber);
  }
  if (!ownsBooking) throw new AppError("Repair booking not found.", 404);
  const messages = bookingCustomerMessages(booking);
  respond(res, { ...repairBookingDetails(booking), ...(messages.length && { messages }) });
}));

router.patch("/profile", asyncHandler(async (req, res) => {
  const account = await Account.findByIdAndUpdate(req.customerSession.account, { name: nameOf(req.body?.name) },
    { new: true, runValidators: true }).select("+avatar");
  if (!account) throw new AppError("Sign in to access your account.", 401);
  respond(res, profile(account));
}));

router.put("/profile/address", limit(20), asyncHandler(async (req, res) => {
  const address = addressInput.safeParse(req.body);
  if (!address.success) throw new AppError("Check the name, phone, address and six-digit pincode.", 400);
  const account = await Account.findByIdAndUpdate(req.customerSession.account,
    { $set: { savedAddress: address.data } },
    { new: true, runValidators: true }).select("+avatar");
  if (!account) throw new AppError("Sign in to access your account.", 401);
  respond(res, profile(account));
}));

router.put("/profile/image", limit(20), photo.single("image"), asyncHandler(async (req, res) => {
  if (!req.file?.buffer?.length) throw new AppError("Select a profile photo.", 400);
  let image;
  try {
    image = await sharp(req.file.buffer, { limitInputPixels: 25_000_000 }).rotate()
      .resize(384, 384, { fit: "cover", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  } catch {
    throw new AppError("Upload a supported JPEG, PNG or WebP image under 5 MB.", 400);
  }
  const account = await Account.findByIdAndUpdate(req.customerSession.account,
    { avatar: `data:image/jpeg;base64,${image.toString("base64")}` }, { new: true }).select("+avatar");
  if (!account) throw new AppError("Sign in to access your account.", 401);
  respond(res, profile(account));
}));

router.delete("/session", asyncHandler(async (req, res) => {
  await Session.deleteOne({ _id: req.customerSession._id });
  await revokeSessionInstallations(req.customerSession._id);
  res.status(204).end();
}));

module.exports = router;
