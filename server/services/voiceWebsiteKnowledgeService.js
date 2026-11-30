const catalog = require("../controllers/shopProductController");
const siteService = require("./siteService");
const { CORE_ROUTES, LEGAL_KNOWLEDGE } = require("./pulseAIKnowledgeService");
const { currentOffers } = require("./promotionService");
const { publishedServices, servicePath } = require("./storefrontSeoService");
const { productDetailPath } = require("./productMetadataService");
const { attachPublicProductRatings } = require("./productRatingService");
const { listPublicCouponsForProduct } = require("./couponService");
const { resolveProductPricing } = require("../utils/productPricing");
const { formatVariantSummary, resolveVariantPricing, resolveVariantStock } = require("../utils/productVariants");
const { describePublicArtwork } = require("./voicePublicArtworkService");

const SECTIONS = ["home", "shop_highlights", "recent_updates", "services", "featured_repairs", "trending_products",
  "top_products", "testimonials", "about", "contact", "gallery", "policies", "website_pages"];
const ARTWORK_SECTIONS = ["home", "shop_highlights", "recent_updates", "gallery"];

function spokenText(value, maxLength = 700) {
  return typeof value === "string" ? value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength) : undefined;
}

function pageOf(items, page, size = 5) {
  return { page, total: items.length, hasMore: page * size < items.length, items: items.slice((page - 1) * size, page * size) };
}

function variantFacts(product, combinations) {
  return combinations.map((variant) => ({ id: variant.id, name: formatVariantSummary(product, variant.optionIds),
    priceINR: resolveVariantPricing(product, variant).price, stock: resolveVariantStock(product, variant) }));
}

function productFacts(product) {
  const rating = product.ratingSummary;
  return {
    sourceId: product.sourceId, sourceType: product.sourceType, name: product.name,
    category: product.originalCategory || product.category, description: spokenText(product.shortDescription, 260),
    url: productDetailPath(product),
    ...(!product.hasVariants && { priceINR: resolveProductPricing(product).price, stock: product.stockQuantity }),
    ...(product.hasVariants && { variantCount: product.variantCombinations.length }),
    ...(rating && { averageRating: rating.average == null ? null : Number(rating.average.toFixed(1)), reviewCount: rating.total }),
  };
}

async function searchVoiceProducts({ search, category, page }, searchPublicProducts = catalog.searchPublicProducts) {
  const result = await searchPublicProducts({ search, category, page, limit: 5 });
  const rated = await attachPublicProductRatings(result.items);
  return { page, total: result.total, hasMore: page < result.pages, items: rated.map((product) => ({
    ...productFacts(product),
    ...(product.hasVariants && { variants: variantFacts(product, product.variantCombinations.slice(0, 8)) }),
  })) };
}

async function getVoiceProductDetail({ sourceId, sourceType, page }) {
  const product = await catalog.getPublicProductDetail(sourceId, sourceType);
  if (!product) return { status: "product_not_found" };
  const priced = resolveProductPricing(product);
  const [rated, coupons] = await Promise.all([
    attachPublicProductRatings([product], { includeReviews: true }),
    !product.hasVariants && sourceType === "shop-product" && priced.price > 0
      ? listPublicCouponsForProduct(product, priced.price).catch(() => undefined) : undefined,
  ]);
  const variants = product.hasVariants && pageOf(product.variantCombinations, page, 10);
  return {
    status: "found", ...productFacts(rated[0]), description: spokenText(product.description || product.shortDescription, 1800),
    brand: product.brand, model: product.modelNumber, sku: product.sku, manufacturer: product.manufacturer,
    condition: product.condition, availability: product.availability, warranty: product.warranty, mrpINR: product.mrp,
    weight: product.weight, dimensions: product.dimensions, shipping: product.shipping,
    specifications: pageOf((product.specifications || []).map(({ label, value }) => ({ label: spokenText(label, 150), value: spokenText(value, 300) })), page, 20),
    ...(variants && { variants: { ...variants, items: variantFacts(product, variants.items) } }),
    ...(coupons && { publicCoupons: coupons.map(({ title, code, discountAmount, minimumSubtotal, finalPrice, endsAt }) => ({
      title, code, discountAmount, minimumSubtotal, finalPrice, endsAt,
    })) }),
    publicReviewExcerpts: rated[0].reviewExcerpts,
  };
}

function labelFor(section = {}) {
  const title = typeof section.title === "object" ? Object.values(section.title).filter((value) => typeof value === "string").join(" ") : section.title;
  return { title: spokenText([title, section.highlight].filter(Boolean).join(" ")), description: spokenText(section.description || section.subtitle) };
}

function publicArtwork(item) {
  return { title: spokenText(item.title || item.label), description: spokenText(item.description || item.caption), altText: spokenText(item.alt) };
}

