const test = require("node:test");
const assert = require("node:assert/strict");
const Conversation = require("../models/WhatsAppConversation");
const CustomerState = require("../models/WhatsAppCustomerState");
const { customerKey } = require("../services/whatsappCustomerService");
const {
  getMarketingEligibility, listMarketingContacts, normalizeMarketingNumber, preferenceCommand,
  registerMarketingContacts, saveMarketingPreference,
} = require("../services/whatsappMarketingAudienceService");

const account = { _id: "660000000000000000000001", phoneNumberId: "101" };
const other = { _id: "660000000000000000000002", phoneNumberId: "102" };
const chatNumber = "919876543210";
const optedIn = "919876543211";
const optedOut = "919876543212";
const blocked = "919876543213";
const manuallyAdded = "919876543214";
const deleted = "919876543215";
const nonIndia = "447700900000";
const queried = (result) => ({ select() { return this; }, lean: async () => result });
const key = (number) => customerKey(account.phoneNumberId, number);
const at = (second) => new Date(Date.UTC(2026, 11, 1, 0, 0, second));

test("the audience shows chat and manual contacts, with eligibility scoped to current account consent", async (t) => {
  const chats = [chatNumber, optedIn, optedOut, blocked, nonIndia].map((customerWaId) => ({ customerWaId }));
  const states = [
    { _id: customerKey(other.phoneNumberId, chatNumber), marketingOptInAt: at(1) },
    { _id: key(optedIn), marketingOptInAt: at(3), marketingOptOutAt: at(2) },
    { _id: key(optedOut), marketingOptInAt: at(1), marketingOptOutAt: at(1) },
    { _id: key(blocked.slice(2)), blockedAt: at(2) },
    { _id: key(blocked), marketingOptInAt: at(1) },
    { _id: key(manuallyAdded), marketingAccount: account._id, marketingNumber: manuallyAdded, marketingManualConsentAt: at(1) },
    { _id: key(deleted), marketingAccount: account._id, marketingNumber: deleted, marketingManualConsentAt: at(1), deletedThrough: at(2) },
  ];
  chats.find(({ customerWaId }) => customerWaId === blocked).customerWaId = blocked.slice(2);
  t.mock.method(Conversation, "find", (filter) => {
    assert.equal(filter.account, account._id);
    assert.deepEqual(filter.awaitingCustomerMessage, { $ne: true });
    return queried(chats.filter(({ customerWaId }) => !filter.customerWaId || filter.customerWaId.$in.includes(customerWaId)));
  });
  t.mock.method(CustomerState, "find", (filter) => queried(states.filter((state) =>
    filter._id?.$in.includes(state._id) || filter.$or?.some((condition) =>
      (condition.marketingAccount && condition.marketingAccount === state.marketingAccount) || condition._id?.$in.includes(state._id)))));

  const entries = await listMarketingContacts(account);
  assert.deepEqual(Object.fromEntries(entries.map((entry) => [entry.number, entry.reason])), {
    [chatNumber]: "consent_required", [optedIn]: "", [optedOut]: "opted_out",
    [blocked]: "blocked", [manuallyAdded]: "", [nonIndia]: "unsupported_number",
  });
  assert.deepEqual(await getMarketingEligibility(account, [`+${optedIn}`, manuallyAdded, blocked, chatNumber, deleted, optedOut]),
    new Set([optedIn, manuallyAdded]));
});

test("manual registration records consent with a guard against re-enabling opt-outs", async (t) => {
  const write = t.mock.method(CustomerState, "bulkWrite", async () => {});
  await assert.rejects(registerMarketingContacts(account, [{ number: chatNumber, consent: false }], other._id), { statusCode: 400 });
  assert.equal(write.mock.callCount(), 0);
  await registerMarketingContacts(account, [{ number: `+${chatNumber}`, consent: true, name: " Aman " }], other._id);
  const [operations] = write.mock.calls[0].arguments;
  const { filter, update } = operations[0].updateOne;
  assert.deepEqual(filter, { _id: key(chatNumber), blockedAt: null, marketingOptOutAt: { $exists: false } });
  assert.deepEqual(update.$set, {
    marketingAccount: account._id, marketingNumber: chatNumber, marketingName: "Aman", marketingConsentRecordedBy: other._id,
  });
  assert.ok(update.$max.marketingManualConsentAt instanceof Date);
});

test("explicit marketing commands store monotonic preferences per sender", async (t) => {
  assert.equal(normalizeMarketingNumber("+91 (98765) 43210"), chatNumber);
  assert.equal(normalizeMarketingNumber("+9876543210"), "");
  assert.equal(preferenceCommand("Start"), null);
  assert.equal(preferenceCommand("STOP."), "out");
  assert.equal(preferenceCommand("START OFFERS"), "in");
  const write = t.mock.method(CustomerState, "updateOne", async () => {});
  const event = { phoneNumberId: account.phoneNumberId, customerWaId: chatNumber, timestamp: at(4) };
  await saveMarketingPreference(other, event, "out");
  await saveMarketingPreference(account, event, "out");
  await saveMarketingPreference(account, { ...event, timestamp: at(2) }, "in");
  assert.deepEqual(write.mock.calls.map((call) => call.arguments.slice(0, 2)), [
    [{ _id: key(chatNumber) }, { $max: { marketingOptOutAt: at(4) } }],
    [{ _id: key(chatNumber) }, { $max: { marketingOptInAt: at(2) } }],
  ]);
});
