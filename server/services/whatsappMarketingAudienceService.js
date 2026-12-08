const AppError = require("../utils/AppError");
const Conversation = require("../models/WhatsAppConversation");
const CustomerState = require("../models/WhatsAppCustomerState");
const { customerKey } = require("./whatsappCustomerService");

const OPT_OUT = /^(?:stop(?: offers| marketing)?|unsubscribe(?: offers)?|band karo offers|offers band(?: karo)?|ऑफर बंद(?: करो)?)$/iu;
const OPT_IN = /^(?:start offers|subscribe offers|start marketing|yes[,]? send me offers|ऑफर भेजें|ऑफर शुरू करो)$/iu;
const stateFields = "blockedAt deletedThrough marketingAccount marketingNumber marketingName marketingManualConsentAt marketingOptInAt marketingOptOutAt";

function normalizeMarketingNumber(value) {
  const input = String(value ?? "").trim();
  if (!/^\+?[\d ()-]+$/.test(input)) return "";
  const pattern = input.startsWith("+") ? /^91([6-9]\d{9})$/ : /^(?:91)?([6-9]\d{9})$/;
  const local = pattern.exec(input.replace(/\D/g, ""))?.[1];
  return local ? `91${local}` : "";
}

function preferenceCommand(text) {
  const value = String(text || "").trim().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");
  if (OPT_OUT.test(value)) return "out";
  if (OPT_IN.test(value)) return "in";
  return null;
}

async function saveMarketingPreference(account, event, command) {
  const number = normalizeMarketingNumber(event.customerWaId);
  if (!number || !account.phoneNumberId || String(account.phoneNumberId) !== String(event.phoneNumberId)
    || !["in", "out"].includes(command) || !Number.isFinite(+event.timestamp)) return;
  const timestamp = new Date(Math.min(+event.timestamp, Date.now()));
  const field = command === "out" ? "marketingOptOutAt" : "marketingOptInAt";
  const key = customerKey(account.phoneNumberId, number);
  const filter = { _id: key };
  const update = { $max: { [field]: timestamp } };
  try {
    await CustomerState.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    await CustomerState.updateOne(filter, update);
  }
}

async function registerMarketingContacts(account, contacts, adminId) {
  const entries = contacts.map((contact) => ({
    number: normalizeMarketingNumber(contact.number),
    consent: contact.consent,
    name: String(contact.name || "").trim().slice(0, 120),
  }));
  if (entries.some(({ number, consent }) => !number || consent !== true)) {
    throw new AppError("Each new marketing contact needs a valid Indian WhatsApp number and opt-in", 400);
  }
  if (!entries.length) return;
  const now = new Date();
  const writes = [...new Map(entries.map((entry) => [entry.number, entry])).values()].map(({ number, name }) => ({
    updateOne: {
      filter: { _id: customerKey(account.phoneNumberId, number), blockedAt: null, marketingOptOutAt: { $exists: false } },
      update: { $set: { marketingAccount: account._id, marketingNumber: number,
        ...(name && { marketingName: name }), ...(adminId && { marketingConsentRecordedBy: adminId }) },
      $max: { marketingManualConsentAt: now } },
      upsert: true,
    },
  }));
  try {
    await CustomerState.bulkWrite(writes, { ordered: false });
  } catch (error) {
    // MongoDB raises a duplicate key when the guarded upsert meets an existing blocked or opted-out contact.
    if (!error.writeErrors?.length || error.writeErrors.some(({ code }) => code !== 11000)
      || error.writeConcernErrors?.length) throw error;
  }
}

function classify(number, state, chat) {
  if (!normalizeMarketingNumber(number)) return "unsupported_number";
  if (chat?.blockedAt || state?.blockedAt) return "blocked";
  const optIn = Math.max(+state?.marketingOptInAt || 0, +state?.marketingManualConsentAt || 0);
  if (state?.marketingOptOutAt && +state.marketingOptOutAt >= optIn) return "opted_out";
  if (!optIn || optIn <= (+state?.deletedThrough || 0)) return "consent_required";
  return "";
}

async function readContacts(account, numbers) {
  const filter = { account: account._id, awaitingCustomerMessage: { $ne: true } };
  if (numbers) filter.customerWaId = { $in: numbers.flatMap((number) => [number, `+${number}`, number.slice(2)]) };
  const chats = await Conversation.find(filter).select("customerWaId customerName blockedAt").lean();
  const candidateNumbers = [...(numbers || []), ...chats.flatMap(({ customerWaId }) => [customerWaId, normalizeMarketingNumber(customerWaId)])];
  const keys = [...new Set(candidateNumbers.filter(Boolean).map((number) => customerKey(account.phoneNumberId, number)))];
  const stateFilter = numbers ? { _id: { $in: keys } } : {
    $or: [{ marketingAccount: account._id }, { _id: { $in: keys } }],
  };
  const states = await CustomerState.find(stateFilter).select(stateFields).lean();
  const statesById = new Map(states.map((state) => [state._id, state]));
  const contacts = new Map();

  for (const chat of chats) {
    const rawNumber = chat.customerWaId;
    const number = normalizeMarketingNumber(rawNumber) || rawNumber;
    const state = statesById.get(customerKey(account.phoneNumberId, number));
    const legacyState = statesById.get(customerKey(account.phoneNumberId, rawNumber));
    const reason = legacyState?.blockedAt ? "blocked" : classify(number, state, chat);
    const previous = contacts.get(number);
    if (previous?.reason === "blocked") continue;
    contacts.set(number, { number, name: chat.customerName || previous?.name || state?.marketingName || "", eligible: !reason, reason });
  }

  for (const state of states) {
    const number = state.marketingNumber;
    if (!number || contacts.has(number) || String(state.marketingAccount) !== String(account._id)
      || state._id !== customerKey(account.phoneNumberId, number)
      || +(state.deletedThrough || 0) >= +(state.marketingManualConsentAt || 0)) continue;
    const reason = classify(number, state);
    contacts.set(number, { number, name: state.marketingName || "", eligible: !reason, reason });
  }

  return [...contacts.values()];
}

async function listMarketingContacts(account) {
  const contacts = await readContacts(account);
  return contacts.sort((left, right) => (left.name || left.number).localeCompare(right.name || right.number) || left.number.localeCompare(right.number));
}

async function getMarketingEligibility(account, numbers) {
  const normalized = [...new Set(numbers.map(normalizeMarketingNumber).filter(Boolean))];
  if (!normalized.length) return new Set();
  const contacts = await readContacts(account, normalized);
  return new Set(contacts.filter(({ eligible }) => eligible).map(({ number }) => number));
}

module.exports = {
  getMarketingEligibility,
  listMarketingContacts,
  normalizeMarketingNumber,
  preferenceCommand,
  registerMarketingContacts,
  saveMarketingPreference,
};
