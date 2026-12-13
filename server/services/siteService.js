const Analytics = require("../models/Analytics");
const Category = require("../models/Category");
const ContactInfo = require("../models/ContactInfo");
const HeroSection = require("../models/HeroSection");
const Offer = require("../models/Offer");
const Product = require("../models/Product");
const SiteContent = require("../models/SiteContent");
const WebSetting = require("../models/WebSetting");
const AutoSliderBanner = require("../models/AutoSliderBanner");
const { DEFAULT_STAGE_COLOR, stageColorOrDefault } = require("../utils/bannerStageColor");
const ShopProduct = require("../models/ShopProduct");
const { isConnected } = require("../config/db");
const { categories, products, hero, contact, siteContent, offers } = require("../data/defaultSeed");
const { normalizeSettings } = require("../utils/webSettings");
const { normalizePublicContact } = require("../utils/contactDefaults");

const SITE_CACHE_TTL = Number(process.env.SITE_CACHE_TTL_MS || 60 * 1000);
let sitePayloadCache = null;
let sitePayloadCacheExpiresAt = 0;
let siteCacheRevision = 0;
let htmlShellMetaCache = null;
let htmlShellMetaExpiresAt = 0;

const { normalizeService } = require("../utils/serviceListPoints");

const productListProjection = [
  "title",
  "slug",
  "previousSlugs",
  "seoTitle",
  "seoDescription",
  "shortDescription",
  "description",
  "price",
  "originalPrice",
  "category",
  "categoryName",
  "iconName",
  "iconImageUrl",
  "badge",
  "highlights",
  "imageUrl",
  "gallery.url",
  "gallery.alt",
  "detail",
  "ctaLabel",
  "isActive",
  "isFeatured",
  "displayOrder",
  "createdAt",
  "updatedAt",
].join(" ");

function stripSeedOnlyFields(product) {
  const { categorySlug, ...payload } = product;
  return payload;
}

function bannerToHeroSlide(banner) {
  if (!banner?.imageUrl) return null;
  return {
    id: String(banner._id),
    imageUrl: banner.imageUrl,
    title: banner.title,
    alt: banner.alt || banner.title,
    link: String(banner.link || "").trim(),
    displayOrder: banner.displayOrder,
    source: "banner",
    stageBackgroundColor: stageColorOrDefault(banner.stageBackgroundColor),
    createdAt: banner.createdAt,
    updatedAt: banner.updatedAt,
  };
}

function productToHeroSlide(product) {
  if (!product?.imageUrl) return null;
  const productId = String(product.slug || product._id || "").trim();
  return {
    id: String(product._id),
    imageUrl: product.imageUrl,
    title: product.name,
    alt: product.name,
    description: product.shortDescription,
    link: productId ? `/product/${encodeURIComponent(productId)}` : "",
    displayOrder: product.displayOrder,
    source: "product",
    stageBackgroundColor: DEFAULT_STAGE_COLOR,
  };
}

function normalizeTestimonialsContent(value = {}) {
  return {
    ...value,
    items: (value.items || []).filter((item = {}) => item.isActive !== false).map((item = {}) => {
      const text = String(item.text || item.quote || item.review || "").trim();
      const imageUrl = item.imageUrl || item.photoUrl || item.url || "";
      const name = String(item.name || "").trim();
      const avatar = item.avatar || name
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      return {
        ...item,
        text,
        quote: text,
        review: text,
        imageUrl,
        photoUrl: imageUrl,
        avatar,
        rating: Number(item.rating || 5),
      };
    }),
  };
}

function normalizeGalleryContent(value = {}) {
  return {
    ...value,
    items: (value.items || [])
      .filter((item = {}) => item.isActive !== false)
      .map((item = {}, index) => ({
        ...item,
        title: item.title || item.label || `Gallery image ${index + 1}`,
        label: item.label || item.title || item.alt || `Gallery image ${index + 1}`,
        description: item.description || item.desc || "",
        src: item.src || item.imageUrl || item.url || "",
        url: item.url || item.imageUrl || item.src || "",
        imageUrl: item.imageUrl || item.src || item.url || "",
        size: item.size || item.imageSize || "square",
        displayOrder: Number(item.displayOrder ?? index),
      }))
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0)),
  };
}

