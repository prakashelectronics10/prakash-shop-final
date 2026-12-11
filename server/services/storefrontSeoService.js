const { formatINR } = require("../utils/productPricing");
const { cloudinaryOgImage } = require("./productMetadataService");
const { normalizePublicContact } = require("../utils/contactDefaults");
const LEGACY_SERVICE_SLUGS = new Map([
  ["ac-repairing", "ac repair"],
  ["lcd-led-tv-repair", "lcd-led-tv-repair-service-chitarpur"],
  ["ceiling-fan-repair", "fan-repair-service-chitarpur"],
  ["cooler-repair", "cooler repair"],
]);

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function servicePath(slug) {
  return `/learn-more?service=${encodeURIComponent(slug)}`;
}

function publishedServices(site) {
  return (site?.products || []).filter((item) => item?.slug && item.title && item.isActive !== false);
}

function serviceRedirectPath(services, slug) {
  const matching = services.filter((service) => service.previousSlugs?.includes(slug));
  if (matching.length > 1) return "";
  const replacement = matching[0] || services.find((service) => service.slug === LEGACY_SERVICE_SLUGS.get(slug));
  return replacement ? servicePath(replacement.slug) : slug === "quick-repair-booking" ? "/booking" : "";
}

function imageUrl(value, origin) {
  if (!value) return "";
  try {
    const url = new URL(value, origin);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return "";
    url.protocol = "https:";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function serviceImages(service, origin) {
  const images = [
    { url: service.imageUrl, alt: service.title },
    ...(service.gallery || []),
  ];
  const seen = new Set();
  return images.flatMap((image) => {
    const url = imageUrl(image?.url, origin);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ url, alt: String(image.alt || service.title).trim() || service.title }];
  });
}

function serviceMetadata(service, origin) {
  const name = service.title.trim();
  const detail = service.detail || {};
  const overview = [detail.overview, service.shortDescription, service.description]
    .map((value) => String(value || "").trim()).find(Boolean)
    || `Explore ${name} and book service with Prakash Electronics in Chitarpur.`;
  const description = (service.seoDescription?.trim() || overview).replace(/\s+/g, " ");
  const images = serviceImages(service, origin);
  const image = images[0];
  return {
    name,
    title: service.seoTitle?.trim() || `${name}${/\bchitarpur\b/i.test(name) ? "" : " in Chitarpur"} | Prakash Electronics`,
    description: description.length > 160 ? `${description.slice(0, 159).replace(/\s+\S*$/, "").trim() || description.slice(0, 159)}…` : description,
    overview,
    ogImage: image ? cloudinaryOgImage(image.url) : "/og-image.jpg",
    ogImageAlt: image?.alt || name,
    images,
    canonicalPath: servicePath(service.slug),
  };
}

function withInitialContent(html, body, visible = false) {
  const visibility = visible ? " data-visible-initial" : "";
  return html.replace('<div id="root"></div>', () => `<div id="root"><main class="storefront-initial-content" data-storefront-initial${visibility}>${body}</main></div>`);
}

function withStructuredData(html, attribute, data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return html.replace("</head>", () => `<script type="application/ld+json" ${attribute}>${json}</script></head>`);
}

function withInitialServices(html, services) {
  const data = JSON.stringify(services).replace(/</g, "\\u003c");
  return html.replace("</head>", () => `<script type="application/json" id="initial-repair-services">${data}</script></head>`);
}

function breadcrumbData(origin, name, url, catalog) {
  const links = [{ name: "Home", url: `${origin}/` }];
  if (catalog) links.push({ name: catalog.name, url: `${origin}${catalog.path}` });
  links.push({ name, url });
  return {
    "@type": "BreadcrumbList",
    itemListElement: links.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, item: item.url })),
  };
}

function imageBlock(url, alt) {
  return url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" decoding="async">` : "";
}

function detailList(title, items) {
  if (!items?.length) return "";
  return `<section><h2>${title}</h2><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></section>`;
}

