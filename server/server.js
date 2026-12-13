const app = require("./app");
const connectDB = require("./config/db");
const env = require("./config/env");
const { validateRuntimeConfig } = require("./config/runtimeChecks");
const { logger } = require("./utils/logger");
const { logWhatsAppOtpReadiness } = require("./services/whatsappOtpDiagnostics");
const { setupDiscussionSocket } = require("./services/discussionSocket");
const { startDiscussionRetentionCleanup } = require("./services/discussionRetentionService");
const { startMetaCatalogWorker } = require("./services/metaCatalogWorker");
const { ensureMetaCatalogIndexes } = require("./services/metaCatalogService");
const { startOrderInvoiceWhatsAppWorker } = require("./services/orderInvoiceWhatsAppWorker");
const { startWebsiteCheckoutWhatsAppWorker } = require("./services/websiteCheckoutWhatsAppService");
const { startReviewWhatsAppWorker } = require("./services/reviewWhatsAppService");
const { startVoiceCleanup } = require("./services/whatsappVoiceService");
const { startBookingNotifications } = require("./services/bookingNotificationService");
const { startContentImageCleanup } = require("./services/contentImageCleanupService");
const { startWhatsAppMarketingWorker } = require("./services/whatsappMarketingCampaignService");
const { startCustomerPushWorker } = require("./services/customerPushService");

let server;

async function startServer() {
  validateRuntimeConfig();

  server = app.listen(env.port, () => {
    logger.info("server.listening", { port: env.port, nodeEnv: env.nodeEnv });
  });

  setupDiscussionSocket(server);
  startDiscussionRetentionCleanup();

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  connectDB().then(async () => {
    if (process.env.WHATSAPP_OTP_DIAGNOSTICS === "true") {
      void logWhatsAppOtpReadiness().catch((error) => logger.warn("whatsapp.otp_diagnostics_failed", { code: error.code }));
    }
    startOrderInvoiceWhatsAppWorker();
    startWebsiteCheckoutWhatsAppWorker();
    startReviewWhatsAppWorker();
    startVoiceCleanup();
    startBookingNotifications();
    startContentImageCleanup();
    startWhatsAppMarketingWorker();
    void startCustomerPushWorker().catch((error) => {
      logger.error("customer_push.indexes_unavailable", { code: error.code || error.name });
    });
    await ensureMetaCatalogIndexes();
    logger.info("mongodb.meta_catalog_indexes_ready");
    startMetaCatalogWorker();
  }).catch((error) => {
    logger.error("mongodb.initial_connection_failed", {
      error: error.message,
      action: "Server remains online with fallback public content. Fix MONGODB_URI or Atlas network access for admin/database features.",
    });
  });
}

startServer();

process.on("uncaughtException", (error) => {
  logger.error("process.uncaught_exception", { error: error.stack || error.message });
  if (server) {
    server.close(() => process.exit(1));
  } else {
    process.exit(1);
  }
});

process.on("unhandledRejection", (error) => {
  logger.error("process.unhandled_rejection", { error: error?.stack || error?.message || String(error) });
  if (server) {
    server.close(() => process.exit(1));
  } else {
    process.exit(1);
  }
});

process.on("SIGTERM", () => {
  if (server) {
    server.close(() => process.exit(0));
  }
});