function normalizeHighlightLink(value) {
  const link = String(value || "").trim().slice(0, 1200);
  if (!link) return "";
  if ((link.startsWith("/") && !link.startsWith("//")) || link.startsWith("#")) return link;
  try {
    const url = new URL(link);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch (_error) {
    return "";
  }
}

function normalizeShopHighlightsContent(value = {}) {
  return {
    eyebrow: value.eyebrow || "Discover",
    title: value.title || "Shop",
    highlight: value.highlight || "highlights",
    items: (Array.isArray(value.items) ? value.items : [])
      .filter((item = {}) => item.imageUrl || item.src || item.url)
      .map((item = {}, index) => ({
        imageUrl: item.imageUrl || item.src || item.url || "",
        originalUrl: item.originalUrl || "",
        linkUrl: normalizeHighlightLink(item.linkUrl || item.link || item.href),
        alt: item.alt || item.label || `Shop highlight ${index + 1}`,
        displayOrder: Number(item.displayOrder ?? index + 1),
      }))
      .sort((a, b) => a.displayOrder - b.displayOrder),
  };
}

function normalizeAboutContent(value = {}) {
  return {
    ...value,
    reasons: (value.reasons || [])
      .filter((item = {}) => item.isActive !== false)
      .map((item = {}, index) => ({
        ...item,
        description: item.description || item.desc || "",
        desc: item.desc || item.description || "",
        displayOrder: Number(item.displayOrder ?? index),
      }))
      .sort((a, b) => Number(a.displayOrder || 0) - Number(b.displayOrder || 0)),
  };
}

function normalizeAboutShowcaseContent(value = {}) {
  return {
    eyebrow: value.eyebrow || "Our story",
    title: value.title || "Experience built around",
    highlight: value.highlight || "real service",
    description: value.description || "",
    autoplay: value.autoplay !== false,
    items: (Array.isArray(value.items) ? value.items : [])
      .filter((item = {}) => item.isActive !== false)
      .map((item = {}, index) => ({
        ...item,
        name: item.name || item.title || "Prakash Electronics",
        designation: item.designation || item.role || "Customer story",
        quote: item.quote || item.text || item.description || "",
        imageUrl: item.imageUrl || item.src || item.url || "",
        displayOrder: Number(item.displayOrder ?? index + 1),
      }))
      .filter((item) => item.imageUrl && (item.name || item.quote))
      .sort((a, b) => a.displayOrder - b.displayOrder),
  };
}

function normalizeFooterContent(value = {}) {
  return {
    ...value,
    socialLinks: (value.socialLinks || [])
      .filter((item = {}) => item.url || item.platform || item.title)
      .map((item = {}) => {
        const platform = String(item.platform || item.title || "").trim();
        return {
          ...item,
          title: item.title || platform,
          platform,
          iconName: item.iconName || item.icon || platform || "Website",
          iconImageUrl: item.iconImageUrl || item.iconUrl || "",
          iconImagePublicId: item.iconImagePublicId || "",
        };
      }),
  };
}

function normalizeContentPayload(content = {}) {
  return {
    ...content,
    shopHighlights: normalizeShopHighlightsContent(content.shopHighlights || {}),
    gallery: normalizeGalleryContent(content.gallery || {}),
    about: normalizeAboutContent(content.about || {}),
    aboutShowcase: normalizeAboutShowcaseContent(content.aboutShowcase || {}),
    testimonials: normalizeTestimonialsContent(content.testimonials || {}),
    footer: normalizeFooterContent(content.footer || {}),
  };
}

function getFallbackSitePayload() {
  return {
    hero,
    contact: normalizePublicContact(contact),
    products: products.map(stripSeedOnlyFields).map(normalizeService),
    categories,
    offers,
    content: normalizeContentPayload(siteContent),
    contentUpdatedAt: "",
    webSettings: normalizeSettings(null),
    heroSlider: [],
    heroSliderAvailable: false,
    isFallback: true,
  };
}

async function getSitePayload({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && sitePayloadCache && now < sitePayloadCacheExpiresAt) {
    return sitePayloadCache;
  }
  const revision = siteCacheRevision;

  if (!isConnected()) {
    return { ...getFallbackSitePayload(), serviceCatalogueUnavailable: true };
  }

  let docs;
  try {
    docs = await Promise.all([
      HeroSection.findOne({ isActive: true }).sort({ updatedAt: -1 }).lean(),
      ContactInfo.findOne().sort({ updatedAt: -1 }).lean(),
      Product.find({ isActive: true })
        .select(productListProjection)
        .populate("category", "name slug")
        .sort({ displayOrder: 1, createdAt: -1 })
        .maxTimeMS(5000)
        .lean(),
      Category.find({ isActive: true }).select("name slug description imageUrl displayOrder updatedAt").sort({ displayOrder: 1, name: 1 }).lean(),
      Offer.find({ isActive: true })
        .select("title description code imageUrl ctaLabel ctaHref startsAt endsAt displayOrder createdAt updatedAt")
        .sort({ displayOrder: 1, createdAt: -1 })
        .lean(),
      SiteContent.find({}).lean(),
      WebSetting.findOne({ key: "global" }).lean(),
      AutoSliderBanner.find({ isActive: true }).select("imageUrl title alt link displayOrder createdAt updatedAt stageBackgroundColor").sort({ displayOrder: 1, createdAt: -1 }).lean(),
      ShopProduct.find({ isActive: true, showInHeroSlider: true }).select("name slug imageUrl shortDescription displayOrder").sort({ displayOrder: 1, name: 1 }).lean(),
    ]);
  } catch (error) {
    console.error("Unable to load site data from MongoDB, using fallback content:", error.message);
    return { ...getFallbackSitePayload(), serviceCatalogueUnavailable: true };
  }

  const [heroDoc, contactDoc, productDocs, categoryDocs, offerDocs, contentDocs, webSettingsDoc, bannerDocs, heroProductDocs] = docs;

  const content = contentDocs.length
    ? contentDocs.reduce((acc, doc) => {
        acc[doc.key] = doc.value;
        return acc;
      }, { ...siteContent })
    : siteContent;
  const contentUpdatedAt = contentDocs.reduce((latest, doc) => {
    const stamp = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
    return stamp > latest ? stamp : latest;
  }, 0);

  const payload = {
    hero: heroDoc || hero,
    contact: normalizePublicContact(contactDoc || contact),
    products: productDocs.map(normalizeService),
    categories: categoryDocs,
    offers: offerDocs,
    content: normalizeContentPayload(content),
    contentUpdatedAt: contentUpdatedAt ? new Date(contentUpdatedAt).toISOString() : "",
    webSettings: normalizeSettings(webSettingsDoc),
    heroSlider: [
      ...bannerDocs.map(bannerToHeroSlide),
      ...heroProductDocs.map(productToHeroSlide),
    ].filter(Boolean),
    heroSliderAvailable: true,
    isFallback: !contentDocs.length,
  };

  if (revision === siteCacheRevision && !fresh) {
    sitePayloadCache = payload;
    sitePayloadCacheExpiresAt = now + SITE_CACHE_TTL;
  }
  return payload;
}

function clearSitePayloadCache() {
  siteCacheRevision += 1;
  sitePayloadCache = null;
  sitePayloadCacheExpiresAt = 0;
  htmlShellMetaCache = null;
  htmlShellMetaExpiresAt = 0;
}

/** Lightweight shell data for metadata and immediate discovery of the homepage LCP image. */
async function getHtmlShellSiteMeta() {
  const now = Date.now();
  if (sitePayloadCache && now < sitePayloadCacheExpiresAt) {
    return {
      webSettings: sitePayloadCache.webSettings || normalizeSettings(null),
      hero: sitePayloadCache.hero || hero,
      heroSlider: (sitePayloadCache.heroSlider || []).slice(0, 1),
    };
  }
  if (htmlShellMetaCache && now < htmlShellMetaExpiresAt) {
    return htmlShellMetaCache;
  }

  if (!isConnected()) {
    const payload = { webSettings: normalizeSettings(null), hero, heroSlider: [] };
    htmlShellMetaCache = payload;
    htmlShellMetaExpiresAt = now + SITE_CACHE_TTL;
    return payload;
  }

  const [webSettingsDoc, bannerDoc, heroProductDoc, heroDoc] = await Promise.all([
    WebSetting.findOne({ key: "global" }).lean().catch(() => null),
    AutoSliderBanner.findOne({ isActive: true }).select("imageUrl title alt link displayOrder stageBackgroundColor").sort({ displayOrder: 1, createdAt: -1 }).lean().catch(() => null),
    ShopProduct.findOne({ isActive: true, showInHeroSlider: true }).select("name slug imageUrl shortDescription displayOrder").sort({ displayOrder: 1, name: 1 }).lean().catch(() => null),
    HeroSection.findOne({ isActive: true }).select("image").sort({ updatedAt: -1 }).lean().catch(() => null),
  ]);
  const firstSlide = bannerToHeroSlide(bannerDoc) || productToHeroSlide(heroProductDoc);
  const payload = {
    webSettings: normalizeSettings(webSettingsDoc),
    hero: heroDoc || hero,
    heroSlider: firstSlide ? [firstSlide] : [],
  };
  htmlShellMetaCache = payload;
  htmlShellMetaExpiresAt = now + SITE_CACHE_TTL;
  return payload;
}

async function incrementFormSubmission() {
  if (!isConnected()) {
    return null;
  }

  const doc = await Analytics.findOneAndUpdate(
    { key: "global" },
    { $inc: { totalFormSubmissions: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  ).lean();

  return doc.totalFormSubmissions;
}

module.exports = { getSitePayload, getHtmlShellSiteMeta, incrementFormSubmission, getFallbackSitePayload, clearSitePayloadCache };