function renderServiceDetails(html, service, meta, origin, services) {
  const { canonicalPath, name, overview, images } = meta;
  const url = `${origin}${canonicalPath}`;
  const type = service.category?.name || service.categoryName;
  const withSchema = withStructuredData(html, "data-service-seo", {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        name,
        url,
        description: overview,
        ...(images.length ? { image: images.map(({ url, alt }) => ({
          "@type": "ImageObject", contentUrl: url, name: alt,
        })) } : {}),
        ...(type ? { serviceType: type } : {}),
        areaServed: { "@type": "Place", name: "Chitarpur, Jharkhand" },
        provider: { "@id": `${origin}/#store` },
      },
      breadcrumbData(origin, name, url, { name: "Repair services", path: "/learn-more" }),
    ],
  });
  const detail = service.detail || {};
  const related = services.filter((item) => item.slug !== service.slug);
  const initial = [service, ...related.map(({ slug, title, shortDescription }) => ({ slug, title, shortDescription }))];
  return withInitialContent(withInitialServices(withSchema, initial), `
    <a href="/learn-more">Back to services</a>
    <h1>${escapeHtml(name)}</h1>
    <p>${escapeHtml(overview)}</p>
    ${images.map(({ url: src, alt }) => imageBlock(src, alt)).join("")}
    <p><a href="/booking?service=${encodeURIComponent(service.slug)}">Book this service</a></p>
    ${detailList("Best For", detail.idealFor)}
    ${detailList("Repair Process", detail.steps)}
    ${detailList("What You Get", detail.features)}
    ${serviceLinks(related, "More repair services")}
  `, true);
}

function serviceLinks(services, heading) {
  if (!services.length) return "";
  return `<section>${heading ? `<h2>${heading}</h2>` : ""}
    <ul>${services.map(({ title, slug, shortDescription, description }) => `<li><a href="${servicePath(slug)}">${escapeHtml(title)}</a>${
      shortDescription || description ? `<p>${escapeHtml(shortDescription || description)}</p>` : ""
    }</li>`).join("")}</ul></section>`;
}

function productCatalog(product) {
  return product.sourceType === "project-part"
    ? { name: "Wiring Accessories", path: "/wiring-parts" }
    : { name: "Products", path: "/products" };
}

function renderProductDetails(html, product, origin) {
  const catalog = productCatalog(product);
  const description = product.fullDescription || product.description;
  const price = product.price === null ? "" : `<p><strong>${escapeHtml(formatINR(product.price))}</strong></p>`;
  return withInitialContent(html, `
    <a href="${catalog.path}">Back to ${catalog.name}</a>
    <h1>${escapeHtml(product.name)}</h1>
    <p>${escapeHtml(product.category)} · ${escapeHtml(product.availabilityLabel)}</p>
    ${imageBlock(imageUrl(product.images?.[0] || product.image, origin), product.name)}
    ${price}
    <p>${escapeHtml(description)}</p>
    ${detailList("Specifications", product.specifications?.map(({ label, value }) => `${label} — ${value}`))}
  `);
}

function renderServiceDirectory(html, services, origin, { home = false, promotions = [], featuredProducts = [] } = {}) {
  const itemList = {
    "@type": "ItemList",
    name: "Repair services at Prakash Electronics",
    itemListElement: services.map(({ title, slug }, index) => ({
      "@type": "ListItem", position: index + 1, name: title, url: `${origin}${servicePath(slug)}`,
    })),
  };
  const withSchema = withStructuredData(html, "data-services-directory", {
    "@context": "https://schema.org",
    ...(home ? itemList : { "@graph": [
      { "@type": "CollectionPage", name: "Electronics repair services in Chitarpur", url: `${origin}/learn-more`, mainEntity: itemList },
      breadcrumbData(origin, "Repair services", `${origin}/learn-more`),
    ] }),
  });
  return withInitialContent(home ? withSchema : withInitialServices(withSchema, services), `
    <h1>${home ? "Prakash Electronics and Electricals" : "Browse repair services"}</h1>
    ${home ? '<p>Repair services, wiring accessories and electronics products in Chitarpur.</p><p><a href="/learn-more">Browse all repair services</a></p>' : '<p>See which appliances Prakash Electronics repairs in Chitarpur, what the diagnosis covers, and how to book a repair.</p><p><a href="/booking">Book a repair</a> · <a href="/contact">Contact the repair shop</a></p>'}
    ${home ? `<div id="services">${serviceLinks(services, "Our Services")}</div>` : serviceLinks(services)}
    <p><a href="/products">Shop products</a> · <a href="/wiring-parts">Wiring accessories</a></p>
    ${home ? renderPromotionLinks(promotions, featuredProducts) : ""}
  `, !home);
}

function renderPromotionLinks(promotions, featuredProducts) {
  const details = promotions.map(({ title, path }) => `<li><a href="${escapeHtml(path)}">${escapeHtml(title)}</a></li>`).join("");
  const products = featuredProducts.map(({ title, link }) => `<li><a href="${escapeHtml(link)}">${escapeHtml(title)}</a></li>`).join("");
  return `${details ? `<section><h2>Featured banners and recent updates</h2><ul>${details}</ul></section>` : ""}
    ${products ? `<section><h2>Featured products</h2><ul>${products}</ul></section>` : ""}`;
}

