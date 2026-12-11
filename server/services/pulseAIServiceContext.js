const { servicePath } = require("./storefrontSeoService");
const { formatINR } = require("../utils/productPricing");

function normalizeServiceReference(value) {
  const slug = value?.slug;
  if (typeof slug !== "string" || !slug || slug.length > 250 || slug !== slug.trim()
      || Array.from(slug).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return null;
  return { slug };
}

function resolveFocusedService(reference, knowledge) {
  if (!reference || knowledge.serviceCatalogueUnavailable) return null;
  return (knowledge.serviceCatalog || []).find((service) =>
    service.slug === reference.slug && service.isActive !== false && service.title) || null;
}

const startup = (text) => /^tell me about .+\. what does this service cover and how can i book it\?$/i.test(String(text || "").trim());
const clean = (text) => String(text || "").toLowerCase().trim().replace(/[?!।.,]+$/gu, "").trim();

function serviceDetailFollowUp(text) {
  const value = clean(text);
  return /^(?:(?:what is|what are|tell me|show me|please|its|this service'?s|is it|is this|iska|iski|iske|is ka|is ki|is ke)\s+)*(?:price|cost|charges?|fees?|process|steps?|features?|details?|benefits?|coverage|availability|available|time|duration|booking|warranty|guarantee|kitna(?: ka)?|kitna lagega|kitne rupaye|daam|kimat|keemat)(?:\s+(?:please|pls|kya|hai|hoga|kitna|kitni|lagega|batao|batayein|bataiye|kya hai))*$/i.test(value)
    || /^(?:how (?:do|can|should) i book(?: it| this service)?|how much (?:does it cost|will it cost|is it)|how long (?:does it take|will it take)|(?:book|booking) (?:kaise (?:karu|kare|karna hai)|karna hai)|link (?:bhejo|bhej do|do)|(?:send|share) (?:the )?(?:booking )?link)$/i.test(value)
    || /^(?:इसकी |इसका |इसके )?(?:कीमत|दाम|चार्ज|फीस|बुकिंग|प्रक्रिया|समय|वारंटी)(?: क्या है| कितनी है| कितना है| बताओ| कैसे करें)?$/u.test(value);
}

function isFocusedServiceFollowUp(message, history, firstQuestion) {
  if (!serviceDetailFollowUp(message)) return false;
  const turns = history.filter((entry) => entry?.role === "user");
  if (!turns.length) return false;
  const initial = startup(turns[0].text);
  if (!initial && !startup(firstQuestion)) return false;
  return turns.slice(initial ? 1 : 0).every((entry) =>
    !entry.images?.length && !entry.imageBase64 && serviceDetailFollowUp(entry.text));
}

const text = (value, limit = 1400) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const items = (values) => (Array.isArray(values) ? values : []).map((value) => text(value, 250)).filter(Boolean).slice(0, 8);

function focusedServiceFacts(service) {
  const price = service.price == null || service.price === "" || !Number.isFinite(Number(service.price))
    ? null : Number(service.price);
  return {
    slug: service.slug,
    title: service.title,
    overview: text(service.detail?.overview || service.description || service.shortDescription),
    idealFor: items(service.detail?.idealFor),
    steps: items(service.detail?.steps),
    features: items(service.detail?.features),
    price,
    detailsUrl: servicePath(service.slug),
    bookingUrl: `/booking?service=${encodeURIComponent(service.slug)}`,
  };
}

function formatFocusedServiceReply(service) {
  if (!service) return "I couldn't verify this exact service in the current catalogue. Please reopen its service page or contact the shop to check availability.";
  const facts = focusedServiceFacts(service);
  const section = (label, values) => values.length ? `**${label}**\n${values.map((value) => "- " + value).join("\n")}` : "";
  return [
    `**${facts.title}**`,
    facts.overview,
    section("Best for", facts.idealFor),
    section("Repair process", facts.steps),
    section("What you get", facts.features),
    facts.price === null ? "The final repair cost depends on diagnosis. The shop can confirm a quote before work begins."
      : `Listed price: ${formatINR(facts.price)}. Please confirm the final repair quote with the shop after diagnosis.`,
    "Use the booking link below to request this exact service. A booking is not confirmed until you complete the booking process.",
  ].filter(Boolean).join("\n\n");
}

module.exports = {
  normalizeServiceReference, resolveFocusedService, isFocusedServiceFollowUp,
  focusedServiceFacts, formatFocusedServiceReply,
};
