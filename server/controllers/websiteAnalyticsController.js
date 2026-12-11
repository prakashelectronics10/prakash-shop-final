const asyncHandler = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");
const { PERIODS, SECTIONS, analyticsVisitorHash, recordActivity, websiteReport } = require("../services/websiteAnalyticsService");
const { spendReport } = require("../services/whatsappSpendAnalytics");

function requestedPeriod(req) {
  const period = req.query.period || "month";
  if (!PERIODS.includes(period)) throw new AppError("Unsupported analytics period", 400);
  return period;
}

const trackPageView = asyncHandler(async (req, res) => {
  const { visitorId, eventId, section } = req.body || {};
  if (!SECTIONS.includes(section) || !/^[a-f0-9]{32}$/i.test(typeof eventId === "string" ? eventId : "")) {
    throw new AppError("Invalid analytics event", 400);
  }
  if (analyticsVisitorHash(visitorId, req)) await recordActivity({ visitorId, eventId, section, type: "view", req });
  res.set("Cache-Control", "no-store");
  res.status(204).end();
});
const getWebsiteAnalytics = asyncHandler(async (req, res) => {
  const data = await websiteReport(requestedPeriod(req));
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data });
});
const getWhatsAppSpend = asyncHandler(async (req, res) => {
  const data = await spendReport(requestedPeriod(req));
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data });
});
module.exports = { trackPageView, getWebsiteAnalytics, getWhatsAppSpend };