function promotionMetadata(promotion) {
  const image = promotion.imageUrl;
  const description = promotion.description.replace(/\s+/g, " ").trim();
  return {
    title: `${promotion.title} | Prakash Electronics`,
    description: description.length > 160 ? `${description.slice(0, 159).trimEnd()}…` : description,
    canonicalPath: promotion.path,
    ogImage: image ? cloudinaryOgImage(image) : "/og-image.jpg",
    ogImageAlt: promotion.alt,
    ogType: promotion.kind === "update" ? "article" : "website",
  };
}

function renderPromotion(html, promotion, origin) {
  const url = `${origin}${promotion.path}`;
  const schema = {
    "@type": promotion.kind === "update" ? "Article" : "WebPage",
    name: promotion.title,
    headline: promotion.title,
    url,
    description: promotion.description,
    ...(promotion.imageUrl && { image: promotion.imageUrl }),
    ...(promotion.createdAt && { datePublished: promotion.createdAt }),
    ...(promotion.updatedAt && { dateModified: promotion.updatedAt }),
    publisher: { "@id": `${origin}/#store` },
  };
  const back = promotion.kind === "update" ? "/#offers" : "/#home";
  return withInitialContent(withStructuredData(html, "data-promotion-seo", {
    "@context": "https://schema.org",
    "@graph": [schema, breadcrumbData(origin, promotion.title, url)],
  }), `
    <a href="${back}">Back to homepage</a>
    <h1>${escapeHtml(promotion.title)}</h1>
    ${imageBlock(promotion.imageUrl, promotion.alt)}
    <p>${escapeHtml(promotion.description)}</p>
    ${promotion.code ? `<p>Offer code <strong>${escapeHtml(promotion.code)}</strong></p>` : ""}
    ${promotion.destination ? `<p><a href="${escapeHtml(promotion.destination)}">${escapeHtml(promotion.action)}</a></p>` : ""}
  `);
}

function renderPublicPage(html, meta, site, origin) {
  const path = meta.canonicalPath;
  const url = `${origin}${path}`;
  const name = meta.title.split(" | ")[0];
  const isContact = path === "/contact";
  const isBooking = path === "/booking";
  const contact = isContact || isBooking ? normalizePublicContact(site.contact) : null;
  const digits = String(contact?.whatsappNumber || "").replace(/\D/g, "");
  const whatsapp = digits ? `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}` : "";
  const text = isBooking ? "REPAIR" : contact?.whatsappMessage;
  const contactLink = whatsapp && `<p><a href="${escapeHtml(`${whatsapp}?text=${encodeURIComponent(text || "")}`)}">${isBooking ? "Book a repair on WhatsApp" : "Chat with Prakash Electronics on WhatsApp"}</a></p>`;
  const links = path === "/pulse-ai"
    ? '<p><a href="/products">Browse shop products</a> · <a href="/wiring-parts">Browse wiring accessories</a> · <a href="/booking">Book a repair</a></p>'
    : '<p><a href="/">Prakash Electronics homepage</a></p>';
  const schema = {
    "@type": isContact ? "ContactPage" : "WebPage",
    name,
    url,
    description: meta.description,
    about: { "@id": `${origin}/#store` },
    ...(isContact && whatsapp && { mainEntity: { "@type": "ContactPoint", contactType: "Customer support via WhatsApp", url: whatsapp } }),
  };
  return withInitialContent(withStructuredData(html, "data-public-page-seo", {
    "@context": "https://schema.org",
    "@graph": [schema, breadcrumbData(origin, name, url)],
  }), `
    <h1>${escapeHtml(name)}</h1>
    <p>${escapeHtml(meta.description)}</p>
    ${isContact && contact.address ? `<p>${escapeHtml(contact.address)}</p>` : ""}
    ${contactLink}
    ${links}
  `);
}

function renderUnavailable(html, title, description, catalog) {
  return withInitialContent(html, `
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
    <a href="${catalog.path}">${escapeHtml(catalog.name)}</a>
  `);
}

function renderProductDirectory(html, products, meta, sourceType) {
  const title = sourceType === "project-part" ? "Wiring Accessories" : "Shop Products";
  return withInitialContent(html, `
    <h1>${title}</h1>
    <p>${escapeHtml(meta.description)}</p>
    <ul>${products.map((product) => `<li><a href="/product/${encodeURIComponent(product.identifier)}">${escapeHtml(product.name)}</a></li>`).join("")}</ul>
  `);
}

module.exports = {
  breadcrumbData,
  promotionMetadata,
  productCatalog,
  publishedServices,
  renderProductDetails,
  renderProductDirectory,
  renderPromotion,
  renderPublicPage,
  renderServiceDetails,
  renderServiceDirectory,
  renderUnavailable,
  serviceMetadata,
  serviceImages,
  servicePath,
  serviceRedirectPath,
};
