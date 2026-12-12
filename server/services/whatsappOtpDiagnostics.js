const env = require("../config/env");
const { logger } = require("../utils/logger");
const { getActiveWhatsAppAccount } = require("./whatsappAccountService");
const { graphRequest } = require("./whatsappCloudApiService");

const normalizeWebhook = (value) => {
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/$/, "");
  } catch {
    return "";
  }
};

const read = (request) => graphRequest({ ...request, method: "GET", timeoutMs: 5000 })
  .catch((error) => ({ errorCode: Number(error.payload?.error?.code || 0), httpStatus: error.status || 0 }));

async function logWhatsAppOtpReadiness() {
  if (!env.whatsapp.enabled) return;
  const account = await getActiveWhatsAppAccount();
  if (!account) {
    logger.warn("whatsapp.otp_readiness", { senderConfigured: false });
    return;
  }
  const waba = { businessAccountId: account.businessAccountId, accessToken: account.accessToken };
  const expectedWebhook = normalizeWebhook(`${env.productionUrl}/api/whatsapp/webhook`);
  const appId = env.metaApp.appId;
  const appSecret = env.metaApp.appSecret;
  const [templates, wabaApps, phone, subscriptions] = await Promise.all([
    read({ ...waba, path: "message_templates", query: {
      name: env.whatsapp.templates.otp, fields: "name,language,status,category,quality_score", limit: 50,
    } }),
    read({ ...waba, path: "subscribed_apps" }),
    read({ phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, path: "", query: {
      fields: "code_verification_status,quality_rating,platform_type",
    } }),
    appId && appSecret
      ? read({ phoneNumberId: appId, accessToken: `${appId}|${appSecret}`, path: "subscriptions" }) : null,
  ]);
  const activeApp = wabaApps.data?.find((app) => String(app.whatsapp_business_api_data?.id || app.id || "") === String(appId));
  const webhook = subscriptions?.data?.find((subscription) => subscription.object === "whatsapp_business_account");
  const callback = normalizeWebhook(activeApp?.override_callback_uri || webhook?.callback_url);
  logger.info("whatsapp.otp_readiness", {
    senderConfigured: true,
    templateName: env.whatsapp.templates.otp,
    configuredLocale: env.whatsapp.templates.otpLanguage,
    templateLocales: templates.data?.filter((template) => template.name === env.whatsapp.templates.otp)
      .map(({ language, category, status, quality_score }) => ({ language, category, status, quality: quality_score?.score })),
    templateErrorCode: templates.errorCode,
    subscribedAppCount: wabaApps.data?.length,
    configuredAppSubscribed: Array.isArray(wabaApps.data) ? Boolean(activeApp) : undefined,
    wabaSubscriptionErrorCode: wabaApps.errorCode,
    messagesWebhookEnabled: webhook?.fields?.some((item) => (item.name || item) === "messages"),
    webhookTargetsStorefront: callback && expectedWebhook ? callback === expectedWebhook : undefined,
    appSubscriptionsErrorCode: subscriptions?.errorCode,
    phoneVerification: phone.code_verification_status,
    phoneQuality: phone.quality_rating,
    phonePlatform: phone.platform_type,
    phoneErrorCode: phone.errorCode,
  });
}

module.exports = { logWhatsAppOtpReadiness };
