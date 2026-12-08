const { findProductForMetadata, productDetailPath } = require("./productMetadataService");
const { STOREFRONT_ORIGIN } = require("../config/storefront");

const STORE_HOSTS = new Set(["prakashshop.in", "prakashelectronics.in"]);
const PUBLIC_PATHS = new Set([
  "/", "/products", "/wiring-parts", "/pulse-ai", "/booking", "/about", "/contact", "/gallery",
  "/privacy-policy", "/terms-and-conditions", "/shipping-policy", "/return-refund-policy",
]);

function currentOffers(site, now = Date.now()) {
  return (site.offers || []).filter((offer) => offer && offer.isActive !== false
    && !(new Date(offer.startsAt || 0).getTime() > now)
    && !(offer.endsAt && new Date(offer.endsAt).getTime() <= now));
}

function httpUrl(value, origin) {
  if (!value || /[\\\r\n]/.test(value)) return null;
  try {
    const url = new URL(value, origin);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

async function promotionDestination(raw, site, origin, resolveProduct) {
  const link = String(raw || "").trim();
  if (/^(?:tel:|mailto:|whatsapp:)[^\s\\]+$/i.test(link)) return link;
  const url = httpUrl(link, origin);
  if (!url) return "";
  if (url.origin !== origin && !STORE_HOSTS.has(url.hostname.replace(/^www\./, ""))) return url.href;

  let path = url.pathname.replace(/\/+$/, "") || "/";
  const legacyPage = path === "/" ? url.searchParams.get("page") : null;
  if (legacyPage === "project-part-detail") path = "/wiring-parts/product-detail";
  else if (legacyPage && (PUBLIC_PATHS.has(`/${legacyPage}`) || ["projects-parts", "science-ai", "learn-more"].includes(legacyPage))) path = `/${legacyPage}`;
  if (path !== "/" && legacyPage) url.searchParams.delete("page");
  if (path === "/science-ai") path = "/pulse-ai";
  if (path === "/projects-parts") path = "/wiring-parts";
  if (PUBLIC_PATHS.has(path) && !url.searchParams.has("page")) return `${path}${url.search}${url.hash}`;
  const updateMatch = path.match(/^\/updates\/([a-f0-9]{24})$/);
  if (updateMatch) return currentOffers(site).some((offer) => String(offer._id) === updateMatch[1] && offer.title) ? path : "";
  if (path === "/learn-more") {
    const slug = url.searchParams.get("service");
    return site.products?.some((item) => item.slug === slug && item.isActive !== false)
      ? `/learn-more?service=${encodeURIComponent(slug)}` : "";
  }

  const productMatch = path.match(/^\/(?:product|product-detail)\/([^/]+)$/);
  const legacyPart = ["/projects-parts/product-detail", "/wiring-parts/product-detail"].includes(path);
  let identifier;
  try {
    identifier = productMatch ? decodeURIComponent(productMatch[1]) : legacyPart ? url.searchParams.get("slug") : "";
  } catch {
    return "";
  }
  if (!identifier) return "";
  const productPath = await resolveProduct(identifier);
  if (legacyPart) url.searchParams.delete("slug");
  return productPath ? `${productPath}${url.search}${url.hash}` : "";
}

async function publishedPromotions(site, { origin = STOREFRONT_ORIGIN, catalogue, now, path } = {}) {
  const products = catalogue && new Map(catalogue.flatMap((product) => (
    [product.slug, product._id].filter(Boolean).map((id) => [String(id), productDetailPath(product)])
  )));
  const lookups = new Map();
  const resolveProduct = (identifier) => {
    if (products) return products.get(identifier) || "";
    if (!lookups.has(identifier)) {
      lookups.set(identifier, findProductForMetadata(identifier, origin, { includePublicOffers: false })
        .then((product) => product ? new URL(product.url).pathname : ""));
    }
    return lookups.get(identifier);
  };

  const updates = currentOffers(site, now).map((offer) => ({
    id: offer._id,
    kind: "update",
    title: offer.title,
    description: offer.description,
    imageUrl: offer.imageUrl,
    alt: offer.alt,
    destination: offer.ctaHref || "/booking",
    action: offer.ctaLabel || "Book now",
    code: offer.code,
    createdAt: offer.createdAt,
    updatedAt: offer.updatedAt,
  }));
  const banners = (site.heroSlider || []).filter((slide) => slide.source === "banner" && slide.isActive !== false && slide.link && slide.imageUrl)
    .map((slide) => ({
      ...slide,
      kind: "banner",
      title: slide.title || slide.alt || "Featured at Prakash Electronics",
      description: slide.description || (slide.alt !== slide.title ? slide.alt : ""),
      destination: slide.link,
      action: "Open featured link",
    }));

  const entries = await Promise.all([...updates, ...banners].map(async (item) => {
    const id = String(item.id || "");
    if (!/^[a-f0-9]{24}$/.test(id) || !item.title) return null;
    const canonicalPath = `/${item.kind === "banner" ? "highlights" : "updates"}/${id}`;
    if (path && canonicalPath !== path) return null;
    const destination = await promotionDestination(item.destination, site, origin, resolveProduct);
    if (item.kind === "banner" && !destination) return null;
    return {
      id,
      kind: item.kind,
      path: canonicalPath,
      title: item.title,
      description: item.description || (item.kind === "banner" ? "Explore this featured banner and its link from Prakash Electronics." : "See this recent update from Prakash Electronics in Chitarpur."),
      imageUrl: httpUrl(item.imageUrl, origin)?.href || "",
      alt: item.alt || item.title,
      destination,
      action: item.action,
      code: item.code,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }));
  return entries.filter(Boolean);
}

function promotionSlides(slides = [], promotions = []) {
  const banners = new Map(promotions.filter((item) => item.kind === "banner").map((item) => [item.id, item]));
  return slides.map((slide) => {
    if (slide.source !== "banner") return slide;
    const banner = banners.get(slide.id);
    return { ...slide, link: banner?.destination || "", detailPath: banner?.path };
  });
}

module.exports = { STOREFRONT_ORIGIN, currentOffers, promotionSlides, publishedPromotions };
