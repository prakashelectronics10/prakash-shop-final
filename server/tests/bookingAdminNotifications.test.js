const assert = require("node:assert/strict");
const test = require("node:test");
const Admin = require("../models/Admin");
const Booking = require("../models/Booking");
const Notification = require("../models/Notification");
const NotificationEmail = require("../models/NotificationEmail");
const WebSetting = require("../models/WebSetting");
const env = require("../config/env");

test("saved booking jobs retry rejected pushes without sending a second email or creating duplicate app alerts", async (t) => {
  const now = new Date();
  const admins = [
    { _id: "admin-a", email: "first-admin@example.test", adminAndroidAppAccess: true },
    { _id: "admin-b", email: "second-admin@example.test", adminAndroidAppAccess: true },
  ];
  const oldAdminEmail = env.adminEmail;
  env.adminEmail = admins[0].email;
  t.after(() => { env.adminEmail = oldAdminEmail; });
  const query = (result) => ({ select: () => ({ lean: async () => result }) });
  t.mock.method(Admin, "find", () => query(admins));
  t.mock.method(NotificationEmail, "find", () => query([]));
  t.mock.method(NotificationEmail, "updateMany", async () => {});
  t.mock.method(WebSetting, "findOne", () => ({ lean: async () => null }));

  const mail = require("../services/mailService");
  t.mock.method(mail, "isEmailConfigured", () => true);
  const sendMail = t.mock.method(mail, "sendMail", async () => ({ provider: "test", messageId: "email-accepted" }));
  const realtime = t.mock.method(require("../services/discussionSocket"), "emitNotificationToAdmins", () => {});
  let secondDeviceReady = false;
  const push = t.mock.method(require("../services/mobilePushService"), "sendPushToAdmins", async ([adminId], notification) => {
    assert.equal(notification.channelId, "bookings");
    assert.equal(notification.data.bookingId, "booking-1");
    return { sent: 1, tickets: [{ status: adminId === "admin-b" && !secondDeviceReady ? "error" : "ok" }] };
  });
  const { deliverNextAdminBookingNotification, sendBookingAdminNotification } = require("../services/bookingNotificationService");

  const stored = { _id: "booking-1", fullName: "Test customer", repairType: "Fan repair", bookingSource: "service",
    adminNotificationNextAttemptAt: now, emailNotification: { status: "queued" }, async save() {} };
  const alerts = new Map();
  t.mock.method(Notification, "findOne", async ({ targetAdmin }) => alerts.get(targetAdmin));
  const saveAlert = t.mock.method(Notification, "create", async (data) => {
    const alert = { ...data, _id: data.targetAdmin };
    alerts.set(data.targetAdmin, alert);
    return alert;
  });
  t.mock.method(Notification, "updateOne", async ({ _id }) => { delete alerts.get(_id).metadata.bookingPushPending; });
  t.mock.method(Notification, "countDocuments", async () => 1);
  t.mock.method(Booking, "findOneAndUpdate", async (filter, update) => {
    if (!stored.adminNotificationNextAttemptAt || stored.adminNotificationNextAttemptAt > filter.adminNotificationNextAttemptAt.$lte
      || stored.adminNotificationClaimUntil) return null;
    Object.assign(stored, update.$set);
    stored.adminNotificationAttempts = (stored.adminNotificationAttempts || 0) + update.$inc.adminNotificationAttempts;
    return stored;
  });
  t.mock.method(Booking, "updateOne", async (filter, update) => {
    assert.equal(filter.adminNotificationClaimUntil, stored.adminNotificationClaimUntil);
    Object.assign(stored, update.$set);
    for (const field of Object.keys(update.$unset)) delete stored[field];
  });

  assert.equal(await deliverNextAdminBookingNotification(now), true);
  assert.equal(await deliverNextAdminBookingNotification(now), false);
  assert.equal(stored.emailNotification.status, "sent");
  assert.equal(stored.adminAppNotifiedAt, undefined);
  assert.equal(alerts.get("admin-a").metadata.bookingPushPending, undefined);
  assert.equal(alerts.get("admin-b").metadata.bookingPushPending, true);
  assert.equal(realtime.mock.calls.filter(({ arguments: [, event] }) => event === "notification:new").length, 2);
  assert.deepEqual(sendMail.mock.calls.map(({ arguments: [message] }) => message.to).sort(), admins.map((admin) => admin.email));

  secondDeviceReady = true;
  const retry = stored.adminNotificationNextAttemptAt;
  assert.equal(await deliverNextAdminBookingNotification(retry), true);
  assert.equal(await deliverNextAdminBookingNotification(retry), false);
  assert.equal(stored.adminAppNotifiedAt, retry);
  assert.equal(saveAlert.mock.callCount(), 2);
  assert.equal(sendMail.mock.callCount(), 2);
  assert.equal(realtime.mock.calls.filter(({ arguments: [, event] }) => event === "notification:new").length, 2);
  assert.deepEqual(push.mock.calls.map(({ arguments: [[adminId]] }) => adminId), ["admin-a", "admin-b", "admin-b"]);

  const partial = { ...stored, emailNotification: { status: "partial", recipients: admins.map((admin) => admin.email),
    failedRecipients: [admins[1].email], logs: [] } };
  assert.equal((await sendBookingAdminNotification(partial)).delivered, true);
  assert.deepEqual(sendMail.mock.calls.slice(2).map(({ arguments: [message] }) => message.to), [admins[1].email]);
});
