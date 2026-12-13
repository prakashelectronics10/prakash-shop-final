const express = require("express");
const { createHash, randomBytes } = require("node:crypto");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const multer = require("multer");
const sharp = require("sharp");
const Account = require("../models/CustomerAppAccount");
const Session = require("../models/CustomerAppSession");
const Challenge = require("../models/CustomerWhatsAppOtp");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { assertValidWhatsAppNumber, sendCustomerWhatsAppOtp, verifyCustomerWhatsAppOtp, getCustomerOtpDelivery, createAppOrderHistoryCredentials } = require("../services/customerWhatsAppOtpService");

const router = express.Router();
const purpose = "app-account";
const otpWindow = 15 * 60 * 1000;
const hash = (token) => createHash("sha256").update(token).digest("hex");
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
  await Session.create({ tokenHash: hash(token), account: account._id });
  respond(res, { token, profile: profile(account) });
}));

router.use(asyncHandler(async (req, _res, next) => {
  const token = /^Bearer ([\w-]{43})$/.exec(req.get("authorization") || "")?.[1];
  if (!token) throw new AppError("Sign in to access your account.", 401);
  const session = await Session.findOne({ tokenHash: hash(token) }).lean();
  if (!session) throw new AppError("Sign in to access your account.", 401);
  req.customerSession = session;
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
  res.status(204).end();
}));

module.exports = router;
