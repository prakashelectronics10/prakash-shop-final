const PROMPT_KEY = "prakash:pulse-ai-catalog-prompt";
const PROMPT_HASH = "#catalog-search";
const GREETING_HASH = "#say-hello";

export const PULSE_AI_GREETING_PATH = `/pulse-ai${GREETING_HASH}`;

export function openPulseAIWithSearchPrompt(value) {
  const prompt = value.trim();
  if (!prompt) return;
  window.sessionStorage.setItem(PROMPT_KEY, prompt);
  window.location.assign(`/pulse-ai${PROMPT_HASH}`);
}

export function productAskAIPath(product, collection) {
  const id = String(product?.sourceId || product?._id || product?.id || "");
  const name = String(product?.name || "").trim().slice(0, 200);
  if (!/^[0-9a-f]{24}$/i.test(id) || !["shop-products", "project-parts"].includes(collection) || !name) return "";
  const params = new URLSearchParams({ id: id.toLowerCase(), collection, name });
  return `/pulse-ai#product?${params}`;
}

export function readStartupProduct() {
  if (typeof window === "undefined" || !window.location.hash.startsWith("#product?")) return null;
  const params = new URLSearchParams(window.location.hash.slice("#product?".length));
  const id = params.get("id");
  const collection = params.get("collection");
  if (!/^[0-9a-f]{24}$/i.test(id) || !["shop-products", "project-parts"].includes(collection)) return null;
  return { id: id.toLowerCase(), collection, name: (params.get("name") || "").trim().slice(0, 200) || "this product" };
}

// Service slugs may contain legacy spaces or Unicode. Preserve the exact
// published slug rather than converting it into a guessed product identifier.
function validServiceSlug(slug) {
  return typeof slug === "string" && Boolean(slug) && slug.length <= 250
    && !Array.from(slug).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) && slug === slug.trim();
}

export function serviceAskAIPath(service) {
  const slug = String(service?.slug || "");
  const name = String(service?.title || "").trim().slice(0, 200);
  if (service?.isActive === false || !validServiceSlug(slug) || !name) return "";
  return `/pulse-ai#service?${new URLSearchParams({ slug, name })}`;
}

export function readStartupService() {
  if (typeof window === "undefined" || !window.location.hash.startsWith("#service?")) return null;
  const params = new URLSearchParams(window.location.hash.slice("#service?".length));
  const slug = params.get("slug");
  if (!validServiceSlug(slug)) return null;
  return { slug, name: (params.get("name") || "").trim().slice(0, 200) || "this service" };
}

export function readPulseAIStartupPrompt() {
  if (typeof window === "undefined") return "";
  const product = readStartupProduct();
  if (product) return `Tell me about ${product.name.replace(/[.!?]+$/u, "").trim() || "this product"}. What are its key features, price and availability?`;
  const service = readStartupService();
  if (service) return `Tell me about ${service.name.replace(/[.!?]+$/u, "").trim() || "this service"}. What does this service cover and how can I book it?`;
  if (window.location.hash === GREETING_HASH) return "Hi Pulse AI! What can you help me with?";
  if (window.location.hash !== PROMPT_HASH) return "";
  try {
    return window.sessionStorage.getItem(PROMPT_KEY) || "";
  } catch {
    return "";
  }
}

export function consumePulseAIStartupPrompt() {
  const prompt = readPulseAIStartupPrompt();
  if (!prompt) return "";
  if (window.location.hash === PROMPT_HASH) window.sessionStorage.removeItem(PROMPT_KEY);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return prompt;
}
