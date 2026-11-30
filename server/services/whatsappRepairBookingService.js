const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const { downloadInboundMedia } = require("./whatsappMediaService");
const { uploadBuffer } = require("./cloudinaryService");
const { validateEmailDeliverability } = require("../utils/validateEmail");
const { enqueueBookingNotification } = require("./bookingNotificationService");
const { logger } = require("../utils/logger");

const fieldLimits = { fullName: 120, customerEmail: 254, phoneNumber: 20, repairType: 200,
  address: 500, pincode: 6, landmark: 200, message: 1000 };
const requiredFields = {
  fullName: "naam",
  customerEmail: "email address",
  phoneNumber: "10-digit contact number",
  repairType: "kis item ki repair chahiye",
  address: "service address",
  pincode: "6-digit PIN code",
};

function isRepairRequest(text) {
  if (/\b(?:status|track|already booked)\b|स्टेटस/i.test(text)) return false;
  if (/^(?:repair|repair booking|book repair|book service|service booking)[.!]?$/i.test(text)) return true;
  return /(?:\brepairs?\b|\bservice\b|marammat|रिपेयर|मरम्मत|सर्विस).*(?:book|chah(?:iye|ie)|kar[aw]|कर|बुक)|(?:book|बुक).*(?:repair|service|marammat|रिपेयर|मरम्मत|सर्विस)/i.test(text);
}

function review(draft) {
  const data = draft.data;
  return [
    "*Repair booking review*",
    ["*Repair details*", "Item: " + data.repairType, data.message && "Problem: " + data.message,
      draft.images.length && "Photos: " + draft.images.length].filter(Boolean).join("\n"),
    ["*Contact and service address*", "Name: " + data.fullName, "Email: " + data.customerEmail,
      "Contact: " + data.phoneNumber, "WhatsApp: " + data.whatsappNumber,
      "Address: " + data.address, "PIN: " + data.pincode, data.landmark && "Landmark: " + data.landmark].filter(Boolean).join("\n"),
    "Sab sahi hai toh CONFIRM BOOKING bhejein. Koi correction ho toh yahin bata dein.",
  ].join("\n\n");
}

async function mergeDetails(data, patch) {
  const next = { ...data };
  const invalid = new Set();
  for (const [field, limit] of Object.entries(fieldLimits)) {
    const raw = patch?.[field];
    if (typeof raw !== "string") continue;
    let value = raw.trim();
    if (!value && (field === "message" || field === "landmark")) {
      delete next[field];
      continue;
    }
    if (!value || value === next[field]) continue;
    if (value.length > limit) {
      invalid.add(field);
      continue;
    }
    if (field === "phoneNumber") {
      value = /^same$/i.test(value) ? data.whatsappNumber : value.replace(/[ ()-]/g, "").replace(/^\+?91(?=\d{10}$)/, "");
      if (!/^\d{10}$/.test(value)) {
        invalid.add(field);
        continue;
      }
    }
    if (field === "pincode" && !/^\d{6}$/.test(value)) {
      invalid.add(field);
      continue;
    }
    if (field === "customerEmail") {
      const email = await validateEmailDeliverability(value);
      if (!email.valid) {
        invalid.add(field);
        continue;
      }
      value = email.email || value;
    }
    next[field] = value;
  }
  for (const field of invalid) delete next[field];
  return { data: next, invalid };
}

