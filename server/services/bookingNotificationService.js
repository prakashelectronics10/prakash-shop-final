const Admin = require("../models/Admin");
const Booking = require("../models/Booking");
const NotificationEmail = require("../models/NotificationEmail");
const WebSetting = require("../models/WebSetting");
const WhatsAppAccount = require("../models/WhatsAppAccount");
const env = require("../config/env");
const { logger } = require("../utils/logger");
const { normalizeSettings } = require("../utils/webSettings");
const { isEmailConfigured: isEmailProviderConfigured, sendMail } = require("./mailService");
const { notifyBookingCreated: notifyMobileBookingCreated } = require("./mobileNotificationService");

const MAX_EMAIL_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [0, 1500, 5000];
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function uniqueEmails(items) {
  return [...new Set(items.map(normalizeEmail).filter(Boolean))];
}

function formatDateTime(value) {
  const date = value ? new Date(value) : new Date();
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function statusLabel(status) {
  return status === "repaired" ? "Repaired" : "Pending";
}

function emailHeaders(bookingId, type) {
  return {
    "X-Entity-Ref-ID": `booking-${bookingId}-${type}`,
  };
}

function optimizedImageUrl(url = "", width = 360) {
  if (!url.includes("/image/upload/")) return url;
  if (/\/image\/upload\/[^/]*w_\d+/i.test(url)) return url;
  return url.replace("/image/upload/", `/image/upload/f_auto,q_auto,w_${width},c_limit/`);
}

function row(label, value) {
  return `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #dbeafe;color:#64748b;font-size:13px;width:42%;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:10px 0;border-bottom:1px solid #dbeafe;color:#0f172a;font-size:14px;font-weight:700;vertical-align:top;">${escapeHtml(value || "Not provided")}</td>
    </tr>
  `;
}

function bookingProducts(booking) {
  const items = Array.isArray(booking.products)
    ? booking.products.filter((item) => item && item.productName)
    : [];
  if (items.length) return items;
  if (!booking.productName) return [];
  return [{
    productName: booking.productName,
    productCategory: booking.productCategory,
    productImageUrl: booking.productImageUrl,
    quantity: 1,
    price: null,
  }];
}

function productNameSummary(booking) {
  const items = bookingProducts(booking);
  if (!items.length) return booking.repairType || "Repair booking";
  if (items.length === 1) return items[0].productName || booking.repairType || "Repair booking";
  const names = items
    .slice(0, 4)
    .map((item) => `${item.productName}${Number(item.quantity || 1) > 1 ? ` x${item.quantity}` : ""}`)
    .join(", ");
  return `${items.length} products: ${names}${items.length > 4 ? "..." : ""}`;
}

function productCategorySummary(booking) {
  const categories = [...new Set(bookingProducts(booking).map((item) => item.productCategory).filter(Boolean))];
  return categories.join(", ") || booking.productCategory || "";
}

function productTextLines(booking) {
  const items = bookingProducts(booking);
  if (!items.length) return [];
  return ["Products Details:", ...items.map((item, index) => `${index + 1}. ${item.productName}`)];
}

function productCardsBlock(booking) {
  const items = bookingProducts(booking);
  if (!items.length) return "";

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
      <tr>
        <td>
          <h3 style="margin:0 0 12px;color:#0f172a;font-size:16px;">Products Details</h3>
          ${items
            .map((item, index) => {
              const image = item.productImageUrl ? optimizedImageUrl(item.productImageUrl, 220) : "";
              const quantity = Number(item.quantity || 1);
              return `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;border:1px solid #dbeafe;border-radius:16px;background:#f8fbff;overflow:hidden;">
                  <tr>
                    <td width="92" style="width:92px;padding:10px;vertical-align:top;background:#eff6ff;">
                      ${image
                        ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(item.productName)}" width="72" height="72" style="display:block;width:72px;height:72px;object-fit:contain;border-radius:12px;background:#ffffff;border:1px solid #bfdbfe;" />`
                        : `<div style="width:72px;height:72px;border-radius:12px;background:#dbeafe;color:#0369a1;line-height:72px;text-align:center;font-size:11px;font-weight:800;border:1px solid #bfdbfe;">No image</div>`
                      }
                    </td>
                    <td style="padding:12px 14px;vertical-align:top;">
                      <div style="display:inline-block;min-width:24px;margin-bottom:6px;border-radius:999px;background:#dbeafe;color:#0369a1;padding:4px 8px;font-size:12px;font-weight:900;">${index + 1}</div>
                      <div style="color:#0f172a;font-size:15px;font-weight:800;line-height:1.35;">${escapeHtml(item.productName)}</div>
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;">
                        <tr>
                          <td style="color:#475569;font-size:12px;line-height:1.45;vertical-align:bottom;">${escapeHtml(item.productCategory || "Product")}</td>
                          <td align="right" style="vertical-align:bottom;">
                            <span style="display:inline-block;border-radius:999px;background:#dbeafe;color:#0369a1;padding:5px 9px;font-size:12px;font-weight:900;white-space:nowrap;">Qty ${quantity}</span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              `;
            })
            .join("")}
        </td>
      </tr>
    </table>
  `;
}

async function getBrandAssets() {
  const settings = await WebSetting.findOne({ key: "global" }).lean().catch(() => null);
  const normalized = normalizeSettings(settings);
  return {
    logoUrl: normalized.appleTouchIcon.url || normalized.favicon.url || normalized.ogImage.url || "",
    ogImageUrl: normalized.ogImage.url || "",
  };
}

async function getAdminNotificationRecipients() {
  const configured = await NotificationEmail.find({}).select("email isEnabled").lean();
  const admins = await Admin.find({ isActive: true }).select("email").lean();
  const disabled = new Set(configured.filter((item) => item.isEnabled === false).map((item) => normalizeEmail(item.email)));
  const enabledConfigured = configured
    .filter((item) => item.isEnabled !== false)
    .map((item) => item.email);

  return uniqueEmails([env.adminEmail, ...admins.map((admin) => admin.email), ...enabledConfigured])
    .filter((email) => !disabled.has(email));
}

function isEmailConfigured() {
  return isEmailProviderConfigured();
}

function imagePreviewBlock(booking) {
  const previews = [];
  if (!bookingProducts(booking).length && booking.productImageUrl) {
    previews.push({ label: "Product image", url: optimizedImageUrl(booking.productImageUrl) });
  }
  (booking.images || []).forEach((image, index) => {
    if (image.url) previews.push({ label: `Uploaded image ${index + 1}`, url: optimizedImageUrl(image.url) });
  });
  if (booking.imageUrl && !booking.images?.some((image) => image.url === booking.imageUrl)) {
    previews.push({ label: "Uploaded image", url: optimizedImageUrl(booking.imageUrl) });
  }

  if (!previews.length) return "";

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
      <tr>
        <td>
          <h3 style="margin:0 0 12px;color:#0f172a;font-size:16px;">Image Preview</h3>
          ${previews
            .map((item) => `
              <div style="display:inline-block;width:154px;margin:0 10px 12px 0;vertical-align:top;">
                <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.label)}" width="154" style="display:block;width:154px;max-width:154px;height:112px;object-fit:cover;border-radius:14px;border:1px solid #bfdbfe;background:#eff6ff;" />
                <div style="padding-top:6px;color:#64748b;font-size:12px;">${escapeHtml(item.label)}</div>
              </div>
            `)
            .join("")}
        </td>
      </tr>
    </table>
  `;
}

function serviceCardBlock(service) {
  if (!service?.title) return "";

  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;border:1px solid #bfdbfe;border-radius:14px;background:#f5f9ff;">
      <tr>
        <td style="padding:16px 18px;">
          <div style="margin-bottom:5px;color:#1d4ed8;font-size:12px;font-weight:700;">Selected service</div>
          <div style="color:#0f172a;font-size:17px;font-weight:700;line-height:1.35;">${escapeHtml(service.title)}</div>
          ${service.category ? `<div style="margin-top:4px;color:#475569;font-size:13px;line-height:1.45;">${escapeHtml(service.category)}</div>` : ""}
        </td>
      </tr>
    </table>
  `;
}

function renderAdminBookingEmail({ booking, logoUrl }) {
  const bookingDate = formatDateTime(booking.requestedAt || booking.createdAt);
  const service = booking.service?.title ? booking.service : null;
  const productName = productNameSummary(booking);
  const subjectLine = `New booking from ${booking.fullName || "customer"}`;

  return {
    subject: `New Booking Request - ${service?.title || productName}`,
    text: [
      subjectLine,
      `Customer: ${booking.fullName}`,
      `Phone: ${booking.phoneNumber}`,
      `WhatsApp: ${booking.whatsappNumber}`,
      `Address: ${booking.address}`,
      `Pincode: ${booking.pincode || "Not provided"}`,
      `Landmark: ${booking.landmark || "Not provided"}`,
      ...(service
        ? [`Selected service: ${service.title}`, ...(service.category ? [`Service category: ${service.category}`] : []), `Requested work: ${productName}`]
        : [`Repair/Product: ${productName}`]),
      ...productTextLines(booking),
      `Message: ${booking.message || "No message"}`,
      `Booking date: ${bookingDate}`,
      `Status: ${statusLabel(booking.status)}`,
      `Source: ${booking.bookingSource || "manual"}`,
      `Booking ID: ${booking._id}`,
      ...(booking.images || []).filter((image) => image.url).map((image, i) => `Photo ${i + 1}: ${image.url}`),
    ].join("\n"),
    html: `
      <div style="margin:0;padding:0;background:#eaf4ff;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eaf4ff;padding:24px 10px;">
          <tr>
            <td align="center">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px;background:#ffffff;border:1px solid #bfdbfe;border-radius:22px;overflow:hidden;box-shadow:0 20px 50px rgba(30,64,175,0.14);">
                <tr>
                  <td style="background:#0f6fdc;padding:26px 28px;color:#ffffff;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="vertical-align:middle;">
                          ${logoUrl ? `<img src="${escapeHtml(logoUrl)}" width="52" height="52" alt="Prakash Electronics" style="display:block;border-radius:14px;background:#ffffff;padding:4px;" />` : `<div style="width:52px;height:52px;border-radius:14px;background:#ffffff;color:#0f6fdc;line-height:52px;text-align:center;font-weight:900;">PE</div>`}
                        </td>
                        <td style="padding-left:14px;vertical-align:middle;">
                          <div style="font-size:12px;text-transform:uppercase;letter-spacing:1.5px;opacity:.85;">Prakash Electronics</div>
                          <h1 style="margin:4px 0 0;font-size:24px;line-height:1.25;">New Booking Request</h1>
                        </td>
                        <td align="right" style="vertical-align:middle;">
                          <span style="display:inline-block;border-radius:999px;background:#dbeafe;color:#075985;padding:8px 12px;font-size:12px;font-weight:800;">${escapeHtml(statusLabel(booking.status))}</span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <tr>
                  <td style="padding:26px 28px;">
                    <div style="background:#f8fbff;border:1px solid #dbeafe;border-radius:18px;padding:18px;">
                      <h2 style="margin:0 0 8px;font-size:20px;color:#0f172a;">${escapeHtml(productName)}</h2>
                      <p style="margin:0;color:#475569;font-size:14px;">Booking ID: <strong>${escapeHtml(booking._id)}</strong></p>
                    </div>

                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
                      ${row("Customer Name", booking.fullName)}
                      ${row("Phone Number", booking.phoneNumber)}
                      ${row("WhatsApp Number", booking.whatsappNumber)}
                      ${row("Location / Address", booking.address)}
                      ${row("Pincode", booking.pincode)}
                      ${row("Landmark", booking.landmark || "Not provided")}
                      ${row(service ? "Requested Work" : "Product / Repair Name", productName)}
                      ${service ? "" : row("Product Category", productCategorySummary(booking))}
                      ${row("Booking Message", booking.message || "No message")}
                      ${row("Booking Date / Time", bookingDate)}
                      ${row("Booking Source", booking.bookingSource || "manual")}
                    </table>

                    ${serviceCardBlock(service)}
                    ${productCardsBlock(booking)}
                    ${imagePreviewBlock(booking)}

                    <div style="margin-top:22px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:18px;padding:16px;color:#1e3a8a;font-size:13px;line-height:1.6;">
                      Open this booking in the admin panel to update its status or contact the customer.
                    </div>
                  </td>
                </tr>

                <tr>
                  <td style="padding:18px 28px;background:#f8fbff;color:#64748b;font-size:12px;text-align:center;">
                    Prakash Electronics and Electricals - Professional repair booking notification
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </div>
    `,
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function recipientKey(email) {
  return Buffer.from(normalizeEmail(email)).toString("base64url").slice(0, 96);
}

function appendLog(booking, entry) {
  booking.emailNotification.logs = [
    ...(booking.emailNotification.logs || []),
    {
      at: new Date(),
      ...entry,
    },
  ].slice(-40);
}

function notificationIdempotencyKey(booking, recipient) {
  return `booking-${booking._id}-admin-${recipientKey(recipient)}`;
}

async function sendRecipientWithRetry({ booking, recipient, template }) {
  for (let attempt = 1; attempt <= MAX_EMAIL_ATTEMPTS; attempt += 1) {
    try {
      if (attempt > 1) {
        appendLog(booking, { recipient, status: "retrying", attempt });
      }
      const info = await sendMail({
        to: recipient,
        subject: template.subject,
        text: template.text,
        html: template.html,
        replyTo: env.mail?.replyTo || undefined,
        headers: emailHeaders(booking._id, "admin-notification"),
        idempotencyKey: notificationIdempotencyKey(booking, recipient),
        tags: [
          { name: "type", value: "booking_notification" },
          { name: "booking", value: String(booking._id).slice(0, 48) },
        ],
      }, { maxAttempts: 1 });
      appendLog(booking, {
        recipient,
        status: "sent",
        provider: info.provider || "brevo",
        messageId: info.messageId || "",
        attempt,
      });
      return { recipient, ok: true, provider: info.provider || "brevo", messageId: info.messageId || "" };
    } catch (error) {
      if (attempt >= MAX_EMAIL_ATTEMPTS) {
        appendLog(booking, {
          recipient,
          status: "failed",
          error: error.message || "Email delivery failed",
          attempt,
        });
        return { recipient, ok: false, error: error.message || "Email delivery failed" };
      }
      await wait(RETRY_DELAYS_MS[attempt] || 5000);
    }
  }

  return { recipient, ok: false, error: "Email delivery failed" };
}

async function markRecipientsDelivered(recipients) {
  if (!recipients.length) return;
  await NotificationEmail.updateMany(
    { email: { $in: recipients } },
    { $set: { lastDeliveryAt: new Date() } },
  ).catch(() => undefined);
}

async function sendBookingAdminNotification(booking) {
  if (booking.emailNotification?.status === "sent") {
    return { delivered: true, skipped: true };
  }

  const previous = booking.toObject?.().emailNotification || booking.emailNotification || {};
  booking.emailNotification = {
    ...previous,
    status: Number(previous.attempts || 0) > 0 ? "retrying" : "pending",
    attemptedAt: new Date(),
    attempts: Number(previous.attempts || 0) + 1,
    failedRecipients: [],
    error: "",
  };

  if (!isEmailConfigured()) {
    booking.emailNotification.status = "not_configured";
    booking.emailNotification.error = "Brevo email settings are not configured";
    await booking.save();
    return { delivered: false, reason: "email_not_configured" };
  }

  const recipients = await getAdminNotificationRecipients();
  booking.emailNotification.recipients = recipients;
  if (!recipients.length) {
    booking.emailNotification.status = "not_configured";
    booking.emailNotification.error = "No enabled admin notification recipients";
    await booking.save();
    return { delivered: false, reason: "no_recipients" };
  }

  try {
    const assets = await getBrandAssets();
    const template = renderAdminBookingEmail({ booking, logoUrl: assets.logoUrl });
    const alreadySent = new Map((previous.logs || [])
      .filter((entry) => entry.status === "sent")
      .map((entry) => [entry.recipient, { recipient: entry.recipient, ok: true, provider: entry.provider, messageId: entry.messageId }]));
    if (previous.status === "partial") {
      for (const recipient of previous.recipients || []) {
        if (!previous.failedRecipients?.includes(recipient) && !alreadySent.has(recipient)) {
          alreadySent.set(recipient, { recipient, ok: true, provider: previous.provider });
        }
      }
    }
    const results = await Promise.all(
      recipients.map((recipient) => alreadySent.get(recipient) || sendRecipientWithRetry({ booking, recipient, template })),
    );
    const sent = results.filter((result) => result.ok);
    const failed = results.filter((result) => !result.ok);

    booking.emailNotification.status = failed.length
      ? sent.length
        ? "partial"
        : "failed"
      : "sent";
    booking.emailNotification.sentAt = sent.length ? new Date() : booking.emailNotification.sentAt;
    booking.emailNotification.messageId = sent.map((item) => item.messageId).filter(Boolean).join(", ");
    booking.emailNotification.provider = sent.map((item) => item.provider).filter(Boolean)[0] || "";
    booking.emailNotification.failedRecipients = failed.map((item) => item.recipient);
    booking.emailNotification.error = failed.map((item) => `${item.recipient}: ${item.error}`).join("; ");
    await booking.save();
    await markRecipientsDelivered(sent.map((item) => item.recipient));
    return { delivered: failed.length === 0, partial: Boolean(sent.length && failed.length), results };
  } catch (error) {
    booking.emailNotification.status = "failed";
    booking.emailNotification.error = error.message || "Email delivery failed";
    appendLog(booking, { status: "failed", error: booking.emailNotification.error, attempt: booking.emailNotification.attempts });
    await booking.save();
    return { delivered: false, reason: "send_failed", error };
  }
}

async function deliverVoiceBookingWhatsApp(booking) {
  const phoneNumberId = booking.voiceWhatsAppPhoneNumberId;
  if (!phoneNumberId || booking.voiceWhatsAppSentAt) return true;
  if (!env.whatsapp.enabled) return false;
  const account = await WhatsAppAccount.findOne({ phoneNumberId, isActive: true }).lean();
  if (!account) return false;
  const voice = env.pulseVoice;
  const accessToken = phoneNumberId === voice.phoneNumberId && voice.accessToken ? voice.accessToken : account.accessToken;
  const { sendBookingConfirmationWhatsApp } = require("./whatsappTransactionalService");
  const result = await sendBookingConfirmationWhatsApp({ booking, senderAccount: { ...account, accessToken } });
  return result.ok;
}

const adminDeliveryFields = {
  next: "adminNotificationNextAttemptAt", claim: "adminNotificationClaimUntil",
  attempts: "adminNotificationAttempts", app: "adminAppNotifiedAt",
};
const voiceDeliveryFields = {
  next: "voiceNotificationNextAttemptAt", claim: "voiceNotificationClaimUntil",
  attempts: "voiceNotificationAttempts", app: "voiceAppNotifiedAt",
};

async function deliverNextBookingNotification(now, fields, voice = false) {
  const claimUntil = new Date(+now + 5 * 60_000);
  const booking = await Booking.findOneAndUpdate({
    ...(voice && { bookingSource: "whatsapp-voice" }),
    [fields.next]: { $lte: now },
    $or: [{ [fields.claim]: null }, { [fields.claim]: { $lte: now } }],
  }, { $set: { [fields.claim]: claimUntil }, $inc: { [fields.attempts]: 1 } },
  { new: true, sort: { [fields.next]: 1 }, timestamps: false });
  if (!booking) return false;

  const [appResult, emailResult, whatsappResult] = await Promise.allSettled([
    booking[fields.app] ? undefined : notifyMobileBookingCreated(booking),
    sendBookingAdminNotification(booking),
    voice ? deliverVoiceBookingWhatsApp(booking) : true,
  ]);
  const emailComplete = emailResult.status === "fulfilled" && emailResult.value.delivered;
  const whatsappComplete = whatsappResult.status === "fulfilled" && whatsappResult.value === true;
  const complete = appResult.status === "fulfilled" && emailComplete && whatsappComplete;
  const update = { $unset: { [fields.claim]: 1 }, $set: {} };
  if (appResult.status === "fulfilled" && !booking[fields.app]) update.$set[fields.app] = now;
  if (voice && whatsappComplete && booking.voiceWhatsAppPhoneNumberId && !booking.voiceWhatsAppSentAt) update.$set.voiceWhatsAppSentAt = now;
  if (complete || booking[fields.attempts] >= 5) {
    update.$unset[fields.next] = 1;
    if (!complete) logger.warn("booking.notification_exhausted", { bookingId: String(booking._id),
      emailComplete, appComplete: appResult.status === "fulfilled", whatsappComplete });
  } else {
    update.$set[fields.next] = new Date(+now + 60_000);
  }
  if (!Object.keys(update.$set).length) delete update.$set;
  await Booking.updateOne({ _id: booking._id, [fields.claim]: claimUntil }, update, { timestamps: false });
  return true;
}

const deliverNextAdminBookingNotification = (now = new Date()) => deliverNextBookingNotification(now, adminDeliveryFields);
const deliverNextVoiceBookingNotification = (now = new Date()) => deliverNextBookingNotification(now, voiceDeliveryFields, true);

function startBookingNotificationWorker(deliver, fields) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      for (let count = 0; count < 5; count += 1) if (!await deliver()) break;
    } catch {
      logger.warn("booking.notification_worker_failed", { schedule: fields.next });
    } finally {
      running = false;
    }
  };
  setInterval(run, 5000).unref();
  void Booking.collection.createIndex({ [fields.next]: 1 }, { sparse: true })
    .catch(() => logger.warn("booking.notification_index_failed", { schedule: fields.next }));
  void run();
}

let workersStarted = false;
function startBookingNotifications() {
  if (workersStarted) return;
  workersStarted = true;
  startBookingNotificationWorker(deliverNextAdminBookingNotification, adminDeliveryFields);
  startBookingNotificationWorker(deliverNextVoiceBookingNotification, voiceDeliveryFields);
}

module.exports = {
  getAdminNotificationRecipients,
  renderAdminBookingEmail,
  sendBookingAdminNotification,
  startBookingNotifications,
  deliverNextAdminBookingNotification,
  deliverNextVoiceBookingNotification,
};
