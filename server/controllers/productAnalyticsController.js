const catchAsync = require("../utils/asyncHandler");
const { productAnalyticsReport } = require("../services/productAnalyticsService");

exports.createProductAnalyticsHandler = (sourceType) => catchAsync(async (req, res) => {
  const data = await productAnalyticsReport(sourceType, req.params.id, req.query.period || "month");
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data });
});
