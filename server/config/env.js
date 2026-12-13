const path = require("path");
const dotenv = require("dotenv");
const { STOREFRONT_DOMAIN, STOREFRONT_ORIGIN } = require("./storefront");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const bool = (value, fallback = false) => {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
};

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const csv = (value, fallback = []) => {
  const items = String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? items : fallback;
};

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";
const forceSecureCookies = bool(process.env.FORCE_SECURE_COOKIES, false);

const env = {
  nodeEnv,
  port: number(process.env.PORT, 5000),
  productionDomain: process.env.PRODUCTION_DOMAIN || STOREFRONT_DOMAIN,
  productionUrl: process.env.PRODUCTION_URL || STOREFRONT_ORIGIN,
  frontendUrl: process.env.FRONTEND_URL || process.env.CLIENT_URL || process.env.PRODUCTION_URL || STOREFRONT_ORIGIN,
  mongoUri: process.env.MONGODB_URI || "",
  jwtSecret: process.env.JWT_SECRET || "",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "10y",
  cookieName: process.env.COOKIE_NAME || "prakash_admin_token",
  cookieMaxAgeMs: number(process.env.COOKIE_MAX_AGE_MS, 10 * 365 * 24 * 60 * 60 * 1000),
  // Local HTTP cannot store Secure / SameSite=None cookies. Keep lax + insecure in development.
  cookieSameSite: !isProduction && !forceSecureCookies
    ? (process.env.COOKIE_SAME_SITE_DEV || "lax")
    : (process.env.COOKIE_SAME_SITE || "lax"),
  cookieSecure: !isProduction && !forceSecureCookies
    ? false
    : bool(process.env.COOKIE_SECURE, isProduction),
  adminSessionBindIp: bool(process.env.ADMIN_SESSION_BIND_IP, false),
  otpExpiresMs: number(process.env.OTP_EXPIRES_MS, 5 * 60 * 1000),
  otpResendCooldownMs: number(process.env.OTP_RESEND_COOLDOWN_MS, 45 * 1000),
  otpMaxAttempts: number(process.env.OTP_MAX_ATTEMPTS, 5),
  otpMaxResends: number(process.env.OTP_MAX_RESENDS, 4),
  mail: {
    fromName: process.env.MAIL_FROM_NAME || "Prakash Electronics",
    replyTo: process.env.MAIL_REPLY_TO || process.env.MAIL_SUPPORT_EMAIL || "",
    supportEmail: process.env.MAIL_SUPPORT_EMAIL || process.env.MAIL_REPLY_TO || "",
    supportPhone: process.env.MAIL_SUPPORT_PHONE || "",
    websiteUrl: process.env.MAIL_WEBSITE_URL || process.env.PRODUCTION_URL || STOREFRONT_ORIGIN,
  },
  smtp: {
    host: process.env.SMTP_HOST || "",
    port: number(process.env.SMTP_PORT, 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || "",
    // Gmail app passwords are often pasted with spaces — strip them.
    pass: String(process.env.SMTP_PASS || "").replace(/\s+/g, ""),
    from: process.env.SMTP_FROM || process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL || "",
    enabled: bool(process.env.SMTP_ENABLED, true),
  },
  brevo: {
    apiKey: process.env.BREVO_API_KEY || "",
    from: process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL || "",
    fromName: process.env.BREVO_FROM_NAME || process.env.BREVO_SENDER_NAME || process.env.MAIL_FROM_NAME || "Prakash Electronics",
    apiUrl: process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email",
    enabled: bool(process.env.BREVO_ENABLED, true),
  },
  // Render installations can already have a CORS override listing only the former domain.
  corsOrigins: [...new Set([
    STOREFRONT_ORIGIN,
    "https://www.prakashelectronics.in",
    process.env.RENDER_EXTERNAL_URL,
    ...csv(process.env.CORS_ORIGINS, [
      "https://prakashshop.in",
      "https://www.prakashshop.in",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ]),
  ].filter(Boolean))],
  adminEmail: process.env.ADMIN_EMAIL || "",
  adminPassword: process.env.ADMIN_PASSWORD || "",
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
    folder: process.env.CLOUDINARY_FOLDER || "prakash-electronics",
  },
  googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash",
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID || "",
    keySecret: process.env.RAZORPAY_KEY_SECRET || "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  },
  firebase: {
    customerProjectId: process.env.CUSTOMER_FIREBASE_PROJECT_ID || "prakash-electronics",
    customerServiceAccountJson: process.env.CUSTOMER_FIREBASE_SERVICE_ACCOUNT_JSON || "",
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "",
    projectId: process.env.FIREBASE_PROJECT_ID || "",
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || "",
    privateKey: (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n"),
  },
  metaCatalog: {
    graphApiVersion: process.env.META_GRAPH_API_VERSION || "v26.0",
    catalogId: process.env.META_CATALOG_ID || "",
    accessToken: process.env.META_ACCESS_TOKEN || "",
    requestTimeoutMs: number(process.env.META_REQUEST_TIMEOUT_MS, 15000),
    workerIntervalMs: number(process.env.META_SYNC_WORKER_INTERVAL_MS, 15000),
    maxAttempts: number(process.env.META_SYNC_MAX_ATTEMPTS, 5),
    concurrency: Math.max(1, Math.min(5, number(process.env.META_SYNC_CONCURRENCY, 2))),
  },
  metaApp: {
    appId: process.env.META_APP_ID || "",
    appSecret: process.env.META_APP_SECRET || "",
  },
  pulseVoice: {
    enabled: bool(process.env.PULSE_VOICE_ENABLED, false),
    outboundEnabled: bool(process.env.PULSE_VOICE_OUTBOUND_ENABLED, false),
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "",
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || "",
    livekitUrl: process.env.LIVEKIT_URL || "",
    livekitKey: process.env.LIVEKIT_API_KEY || "",
    livekitSecret: process.env.LIVEKIT_API_SECRET || "",
    agentName: process.env.PULSE_VOICE_AGENT_NAME || "pulse-whatsapp-voice",
    provider: (process.env.PULSE_VOICE_PROVIDER || "gemini").trim().toLowerCase(),
    googleKey: (process.env.GOOGLE_API_KEY || "").trim(),
    geminiModel: (process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live").trim(),
    openaiKey: process.env.OPENAI_API_KEY || "",
    openaiModel: (process.env.OPENAI_REALTIME_MODEL || "gpt-realtime-2.1").trim(),
    maxDuration: Math.max(30, Math.min(1800, Math.trunc(number(process.env.MAX_CALL_DURATION_SECONDS || undefined, 600)))),
    maxConcurrent: Math.max(1, Math.min(25, Math.trunc(number(process.env.MAX_CONCURRENT_CALLS || undefined, 3)))),
  },
  whatsapp: {
    enabled: bool(process.env.WHATSAPP_ENABLED, false),
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || "",
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || "",
    webhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "",
    graphApiVersion: process.env.META_GRAPH_API_VERSION || "v26.0",
    requestTimeoutMs: number(process.env.WHATSAPP_REQUEST_TIMEOUT_MS, 15000),
    greetingCooldownHours: number(process.env.WHATSAPP_GREETING_COOLDOWN_HOURS, 24),
    customerOtpExpiresMs: number(process.env.WHATSAPP_CUSTOMER_OTP_EXPIRES_MS, 5 * 60 * 1000),
    customerOtpResendCooldownMs: number(process.env.WHATSAPP_CUSTOMER_OTP_RESEND_MS, 45 * 1000),
    customerOtpMaxAttempts: number(process.env.WHATSAPP_CUSTOMER_OTP_MAX_ATTEMPTS, 5),
    customerOtpMaxResends: number(process.env.WHATSAPP_CUSTOMER_OTP_MAX_RESENDS, 4),
    verifiedTokenTtlMs: number(process.env.WHATSAPP_VERIFIED_TOKEN_TTL_MS, 15 * 60 * 1000),
    templates: {
      otp: process.env.WHATSAPP_TEMPLATE_OTP || "pulse_otp_verify",
      otpLanguage: process.env.WHATSAPP_TEMPLATE_OTP_LANG || "en_GB",
      bookingConfirm: process.env.WHATSAPP_TEMPLATE_BOOKING_CONFIRM || "booking_confirmation",
      bookingConfirmLanguage: process.env.WHATSAPP_TEMPLATE_BOOKING_CONFIRM_LANG || "en",
      orderConfirm: process.env.WHATSAPP_TEMPLATE_ORDER_CONFIRM || "order_confirmation",
      orderConfirmLanguage: process.env.WHATSAPP_TEMPLATE_ORDER_CONFIRM_LANG || "en",
      orderInvoice: process.env.WHATSAPP_TEMPLATE_ORDER_INVOICE || "purchase_receipt_3",
      orderInvoiceLanguage: process.env.WHATSAPP_TEMPLATE_ORDER_INVOICE_LANG || "en_US",
      paymentFailed: process.env.WHATSAPP_TEMPLATE_PAYMENT_FAILED || "payment_unsuccessful",
      paymentFailedLanguage: process.env.WHATSAPP_TEMPLATE_PAYMENT_FAILED_LANG || "en",
      paymentReceived: process.env.WHATSAPP_TEMPLATE_PAYMENT_RECEIVED || "payment_recieved",
      paymentReceivedLanguage: process.env.WHATSAPP_TEMPLATE_PAYMENT_RECEIVED_LANG || "en_US",
      orderShipment: process.env.WHATSAPP_TEMPLATE_ORDER_SHIPMENT || "order_shipment",
      orderShipmentLanguage: process.env.WHATSAPP_TEMPLATE_ORDER_SHIPMENT_LANG || "en",
      customerProductReview: process.env.WHATSAPP_TEMPLATE_CUSTOMER_PRODUCT_REVIEW || "customer_product_review",
      customerProductReviewLanguage: process.env.WHATSAPP_TEMPLATE_CUSTOMER_PRODUCT_REVIEW_LANG || "en",
      productReviewAlert: process.env.WHATSAPP_TEMPLATE_PRODUCT_REVIEW_ALERT || "product_review_alert",
      productReviewAlertLanguage: process.env.WHATSAPP_TEMPLATE_PRODUCT_REVIEW_ALERT_LANG || "en",
    },
  },
};

module.exports = env;
