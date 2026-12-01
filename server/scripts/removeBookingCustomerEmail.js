const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const Notification = require("../models/Notification");
const WhatsAppConversation = require("../models/WhatsAppConversation");
const env = require("../config/env");

// The previous booking notification placed this line between phone and address.
const bookingEmailLine = /\nEmail: [^\r\n]*(?=\r?\nAddress: )/;
const bookingEmail = { customerEmail: { $exists: true } };
const notificationFields = ["metadata.customerEmail", "deepLinkData.customerEmail", "metadata.pushData.customerEmail"];
const draftField = "repairDraft.data.customerEmail";

function hasAnyField(fields) {
  return fields.map((field) => ({ [field]: { $exists: true } }));
}

function removeEmailLine(field) {
  const input = `$${field}`;
  return {
    $let: {
      vars: { emailLine: { $regexFind: { input: { $ifNull: [input, ""] }, regex: bookingEmailLine } } },
      in: { $cond: ["$$emailLine", { $replaceOne: { input, find: "$$emailLine.match", replacement: "" } }, input] },
    },
  };
}

async function removeBookingCustomerEmail({ dryRun = false } = {}) {
  const notifications = {
    type: "booking",
    $or: [...hasAnyField(notificationFields), { message: bookingEmailLine }, { body: bookingEmailLine }],
  };
  const drafts = { [draftField]: { $exists: true } };

  if (dryRun) {
    const [bookingCount, notificationCount, draftCount] = await Promise.all([
      Booking.collection.countDocuments(bookingEmail),
      Notification.collection.countDocuments(notifications),
      WhatsAppConversation.collection.countDocuments(drafts),
    ]);
    return { bookings: bookingCount, notifications: notificationCount, drafts: draftCount };
  }

  const results = await Promise.all([
    Booking.collection.updateMany(bookingEmail, { $unset: { customerEmail: 1 } }),
    Notification.collection.updateMany(notifications, [
      { $set: { message: removeEmailLine("message"), body: removeEmailLine("body") } },
      { $unset: notificationFields },
    ]),
    WhatsAppConversation.collection.updateMany(drafts, { $unset: { [draftField]: 1 } }),
  ]);
  return { bookings: results[0].modifiedCount, notifications: results[1].modifiedCount, drafts: results[2].modifiedCount };
}

async function main() {
  if (!env.mongoUri) throw new Error("MONGODB_URI is missing");
  const dryRun = process.argv.includes("--dry-run");
  await mongoose.connect(env.mongoUri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 7000 });
  const counts = await removeBookingCustomerEmail({ dryRun });
  console.log(dryRun ? "Records to clean" : "Records cleaned", counts);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Booking email cleanup failed (${error.code || error.name}).`);
    process.exitCode = 1;
  }).finally(() => mongoose.disconnect());
}

module.exports = { removeBookingCustomerEmail };
