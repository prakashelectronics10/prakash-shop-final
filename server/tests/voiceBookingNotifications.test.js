const test = require("node:test");
const assert = require("node:assert/strict");
const Admin = require("../models/Admin");
const Booking = require("../models/Booking");
const NotificationEmail = require("../models/NotificationEmail");
const WebSetting = require("../models/WebSetting");
const WhatsAppAccount = require("../models/WhatsAppAccount");
const WhatsAppConversation = require("../models/WhatsAppConversation");
const WhatsAppMessage = require("../models/WhatsAppMessage");
const env = require("../config/env");
const mail = require("../services/mailService");
const app = require("../services/mobileNotificationService");

const emails = [];
const appNotifications = [];
let appAvailable = true;
mail.isEmailConfigured = () => true;
mail.sendMail = async (message) => {
  emails.push(message.to);
  return { provider: "test", messageId: "email-1" };
};
app.notifyBookingCreated = async (booking) => {
  appNotifications.push(booking._id);
  if (!appAvailable) throw new Error("App unavailable");
};

const { deliverNextVoiceBookingNotification } = require("../services/bookingNotificationService");
const { createRepairBooking } = require("../services/whatsappRepairBookingService");

test("voice repair queues the WhatsApp confirmation and retries each failed channel without repeating delivered messages", async (t) => {
  const bookingId = "66b000000000000000000001";
  const originalAdminEmail = env.adminEmail;
  const originalWhatsAppEnabled = env.whatsapp.enabled;
  env.adminEmail = "voice-admin@example.com";
  env.whatsapp.enabled = true;
  t.after(() => { env.adminEmail = originalAdminEmail; env.whatsapp.enabled = originalWhatsAppEnabled; appAvailable = true; });

  let stored;
  t.mock.method(Booking, "create", async (data) => {
    if (stored) throw Object.assign(new Error("Duplicate"), { code: 11000 });
    stored = { ...data, async save() {} };
    return stored;
  });
  t.mock.method(Booking, "findById", async () => stored);
  t.mock.method(Booking, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter.bookingSource, "whatsapp-voice");
    if (!(stored.voiceNotificationNextAttemptAt <= filter.voiceNotificationNextAttemptAt.$lte) || stored.voiceNotificationClaimUntil) return null;
    Object.assign(stored, update.$set);
    stored.voiceNotificationAttempts = (stored.voiceNotificationAttempts || 0) + update.$inc.voiceNotificationAttempts;
    return stored;
  });
  t.mock.method(Booking, "updateOne", async (filter, update) => {
    assert.equal(filter.voiceNotificationClaimUntil, stored.voiceNotificationClaimUntil);
    Object.assign(stored, update.$set);
    for (const key of Object.keys(update.$unset)) delete stored[key];
  });
  const empty = { select: () => ({ lean: async () => [] }) };
  t.mock.method(Admin, "find", () => empty);
  t.mock.method(NotificationEmail, "find", () => empty);
  t.mock.method(NotificationEmail, "updateMany", async () => {});
  t.mock.method(WebSetting, "findOne", () => ({ lean: async () => null }));
  const account = { _id: "sender-account", phoneNumberId: "call-sender", accessToken: "fixture" };
  t.mock.method(WhatsAppAccount, "findOne", (filter) => {
    assert.deepEqual(filter, { phoneNumberId: account.phoneNumberId, isActive: true });
    return { lean: async () => account };
  });
  const conversation = { _id: "conversation", async save() {} };
  t.mock.method(WhatsAppConversation, "findOneAndUpdate", async () => conversation);
  t.mock.method(WhatsAppConversation, "findById", async () => conversation);
  t.mock.method(WhatsAppMessage, "findOne", () => ({ lean: async () => null }));
  const history = t.mock.method(WhatsAppMessage, "create", async (message) => ({ ...message, _id: "message" }));
  let acknowledged = false;
  const send = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(new URL(url).pathname, /\/call-sender\/messages$/);
    const payload = JSON.parse(options.body);
    assert.equal(payload.to, "919876543211");
    assert.equal(payload.type, "text");
    assert.match(payload.text.body, /Congratulations!/);
    assert.ok(payload.text.body.includes(bookingId));
    return Response.json(acknowledged ? { messages: [{ id: "wamid.voice-booking" }] } : {});
  });

  const details = { id: bookingId, data: { fullName: "Test Caller", phoneNumber: "9876543210",
    whatsappNumber: "919876543211", repairType: "Mixer" }, source: "whatsapp-voice", voicePhoneNumberId: account.phoneNumberId };
  assert.equal(await createRepairBooking(details), stored);
  assert.equal(await createRepairBooking(details), stored);
  assert.equal(stored.emailNotification.status, "queued");
  assert.deepEqual(emails, []);
  assert.deepEqual(appNotifications, []);
  assert.equal(send.mock.callCount(), 0);

  appAvailable = false;
  const start = stored.voiceNotificationNextAttemptAt;
  assert.equal(await deliverNextVoiceBookingNotification(start), true);
  assert.equal(await deliverNextVoiceBookingNotification(start), false);
  assert.deepEqual(emails, ["voice-admin@example.com"]);
  assert.deepEqual(appNotifications, [bookingId]);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(history.mock.callCount(), 0);
  assert.equal(stored.voiceWhatsAppSentAt, undefined);

  acknowledged = true;
  const retry = stored.voiceNotificationNextAttemptAt;
  assert.equal(await deliverNextVoiceBookingNotification(retry), true);
  assert.equal(send.mock.callCount(), 2);
  assert.equal(history.mock.callCount(), 1);
  assert.equal(history.mock.calls[0].arguments[0].waMessageId, "wamid.voice-booking");
  assert.equal(stored.voiceWhatsAppSentAt, retry);

  appAvailable = true;
  const appRetry = stored.voiceNotificationNextAttemptAt;
  assert.equal(await deliverNextVoiceBookingNotification(appRetry), true);
  assert.equal(await deliverNextVoiceBookingNotification(appRetry), false);
  assert.deepEqual(appNotifications, [bookingId, bookingId, bookingId]);
  assert.deepEqual(emails, ["voice-admin@example.com"]);
  assert.equal(send.mock.callCount(), 2);
  assert.equal(stored.voiceNotificationNextAttemptAt, undefined);
  assert.equal(stored.voiceNotificationAttempts, 3);
  assert.equal(stored.voiceAppNotifiedAt, appRetry);
});