function artworkEntries(site, section) {
  const content = site.content || {};
  switch (section) {
    case "home": return site.heroSlider || [];
    case "shop_highlights":
      return (content.shopHighlights?.items || []).filter((item) => item.isActive !== false && (item.imageUrl || item.src || item.url)).slice(0, 20);
    case "recent_updates": return currentOffers(site);
    case "gallery": return (content.gallery?.items || []).filter((item) => item.isActive !== false);
    default: return [];
  }
}

function artworkSummary(item, index) {
  return { artworkNumber: index + 1, ...publicArtwork(item) };
}

async function getWebsiteArtwork({ section, artworkNumber }) {
  const site = await siteService.getSitePayload();
  const item = artworkEntries(site, section)[artworkNumber - 1];
  if (!item) return { status: "artwork_not_found" };
  const imageDescription = await describePublicArtwork(item.originalUrl || item.imageUrl || item.src || item.url);
  return { status: imageDescription ? "found" : "image_description_unavailable", ...publicArtwork(item), imageDescription };
}

function serviceFacts(service) {
  const detail = service.detail || {};
  return { title: service.title, description: spokenText(detail.overview || service.description || service.shortDescription, 1200),
    servicesProvided: detail.features || service.features, idealFor: detail.idealFor, included: detail.included, process: detail.steps,
    questions: detail.faqs || detail.faq, url: servicePath(service.slug) };
}

async function getWebsiteSection({ section, page, query }) {
  if (section === "top_products" || section === "trending_products") {
    const items = section === "top_products" ? await catalog.listTopProducts() : await catalog.listTrendingProducts();
    return { section, ...pageOf(items.map(productFacts), page, 4) };
  }
  if (section === "website_pages") return { section, ...pageOf(CORE_ROUTES, page, 8) };
  if (section === "policies") return { section, policies: LEGAL_KNOWLEDGE };

  const site = await siteService.getSitePayload();
  const content = site.content || {};
  const source = site.serviceCatalogueUnavailable ? "website_fallback" : "published_website";
  switch (section) {
    case "home":
      return { section, source, heading: labelFor(site.hero), ...pageOf(artworkEntries(site, section).map(artworkSummary), page) };
    case "shop_highlights": {
      const highlights = content.shopHighlights || {};
      return { section, source, ...labelFor(highlights), ...pageOf(artworkEntries(site, section).map(artworkSummary), page) };
    }
    case "recent_updates":
      return { section, source, ...pageOf(artworkEntries(site, section).map((offer, index) => ({ ...artworkSummary(offer, index),
        code: offer.code, startsAt: offer.startsAt, endsAt: offer.endsAt,
        ...(/^[a-f\d]{24}$/i.test(String(offer._id)) && { url: `/updates/${offer._id}` }),
      })), page) };
    case "services":
    case "featured_repairs": {
      const titleMatches = (service) => !query || `${service.title} ${service.slug} ${service.description || ""} ${service.shortDescription || ""}`.toLowerCase().includes(query.toLowerCase());
      const services = publishedServices(site);
      const list = section === "featured_repairs" ? services.filter((item) => item.isFeatured).slice(0, 5) : services;
      return { section, source, ...pageOf(list.filter(titleMatches).map(serviceFacts), page, 3) };
    }
    case "testimonials": {
      const testimonials = content.testimonials || {};
      return { section, source, ...labelFor(testimonials), ...pageOf((testimonials.items || []).filter((item) => item.isActive !== false).map((item) => ({
        publicName: spokenText(item.name, 100), rating: item.rating, quote: spokenText(item.text || item.quote || item.review),
      })), page, 3) };
    }
    case "gallery":
      return { section, source, ...labelFor(content.gallery), ...pageOf(artworkEntries(site, section).map(artworkSummary), page) };
    case "about":
      return { section, source, about: { ...labelFor(content.about),
        reasons: (content.about?.reasons || []).map((item) => ({ title: spokenText(item.title), description: spokenText(item.desc) })) },
      shopStats: (content.stats?.items || []).map(({ label, value, suffix }) => ({ label, value, suffix })),
      aboutShowcase: { ...labelFor(content.aboutShowcase), ...pageOf((content.aboutShowcase?.items || []).map(publicArtwork), page) } };
    case "contact": {
      const { phone, whatsappNumber, email, address } = site.contact || {};
      return { section, source, phone, whatsappNumber, email, address, ...labelFor(content.contactSection) };
    }
    default:
      return { status: "section_not_available" };
  }
}

module.exports = { SECTIONS, ARTWORK_SECTIONS, getWebsiteSection, getWebsiteArtwork, getVoiceProductDetail, searchVoiceProducts };
