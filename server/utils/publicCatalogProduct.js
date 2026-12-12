const PRODUCT_FIELDS = [
  "_id", "name", "slug", "shortDescription", "description", "category", "subCategory",
  "originalCategory", "originalSubCategory", "mrp", "discountPercent", "price", "quantity",
  "stock", "stockQuantity", "availability", "imageUrl", "tags", "sku", "brand", "gtin", "mpn",
  "manufacturer", "modelNumber", "condition", "productType", "googleProductCategory",
  "warranty", "seoTitle", "seoDescription", "hasVariants", "defaultVariantCombinationId",
  "isActive", "isFeatured", "isTopProduct", "showInHeroSlider", "displayOrder", "viewCount",
  "sourceType", "sourceCollection", "sourceId", "createdAt", "updatedAt",
];

function pickFields(value, fields) {
  return Object.fromEntries(fields
    .filter((field) => value?.[field] !== undefined)
    .map((field) => [field, value[field]]));
}

function publicCatalogProduct(product) {
  const result = pickFields(product, PRODUCT_FIELDS);
  const collections = {
    images: ["url", "alt"],
    specifications: ["label", "value"],
    variantCombinations: ["id", "optionIds", "sku", "price", "priceAdjustment", "stock", "isAvailable", "imageUrl", "sortOrder"],
  };

  for (const [key, fields] of Object.entries(collections)) {
    if (Array.isArray(product[key])) result[key] = product[key].map((item) => pickFields(item, fields));
  }
  if (Array.isArray(product.variantGroups)) {
    result.variantGroups = product.variantGroups.map((group) => ({
      ...pickFields(group, ["id", "name", "type", "sortOrder"]),
      options: (group.options || []).map((option) => pickFields(option,
        ["id", "label", "imageUrl", "colour", "priceAdjustment", "sortOrder", "isDefault"])),
    }));
  }
  if (product.weight) result.weight = pickFields(product.weight, ["value", "unit"]);
  if (product.dimensions) result.dimensions = pickFields(product.dimensions, ["length", "width", "height", "unit"]);
  if (product.shipping) {
    result.shipping = pickFields(product.shipping, ["serviceArea", "dispatchTime", "deliveryEstimate", "chargeNote"]);
  }
  if (product.ratingSummary) result.ratingSummary = pickFields(product.ratingSummary, ["average", "total"]);
  return result;
}

module.exports = publicCatalogProduct;
