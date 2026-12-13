const mongoose = require("mongoose");
const env = require("./env");
const { logger } = require("../utils/logger");
const { ensureAdminSessionIndexes, revokeAllAdminSessionsOnce } = require("../services/adminSessionService");

function isConnected() {
  return mongoose.connection.readyState === 1;
}

async function connectDB() {
  if (!env.mongoUri) {
    throw new Error("MONGODB_URI is missing. Add your MongoDB Atlas URI in server/.env.");
  }

  mongoose.set("strictQuery", true);
  mongoose.set("autoIndex", env.nodeEnv !== "production");
  mongoose.set("bufferCommands", false);
  await mongoose.connect(env.mongoUri, {
    connectTimeoutMS: 5000,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 30000,
    minPoolSize: 0,
    maxPoolSize: 10,
    maxIdleTimeMS: 30000,
  });

  logger.info("mongodb.connected", { host: mongoose.connection.host });
  await ensureAdminSessionIndexes();
  logger.info("mongodb.admin_session_indexes_ready");
  await require("../services/whatsappCheckoutIndexes").ensureWhatsAppCheckoutIndexes();
  logger.info("mongodb.whatsapp_checkout_indexes_ready");
  await require("../services/orderInvoiceService").ensureOrderInvoiceIndexes();
  logger.info("mongodb.order_invoice_indexes_ready");
  await require("../models/ProductReview").ensureReviewIndexes();
  await require("../models/Order").collection.createIndex({ customerAppAccount: 1 });
  await require("../models/Order").collection.createIndex({ "customer.whatsappNumber": 1 });
  await require("../models/ReviewWhatsAppOtp").createIndexes();
  await require("../models/Order").collection.createIndex({ invoiceWhatsAppNextAttemptAt: 1 }, { sparse: true });
  await require("../models/Order").collection.createIndex({ websiteWhatsAppNextAttemptAt: 1 }, { sparse: true });
  await require("../models/Order").collection.createIndex({ customerReviewNextAttemptAt: 1 }, { sparse: true });
  await require("../models/InvoiceSetting").collection.createIndex({ key: 1 }, { unique: true });
  await require("../models/WhatsAppDeliveryReceipt").collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await require("../models/WhatsAppMarketingCampaign").createIndexes();
  await require("../models/WhatsAppCustomerState").createIndexes();
  // Production disables autoIndex; create the analytics TTL and range indexes
  // explicitly, but do not let optional reporting delay/disable other workers.
  Promise.all([
    require("../models/WebsiteAnalyticsDaily").createIndexes(),
    require("../models/ProductAnalyticsDaily").createIndexes(),
    require("../models/CustomerAppAccount").createIndexes(),
    require("../models/CustomerAppSession").createIndexes(),
    require("../models/Order").collection.createIndex({ "items.productId": 1, paymentStatus: 1, paidAt: 1 }),
    require("../models/Order").collection.createIndex({ paymentStatus: 1, paidAt: 1 }),
    require("../models/Booking").collection.createIndex({ requestedAt: 1 }),
    require("../models/Booking").collection.createIndex({ customerAppAccount: 1, _id: -1 }),
    require("../models/Booking").collection.createIndex({ whatsappNumber: 1, _id: -1 },
      { partialFilterExpression: { customerPushVerifiedWhatsApp: true } }),
  ]).then(() => logger.info("mongodb.website_analytics_indexes_ready"))
    .catch((error) => logger.warn("mongodb.website_analytics_indexes_unavailable", { error: error.name }));
  const cleanup = await revokeAllAdminSessionsOnce();
  if (!cleanup.skipped) {
    logger.info("mongodb.admin_sessions_revoked_once", { modifiedCount: cleanup.modifiedCount });
  }
}

mongoose.connection.on("disconnected", () => {
  logger.warn("mongodb.disconnected");
});

mongoose.connection.on("error", (error) => {
  logger.error("mongodb.error", { error: error.message });
});

module.exports = connectDB;
module.exports.isConnected = isConnected;