async function handleRepairBooking({ account, conversation, customerMessage, media, buttonReplyId, forceStart, extractDetails }) {
  let draft = conversation.repairDraft;
  const input = String(customerMessage || "").trim();
  if (!draft && !forceStart && !isRepairRequest(input)
    && !isRepairRequest(String(buttonReplyId || "").replace(/[_:-]/g, " "))) return null;

  const save = async (next) => {
    conversation.repairDraft = next;
    conversation.markModified("repairDraft");
    await conversation.save();
  };
  if (draft && /^(?:cancel(?: booking)?|booking cancel)[.!]?$/i.test(input)) {
    await save(null);
    return "Repair booking draft cancel ho gaya.";
  }

  const restart = Boolean(draft && /^restart[.!]?$/i.test(input));
  const starting = !draft || restart;
  if (starting) {
    const whatsappNumber = String(conversation.customerWaId || "").replace(/^91(?=\d{10}$)/, "");
    draft = {
      id: new mongoose.Types.ObjectId().toString(),
      images: [],
      data: { whatsappNumber, ...(/^\d{10}$/.test(whatsappNumber) ? { phoneNumber: whatsappNumber } : {}) },
      recoverHistory: !restart,
      ...(restart ? { historyAfter: new Date().toISOString() } : {}),
    };
  }
  const confirm = /^(?:confirm(?: booking| repair)?|booking confirm|yes|haan|han|ha|हाँ|हां|submit booking)[.!]?$/i.test(input);
  if (confirm && draft.reviewed && Object.keys(requiredFields).every((field) => draft.data[field]) && !media) {
    const booking = await createRepairBooking({ id: draft.id, data: draft.data, images: draft.images }).catch((error) => {
      logger.error("whatsapp.repair_booking_failed", { code: error.code, bookingId: draft.id });
      return null;
    });
    if (!booking) return "Booking save nahi ho payi. Thodi der baad CONFIRM BOOKING dobara bhejein.";
    await save(null);
    return "Repair booking submit ho gayi. Booking ID: " + booking._id;
  }

  // Existing step-based drafts retain their collected fields and images.
  const { step, ...current } = draft;
  draft = current;
  let photoResult = "";
  if (media?.type === "image") {
    if (draft.images.length >= 8) {
      photoResult = "8 photos mil chuki hain.";
    } else {
      try {
        const part = await downloadInboundMedia({ account, mediaId: media.id, type: "image", mimeType: media.mimeType });
        const uploaded = await uploadBuffer(Buffer.from(part.inlineData.data, "base64"));
        draft.images = [...draft.images, { url: uploaded.secure_url, publicId: uploaded.public_id, source: "whatsapp" }];
        photoResult = "Photo mil gayi.";
      } catch {
        photoResult = "Photo upload nahi ho payi. JPG ya PNG dobara bhej sakte hain.";
      }
    }
  }

  let invalid = new Set();
  if (input && !confirm && !restart) {
    try {
      const patch = await extractDetails({ message: input, draft, recoverHistory: draft.recoverHistory });
      ({ data: draft.data, invalid } = await mergeDetails(draft.data, patch));
      delete draft.recoverHistory;
    } catch (error) {
      logger.warn("whatsapp.repair_details_unavailable", { code: error.code });
      await save({ ...draft, reviewed: false });
      return [photoResult, "Abhi aapke message se details read nahi ho payin. Yahin dobara bhej dein. Pehle se mili details saved hain."]
        .filter(Boolean).join("\n\n");
    }
  }

  const missing = Object.entries(requiredFields).filter(([field]) => !draft.data[field]).map(([, label]) => label);
  const askProblem = draft.data.repairType && !draft.data.message && !draft.problemAsked;
  if (askProblem) draft.problemAsked = true;
  draft.reviewed = missing.length === 0 && !askProblem;
  await save(draft);
  if (draft.reviewed) return [photoResult, review(draft)].filter(Boolean).join("\n\n");

  return [
    photoResult,
    starting && "Haan, repair booking yahin kar sakte hain.",
    invalid.size > 0 && "Kuch details verify nahi ho payin.",
    missing.length > 0 && "Bas " + missing.join(", ") + " bhej dein. Ek hi message mein bhej sakte hain.",
    askProblem && "Item mein exactly kya dikkat aa rahi hai? Agar pata nahi, toh bhi bata dein.",
  ].filter(Boolean).join("\n\n");
}

async function createRepairBooking({ id, data, images = [], source = "whatsapp", voicePhoneNumberId }) {
  try {
    const booking = await Booking.create({ _id: id, ...data, images,
      imageUrl: images[0]?.url, imagePublicId: images[0]?.publicId, bookingSource: source,
      ...(source === "whatsapp-voice" && { voiceNotificationNextAttemptAt: new Date(),
        voiceWhatsAppPhoneNumberId: voicePhoneNumberId, emailNotification: { status: "queued" } }) });
    if (source !== "whatsapp-voice") enqueueBookingNotification(booking);
    return booking;
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Booking.findById(id);
  }
}

module.exports = { handleRepairBooking, createRepairBooking };
