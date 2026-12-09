const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const db = require("../config/db");
const siteService = require("../services/siteService");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const Product = require("../models/Product");
const SiteContent = require("../models/SiteContent");

const origin = "https://prakashelectronics.in";
const service = {
  slug: "ac repair",
  title: "AC Repair",
  categoryName: "Repair services",
  detail: { overview: "Diagnose weak cooling and water leaks.", idealFor: ["Split AC & window AC"] },
  imageUrl: "/seed-assets/gallery-1.jpg",
  gallery: [{ url: "/seed-assets/gallery-3.jpg", alt: "Split AC inspection" }],
  previousSlugs: ["previous-ac-service"],
  isActive: true,
};
const product = {
  _id: "507f191e810c19729de860ea",
  slug: "bluetooth-speaker",
  name: "Bluetooth Speaker",
  seoTitle: "10 W Bluetooth Speaker",
  seoDescription: "Portable 10 W speaker with Bluetooth.",
  description: "Portable speaker with a rechargeable battery.",
  price: 849,
  quantity: 4,
  isActive: true,
  hasVariants: true,
  variantGroups: [{ id: "color", name: "Color", options: [{ id: "black", label: "Black" }, { id: "navy", label: "Blue" }] }],
  variantCombinations: [{ id: "standard", optionIds: ["black"], price: 849, stock: 4 }, { id: "blue", optionIds: ["navy"], price: 929, stock: 2 }],
};
const part = {
  _id: "507f191e810c19729de860eb",
  slug: "wall-switch",
  name: "Wall Switch",
  price: 99,
  stock: 2,
  isActive: true,
};

function query(result) {
  return { select() { return this; }, sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, lean: async () => result };
}

function assertCanonical(html, path) {
  const tags = html.match(/<link rel="canonical"[^>]*>/g) || [];
  assert.equal(tags.length, 1);
  assert.ok(tags[0].includes(`href="${origin}${path}"`));
  assert.equal((html.match(/<meta property="og:url"/g) || []).length, 1);
}

function readSchema(html, name) {
  return JSON.parse(new RegExp(`<script type="application/ld\\+json" ${name}>(.*?)</script>`).exec(html)[1]);
}

function invokeAdmin(handler, req) {
  return new Promise((resolve, reject) => handler(req, { json: resolve }, reject));
}

