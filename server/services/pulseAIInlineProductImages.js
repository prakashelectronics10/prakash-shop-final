const { productDetailPath } = require("./productMetadataService");

// Presentation metadata only: expose actual catalog images for named products
// even if recommendation ranking or the four link-chip limit omits them.
function titleWords(value) {
  return String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

function inlineProductImages(reply, catalogProducts = []) {
  const text = String(reply || "");
  const titles = new Set();
  const linkedPaths = new Set(text.match(/\/product\/[^\s)\]<>,"'?#]+/g) || []);

  for (const line of text.split(/\r?\n/)) {
    const heading = line.trim().replace(/^(?:#{1,3}|[-*•]|\d+[.)])\s+/, "");
    const emphasized = heading.match(/^(?:\*\*|__)(.+?)(?:\*\*|__)/);
    const rawTitle = (emphasized?.[1] || heading)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|[\uFE0F\u200D]/gu, "")
      .trim();
    if (!rawTitle) continue;
    for (const title of [
      rawTitle,
      rawTitle.replace(/\s*\([^()]*\)\s*[.!:]*$/, ""),
      rawTitle.split(/(?:₹|Rs\.?\s*\d|INR\s*\d)/i)[0],
    ]) {
      const normalized = titleWords(title);
      if (normalized) titles.add(normalized);
    }
  }

  const seen = new Set();
  const titleList = [...titles];
  return catalogProducts.flatMap((product) => {
    const name = titleWords(product.name);
    const path = productDetailPath(product);
    if (!name || !path || seen.has(path)) return [];
    const matched = linkedPaths.has(path) || titleList.some((title) => (
      title === name
      || title.startsWith(`${name} `)
      || (title.split(" ").length >= 3 && name.startsWith(`${title} `))
    ));
    if (!matched) return [];
    seen.add(path);
    return [{
      productId: String(product._id),
      slug: product.slug,
      name: product.name,
      imageUrl: product.imageUrl || product.images?.find((image) => image?.url)?.url || "",
    }];
  });
}

module.exports = { inlineProductImages };
