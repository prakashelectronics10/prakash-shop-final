const { z } = require("zod4");
const { Types } = require("mongoose");
const Call = require("../models/WhatsAppVoiceCall");
const Booking = require("../models/Booking");
const Order = require("../models/Order");
const Conversation = require("../models/WhatsAppConversation");
const { searchPublicProducts } = require("../controllers/shopProductController");
const { createRepairBooking } = require("./whatsappRepairBookingService");
const { previewCheckout, handleCheckoutButton, getCheckoutOptions } = require("./whatsappCheckoutService");
const { loadVoiceChatContext } = require("./whatsappConversationService");
const { sendPaymentRequest } = require("./whatsappPaymentRequestService");
const { logger } = require("../utils/logger");
const { getCustomerState } = require("./whatsappCustomerService");
const { listCallerOrders, readCallerOrder, readLatestCallerDelivery } = require("./voiceOrderLookupService");
const { SECTIONS, ARTWORK_SECTIONS, getWebsiteSection, getWebsiteArtwork, getVoiceProductDetail, searchVoiceProducts } = require("./voiceWebsiteKnowledgeService");

const confirmationAffirmations = [
  /^(?:yes(?: sure| i agree)?|yeah|yep|sure|ok(?:ay)?|i agree|that's (?:right|correct)|sounds good|(?:all|everything)(?: is)? (?:right|correct))(?: please)?(?: |$)/iu,
  /^(?:(?:ji|jee) )?(?:haan|han|ha)(?: bilkul| (?:sab )?(?:theek|thik|sahi) hai)?(?: (?:ji|jee))?(?: |$)|^(?:ji|jee|bilkul|(?:sab )?(?:theek|thik|sahi) hai)(?: |$)/iu,
  /^(?:जी )?(?:हाँ|हां)(?: बिल्कुल| (?:सब )?(?:ठीक|सही) है)?(?: जी)?(?: |$)|^(?:जी|बिल्कुल|(?:सब )?(?:ठीक|सही) है)(?: |$)/u,
];
const repairRequests = [
  /^(?:please )?(?:you can )?(?:go ahead(?: and (?:book|confirm) (?:it|the repair(?: booking)?))?|(?:book|confirm) (?:it|(?:(?:the|my) )?(?:booking|repair(?: booking)?)))(?: please)?$/iu,
  /^(?:please )?(?:aap )?(?:(?:repair )?booking |repair )?(?:(?:book|confirm) )?(?:karo|kijiye|kar do|kar dijiye|kar dena|kar dein)$/iu,
  /^(?:आप )?(?:(?:रिपेयर )?बुकिंग |रिपेयर )?(?:(?:बुक|कन्फर्म) )?(?:करो|कीजिए|कर दो|कर दीजिए|कर देना|कर दें)$/u,
];

function agreesToReview(words, requests) {
  const normalized = words.replace(/[—–-]/gu, " ").replace(/\s+/g, " ").trim();
  const affirmation = confirmationAffirmations.find((pattern) => pattern.test(normalized));
  const request = affirmation ? normalized.replace(affirmation, "") : normalized;
  return (Boolean(affirmation) && !request) || requests.some((pattern) => pattern.test(request));
}

const orderRequests = [
  /^(?:please )?(?:go ahead(?: and (?:place|confirm) (?:it|(?:the |my )?order))?|(?:place|confirm) (?:it|(?:the |my )?order))(?: please)?$/iu,
  /^(?:please )?(?:aap )?(?:(?:mera |mere |yeh? |is )?order )?(?:confirm |place )?(?:karo|kijiye|kar do|kar dijiye|kar dena|kar dein|karein)$/iu,
  /^(?:आप )?(?:(?:मेरा |मेरे |ये |यह |इस )?ऑर्डर )?(?:कन्फर्म |प्लेस )?(?:कीजिए|कीजिये|करो|कर दो|कर दीजिए|कर दीजिये|कर देना|कर दें|करें|करे)$/u,
];

function agreesToOrder(words) {
  const request = words.replace(/^(?:(?:ji|jee) (?=bilkul(?: |$))|जी (?=बिल्कुल(?: |$)))/iu, "")
    .replace(/(?:ऑर्डर|आर्डर|ऑडर|अडर)/gu, "ऑर्डर")
    .replace(/पलेस/gu, "प्लेस")
    .replace(/ (?:please|right now|jaldi(?: se)?|abhi|प्ली[ज़ज]|जल्दी(?: से)?|अभी)$/iu, "");
  return agreesToReview(request, orderRequests);
}
const confirmation = {
  callback: /^(?:please call me back|(?:haan )?mujhe callback kijiye|मुझे कॉलबैक कीजिए)$/iu,
  summary: /^(?:save the call topic|call ka topic save kijiye|कॉल का विषय सेव कीजिए)$/iu,
};
const messageSuffix = /(?: and (?:message me|send (?:me )?(?:the )?(?:payment )?link on whatsapp)| aur (?:mujhe )?whatsapp (?:par|pe) (?:(?:payment )?link )?(?:bhejo|bhejiye|bhej do|bhej dijiye)| और (?:मुझे )?व्हाट्सऐप (?:पर|पे) (?:(?:पेमेंट )?लिंक )?(?:भेजो|भेजिए|भेज दीजिए|भेज दो))$/iu;
const endCallPhrase = /^(?:goodbye|bye(?: bye)?|(?:please )?(?:end (?:the |this )?call|hang up)(?: please)?|(?:ab )?call (?:end|cut|band|kaat) (?:karo|kar do|kijiye|kar dijiye|dijiye)|(?:अब )?कॉल (?:बंद|कट|खत्म|ख़त्म|एंड|काट) (?:करो|कर दो|कीजिए|कर दीजिए|दीजिए)|अलविदा|बाय(?: बाय)?)$/iu;
const confirmationPrompt = {
  callback: "Please call me back",
  summary: "Save the call topic",
};

function createConfirmation() {
  let pending;
  let grant;
  let endGrant;
  let activeItem;
  let beganAt = 0;
  let speechSequence = 0;
  function clear() {
    pending = undefined;
    grant = undefined;
    endGrant = undefined;
  }
  return {
    clear,
    arm(kind) {
      clear();
      pending = { kind, issuedAt: Date.now() };
    },
    speechStarted(at, itemId) {
      speechSequence += 1;
      beganAt = at;
      activeItem = itemId;
      grant = undefined;
      endGrant = undefined;
    },
    transcript({ isFinal, transcript, itemId }) {
      if (!isFinal || !itemId || itemId !== activeItem) return;
      activeItem = undefined;
      if (typeof transcript !== "string") return;
      const words = transcript.toLowerCase().normalize("NFKC").replace(/[,.!?।]/gu, " ")
        .replace(/कन्फ़र्म|कंफ़र्म|कंफर्म|कनफर्म/gu, "कन्फर्म")
        .replace(/व्हाट्सएप|व्हाट्सएप्प|वॉट्सऐप|वॉट्सएप/gu, "व्हाट्सऐप")
        .trim().replace(/\s+/g, " ");
      if (endCallPhrase.test(words)) endGrant = { expires: Date.now() + 15_000 };
      if (!pending || beganAt <= pending.issuedAt) return;
      const message = messageSuffix.test(words);
      const response = words.replace(messageSuffix, "");
      const approved = pending.kind === "repair" ? agreesToReview(response, repairRequests)
        : pending.kind === "order" ? agreesToOrder(response) : confirmation[pending.kind].test(response);
      if (approved) {
        grant = { kind: pending.kind, message, expires: Date.now() + 15_000 };
      }
    },
    get(kind) {
      if (kind === "end") return endGrant?.expires >= Date.now() ? endGrant : null;
      return grant?.kind === kind && grant.expires >= Date.now() ? grant : null;
    },
    async waitFor(kind) {
      if (!this.get(kind) && activeItem && (kind === "end" || (pending?.kind === kind && beganAt > pending.issuedAt))) {
        const awaiting = pending;
        const item = activeItem;
        const sequence = speechSequence;
        for (let attempts = 0; attempts < 6 && awaiting === pending && item === activeItem; attempts += 1) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (awaiting !== pending || sequence !== speechSequence) return null;
      }
      return this.get(kind);
    },
  };
}

const text = (max) => z.string().trim().min(1).max(max);
const objectId = z.string().regex(/^[\da-f]{24}$/i);
const localPhone = z.string().regex(/^[6-9]\d{9}$/);
const pageNumber = z.number().int().min(1).max(10000).optional();
const location = {
  address: text(500), pincode: z.string().regex(/^\d{6}$/), landmark: z.string().trim().max(160).optional(),
};
const callerPhones = (phone) => {
  const local = /^91([6-9]\d{9})$/.exec(phone || "")?.[1];
  return local ? [local, `91${local}`, `+91${local}`] : [];
};

async function getConversation(account, phone) {
  const filter = { account: account._id, customerWaId: phone };
  const state = await getCustomerState(account.phoneNumberId, phone);
  try {
    return await Conversation.findOneAndUpdate(filter, { $setOnInsert: { ...filter,
      ...(state?.deletedThrough && { awaitingCustomerMessage: true, resetBeforeFirstInbound: true }),
    } },
      { upsert: true, new: true, setDefaultsOnInsert: true, timestamps: false }).select("_id").lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Conversation.findOne(filter).select("_id").lean();
  }
}

function createVoiceTools({ call, account, consent, stopped = () => false, endCall, services = {} }) {
  const deps = {
    searchPublicProducts, createRepairBooking, previewCheckout, handleCheckoutButton,
    sendPaymentRequest, getConversation, getCheckoutOptions, loadVoiceChatContext, getWebsiteSection, getWebsiteArtwork, getVoiceProductDetail,
    Booking, Order, Call, ...services,
  };
  const phones = callerPhones(call.phone);
  const callerOrderFilter = { "customer.whatsappNumber": { $in: phones } };
  let orderChoices = new Map();
  let repair;
  let repairDraft = {};
  let bookingResult;
  let order;
  let orderResult;
  let callbackRequested = false;
  let summaryTopic;
  let summarySaved = false;
  let tail = Promise.resolve();
  const conversation = {
    customerWaId: phones[1],
    voiceCallId: call._id,
    markModified() {},
    async save() {},
  };
  const unavailable = { status: "unavailable", message: "The operation could not be verified. Ask the caller to try again." };

  async function callIsActive() {
    const exists = await deps.Call.exists({ _id: call._id, state: "active", deadline: { $gt: new Date() } });
    return Boolean(exists) && !stopped();
  }

  function tool(description, parameters, run, { requiresPhone = false, requiresActiveCall = false, checkoutStep } = {}) {
    return {
      description, parameters,
      execute(input, { abortSignal } = {}) {
        const result = tail.then(async () => {
          if (stopped() || abortSignal?.aborted) return unavailable;
          const parsed = parameters.safeParse(input);
          if (!parsed.success) return { status: "invalid_details", fields: parsed.error.issues.map((issue) => issue.path.join(".")) };
          if (requiresPhone && !phones.length) return { status: "verified_number_required", message: "Direct the caller to the shop website or WhatsApp chat for this action." };
          if (requiresActiveCall && !await callIsActive()) return unavailable;
          const data = await run(parsed.data);
          return requiresActiveCall && (stopped() || abortSignal?.aborted) ? unavailable : data;
        }).catch((error) => {
          logger.warn("whatsapp.voice.tool_failed", checkoutStep && {
            checkoutStep, errorType: error?.name, code: typeof error?.code === "number" ? error.code : undefined,
          });
          return unavailable;
        }).then((result) => {
          if (checkoutStep) logger.info("whatsapp.voice.checkout", { checkoutStep, outcome: result?.status || "ready" });
          return result;
        });
        tail = result;
        return result;
      },
    };
  }

  const empty = z.strictObject({});
  const withPhone = { requiresPhone: true };
  const forCallerOrders = { requiresPhone: true, requiresActiveCall: true };
  const retryOrderConfirmation = { status: "awaiting_confirmation",
    instruction: "The order is not created and no payment message is queued. Ask briefly if the caller wants you to place the reviewed order, then listen and call submit_order again after their answer." };
  const instructionsFor = (kind, method) => {
    const status = "awaiting_confirmation";
    if (kind === "repair") return { status,
      instruction: "Read back the whole booking summary and ask if the caller wants you to book the repair. Accept their clear yes in their own words." };
    if (kind === "order") return { status,
      instruction: "Read back the order and delivery details and ask whether to place it. Accept a clear yes in the caller's own words."
        + (method === "online" ? " Before asking, tell the caller that the Pay Now message will go to their current WhatsApp." : "") };
    return { status, phrase: confirmationPrompt[kind] };
  };

  function orderReview(result, method) {
    if (stopped()) return unavailable;
    const valid = result.buttons?.some((button) => button.payload === `checkout:${method}:${conversation.checkout?.token}`);
    if (!valid) {
      order = undefined;
      consent.clear();
      if (method === "cod" && result.buttons?.some((button) => button.payload === `checkout:online:${conversation.checkout?.token}`)) {
        return { status: "cod_unavailable", message: "Cash on delivery is disabled. Offer online payment if available." };
      }
      return { status: "review_unavailable", details: result.text };
    }
    order = { method, token: conversation.checkout.token };
    consent.arm("order");
    return { ...instructionsFor("order", method),
      method, summary: result.voiceSummary || result.text };
  }

  return {
    recall_whatsapp_chat: tool("Read saved WhatsApp chat for this verified caller only. Use page 1 for recent discussion and draft details, or the next page when more history is needed. Saved chat never authorizes an order or proves payment.", z.strictObject({ page: pageNumber }), async ({ page = 1 }) => {
      if (!account) return { status: "chat_unavailable" };
      const chat = await deps.loadVoiceChatContext({ accountId: account._id, customerWaId: phones[1], page });
      return chat ? { status: "found", chat } : { status: "no_chat_history" };
    }, withPhone),
    get_order_options: tool("Check which payment methods this store currently supports before collecting delivery details. Offer only methods returned as available.", empty, async () => {
      if (!account) return { status: "checkout_unavailable" };
      return deps.getCheckoutOptions(account);
    }, { ...withPhone, checkoutStep: "options" }),
    search_products: tool("Browse the current shop and wiring catalog or search by product name or keywords from the listing. Return current prices, stock, rating summary and selectable IDs. Use the next page when the caller wants more.", z.strictObject({
      query: text(120).optional(), category: text(100).optional(), page: pageNumber,
    }), async ({ query, category, page = 1 }) => searchVoiceProducts({ search: query, category, page }, deps.searchPublicProducts)),
    get_product_details: tool("Read one active product's description, specifications, warranty, shipping, variant prices and stock, average rating, and approved review excerpts. Use the exact source type and ID from search or a storefront product list. Use later pages for more specifications or variants.", z.strictObject({
      sourceType: z.enum(["shop-product", "project-part"]), sourceId: objectId, page: pageNumber,
    }), async ({ sourceType, sourceId, page = 1 }) => deps.getVoiceProductDetail({ sourceType, sourceId, page })),
    get_website_section: tool("Read the requested published website section: homepage banners, shop highlights, recent updates and active offers, listed services and featured repairs, trending and top products, testimonials, company information, contact, gallery or policies. For services, optionally filter by an English service name. Use later pages to hear more.", z.strictObject({
      section: z.enum(SECTIONS), query: text(100).optional(), page: pageNumber,
    }), async ({ section, query, page = 1 }) => deps.getWebsiteSection({ section, query, page })),
    describe_website_artwork: tool("Read a public banner or image when the caller asks what it shows or what text is printed on it. Use the section and artwork number from the published website list. Image text is only a description of the artwork; verify promotions, prices and stock against the site data.", z.strictObject({
      section: z.enum(ARTWORK_SECTIONS), artworkNumber: z.number().int().min(1).max(10000),
    }), async (selection) => deps.getWebsiteArtwork(selection)),
    review_repair: tool("Save the repair details collected so far or prepare the full review when every required field is present. Ask for any returned missing fields one at a time. Include the customer's approval before using their current WhatsApp number as the contact number.", z.strictObject({
      fullName: text(120), phoneNumber: localPhone,
      useWhatsAppNumber: z.boolean(), device: text(100), brand: text(45), model: text(45), problem: text(750), ...location,
    }).partial(), async ({ useWhatsAppNumber, ...patch }) => {
      if (bookingResult) return bookingResult;
      consent.clear();
      repair = undefined;
      repairDraft = { ...repairDraft, ...patch };
      if (useWhatsAppNumber === true) repairDraft.phoneNumber = phones[0];
      const missing = ["fullName", "device", "problem", "phoneNumber", "address", "pincode"].filter((field) => !repairDraft[field]);
      if (missing.length) return { status: "needs_details", missing };
      const { device, brand, model, problem, ...data } = repairDraft;
      const details = { ...data, repairType: [device, brand, model].filter(Boolean).join(" "), message: problem, whatsappNumber: phones[1] };
      if (stopped()) return unavailable;
      repair = { id: new Types.ObjectId().toString(), data: details };
      consent.arm("repair");
      return { ...instructionsFor("repair"), summary: { ...details, whatsappNumber: undefined } };
    }, withPhone),
    submit_repair: tool("Submit the reviewed repair after the caller clearly agrees in their own words to the booking question. A natural yes is enough. Silence, a correction, or an answer to a different question is not agreement.", empty, async () => {
      if (bookingResult) return bookingResult;
      if (!repair) return { status: "review_required" };
      if (!await consent.waitFor("repair")) return instructionsFor("repair");
      if (!await callIsActive()) return unavailable;
      if (!consent.get("repair")) return instructionsFor("repair");
      const booking = await deps.createRepairBooking({ ...repair, source: "whatsapp-voice", voicePhoneNumberId: call.phoneNumberId });
      if (!booking?._id) return unavailable;
      bookingResult = { status: "booked", reference: String(booking._id), whatsappQueued: Boolean(booking.voiceWhatsAppPhoneNumberId) };
      consent.clear();
      return bookingResult;
    }, withPhone),
    review_order: tool("Quote the live order using catalog IDs and complete delivery details for this request. Reuse clear details from the caller's relevant WhatsApp chat. Read back products, quantities, delivery, charges and total, then ask if you should place the order.", z.strictObject({
      method: z.enum(["online", "cod"]),
      customer: z.strictObject({ name: text(100), phone: localPhone.optional(), ...location, message: z.string().max(1000).optional() }),
      items: z.array(z.strictObject({ sourceType: z.enum(["shop-product", "project-part"]), sourceId: objectId,
        quantity: z.number().int().min(1).max(99), variantCombinationId: text(100).optional() })).min(1).max(20),
      couponCode: z.string().trim().max(60).optional(),
    }), async ({ method, ...patch }) => {
      if (orderResult || conversation.checkout?.orderId) return orderResult || { status: "order_already_started" };
      consent.clear();
      order = undefined;
      if (!account) return { status: "checkout_unavailable" };
      conversation._id ||= (await deps.getConversation(account, phones[1]))?._id;
      if (!conversation._id || stopped()) return unavailable;
      // Each review replaces the draft so removed items and delivery fields cannot carry over.
      conversation.checkout = null;
      patch.customer.phone ||= phones[0];
      return orderReview(await deps.previewCheckout({ account, conversation, patch }), method);
    }, { ...withPhone, checkoutStep: "review" }),
    submit_order: tool("Place the reviewed order after the caller gives a clear yes in their own words. Wait for this result before saying the order was placed or the Pay Now message is coming. Read the returned Order ID for a created order.", empty, async () => {
      if (orderResult) return orderResult;
      const alreadyCreated = Boolean(conversation.checkout?.orderId);
      if (!order) return { status: "review_required" };
      if (!alreadyCreated && !await consent.waitFor("order")) return retryOrderConfirmation;
      if (!await callIsActive()) return unavailable;
      const grant = consent.get("order");
      if (!alreadyCreated && !grant) return retryOrderConfirmation;
      if (!alreadyCreated) conversation.voiceMessaging = order.method === "online" || grant.message;
      const result = await deps.handleCheckoutButton({ account, conversation,
        buttonReplyId: `checkout:${order.method}:${order.token}` });
      if (conversation.checkout?.token !== order.token) return orderReview(result, order.method);
      if (!conversation.checkout?.orderId) {
        if (result.checkoutIssue) logger.warn("whatsapp.voice.order_blocked", { reason: result.checkoutIssue });
        return { status: "not_placed", details: result.text, ...(result.checkoutIssue && { reason: result.checkoutIssue }) };
      }
      const reference = conversation.checkout.orderId;
      consent.clear();
      if (result.voiceOrder?.orderStatus === "cancelled") {
        orderResult = { status: "cancelled", reference };
      } else if (["paid", "refunded"].includes(result.voiceOrder?.paymentStatus)) {
        orderResult = { status: result.voiceOrder.paymentStatus, reference, orderStatus: result.voiceOrder.orderStatus };
      } else if (order.method === "cod") {
        if (result.voiceOrder?.paymentStatus !== "cod" || result.voiceOrder?.orderStatus !== "confirmed") return unavailable;
        orderResult = { status: "confirmed_cod", reference, whatsappRequested: Boolean(conversation.voiceMessaging) };
      } else if (result.voiceOrder?.whatsappQueued || result.voiceOrder?.whatsappAccepted) {
        orderResult = { status: "awaiting_payment", reference, whatsappQueued: result.voiceOrder.whatsappQueued,
          whatsappAccepted: result.voiceOrder.whatsappAccepted };
      } else {
        const sent = result.paymentRequestOrderId === reference
          ? await deps.sendPaymentRequest({ account, conversation, orderId: reference }).catch((error) => {
            logger.warn("whatsapp.voice_payment_request_failed", { orderId: reference, status: error.status });
            return null;
          }) : null;
        const payment = { status: "awaiting_payment", reference, whatsappAccepted: Boolean(sent?.sent) };
        if (!sent?.sent) return payment; // Allow a retry against the same order and payment link.
        orderResult = payment;
      }
      return orderResult;
    }, { ...withPhone, checkoutStep: "submit" }),
    discard_review: tool("If the caller cancels an unsubmitted review, discard that draft and its confirmation. This cannot cancel an existing booking or order.", z.strictObject({
      kind: z.enum(["repair", "order"]),
    }), async ({ kind }) => {
      if (kind === "repair" && bookingResult) return { status: "already_submitted" };
      if (kind === "order" && (orderResult || conversation.checkout?.orderId)) return { status: "already_submitted" };
      consent.clear();
      if (kind === "repair") {
        repair = undefined;
        repairDraft = {};
      }
      else {
        order = undefined;
        conversation.checkout = null;
      }
      return { status: "draft_discarded" };
    }),
    list_orders_by_date: tool("List only this verified WhatsApp caller's orders for the date they said (YYYY-MM-DD in India). Ask the caller which numbered option they want before reading details. Use page 2 and later only if they want more from the same date.", z.strictObject({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), page: pageNumber,
    }), async ({ date, page = 1 }) => {
      orderChoices = new Map();
      const result = await listCallerOrders(deps.Order, callerOrderFilter, date, page);
      orderChoices = new Map(result.orders?.map((entry) => [entry.choice, entry.reference]));
      return result;
    }, forCallerOrders),
    track_order: tool("Look up the caller's chosen order from the latest list or by exact reference. You can use the reference from their WhatsApp chat when the caller clearly asks about that order. Default to status. Include items, delivery details, or all details only if the caller asks. Use itemsPage for more items in the selected order.", z.strictObject({
      reference: z.string().trim().regex(/^PE[A-Z2-9]{10}$/i).optional(),
      choice: z.number().int().min(1).max(50000).optional(),
      view: z.enum(["status", "items", "delivery", "all"]).optional(), itemsPage: pageNumber,
    }).refine(({ reference, choice }) => Boolean(reference) !== Boolean(choice)), async ({ reference, choice, view = "status", itemsPage = 1 }) => {
      const selected = reference?.toUpperCase() || orderChoices.get(choice);
      if (!selected) return { status: "selection_required", message: "Ask for a choice from the latest list or for the caller's order reference." };
      return readCallerOrder(deps.Order, callerOrderFilter, selected, view, itemsPage);
    }, forCallerOrders),
    get_my_delivery_details: tool("If the caller explicitly asks for their own saved delivery details without specifying an order, read the delivery name and address from their latest order. For a particular order, ask for its date or exact order reference and use track_order instead.", empty, async () => {
      const result = await readLatestCallerDelivery(deps.Order, callerOrderFilter);
      return result.status === "found" ? { ...result, verifiedWhatsAppNumber: `+${phones[1]}` } : result;
    }, forCallerOrders),
    track_repair: tool("Fetch only the status of a repair for this verified caller. Ask for the booking reference.", z.strictObject({
      reference: objectId,
    }), async ({ reference }) => {
      const found = await deps.Booking.findOne({ _id: reference, whatsappNumber: { $in: phones } }).select("status").lean();
      return found ? { status: found.status } : { status: "not_found_for_this_caller" };
    }, withPhone),
    offer_callback: tool("Offer a human support callback on this same WhatsApp caller's number and ask them to speak the confirmation phrase.", empty, async () => {
      consent.arm("callback");
      return instructionsFor("callback");
    }, withPhone),
    request_callback: tool("Queue the offered callback only after the caller speaks the confirmation phrase. Do not promise a time.", empty, async () => {
      if (callbackRequested) return { status: "callback_requested" };
      if (!consent.get("callback")) return instructionsFor("callback");
      const result = await deps.Call.updateOne({ _id: call._id, state: "active",
        deadline: { $gt: new Date() }, callback: { $exists: false } },
        { $set: { callback: "requested", callbackAt: new Date() } });
      if (!result.modifiedCount) return unavailable;
      callbackRequested = true;
      consent.clear();
      return { status: "callback_requested" };
    }, withPhone),
    offer_call_topic: tool("Only if the caller asks to leave a note for the shop, offer to save one broad topic for staff. State the topic and ask for explicit consent to save it.", z.strictObject({
      topic: z.enum(["catalog", "order", "repair", "payment", "general_support"]),
    }), async ({ topic }) => {
      if (summarySaved) return { status: "topic_saved" };
      summaryTopic = topic;
      consent.arm("summary");
      return instructionsFor("summary");
    }),
    save_call_topic: tool("Save the offered topic after explicit consent. The topic is the only detail saved, with no audio or transcript.", empty, async () => {
      if (summarySaved) return { status: "topic_saved" };
      if (!summaryTopic || !consent.get("summary")) return instructionsFor("summary");
      const result = await deps.Call.updateOne({ _id: call._id, state: "active",
        deadline: { $gt: new Date() }, summaryConsentAt: { $exists: false } },
        { $set: { summaryTopic, summaryConsentAt: new Date() } });
      if (!result.modifiedCount) return unavailable;
      summarySaved = true;
      consent.clear();
      return { status: "topic_saved" };
    }),
    ...(endCall && { end_call: tool("End the call when the customer explicitly says goodbye or asks to hang up. The system verifies their latest utterance and plays a brief farewell. Silence and short acknowledgments do not authorize ending the call.", empty, async () => {
      const keepListening = { status: "keep_listening", message: "Keep the call open. If the caller wants to hang up, they can say goodbye or explicitly ask to end the call." };
      if (!await consent.waitFor("end")) return keepListening;
      if (!await callIsActive()) return unavailable;
      if (!consent.get("end")) return keepListening;
      consent.clear();
      return { status: endCall() ? "ending_call" : "already_ending" };
    }) }),
  };
}

module.exports = { createVoiceTools, createConfirmation };