test("published services and products advertise the same canonical URLs that open their real details", async (t) => {
  let services = [service, { ...service, slug: "hidden", isActive: false }];
  let shop = [product];
  let parts = [part];
  const banner = { id: "507f191e810c19729de860ec", source: "banner", title: "Speaker spotlight", imageUrl: "/logo192.png", link: `/product-detail/${product._id}` };
  const external = { ...banner, id: "507f191e810c19729de860ed", title: "Featured link", link: "https://publisher.example/announcement" };
  const update = { _id: "507f191e810c19729de860ee", title: "Workshop update", description: "Now taking cooler repair bookings.", ctaHref: "/booking", updatedAt: "2026-11-22T11:00:00Z" };
  const expired = { ...update, _id: "507f191e810c19729de860ef", title: "Expired update", endsAt: "2000-01-01T00:00:00Z" };
  let banners = [banner, external];
  let offers = [update, expired];
  const galleryTitle = "Workshop photos $& $' $$";
  let galleryItems = [{ imageUrl: "/seed-assets/gallery-7.jpg", title: galleryTitle }];
  const mockModel = (Model, data) => {
    t.mock.method(Model, "find", () => query(data().filter((item) => item.isActive)));
    t.mock.method(Model, "findOne", ({ slug, _id }) => query(data().find((item) => item.isActive && (slug ? item.slug === slug : item._id === _id)) || null));
  };
  mockModel(ShopProduct, () => shop);
  mockModel(ProjectPart, () => parts);
  t.mock.method(Product, "findById", async (slug) => {
    const item = services.find((entry) => entry.slug === slug);
    return item && { ...item, deleteOne: async () => { services = services.filter((entry) => entry !== item); } };
  });
  t.mock.method(SiteContent, "findOne", async ({ key }) => ({ key, value: { items: galleryItems } }));
  t.mock.method(SiteContent, "findOneAndUpdate", async (_filter, changes) => {
    galleryItems = changes.value.items;
    return changes;
  });
  t.mock.method(db, "isConnected", () => true);
  t.mock.method(siteService, "getSitePayload", async () => {
    const seed = siteService.getFallbackSitePayload();
    return { ...seed, products: services, offers, heroSlider: banners, content: { ...seed.content, gallery: { items: galleryItems } } };
  });
  t.mock.method(siteService, "getHtmlShellSiteMeta", async () => ({ webSettings: {} }));
  const app = require("../app");
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  const base = `http://127.0.0.1:${server.address().port}`;

  const path = "/learn-more?service=ac%20repair";
  let sitemap = await fetch(`${base}/sitemap.xml`).then((response) => response.text());
  assert.ok(sitemap.includes(`<loc>${origin}${path}</loc>`));
  assert.ok(sitemap.includes(`<loc>${origin}/product/wall-switch</loc>`));
  assert.doesNotMatch(sitemap, /service=hidden|\/amp\//);
  const bannerPath = `/highlights/${banner.id}`;
  const externalPath = `/highlights/${external.id}`;
  const updatePath = `/updates/${update._id}`;
  const expiredPath = `/updates/${expired._id}`;
  for (const path of [bannerPath, externalPath, updatePath, "/products", "/wiring-parts", "/pulse-ai", "/booking", "/contact", "/learn-more"]) {
    assert.ok(sitemap.includes(`<loc>${origin}${path}</loc>`), path);
  }
  assert.ok(!sitemap.includes(expiredPath));
  assert.doesNotMatch(sitemap, /publisher\.example|wa\.me|\/(?:cart|checkout|orders)<\/loc>/);
  const bannerHtml = await fetch(`${base}${bannerPath}`).then((response) => response.text());
  assertCanonical(bannerHtml, bannerPath);
  assert.match(bannerHtml, /<h1>Speaker spotlight<\/h1>/);
  assert.match(bannerHtml, /href="\/product\/bluetooth-speaker">Open featured link/);
  const externalHtml = await fetch(`${base}${externalPath}`).then((response) => response.text());
  assert.match(externalHtml, /href="https:\/\/publisher\.example\/announcement"/);
  const updateHtml = await fetch(`${base}${updatePath}`).then((response) => response.text());
  assertCanonical(updateHtml, updatePath);
  const whatsappOffer = await fetch(`${base}/updates/%7B%7B1%7D%7D${update._id}?utm_source=whatsapp`, { redirect: "manual" });
  assert.equal(whatsappOffer.status, 301);
  assert.equal(whatsappOffer.headers.get("location"), `${updatePath}?utm_source=whatsapp`);
  assert.match(updateHtml, /<h1>Workshop update<\/h1>/);
  assert.match(updateHtml, /Now taking cooler repair bookings/);
  assert.equal(readSchema(updateHtml, "data-promotion-seo")["@graph"][0]["@type"], "Article");
  const siteJson = await fetch(`${base}/api/public/site`).then((response) => response.json());
  assert.equal(siteJson.data.heroSlider[0].detailPath, bannerPath);
  assert.deepEqual(siteJson.data.offers.map((entry) => entry._id), [update._id]);

  const detail = await fetch(`${base}${path}&utm_source=test`);
  const detailHtml = await detail.text();
  assert.equal(detail.status, 200);
  assertCanonical(detailHtml, path);
  assert.match(detailHtml, /<title>AC Repair in Chitarpur \| Prakash Electronics<\/title>/);
  assert.match(detailHtml, /<h1>AC Repair<\/h1>/);
  assert.match(detailHtml, /href="\/booking\?service=ac%20repair"/);
  assert.match(detailHtml, /Split AC &amp; window AC/);
  const initialServices = /<script type="application\/json" id="initial-repair-services">(.*?)<\/script>/;
  assert.deepEqual(JSON.parse(initialServices.exec(detailHtml)[1]), [service]);
  const schema = readSchema(detailHtml, "data-service-seo")["@graph"][0];
  assert.equal(schema["@type"], "Service");
  assert.equal(schema.url, `${origin}${path}`);
  assert.equal(schema.provider["@id"], `${origin}/#store`);
  assert.match(detailHtml, /data-visible-initial/);
  assert.match(detailHtml, /alt="Split AC inspection"/);
  assert.equal(schema.image[1].contentUrl, `${origin}/seed-assets/gallery-3.jpg`);
  assert.ok(sitemap.includes(`<image:loc>${origin}/seed-assets/gallery-3.jpg</image:loc>`));
  assert.equal(readSchema(detailHtml, "data-service-seo")["@graph"][1].itemListElement[1].item, `${origin}/learn-more`);
  for (const [oldSlug, destination] of [
    ["ac-repairing", path], ["previous-ac-service", path], ["quick-repair-booking", "/booking"],
  ]) {
    const redirected = await fetch(`${base}/learn-more?service=${oldSlug}&utm_source=search`, { redirect: "manual" });
    assert.equal(redirected.status, 301);
    assert.equal(redirected.headers.get("location"), `${destination}${destination.includes("?") ? "&" : "?"}utm_source=search`);
    assert.ok(!sitemap.includes(`?service=${oldSlug}`));
  }

  const home = await fetch(base).then((response) => response.text());
  const storeSchema = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(storeSchema["@type"], "ElectronicsStore");
  assert.ok(storeSchema.sameAs.includes("https://www.instagram.com/prakash_electronics1/"));
  assert.equal(storeSchema["@id"], schema.provider["@id"]);
  assert.match(home, /href="\/learn-more\?service=ac%20repair">AC Repair/);
  assert.doesNotMatch(home, /href="\/learn-more\?service=hidden"/);
  assert.ok(home.includes(`href="${bannerPath}">Speaker spotlight`));
  assert.ok(home.includes(`href="${updatePath}">Workshop update`));
  assert.doesNotMatch(home, initialServices);
  const products = await fetch(`${base}/products`).then((response) => response.text());
  assert.match(products, /href="\/product\/bluetooth-speaker">Bluetooth Speaker/);
  assert.match(products, /<link rel="amphtml" href="https:\/\/prakashelectronics\.in\/amp\/products" \/>/);
  const amp = await fetch(`${base}/amp/products`);
  assert.equal(amp.status, 200);
  assert.match(amp.headers.get("cache-control"), /max-age=120/);
  const ampHtml = await amp.text();
  assert.match(ampHtml, /<html amp lang="en">/);
  assert.match(ampHtml, /<link rel="canonical" href="https:\/\/prakashelectronics\.in\/products">/);
  const wiringHtml = await fetch(`${base}/wiring-parts`).then((response) => response.text());
  assert.match(wiringHtml, /<link rel="amphtml" href="https:\/\/prakashelectronics\.in\/amp\/wiring-parts" \/>/);
  for (const path of ["/pulse-ai", "/booking", "/contact", "/about", "/gallery", "/privacy-policy", "/learn-more"]) {
    const page = await fetch(`${base}${path}`);
    assert.equal(page.status, 200);
    const html = await page.text();
    assertCanonical(html, path);
    assert.match(html, /<h1>/);
    assert.doesNotMatch(html, /<meta name="robots" content="noindex/);
    if (path === "/contact") {
      assert.match(html, /Chat with Prakash Electronics on WhatsApp<\/a>/);
      assert.match(html, /"@type":"ContactPoint".*https:\/\/wa\.me\//);
    }
    if (path === "/gallery") assert.equal(readSchema(html, "data-gallery-seo").image[0].name, galleryTitle);
    if (path === "/learn-more") assert.deepEqual(JSON.parse(initialServices.exec(html)[1]), [service]);
  }

  const primaryHost = { redirect: "manual", headers: { "x-forwarded-host": "prakashelectronics.in", origin } };
  const primary = await fetch(base, primaryHost);
  assert.equal(primary.status, 200);
  assert.equal(primary.headers.get("location"), null);
  assert.equal(primary.headers.get("access-control-allow-origin"), origin);
  assertCanonical(await primary.text(), "/");

  const www = await fetch(base, { method: "HEAD", redirect: "manual", headers: { "x-forwarded-host": "www.prakashelectronics.in" } });
  assert.equal(www.status, 301);
  assert.equal(www.headers.get("location"), `${origin}/`);

  const legacyHost = { redirect: "manual", headers: { "x-forwarded-host": "prakashshop.in" } };
  for (const path of ["/", "/contact", "/amp/products", "/product/bluetooth-speaker", "/learn-more?service=ac%20repair"]) {
    const response = await fetch(`${base}${path}`, legacyHost);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get("location"), `${origin}${path}`);
  }
  for (const path of ["/cart", "/api/health", "/sitemap.xml"]) {
    assert.equal((await fetch(`${base}${path}`, legacyHost)).status, 200, path);
  }
  const proxiedAlias = await new Promise((resolve, reject) => {
    http.get(`${base}/learn-more`, { headers: {
      host: "www.prakashshop.in", "x-forwarded-host": "origin.example",
    } }, (response) => {
      response.resume();
      resolve(response);
    }).on("error", reject);
  });
  assert.equal(proxiedAlias.statusCode, 301);
  assert.equal(proxiedAlias.headers.location, `${origin}/learn-more`);

  parts = [];
  const emptyWiringAmp = await fetch(`${base}/amp/wiring-parts`, { redirect: "manual" });
  assert.equal(emptyWiringAmp.status, 302);
  assert.equal(emptyWiringAmp.headers.get("location"), "/wiring-parts");
  const emptyWiring = await fetch(`${base}/wiring-parts`).then((response) => response.text());
  assert.doesNotMatch(emptyWiring, /rel="amphtml"/);
  parts = [part];

  const productHtml = await fetch(`${base}/product/bluetooth-speaker`).then((response) => response.text());
  assertCanonical(productHtml, "/product/bluetooth-speaker");
  assert.doesNotMatch(productHtml, /rel="amphtml"/);
  assert.match(productHtml, /<h1>Bluetooth Speaker<\/h1>/);
  const productSchema = readSchema(productHtml, "data-product-share")["@graph"][0];
  assert.equal(productSchema.offers.price, "849");
  assert.equal(productSchema.offers.url, `${origin}/product/bluetooth-speaker`);
  const variantHtml = await fetch(`${base}/product/bluetooth-speaker?v=blue`).then((response) => response.text());
  assertCanonical(variantHtml, "/product/bluetooth-speaker");
  assert.equal(readSchema(variantHtml, "data-product-share")["@graph"][0].offers.price, "929");
  const partHtml = await fetch(`${base}/product/wall-switch`).then((response) => response.text());
  assert.match(partHtml, /href="\/wiring-parts">Back to Wiring Accessories/);

  const alias = await fetch(`${base}/product-detail/${product._id}?v=blue`, { redirect: "manual" });
  assert.equal(alias.status, 301);
  assert.equal(alias.headers.get("location"), "/product/bluetooth-speaker?v=blue");
  for (const templatePath of [
    `/product/%7B%7B1%7D%7D${product._id}`,
    `/product-detail/%7b%7b1%7d%7d/${product._id}`,
  ]) {
    const legacyTemplate = await fetch(base + templatePath + "?v=blue", { redirect: "manual" });
    assert.equal(legacyTemplate.status, 301);
    assert.equal(legacyTemplate.headers.get("location"), `/product/${product._id}?v=blue`);
    const finalPage = await fetch(base + templatePath + "?v=blue");
    assert.equal(finalPage.status, 200);
    assertCanonical(await finalPage.text(), "/product/bluetooth-speaker");
  }
  const legacy = await fetch(`${base}/projects-parts/product-detail?slug=wall-switch`, { redirect: "manual" });
  assert.equal(legacy.status, 301);
  assert.equal(legacy.headers.get("location"), "/product/wall-switch");

  for (const removedPath of ["/learn-more?service=hidden", "/learn-more?service=home-appliances", "/learn-more?service=speaker-home-theater", "/product/hidden", "/products/dead", expiredPath]) {
    const removed = await fetch(`${base}${removedPath}`, { redirect: "manual" });
    assert.equal(removed.status, 404);
    assert.match(await removed.text(), /<meta name="robots" content="noindex, nofollow"/);
  }

  services = [...services, { ...service, slug: "new-service", title: "New Service" }];
  shop = [...shop, { ...product, _id: "507f191e810c19729de860fc", slug: "new-product", name: "New Product" }];
  sitemap = await fetch(`${base}/sitemap.xml`).then((response) => response.text());
  for (const [path, name] of [["/learn-more?service=new-service", "New Service"], ["/product/new-product", "New Product"]]) {
    assert.ok(sitemap.includes(`<loc>${origin}${path}</loc>`));
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(`<h1>${name}</h1>`));
  }

  banners = [{ ...banner, link: "" }];
  offers = [];
  sitemap = await fetch(`${base}/sitemap.xml`).then((response) => response.text());
  assert.ok(sitemap.includes(`<loc>${origin}/product/bluetooth-speaker</loc>`));
  for (const path of [bannerPath, externalPath, updatePath]) {
    assert.ok(!sitemap.includes(path));
    const removed = await fetch(`${base}${path}`);
    assert.equal(removed.status, 404);
    assert.match(await removed.text(), /<meta name="robots" content="noindex, nofollow"/);
  }

  banners = [banner];
  shop = shop.filter((item) => item.slug !== product.slug);
  sitemap = await fetch(`${base}/sitemap.xml`).then((response) => response.text());
  for (const path of [bannerPath, "/product/bluetooth-speaker"]) {
    assert.ok(!sitemap.includes(path));
    assert.equal((await fetch(`${base}${path}`)).status, 404);
  }
  const refreshedHome = await fetch(base).then((response) => response.text());
  for (const path of [bannerPath, externalPath, updatePath]) assert.ok(!refreshedHome.includes(path));

  const { deleteProduct, upsertContent } = require("../controllers/adminController");
  assert.ok(sitemap.includes("/seed-assets/gallery-7.jpg"));
  assert.equal((await invokeAdmin(deleteProduct, { params: { id: service.slug } })).success, true);
  assert.equal((await invokeAdmin(upsertContent, {
    params: { key: "gallery" }, body: { value: { items: [] } }, admin: { permissions: ["gallery"] },
  })).success, true);
  assert.ok(!services.some((item) => item.slug === service.slug));
  assert.equal(galleryItems.length, 0);
  const afterDeletion = await fetch(`${base}/sitemap.xml`);
  assert.equal(afterDeletion.headers.get("cache-control"), "no-cache");
  const xml = await afterDeletion.text();
  assert.ok(!xml.includes(path));
  assert.ok(!xml.includes("/seed-assets/gallery-7.jpg"));
  const removedService = await fetch(`${base}${path}`);
  assert.equal(removedService.status, 404);
  assert.match(await removedService.text(), /<meta name="robots" content="noindex, nofollow"/);

  services = [];
  const emptyServicesSitemap = await fetch(`${base}/sitemap.xml`).then((response) => response.text());
  assert.ok(emptyServicesSitemap.includes(`${origin}/learn-more</loc>`));
  const emptyDirectory = await fetch(`${base}/learn-more`).then((response) => response.text());
  assert.doesNotMatch(emptyDirectory, /<meta name="robots" content="noindex/);
  assert.match(emptyDirectory, /href="\/booking">Book a repair/);
});
