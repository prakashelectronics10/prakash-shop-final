const express = require("express");
const fs = require("fs/promises");
const path = require("path");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const cookieParser = require("cookie-parser");
const mongoSanitize = require("express-mongo-sanitize");
const rateLimit = require("express-rate-limit");
const { isConnected } = require("./config/db");
const env = require("./config/env");
const AppError = require("./utils/AppError");
const { logger } = require("./utils/logger");
const { requireAdmin } = require("./middleware/auth");
const { notFound, errorHandler } = require("./middleware/errorHandler");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const couponRoutes = require("./routes/couponRoutes");
const mobileAuthRoutes = require("./routes/mobileAuthRoutes");
const mobileRoutes = require("./routes/mobileRoutes");
const discussionRoutes = require("./routes/discussionRoutes");
const fileRoutes = require("./routes/fileRoutes");
const invoiceRoutes = require("./routes/invoiceRoutes");
const invoicePublicRoutes = require("./routes/invoicePublicRoutes");
const { publicRouter, analyticsRouter } = require("./routes/publicRoutes");
const projectPartRoutes = require("./routes/projectPartRoutes");
const scienceAIRoutes = require("./routes/scienceAIRoutes");
const shopProductRoutes = require("./routes/shopProductRoutes");
const brandSliderRoutes = require("./routes/brandSliderRoutes");
const orderRoutes = require("./routes/orderRoutes");
const productReviewRoutes = require("./routes/productReviewRoutes");
const { getAppSettings, updateAppLogo, updateProfileImage } = require("./controllers/mobileController");
const { upload } = require("./controllers/uploadController");
const { getSitePayload, getHtmlShellSiteMeta } = require("./services/siteService");
const { isEmailConfigured } = require("./services/mailService");
const { configureCloudinary } = require("./config/cloudinary");
const { findProductForMetadata, absoluteUrl, productDetailPath } = require("./services/productMetadataService");
const {
  breadcrumbData, productCatalog, promotionMetadata, publishedServices, renderProductDetails, renderProductDirectory, renderPromotion, renderPublicPage,
  renderServiceDetails, renderServiceDirectory, renderUnavailable, serviceImages, serviceMetadata, servicePath, serviceRedirectPath,
} = require("./services/storefrontSeoService");
const { STOREFRONT_ORIGIN, currentOffers, promotionSlides, publishedPromotions } = require("./services/promotionService");
const { buildGoogleMerchantFeed } = require("./services/googleMerchantFeedService");
const { handleRazorpayWebhook } = require("./controllers/orderController");
const {
  verifyWhatsAppWebhook,
  handleWhatsAppWebhook,
} = require("./controllers/whatsappWebhookController");
const whatsappAdminRoutes = require("./routes/whatsappRoutes");
const {
  listAmpProducts,
  renderAmpCatalogPage,
  renderAmpNotFound,
  renderAmpProductPage,
} = require("./services/ampPageService");

const CANONICAL_ORIGIN = STOREFRONT_ORIGIN;
const STOREFRONT_HOST_ALIASES = new Set([
  "www.prakashshop.in",
  "prakashshop.in",
  "www.prakashelectronics.in",
]);

const app = express();
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
});

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        connectSrc: ["'self'", CANONICAL_ORIGIN, "https://prakashshop.in", "https://www.prakashshop.in", "https://formspree.io", "https://api.razorpay.com", "https://*.razorpay.com"],
        fontSrc: ["'self'", "https:", "data:"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        frameSrc: ["'self'", "https://www.google.com", "https://maps.google.com", "https://api.razorpay.com", "https://*.razorpay.com"],
        imgSrc: [
          "'self'",
          "data:",
          "blob:",
          "https://res.cloudinary.com",
          "https://images.unsplash.com",
          "https://maps.gstatic.com",
          "https://*.googleusercontent.com",
        ],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", "https://cdn.ampproject.org", "https://checkout.razorpay.com"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "https:", "'unsafe-inline'"],
        upgradeInsecureRequests: [],
      },
    },
  }),
);
app.use(compression());
// Razorpay webhook signatures require the untouched request bytes, so this route
// must be registered before the global JSON parser.
app.post("/api/orders/webhook", express.raw({ type: "application/json", limit: "1mb" }), handleRazorpayWebhook);
// WhatsApp Cloud API signature check needs the raw request body.
app.get("/api/whatsapp/webhook", verifyWhatsAppWebhook);
app.post("/api/whatsapp/webhook", express.raw({ type: "application/json", limit: "2mb" }), handleWhatsAppWebhook);
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(cookieParser());
app.use(mongoSanitize());
app.use("/api", (_req, res, next) => {
  res.set("X-Robots-Tag", "noindex");
  next();
}, writeLimiter);

function isAllowedCorsOrigin(origin) {
  return !origin || env.corsOrigins.includes(origin);
}

app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedCorsOrigin(origin)) {
        return callback(null, true);
      }
      logger.warn("cors.blocked_origin", { origin });
      return callback(new AppError(`CORS blocked origin: ${origin}`, 403));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.get("/api/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({
    success: true,
    status: "ok",
    database: isConnected() ? "connected" : "disconnected",
    whatsappOnlinePaymentReady: isConnected() && !require("./services/whatsappCheckoutService").onlineCheckoutIssue(),
    email: isEmailConfigured() ? "configured" : "not_configured",
    cloudinary: configureCloudinary() ? "configured" : "not_configured",
    timestamp: new Date().toISOString(),
  });
});

const publicReadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 180,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (req) => req.method !== "GET" && req.method !== "HEAD",
});
app.use(["/api/public", "/api/project-parts/public", "/api/shop-products/public"], publicReadLimiter);
app.use("/api/public", publicRouter);
app.use("/api/customer-app", require("./routes/customerAppRoutes"));
app.use("/api/analytics", analyticsRouter);
app.use("/api/auth", authRoutes);
app.post("/api/mobile-auth/profile-image", requireAdmin, upload.single("image"), updateProfileImage);
app.post("/api/mobile/profile-image", requireAdmin, upload.single("image"), updateProfileImage);
app.post("/api/admin/profile-image", requireAdmin, upload.single("image"), updateProfileImage);
app.get("/api/mobile-auth/app-settings", getAppSettings);
app.get("/api/mobile/app-settings", getAppSettings);
app.post("/api/mobile-auth/app-settings/logo", requireAdmin, upload.single("image"), updateAppLogo);
app.post("/api/mobile/app-settings/logo", requireAdmin, upload.single("image"), updateAppLogo);
app.post("/api/admin/app-settings/logo", requireAdmin, upload.single("image"), updateAppLogo);
app.use("/api/mobile-auth", mobileAuthRoutes);
app.use("/api/mobile", mobileRoutes);
app.use("/api/discussion", requireAdmin, discussionRoutes);
app.use("/api/files", requireAdmin, fileRoutes);
app.use("/api/invoices/public", invoicePublicRoutes);
app.use("/api/invoices", requireAdmin, invoiceRoutes);
app.use("/api/admin", requireAdmin, adminRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/project-parts", projectPartRoutes);
app.use("/api/shop-products", shopProductRoutes);
app.use("/api/brand-sliders", brandSliderRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/product-reviews", productReviewRoutes);
app.use("/api/science-ai", scienceAIRoutes);
app.use("/api/whatsapp/admin", whatsappAdminRoutes);

app.get(/^\/updates\/(?:%7b%7b1%7d%7d|\{\{1\}\})([a-f0-9]{24})\/?$/i, (req, res) => {
  const id = req.params[0].toLowerCase();
  const { search } = new URL(req.originalUrl, CANONICAL_ORIGIN);
  return res.redirect(301, "/updates/" + id + search);
});

// Older Meta templates may contain an encoded, literal variable before the
// actual URL parameter. Only redirect the known detail routes and ObjectIds.
app.get(/^\/product(?:-detail)?\/(?:%7b%7b1%7d%7d|\{\{1\}\})\/?([a-f0-9]{24})\/?$/i, (req, res) => {
  const id = req.params[0].toLowerCase();
  const { search } = new URL(req.originalUrl, CANONICAL_ORIGIN);
  return res.redirect(301, "/product/" + id + search);
});

app.use((req, res, next) => {
  const hosts = [req.hostname, req.get("host")?.split(":")[0]];
  if (!["GET", "HEAD"].includes(req.method) || !hosts.some((host) => STOREFRONT_HOST_ALIASES.has(host?.toLowerCase()))) return next();
  const pathname = req.path.replace(/\/+$/, "") || "/";
  const route = getRouteShareMeta(pathname);
  const isLegacyPage = ["/science-ai", "/projects-parts", "/projects-parts/product-detail", "/wiring-parts/product-detail"].includes(pathname);
  const isPublicDetail = /^\/(?:highlights|updates)\/[a-f0-9]{24}$/.test(pathname) || productDetailIdentifier(pathname);
  const isAmpPage = /^\/amp\/(?:products|wiring-parts|product\/[^/]+)$/.test(pathname);
  if ((!route || route.robots) && !isLegacyPage && !isPublicDetail && !isAmpPage) return next();

  const target = new URL(CANONICAL_ORIGIN);
  target.pathname = pathname;
  target.search = new URL(req.originalUrl, CANONICAL_ORIGIN).search;
  return res.redirect(301, target.href);
});

const LEGACY_PAGE_ROUTES = new Map([
  ["learn-more", "/learn-more"],
  ["booking", "/booking"],
  ["gallery", "/gallery"],
  ["about", "/about"],
  ["contact", "/contact"],
  ["products", "/products"],
  ["projects-parts", "/wiring-parts"],
  ["pulse-ai", "/pulse-ai"],
  ["science-ai", "/pulse-ai"],
  ["cart", "/cart"],
]);

function redirectLegacyPart(req, res) {
  const slug = typeof req.query.slug === "string" ? req.query.slug.trim() : "";
  if (!slug) return res.redirect(301, "/wiring-parts");
  const query = new URL(req.originalUrl, CANONICAL_ORIGIN).searchParams;
  query.delete("slug");
  query.delete("page");
  return res.redirect(301, `/product/${encodeURIComponent(slug)}${query.size ? `?${query}` : ""}`);
}

app.get("/", (req, res, next) => {
  const page = String(req.query.page || "").trim().toLowerCase();
  if (page === "project-part-detail") return redirectLegacyPart(req, res);
  const destination = LEGACY_PAGE_ROUTES.get(page);
  if (!destination) return next();
  const service = page === "learn-more" ? String(req.query.service || "").trim() : "";
  return res.redirect(301, `${destination}${service ? `?service=${encodeURIComponent(service)}` : ""}`);
});

app.get(["/science-ai", "/science-ai/"], (_req, res) => {
  res.redirect(301, "/pulse-ai");
});

app.get(["/projects-parts", "/projects-parts/"], (_req, res) => {
  res.redirect(301, "/wiring-parts");
});

app.get(["/projects-parts/product-detail", "/wiring-parts/product-detail"], redirectLegacyPart);

const ampCatalogRoutes = [
  { path: "/products", sourceType: "shop-product" },
  { path: "/wiring-parts", sourceType: "project-part" },
];
for (const { path: catalogPath, sourceType } of ampCatalogRoutes) {
  app.get("/amp" + catalogPath, async (_req, res, next) => {
    try {
      if (!isConnected()) {
        res.set({ "Cache-Control": "no-store", "Retry-After": "60" });
        throw new AppError("The catalogue is temporarily unavailable", 503);
      }
      const products = await listAmpProducts(sourceType, CANONICAL_ORIGIN);
      if (!products.length) {
        res.set("Cache-Control", "no-cache");
        return res.redirect(302, catalogPath);
      }
      res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
      return res.type("html").send(renderAmpCatalogPage({ products, sourceType, origin: CANONICAL_ORIGIN }));
    } catch (error) {
      return next(error);
    }
  });
}

app.get("/amp/product/:identifier", async (req, res, next) => {
  try {
    const product = await findProductForMetadata(req.params.identifier, CANONICAL_ORIGIN);
    if (!product) {
      res.set("Cache-Control", "no-store");
      return res.status(404).type("html").send(renderAmpNotFound(CANONICAL_ORIGIN));
    }
    res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
    return res.type("html").send(renderAmpProductPage(product, CANONICAL_ORIGIN));
  } catch (error) {
    return next(error);
  }
});

app.get("/google-merchant-feed.xml", async (req, res, next) => {
  try {
    if (!isConnected()) throw new AppError("Product catalogue is temporarily unavailable", 503);
    const xml = await buildGoogleMerchantFeed(CANONICAL_ORIGIN);
    res.set("Cache-Control", "public, max-age=900, stale-while-revalidate=3600");
    res.type("application/xml").send(xml);
  } catch (error) {
    next(error);
  }
});

app.get("/robots.txt", (_req, res) => {
  res.set("Cache-Control", "public, max-age=300, must-revalidate");
  res.type("text/plain").send([
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Allow: /api/public/site$",
    "Allow: /api/shop-products/public/",
    "Allow: /api/project-parts/public/",
    "",
    `Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`,
    "",
  ].join("\n"));
});

app.get("/manifest.json", async (_req, res, next) => {
  try {
    const site = await getHtmlShellSiteMeta().catch(() => ({ webSettings: {} }));
    const settings = site.webSettings || {};
    const generatedIcons = (settings.faviconSizes || [])
      .filter((asset) => [192, 512].includes(Number(asset?.width)) && asset?.url)
      .map((asset) => ({
        src: cacheBustedAssetUrl(asset.url, asset.updatedAt || settings.updatedAt),
        sizes: `${asset.width}x${asset.height || asset.width}`,
        type: "image/png",
        purpose: "any",
      }));
    const generatedSizes = new Set(generatedIcons.map((icon) => icon.sizes));
    const fallbackIcons = [
      { src: "/favicon-192x192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
      { src: "/favicon-512x512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
    ].filter((icon) => !generatedSizes.has(icon.sizes));

    res.set("Cache-Control", "no-cache");
    res.type("application/manifest+json").json({
      id: "/",
      name: "Prakash Electronics and Electricals",
      short_name: "Prakash Shop",
      description: "Electronics products, wiring accessories, repair booking, and support from Prakash Electronics in Chitarpur.",
      lang: "en-IN",
      dir: "ltr",
      start_url: "/",
      scope: "/",
      display: "standalone",
      display_override: ["window-controls-overlay", "standalone", "minimal-ui"],
      orientation: "any",
      theme_color: "#f6f9fd",
      background_color: "#f8fafc",
      categories: ["shopping", "business", "utilities"],
      icons: [...generatedIcons, ...fallbackIcons],
    });
  } catch (error) {
    next(error);
  }
});

function xmlEscape(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sitemapUrlEntry(loc, lastmod, changefreq = "weekly", priority = "0.8", images = []) {
  const imageEntries = images.map((image) => [
    "    <image:image>",
    `      <image:loc>${xmlEscape(image.loc)}</image:loc>`,
    image.title ? `      <image:title>${xmlEscape(image.title)}</image:title>` : "",
    image.caption ? `      <image:caption>${xmlEscape(image.caption)}</image:caption>` : "",
    "    </image:image>",
  ].filter(Boolean).join("\n")).filter(Boolean);
  return [
    "  <url>",
    `    <loc>${xmlEscape(loc)}</loc>`,
    lastmod ? `    <lastmod>${xmlEscape(lastmod)}</lastmod>` : "",
    `    <changefreq>${changefreq}</changefreq>`,
    `    <priority>${priority}</priority>`,
    ...imageEntries,
    "  </url>",
  ].filter(Boolean).join("\n");
}

function toSitemapImageEntry(source, title, caption, origin) {
  const loc = absoluteUrl(String(source || "").trim(), origin);
  if (!/^https?:\/\//i.test(loc)) return null;
  return {
    loc,
    title: String(title || "Prakash Electronics").trim().slice(0, 200),
    caption: String(caption || "").trim().slice(0, 500),
  };
}

function dedupeSitemapImages(images = []) {
  const seen = new Set();
  return images.filter((image) => {
    if (!image?.loc || seen.has(image.loc)) return false;
    seen.add(image.loc);
    return true;
  });
}

function currentGallerySitemapImages(site, origin) {
  const galleryItems = Array.isArray(site?.content?.gallery?.items) ? site.content.gallery.items : [];
  return dedupeSitemapImages(galleryItems
    .filter((item) => item && item.isActive !== false)
    .map((item, index) => toSitemapImageEntry(
      item.imageUrl || item.src || item.url,
      item.title || item.label || item.alt || `Prakash Electronics gallery image ${index + 1}`,
      item.description || item.caption || item.desc || "Workshop and shop photos from Prakash Electronics in Chitarpur",
      origin,
    )));
}

function currentShopHighlightSitemapImages(site, origin) {
  const items = Array.isArray(site?.content?.shopHighlights?.items) ? site.content.shopHighlights.items : [];
  return dedupeSitemapImages(items
    .filter((item) => item && item.isActive !== false)
    .map((item, index) => toSitemapImageEntry(
      item.originalUrl || item.imageUrl || item.src || item.url,
      item.alt || item.title || item.label || `Shop highlight ${index + 1} | Prakash Electronics Chitarpur`,
      item.description || item.caption || "Shop highlight from Prakash Electronics electronics shop in Chitarpur",
      origin,
    )));
}

function currentOfferSitemapImages(site, origin) {
  return dedupeSitemapImages(currentOffers(site)
    .map((offer, index) => toSitemapImageEntry(
      offer.imageUrl || offer.image || offer.src,
      offer.title
        ? `${offer.title} | Recent update at Prakash Electronics`
        : `Recent products or repairing update ${index + 1} | Prakash Electronics Chitarpur`,
      offer.description || "Recent products and repairing updates from Prakash Electronics shop in Chitarpur",
      origin,
    )));
}

function currentAboutSitemapImages(site, origin) {
  const reasons = Array.isArray(site?.content?.about?.reasons) ? site.content.about.reasons : [];
  const showcase = Array.isArray(site?.content?.aboutShowcase?.items) ? site.content.aboutShowcase.items : [];
  const reasonImages = reasons
    .filter((item) => item && item.isActive !== false)
    .map((item, index) => toSitemapImageEntry(
      item.imageUrl || item.coverImageUrl || item.image || item.photoUrl || item.src || item.iconImageUrl,
      item.title
        ? `${item.title} | About Prakash Electronics`
        : `About Prakash Electronics reason ${index + 1}`,
      item.description || item.desc || "About Prakash Electronics repair shop in Chitarpur",
      origin,
    ));
  const showcaseImages = showcase
    .filter((item) => item && item.isActive !== false)
    .map((item, index) => toSitemapImageEntry(
      item.imageUrl || item.src || item.url,
      item.title || item.alt || `About Prakash Electronics story ${index + 1}`,
      item.description || item.caption || "Prakash Electronics electronics repair shop in Chitarpur",
      origin,
    ));
  return dedupeSitemapImages([...reasonImages, ...showcaseImages]);
}

function productSitemapImages(product, origin) {
  const name = String(product?.name || "Product").trim();
  const sources = [
    product?.imageUrl,
    ...((Array.isArray(product?.images) ? product.images : []).map((item) => item?.url || item)),
  ].filter(Boolean);
  return dedupeSitemapImages(sources.map((source, index) => toSitemapImageEntry(
    source,
    index === 0
      ? `${name} | Buy at Prakash Electronics shop Chitarpur`
      : `${name} image ${index + 1} | Prakash Electronics`,
    `${name} available at Prakash Electronics electronics shop in Chitarpur`,
    origin,
  )));
}

app.get("/sitemap.xml", async (req, res, next) => {
  try {
    const origin = CANONICAL_ORIGIN;
    const connected = isConnected();
    const site = await getSitePayload({ fresh: true });
    if ((connected || env.nodeEnv === "production") && site.serviceCatalogueUnavailable) {
      throw new AppError("The sitemap is temporarily unavailable", 503);
    }
    const ShopProduct = require("./models/ShopProduct");
    const ProjectPart = require("./models/ProjectPart");

    const [shopProducts, projectParts] = await Promise.all([
      connected
        ? ShopProduct.find({ isActive: true })
          .select("slug _id name updatedAt imageUrl images")
          .sort({ updatedAt: -1 })
          .lean()
          .catch(() => { throw new AppError("The sitemap is temporarily unavailable", 503); })
        : [],
      connected
        ? ProjectPart.find({ isActive: true })
          .select("slug _id name updatedAt imageUrl images")
          .sort({ updatedAt: -1 })
          .lean()
          .catch(() => { throw new AppError("The sitemap is temporarily unavailable", 503); })
        : [],
    ]);
    const promotions = await publishedPromotions(site, { origin, catalogue: [...projectParts, ...shopProducts] });

    const services = publishedServices(site);
    const staticPaths = [
      { path: "/", priority: "1.0", changefreq: "daily" },
      { path: "/pulse-ai", priority: "0.95", changefreq: "weekly" },
      { path: "/booking", priority: "0.95", changefreq: "weekly" },
      { path: "/products", priority: "0.95", changefreq: "daily" },
      { path: "/wiring-parts", priority: "0.9", changefreq: "daily" },
      { path: "/about", priority: "0.75", changefreq: "monthly" },
      { path: "/contact", priority: "0.75", changefreq: "monthly" },
      { path: "/gallery", priority: "0.7", changefreq: "weekly" },
      { path: "/learn-more", priority: "0.8", changefreq: "weekly" },
      { path: "/privacy-policy", priority: "0.35", changefreq: "yearly" },
      { path: "/terms-and-conditions", priority: "0.35", changefreq: "yearly" },
      { path: "/shipping-policy", priority: "0.45", changefreq: "monthly" },
      { path: "/return-refund-policy", priority: "0.45", changefreq: "monthly" },
    ];

    const contentUpdatedAt = [site?.contentUpdatedAt, site?.webSettings?.updatedAt]
      .map((value) => (value ? new Date(value).getTime() : 0))
      .filter(Number.isFinite)
      .reduce((latest, value) => Math.max(latest, value), 0);
    const contentLastmod = contentUpdatedAt
      ? new Date(contentUpdatedAt).toISOString().slice(0, 10)
      : "";
    const galleryImages = currentGallerySitemapImages(site, origin);
    const shopHighlightImages = currentShopHighlightSitemapImages(site, origin);
    const offerImages = currentOfferSitemapImages(site, origin);
    const aboutImages = currentAboutSitemapImages(site, origin);
    const homeImages = dedupeSitemapImages([
      ...shopHighlightImages,
      ...offerImages,
      ...promotionImages(promotions.filter((item) => item.kind === "banner"), origin),
      ...aboutImages,
    ]);

    const entries = [
      ...staticPaths.map((item) => ({
        loc: `${origin}${item.path}`,
        lastmod: item.path === "/" || item.path === "/about" || item.path === "/gallery" ? contentLastmod : "",
        changefreq: item.changefreq,
        priority: item.priority,
        images: item.path === "/"
          ? homeImages
          : item.path === "/gallery"
            ? galleryImages
            : item.path === "/about"
              ? aboutImages
              : [],
      })),
      ...promotions.map((item) => ({
        loc: `${origin}${item.path}`,
        lastmod: item.updatedAt ? new Date(item.updatedAt).toISOString().slice(0, 10) : "",
        images: promotionImages([item], origin),
      })),
      ...services.map((service) => ({
        loc: `${origin}${servicePath(service.slug)}`,
        lastmod: service.updatedAt ? new Date(service.updatedAt).toISOString().slice(0, 10) : "",
        changefreq: "monthly",
        priority: "0.8",
        images: serviceImages(service, origin).map(({ url }) => ({ loc: url })),
      })),
      ...shopProducts.map((product) => {
        const updated = product.updatedAt ? new Date(product.updatedAt).toISOString().slice(0, 10) : "";
        return {
          loc: `${origin}${productDetailPath(product)}`,
          lastmod: updated,
          changefreq: "weekly",
          priority: "0.85",
          images: productSitemapImages(product, origin),
        };
      }),
      ...projectParts.map((product) => {
        const updated = product.updatedAt ? new Date(product.updatedAt).toISOString().slice(0, 10) : "";
        return {
          loc: `${origin}${productDetailPath(product)}`,
          lastmod: updated,
          changefreq: "weekly",
          priority: "0.8",
          images: productSitemapImages(product, origin),
        };
      }),
    ];

    const seen = new Set();
    const uniqueEntries = entries.filter((entry) => {
      if (seen.has(entry.loc)) return false;
      seen.add(entry.loc);
      return true;
    }).map((entry) => sitemapUrlEntry(entry.loc, entry.lastmod, entry.changefreq, entry.priority, entry.images));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${uniqueEntries.join("\n")}\n</urlset>\n`;
    res.set("Cache-Control", "no-cache");
    res.type("application/xml").send(xml);
  } catch (error) {
    if (error.statusCode === 503) res.set({ "Cache-Control": "no-store", "Retry-After": "60" });
    next(error);
  }
});

const clientBuildPath = path.resolve(__dirname, "..", "build");
const clientIndexPath = path.join(clientBuildPath, "index.html");
let clientIndexCache = "";

function escapeAttribute(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function replaceTag(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, () => replacement) : html.replace("</head>", () => `${replacement}\n</head>`);
}

function cacheBustedAssetUrl(url, version) {
  if (!url || !version) return url || "";
  const separator = url.includes("?") ? "&" : "?";
  const stamp = new Date(version).getTime();
  return `${url}${separator}v=${encodeURIComponent(Number.isFinite(stamp) ? stamp : String(version))}`;
}

function replaceHeadLinksByRel(html, relPattern, replacements = []) {
  const withoutOldLinks = html.replace(/<link\b[^>]*>/gi, (tag) => (
    relPattern.test(tag) ? "" : tag
  ));
  return replacements.length
    ? withoutOldLinks.replace("</head>", () => `${replacements.join("\n")}\n</head>`)
    : withoutOldLinks;
}

function replaceTitle(html, title) {
  const safeTitle = escapeAttribute(title);
  return /<title>.*?<\/title>/i.test(html)
    ? html.replace(/<title>.*?<\/title>/i, () => `<title>${safeTitle}</title>`)
    : html.replace("</head>", () => `<title>${safeTitle}</title>\n</head>`);
}

function injectAmpHtmlLink(html, ampUrl = "") {
  const pattern = /<link\s+rel=["']amphtml["'][^>]*>\s*/i;
  if (!ampUrl) return html.replace(pattern, "");
  const tag = `<link rel="amphtml" href="${escapeAttribute(ampUrl)}" />`;
  return replaceTag(html, pattern, tag);
}

const HERO_IMAGE_SIZES = "(min-width: 1024px) min(512px, calc((100vw - 64px) / 2)), min(512px, calc(100vw - 32px))";
const CLOUDINARY_HERO_WIDTHS = [160, 240, 360, 480, 640, 720, 960, 1200];
const SEED_HERO_WIDTHS = [360, 480, 720, 960, 1080, 1254];

function getCloudinaryRootUrl(value) {
  const safeUrl = String(value || "").trim().replace(/^http:\/\//i, "https://");
  const match = safeUrl.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/i);
  if (!match) return "";

  const prefix = match[1];
  let rest = match[2];
  const versioned = rest.match(/^(?:([^/]+)\/)?(v\d+\/.+)$/);
  if (versioned) {
    const possibleTransforms = versioned[1] || "";
    const assetPath = versioned[2];
    if (!possibleTransforms || /(?:^|,)(?:f_|q_|w_|h_|c_|dpr_|e_|fl_)/.test(possibleTransforms)) {
      return `${prefix}${assetPath}`;
    }
    return `${prefix}${possibleTransforms}/${assetPath}`;
  }

  if (/(?:^|,)(?:f_|q_|w_|h_|c_|dpr_|e_|fl_)/.test(rest.split("/")[0] || "")) {
    rest = rest.replace(/^[^/]+\//, "");
  }
  return `${prefix}${rest}`;
}

function cloudinaryHeroImageUrl(value, width) {
  const root = getCloudinaryRootUrl(value);
  const quality = width <= 720 ? "best" : "good";
  return root
    ? root.replace("/image/upload/", `/image/upload/f_avif,q_auto:${quality},c_limit,w_${width}/`)
    : "";
}

function heroDataAttributes(heroImage = {}) {
  const attributes = [
    'data-hero-image="true"',
    `data-hero-src="${escapeAttribute(heroImage.imageUrl)}"`,
    `data-hero-id="${escapeAttribute(heroImage.id || "shell-hero")}"`,
    `data-hero-alt="${escapeAttribute(heroImage.alt || heroImage.title || "")}"`,
  ];
  if (heroImage.title) attributes.push(`data-hero-title="${escapeAttribute(heroImage.title)}"`);
  if (heroImage.link) attributes.push(`data-hero-link="${escapeAttribute(heroImage.link)}"`);
  if (heroImage.detailPath) attributes.push(`data-hero-detail-path="${escapeAttribute(heroImage.detailPath)}"`);
  return attributes.join(" ");
}

function heroPreloadTag(heroImage = {}) {
  const normalized = typeof heroImage === "string" ? { imageUrl: heroImage } : heroImage;
  const value = String(normalized?.imageUrl || "").trim();
  if (!value) return "";
  const dataAttributes = heroDataAttributes({ ...normalized, imageUrl: value });
  if (/\/seed-assets\/(?:optimized\/)?hero-technician(?:-\d+)?\.(?:jpe?g|webp|avif)(?:[?#].*)?$/i.test(value)) {
    const srcSet = SEED_HERO_WIDTHS.map((width) => `/seed-assets/optimized/hero-technician-${width}.avif ${width}w`).join(", ");
    return `<link rel="preload" as="image" href="/seed-assets/optimized/hero-technician-960.avif" type="image/avif" imagesrcset="${srcSet}" imagesizes="${HERO_IMAGE_SIZES}" fetchpriority="high" ${dataAttributes} />`;
  }
  const cloudinarySrcSet = CLOUDINARY_HERO_WIDTHS
    .map((width) => `${cloudinaryHeroImageUrl(value, width)} ${width}w`)
    .filter((candidate) => !candidate.startsWith(" "))
    .join(", ");
  if (cloudinarySrcSet) {
    const optimizedUrl = cloudinaryHeroImageUrl(value, 960);
    return `<link rel="preload" as="image" href="${escapeAttribute(optimizedUrl)}" type="image/avif" imagesrcset="${escapeAttribute(cloudinarySrcSet)}" imagesizes="${HERO_IMAGE_SIZES}" fetchpriority="high" ${dataAttributes} />`;
  }
  return `<link rel="preload" as="image" href="${escapeAttribute(value.replace(/^http:\/\//i, "https://"))}" fetchpriority="high" ${dataAttributes} />`;
}

function injectWebSettings(html, site = {}, options = {}) {
  const webSettings = site.webSettings || {};
  const ogUrl = options.includeOgImage ? webSettings.ogImage?.url : "";
  const faviconUrl = webSettings.favicon?.url;
  const appleUrl = webSettings.appleTouchIcon?.url;
  const firstHeroSlide = site.heroSlider?.[0];
  const heroPreload = heroPreloadTag(firstHeroSlide?.imageUrl
    ? firstHeroSlide
    : {
        id: "fallback-hero",
        imageUrl: site.hero?.image?.url,
        alt: site.hero?.image?.alt,
      });
  let output = html;

  if (heroPreload) {
    output = replaceTag(output, /<link\s+rel="preload"\s+as="image"[^>]*fetchpriority="high"\s*\/?>/i, heroPreload);
  }

  if (ogUrl) {
    const safeOgUrl = escapeAttribute(ogUrl);
    output = replaceTag(output, /<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${safeOgUrl}" />`);
    output = replaceTag(output, /<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${safeOgUrl}" />`);
    output = replaceTag(output, /<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${safeOgUrl}" />`);
    output = replaceTag(output, /<meta property="og:image:width" content="[^"]*"\s*\/?>/i, `<meta property="og:image:width" content="${webSettings.ogImage.width || 1200}" />`);
    output = replaceTag(output, /<meta property="og:image:height" content="[^"]*"\s*\/?>/i, `<meta property="og:image:height" content="${webSettings.ogImage.height || 630}" />`);
  }

  if (faviconUrl) {
    const faviconAssets = webSettings.faviconSizes?.length
      ? webSettings.faviconSizes
      : [webSettings.favicon];
    const faviconLinks = faviconAssets
      .filter((asset) => asset?.url && asset?.width && asset?.height)
      .map((asset) => `<link rel="icon" type="image/png" sizes="${asset.width}x${asset.height}" href="${escapeAttribute(cacheBustedAssetUrl(asset.url, asset.updatedAt || webSettings.updatedAt))}" />`);
    faviconLinks.push(`<link rel="shortcut icon" type="image/png" href="${escapeAttribute(cacheBustedAssetUrl(faviconUrl, webSettings.favicon.updatedAt || webSettings.updatedAt))}" />`);
    output = replaceHeadLinksByRel(output, /\brel=["'](?:shortcut\s+icon|icon)["']/i, faviconLinks);
  }

  if (appleUrl) {
    output = replaceHeadLinksByRel(
      output,
      /\brel=["']apple-touch-icon["']/i,
      [`<link rel="apple-touch-icon" sizes="${webSettings.appleTouchIcon.width || 180}x${webSettings.appleTouchIcon.height || 180}" href="${escapeAttribute(cacheBustedAssetUrl(appleUrl, webSettings.appleTouchIcon.updatedAt || webSettings.updatedAt))}" />`],
    );
  }

  return output;
}

const ROUTE_SHARE_META = [
  {
    match: (pathname) => pathname === "/",
    title: "Prakash Electronics and Electricals | Electronics Repair in Chitarpur",
    description: "Prakash Electronics and Electricals in Chitarpur offers electronics products, wiring accessories, and dependable TV, fan, cooler, AC, speaker, and home-appliance repair.",
    keywords: "Prakash Electronics, Prakash shop, Electronics Repair shop, Electronics shop in Chitarpur, repair shop in Chitarpur, electronics repair Chitarpur, wiring accessories, TV repair, fan repair, cooler repair, AC repair",
    ogImage: "/og-image.jpg",
    ogImageAlt: "Prakash Electronics and Electricals electronics shop in Chitarpur",
    canonicalPath: "/",
  },
  {
    match: (pathname) => pathname === "/pulse-ai" || pathname === "/science-ai",
    title: "Pulse AI by Prakash Electronics | Prakash Electronics and Electricals",
    description: "Pulse AI helps you find suitable electronics products, wiring accessories, repair guidance, offers, and service-booking options from Prakash Electronics.",
    keywords: "Pulse AI, Prakash Electronics, Prakash shop, electronics products, wiring accessories, repair assistant Chitarpur",
    ogImage: "/og-image-pulse-ai.jpg",
    ogImageAlt: "Pulse AI by Prakash Electronics",
    canonicalPath: "/pulse-ai",
  },
  {
    match: (pathname) => pathname === "/products",
    title: "Electronics Shop Products in Chitarpur | Prakash Electronics",
    description: "Browse electronics shop products, wiring accessories, RGB lights, electrical parts, and accessories from Prakash Electronics and Electricals in Chitarpur.",
    keywords: "Electronics shop in Chitarpur, Prakash shop, Prakash Electronics, electronics products Chitarpur, electrical products, home appliances",
    ogImage: "/og-image-shop-products.jpg?v=20260910-mobile",
    ogImageAlt: "Prakash Electronics shop products in Chitarpur",
    ogImageType: "image/jpeg",
    ogImageWidth: 1200,
    ogImageHeight: 630,
    canonicalPath: "/products",
    ampPath: "/amp/products",
  },
  {
    match: (pathname) => pathname === "/wiring-parts",
    title: "Wiring Accessories in Chitarpur | Prakash Electronics",
    description: "Buy wiring accessories, switches, sockets, wires, MCBs, and electrical fittings by category and brand from Prakash Electronics in Chitarpur.",
    keywords: "wiring accessories Chitarpur, Prakash Electronics, Prakash shop, switches, sockets, wires, MCB, electrical fittings",
    ogImage: "/og-image-wiring.jpg",
    ogImageAlt: "Prakash Electronics wiring accessories",
    canonicalPath: "/wiring-parts",
    ampPath: "/amp/wiring-parts",
  },
  {
    match: (pathname) => pathname === "/booking",
    title: "Book Electronics Repair in Chitarpur | Prakash Electronics",
    description: "Book TV, fan, cooler, AC, speaker, or home-appliance repair with Prakash Electronics in Chitarpur, Jharkhand.",
    keywords: "repair shop in Chitarpur, Electronics Repair shop, book electronics repair Chitarpur, TV repair, fan repair, cooler repair, AC repair, Prakash Electronics",
    ogImage: "/og-image.jpg",
    canonicalPath: "/booking",
  },
  {
    match: (pathname) => pathname === "/gallery",
    title: "Gallery | Prakash Electronics and Electricals Chitarpur",
    description: "See workshop photos, electronics products, repair work, and shop moments from Prakash Electronics in Chitarpur.",
    keywords: "Prakash Electronics gallery, Prakash shop, electronics workshop Chitarpur, repair shop in Chitarpur, repair photos",
    ogImage: "/og-image.jpg",
    canonicalPath: "/gallery",
  },
  {
    match: (pathname) => pathname === "/about",
    title: "About Prakash Electronics | Trusted Since 2000",
    description: "Learn about Prakash Electronics and its experienced electronics sales, diagnostics, parts, and repair support in Chitarpur since 2000.",
    keywords: "About Prakash Electronics, Prakash shop, Electronics shop in Chitarpur, repair shop in Chitarpur, Electronics Repair shop, repair service since 2000",
    ogImage: "/og-image.jpg",
    canonicalPath: "/about",
  },
  {
    match: (pathname) => pathname === "/contact",
    title: "Contact Prakash Electronics | Chitarpur, Jharkhand",
    description: "Call, WhatsApp, email, or visit Prakash Electronics in Chitarpur for products, wiring accessories, repair bookings, and support.",
    keywords: "contact Prakash Electronics, Prakash shop, Electronics shop in Chitarpur, repair shop in Chitarpur, repair contact Ramgarh",
    ogImage: "/og-image.jpg",
    canonicalPath: "/contact",
  },
  {
    match: (pathname) => pathname === "/learn-more",
    title: "Electronics Repair Services | Prakash Electronics Chitarpur",
    description: "Explore TV, fan, cooler, AC, speaker, and home-appliance repair services from Prakash Electronics in Chitarpur.",
    keywords: "Electronics Repair shop, repair shop in Chitarpur, electronics repair services Chitarpur, TV repair, fan repair, cooler repair, AC repair, Prakash Electronics",
    ogImage: "/og-image.jpg",
    canonicalPath: "/learn-more",
  },
  {
    match: (pathname) => pathname === "/privacy-policy",
    title: "Privacy Policy | Prakash Electronics",
    description: "Read how Prakash Electronics collects, uses, protects, and manages information for orders, repair bookings, payments, and website services.",
    keywords: "Prakash Electronics privacy policy, order privacy, Razorpay payment privacy",
    ogImage: "/og-image.jpg",
    canonicalPath: "/privacy-policy",
  },
  {
    match: (pathname) => pathname === "/terms-and-conditions",
    title: "Terms & Conditions | Prakash Electronics",
    description: "Read the terms for using the Prakash Electronics website, ordering products, making payments, delivery, and booking repairs.",
    keywords: "Prakash Electronics terms and conditions, order terms, delivery terms, repair booking terms",
    ogImage: "/og-image.jpg",
    canonicalPath: "/terms-and-conditions",
  },
  {
    match: (pathname) => pathname === "/shipping-policy",
    title: "Shipping Policy | Prakash Electronics",
    description: "Read delivery, charges, tracking, and failed-delivery information for orders from Prakash Electronics.",
    keywords: "Prakash Electronics shipping policy, delivery policy, order tracking",
    ogImage: "/og-image.jpg",
    canonicalPath: "/shipping-policy",
  },
  {
    match: (pathname) => pathname === "/return-refund-policy",
    title: "Return & Refund Policy | Prakash Electronics",
    description: "Review the final-order, no-cancellation, no-return, and no-refund policy for paid Prakash Electronics product orders.",
    keywords: "Prakash Electronics final order policy, no return policy, no refund policy, order terms",
    ogImage: "/og-image.jpg",
    canonicalPath: "/return-refund-policy",
  },
  {
    match: (pathname) => pathname === "/cart",
    title: "Cart | Prakash Electronics",
    description: "Review your selected products before checkout.",
    keywords: "Prakash Electronics cart",
    ogImage: "/og-image.jpg",
    canonicalPath: "/cart",
    robots: "noindex, nofollow",
  },
  {
    match: (pathname) => pathname === "/checkout",
    title: "Secure Checkout | Prakash Electronics",
    description: "Complete delivery details and pay securely for your Prakash Electronics order.",
    keywords: "Prakash Electronics checkout",
    ogImage: "/og-image.jpg",
    canonicalPath: "/checkout",
    robots: "noindex, nofollow",
  },
  {
    match: (pathname) => pathname === "/orders",
    title: "Track Order | Prakash Electronics",
    description: "Track a Prakash Electronics order using its Order ID.",
    keywords: "track Prakash Electronics order",
    ogImage: "/og-image.jpg",
    canonicalPath: "/orders",
    robots: "noindex, nofollow",
  },
  {
    match: (pathname) => pathname.startsWith("/prakash-control-panel@1999"),
    title: "Admin | Prakash Electronics",
    description: "Prakash Electronics administration.",
    keywords: "Prakash Electronics admin",
    ogImage: "/og-image.jpg",
    canonicalPath: "/prakash-control-panel@1999",
    robots: "noindex, nofollow",
  },
];

function getRouteShareMeta(pathname = "") {
  const clean = String(pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  // Product detail pages keep product-specific OG images
  if (/^\/(?:product|product-detail)\//i.test(clean)) return null;
  return ROUTE_SHARE_META.find((item) => item.match(clean)) || null;
}

function injectRouteMetadata(html, routeMeta, origin, options = {}) {
  if (!routeMeta) return html;

  const title = routeMeta.title;
  const description = routeMeta.description;
  const image = absoluteUrl(routeMeta.ogImage, origin);
  const url = absoluteUrl(routeMeta.canonicalPath || "/", origin);
  const imageAlt = routeMeta.ogImageAlt || title;
  const robots = routeMeta.robots || "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1";

  let output = replaceTitle(html, title);
  output = replaceHeadLinksByRel(output, /\brel=["']canonical["']/i, [
    `<link rel="canonical" href="${escapeAttribute(url)}"${options.detailPage ? " data-server-detail-seo" : ""} />`,
  ]);
  output = replaceTag(output, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i, `<meta name="keywords" content="${escapeAttribute(routeMeta.keywords || "Prakash Electronics")}" />`);
  output = replaceTag(output, /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i, `<meta name="robots" content="${escapeAttribute(robots)}" />`);
  output = replaceTag(output, /<meta\s+name="googlebot"\s+content="[^"]*"\s*\/?>/i, `<meta name="googlebot" content="${escapeAttribute(robots)}" />`);
  output = replaceTag(output, /<meta property="og:type" content="[^"]*"\s*\/?>/i, `<meta property="og:type" content="${escapeAttribute(routeMeta.ogType || "website")}" />`);
  output = replaceTag(output, /<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeAttribute(title)}" />`);
  output = replaceTag(output, /<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeAttribute(url)}" />`);
  if (!options.preserveOgImage) {
    output = replaceTag(output, /<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeAttribute(image)}" />`);
    output = replaceTag(output, /<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeAttribute(image)}" />`);
    output = replaceTag(output, /<meta property="og:image:type" content="[^"]*"\s*\/?>/i, `<meta property="og:image:type" content="${escapeAttribute(routeMeta.ogImageType || "image/jpeg")}" />`);
    output = replaceTag(output, /<meta property="og:image:width" content="[^"]*"\s*\/?>/i, `<meta property="og:image:width" content="${escapeAttribute(routeMeta.ogImageWidth || 1200)}" />`);
    output = replaceTag(output, /<meta property="og:image:height" content="[^"]*"\s*\/?>/i, `<meta property="og:image:height" content="${escapeAttribute(routeMeta.ogImageHeight || 630)}" />`);
    output = replaceTag(output, /<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeAttribute(image)}" />`);
  }
  output = replaceTag(output, /<meta property="og:image:alt" content="[^"]*"\s*\/?>/i, `<meta property="og:image:alt" content="${escapeAttribute(imageAlt)}" />`);
  output = replaceTag(output, /<meta name="twitter:card" content="[^"]*"\s*\/?>/i, '<meta name="twitter:card" content="summary_large_image" />');
  output = replaceTag(output, /<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${escapeAttribute(title)}" />`);
  output = replaceTag(output, /<meta name="twitter:description" content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta name="twitter:image:alt" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image:alt" content="${escapeAttribute(imageAlt)}" />`);
  output = injectAmpHtmlLink(output, routeMeta.ampPath ? absoluteUrl(routeMeta.ampPath, origin) : "");
  return output;
}

function injectProductMetadata(html, productMeta) {
  if (!productMeta) return html;

  const title = `${productMeta.title} | Prakash Electronics`;
  const description = productMeta.description;
  const image = productMeta.image;
  const url = productMeta.url;
  const imageAlt = productMeta.imageAlt || productMeta.title;
  const imageType = !image.includes("f_jpg") && /\.png(?:$|\?)/i.test(image) ? "image/png" : "image/jpeg";
  const effectivePrice = productMeta.price;
  const catalog = productCatalog(productMeta);
  const productJsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Product",
        name: productMeta.name || productMeta.title,
        description,
        image: productMeta.images?.length ? productMeta.images : [image],
        url,
        sku: productMeta.sku,
        category: productMeta.category,
        ...(productMeta.brand ? { brand: { "@type": "Brand", name: productMeta.brand } } : {}),
        ...(productMeta.gtin ? { gtin: productMeta.gtin } : {}),
        ...(productMeta.mpn ? { mpn: productMeta.mpn } : {}),
        ...(productMeta.modelNumber ? { model: productMeta.modelNumber } : {}),
        ...(effectivePrice === null ? {} : {
          offers: {
            "@type": "Offer",
            url,
            priceCurrency: "INR",
            price: String(effectivePrice),
            availability: productMeta.availability,
            itemCondition: `https://schema.org/${productMeta.condition === "used" ? "UsedCondition" : productMeta.condition === "refurbished" ? "RefurbishedCondition" : "NewCondition"}`,
            seller: { "@type": "Organization", name: "Prakash Electronics" },
          },
        }),
      },
      breadcrumbData(new URL(url).origin, productMeta.name || productMeta.title, url, catalog),
    ],
  }).replace(/</g, "\\u003c");

  let output = replaceTitle(html, title);
  output = replaceHeadLinksByRel(output, /\brel=["']canonical["']/i, [
    `<link rel="canonical" href="${escapeAttribute(url)}" data-server-detail-seo />`,
  ]);
  output = replaceTag(output, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i, `<meta name="keywords" content="${escapeAttribute([productMeta.title, productMeta.category, ...productMeta.tags, "Prakash Electronics", "Prakash shop", "Electronics shop in Chitarpur", "electronics shop Chitarpur"].filter(Boolean).join(", "))}" />`);
  output = replaceTag(output, /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i, '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />');
  output = replaceTag(output, /<meta\s+name="googlebot"\s+content="[^"]*"\s*\/?>/i, '<meta name="googlebot" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />');
  output = replaceTag(output, /<meta property="og:type" content="[^"]*"\s*\/?>/i, '<meta property="og:type" content="product" />');
  output = replaceTag(output, /<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${escapeAttribute(title)}" />`);
  output = replaceTag(output, /<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${escapeAttribute(url)}" />`);
  output = replaceTag(output, /<meta property="og:image" content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${escapeAttribute(image)}" />`);
  output = replaceTag(output, /<meta property="og:image:secure_url" content="[^"]*"\s*\/?>/i, `<meta property="og:image:secure_url" content="${escapeAttribute(image)}" />`);
  output = replaceTag(output, /<meta property="og:image:type" content="[^"]*"\s*\/?>/i, `<meta property="og:image:type" content="${imageType}" />`);
  output = replaceTag(output, /<meta property="og:image:alt" content="[^"]*"\s*\/?>/i, `<meta property="og:image:alt" content="${escapeAttribute(imageAlt)}" />`);
  output = replaceTag(output, /<meta property="og:image:width" content="[^"]*"\s*\/?>/i, '<meta property="og:image:width" content="1200" />');
  output = replaceTag(output, /<meta property="og:image:height" content="[^"]*"\s*\/?>/i, '<meta property="og:image:height" content="630" />');
  output = replaceTag(output, /<meta name="twitter:card" content="[^"]*"\s*\/?>/i, '<meta name="twitter:card" content="summary_large_image" />');
  output = replaceTag(output, /<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${escapeAttribute(title)}" />`);
  output = replaceTag(output, /<meta name="twitter:description" content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${escapeAttribute(description)}" />`);
  output = replaceTag(output, /<meta name="twitter:image" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${escapeAttribute(image)}" />`);
  output = replaceTag(output, /<meta name="twitter:image:alt" content="[^"]*"\s*\/?>/i, `<meta name="twitter:image:alt" content="${escapeAttribute(imageAlt)}" />`);
  if (effectivePrice !== null) {
    output = replaceTag(output, /<meta property="product:price:amount" content="[^"]*"\s*\/?>/i, `<meta property="product:price:amount" content="${escapeAttribute(effectivePrice)}" />`);
    output = replaceTag(output, /<meta property="product:price:currency" content="[^"]*"\s*\/?>/i, '<meta property="product:price:currency" content="INR" />');
  }
  return replaceTag(
    output,
    /<script type="application\/ld\+json" data-product-share>[\s\S]*?<\/script>/i,
    `<script type="application/ld+json" data-product-share>${productJsonLd}</script>`,
  );
}

function injectImageCollectionStructuredData(html, {
  dataAttr,
  name,
  description,
  url,
  images,
}) {
  const scriptSelector = new RegExp(
    `<script type="application\\/ld\\+json" ${dataAttr}>[\\s\\S]*?<\\/script>`,
    "i",
  );
  if (!images.length) return html.replace(scriptSelector, "");

  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ImageGallery",
    name,
    description,
    url,
    image: images.map((image) => ({
      "@type": "ImageObject",
      contentUrl: image.loc,
      name: image.title,
      ...(image.caption ? { caption: image.caption } : {}),
    })),
  }).replace(/</g, "\\u003c");
  const script = `<script type="application/ld+json" ${dataAttr}>${jsonLd}</script>`;
  return replaceTag(html, scriptSelector, script);
}

function injectGalleryStructuredData(html, site, origin) {
  const gallery = site?.content?.gallery || {};
  return injectImageCollectionStructuredData(html, {
    dataAttr: "data-gallery-seo",
    name: String(gallery.title || "Prakash Electronics Gallery").trim(),
    description: String(gallery.description || "Workshop photos, repair work, and shop moments from Prakash Electronics.").trim(),
    url: `${origin}/gallery`,
    images: currentGallerySitemapImages(site, origin),
  });
}

function promotionImages(promotions, origin) {
  return promotions.map(({ imageUrl, alt, description }) => toSitemapImageEntry(imageUrl, alt, description, origin)).filter(Boolean);
}

function injectHomeImageStructuredData(html, site, origin, promotions) {
  const images = dedupeSitemapImages([
    ...currentShopHighlightSitemapImages(site, origin),
    ...currentOfferSitemapImages(site, origin),
    ...promotionImages(promotions.filter((item) => item.kind === "banner"), origin),
    ...currentAboutSitemapImages(site, origin),
  ]);
  return injectImageCollectionStructuredData(html, {
    dataAttr: "data-home-image-seo",
    name: "Prakash Electronics shop highlights, recent updates, and about images",
    description: "Shop highlights, recent products or repairing updates, and About Prakash Electronics images from the electronics repair shop in Chitarpur.",
    url: `${origin}/`,
    images,
  });
}

function injectAboutImageStructuredData(html, site, origin) {
  return injectImageCollectionStructuredData(html, {
    dataAttr: "data-about-image-seo",
    name: "About Prakash Electronics",
    description: "About Prakash Electronics images from the trusted electronics shop and repair shop in Chitarpur.",
    url: `${origin}/about`,
    images: currentAboutSitemapImages(site, origin),
  });
}

function productDetailIdentifier(reqPath = "") {
  const match = String(reqPath || "").match(/^\/(?:product|product-detail)\/([^/?#]+)\/?$/);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

app.use(express.static(clientBuildPath, {
  index: false,
  etag: true,
  maxAge: "7d",
  setHeaders(res, filePath) {
    const fileName = path.basename(filePath).toLowerCase();
    if (fileName === "service-worker.js") {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Service-Worker-Allowed", "/");
      return;
    }
    if (fileName === "manifest.json") {
      res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      return;
    }
    if (filePath.includes(`${path.sep}static${path.sep}`)) {
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return;
    }
    if (/\.(?:html)$/i.test(filePath)) {
      res.setHeader("Cache-Control", "no-cache");
      return;
    }
    if (/\.(?:json)$/i.test(filePath)) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
      return;
    }
    if (/\.(?:avif|webp|jpg|jpeg|png|ico|svg)$/i.test(filePath)) {
      res.setHeader("Cache-Control", "public, max-age=2592000, stale-while-revalidate=604800");
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=604800");
  },
}));
app.get("*", async (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  try {
    if (!clientIndexCache || env.nodeEnv !== "production") {
      clientIndexCache = await fs.readFile(clientIndexPath, "utf8");
    }
    const pathname = req.path.replace(/\/+$/, "") || "/";
    const identifier = productDetailIdentifier(req.path);
    const origin = CANONICAL_ORIGIN;
    const staticRouteMeta = getRouteShareMeta(pathname);
    const needsPromotion = /^\/(?:highlights|updates)\/[a-f0-9]{24}$/.test(pathname);
    const needsContact = pathname === "/contact" || pathname === "/booking";
    const needsServiceMetadata = pathname === "/learn-more";
    const serviceSlug = typeof req.query.service === "string" ? req.query.service.trim() : "";
    const hasServiceQuery = Boolean(serviceSlug || Array.isArray(req.query.service));
    const needsGalleryMetadata = req.path === "/gallery";
    const needsHomeImageMetadata = req.path === "/";
    const needsAboutImageMetadata = req.path === "/about";
    const catalogSource = pathname === "/products" ? "shop-product" : pathname === "/wiring-parts" ? "project-part" : "";
    const needsFullSitePayload = needsServiceMetadata
      || needsGalleryMetadata
      || needsHomeImageMetadata
      || needsAboutImageMetadata
      || needsPromotion
      || needsContact;
    const variant = req.query.v || req.query.variant;
    const [site, productResult, catalogProducts] = await Promise.all([
      (needsFullSitePayload ? getSitePayload({ fresh: needsPromotion }) : getHtmlShellSiteMeta())
        .catch(() => ({ webSettings: {}, serviceCatalogueUnavailable: true })),
      identifier && isConnected()
        ? findProductForMetadata(identifier, origin, {
          variantId: typeof variant === "string" ? variant : "",
          includePublicOffers: false,
        }).then((data) => ({ data })).catch((error) => {
          logger.warn("product.metadata_lookup_failed", { identifier, error: error.message });
          return { unavailable: true };
        })
        : { unavailable: Boolean(identifier) },
      catalogSource ? listAmpProducts(catalogSource, origin).catch(() => []) : [],
    ]);
    let promotionLookupFailed = false;
    const promotions = needsHomeImageMetadata || needsPromotion
      ? await publishedPromotions(site, { origin, path: needsPromotion ? pathname : undefined }).catch((error) => {
        logger.warn("promotions.lookup_failed", { error: error.message });
        promotionLookupFailed = true;
        return [];
      }) : [];
    const promotion = needsPromotion ? promotions[0] : null;
    const productMeta = productResult.data;
    if (productMeta) {
      const canonicalPath = new URL(productMeta.url).pathname;
      if (req.path !== canonicalPath) {
        const search = new URL(req.originalUrl, origin).search;
        return res.redirect(301, `${canonicalPath}${search}`);
      }
    }
    const services = publishedServices(site);
    const service = needsServiceMetadata && serviceSlug ? services.find((item) => item.slug === serviceSlug) : null;
    if (needsServiceMetadata && serviceSlug && !service && !site.serviceCatalogueUnavailable) {
      const redirectPath = serviceRedirectPath(services, serviceSlug);
      if (redirectPath) {
        const params = new URL(req.originalUrl, origin).searchParams;
        params.delete("service");
        const extra = params.toString();
        return res.redirect(301, redirectPath + (extra ? `${redirectPath.includes("?") ? "&" : "?"}${extra}` : ""));
      }
    }
    const serviceRouteMeta = service ? serviceMetadata(service, origin) : null;
    const serviceMissing = needsServiceMetadata && hasServiceQuery && !service;
    const unavailable = productResult.unavailable
      || (needsServiceMetadata && site.serviceCatalogueUnavailable && (env.nodeEnv === "production" || serviceMissing))
      || (needsPromotion && !promotion && (promotionLookupFailed || site.serviceCatalogueUnavailable));
    const missing = !unavailable && (serviceMissing || (!staticRouteMeta && !productMeta && !promotion));
    const responseRouteMeta = unavailable || missing
      ? {
        title: unavailable ? "Temporarily unavailable | Prakash Electronics" : "Page not found | Prakash Electronics",
        description: unavailable ? "The catalogue is temporarily unavailable. Please try again shortly." : "The requested Prakash Electronics page could not be found.",
        ogImage: "/og-image.jpg",
        canonicalPath: needsServiceMetadata && serviceSlug ? servicePath(serviceSlug) : pathname,
        robots: missing ? "noindex, nofollow" : undefined,
        }
      : serviceRouteMeta || (promotion ? promotionMetadata(promotion)
        : catalogSource && !catalogProducts.length ? { ...staticRouteMeta, ampPath: "" } : staticRouteMeta);
    res.set("Cache-Control", unavailable || missing ? "no-store" : "no-cache");
    if (unavailable) res.set("Retry-After", "60");
    const useGlobalOgImage = req.path === "/" && Boolean(site.webSettings?.ogImage?.url);
    let htmlWithSettings = injectWebSettings(clientIndexCache, {
      ...site,
      ...(needsHomeImageMetadata && { heroSlider: promotionSlides(site.heroSlider, promotions) }),
      webSettings: {
        ...(site.webSettings || {}),
        ogImage: site.webSettings?.ogImage?.url
          ? {
              ...site.webSettings.ogImage,
              url: absoluteUrl(site.webSettings.ogImage.url, origin),
            }
          : site.webSettings?.ogImage,
      },
    }, { includeOgImage: req.path === "/" });

    // Web Settings controls only the main-domain OG image. All other routes
    // retain the dedicated image defined by their route or product metadata.
    htmlWithSettings = injectRouteMetadata(htmlWithSettings, responseRouteMeta, origin, {
      preserveOgImage: useGlobalOgImage,
      detailPage: needsServiceMetadata || needsPromotion || Boolean(identifier || catalogSource) || missing || unavailable,
    });
    if (needsGalleryMetadata) htmlWithSettings = injectGalleryStructuredData(htmlWithSettings, site, origin);
    if (needsHomeImageMetadata) htmlWithSettings = injectHomeImageStructuredData(htmlWithSettings, site, origin, promotions);
    if (needsAboutImageMetadata) htmlWithSettings = injectAboutImageStructuredData(htmlWithSettings, site, origin);
    if (unavailable || missing) {
      const catalog = needsServiceMetadata ? { path: "/learn-more", name: "Browse services" }
        : identifier ? { path: "/products", name: "Browse products" }
          : { path: "/", name: "Back to home" };
      htmlWithSettings = renderUnavailable(htmlWithSettings, responseRouteMeta.title.split(" | ")[0], responseRouteMeta.description, catalog);
    } else if (productMeta) {
      htmlWithSettings = renderProductDetails(injectProductMetadata(htmlWithSettings, productMeta), productMeta, origin);
    } else if (service) {
      htmlWithSettings = renderServiceDetails(htmlWithSettings, service, serviceRouteMeta, origin, services);
    } else if (promotion) {
      htmlWithSettings = renderPromotion(htmlWithSettings, promotion, origin);
    } else if (needsHomeImageMetadata || needsServiceMetadata) {
      htmlWithSettings = renderServiceDirectory(htmlWithSettings, services, origin, {
        home: needsHomeImageMetadata,
        promotions,
        featuredProducts: (site.heroSlider || []).filter((slide) => slide.source === "product" && slide.link),
      });
    } else if (catalogSource) {
      htmlWithSettings = renderProductDirectory(htmlWithSettings, catalogProducts, responseRouteMeta, catalogSource);
    } else if (staticRouteMeta && !staticRouteMeta.robots) {
      htmlWithSettings = renderPublicPage(htmlWithSettings, staticRouteMeta, site, origin);
    }
    res.status(unavailable ? 503 : missing ? 404 : 200).type("html").send(htmlWithSettings);
  } catch (error) {
    if (error.code === "ENOENT") return next();
    next(error);
  }
});

app.use(notFound);
app.use(errorHandler);

module.exports = app;
module.exports.heroPreloadTag = heroPreloadTag;
