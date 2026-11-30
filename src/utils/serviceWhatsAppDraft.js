export const SERVICE_WHATSAPP_DRAFT_LIMIT = 800;

const serviceTopics = [
  [/\b(?:ac|air conditioner|air conditioning)\b/i, "Can you check weak cooling, water leakage, or startup issues on a split or window AC?"],
  [/\bmicrowave\b/i, "Can you check a microwave that is not heating, has keypad issues, or does not start?"],
  [/\binduction\b/i, "Can you check an induction cooktop with heating problems, error codes, or power issues?"],
  [/\b(?:air )?cooler\b/i, "Can you check weak airflow, a faulty water pump, or a cooler that is not cooling well?"],
  [/\b(?:tv|television)\b/i, "Can you check screen lines, backlight or picture problems, or a TV that will not turn on?"],
  [/\b(?:mixer|grinder)\b/i, "Can you check a mixer grinder with motor noise, speed problems, or a jar that is not spinning?"],
  [/\bfans?\b/i, "Can you check a fan that runs slowly, makes noise, or does not start?"],
  [/\b(?:refrigerator|fridge|freezer)\b/i, "Can you check weak cooling, excess frost, or unusual compressor noise?"],
  [/\b(?:speaker|home theat(?:er|re)|soundbar)\b/i, "Can you check sound distortion, charging or power faults, or connectivity problems?"],
  [/\b(?:d2h|dish antenna|set top box)\b/i, "Can you help with a missing signal, dish alignment, or a set-top box issue?"],
  [/\b(?:wiring|switchboard)\b/i, "Can you help with switchboard or outlet work, a wiring fault, or a new installation?"],
  [/\bwashing machine\b/i, "Can you check a washing machine with drainage, spin, or startup problems?"],
];

function cleanText(value) {
  return String(value || "").replace(/^\s*[-*•]+\s*/, "").replace(/\s+/g, " ").trim();
}

export function getDefaultServiceWhatsAppDraft(service = {}) {
  const title = cleanText(service.title).slice(0, 120) || "this service";
  const serviceName = `${title} ${service.slug || ""}`.replace(/[-_]+/g, " ");
  const greeting = `Hello Prakash Electronics, I'd like to enquire about ${title}.`;

  if (/\b(?:accessories sales|accessory sales)\b/i.test(serviceName)) {
    return `${greeting} Could you share the available models, prices, and what information you need to check compatibility?`;
  }

  const topic = serviceTopics.find(([pattern]) => pattern.test(serviceName))?.[1];
  const examples = (service.detail?.idealFor || [])
    .map((item) => cleanText(item).slice(0, 80).replace(/[.!?]+$/, ""))
    .filter(Boolean)
    .slice(0, 3);
  const details = topic || (examples.length ? `Can you help with these issues listed on the service page? ${examples.join(" / ")}.` : "");

  return [greeting, details, "Please tell me what details you need from me, the inspection charge, and the next available slot."]
    .filter(Boolean)
    .join(" ");
}

export function getServiceWhatsAppDraft(service) {
  return service?.detail?.whatsappDraft?.trim() || getDefaultServiceWhatsAppDraft(service);
}
