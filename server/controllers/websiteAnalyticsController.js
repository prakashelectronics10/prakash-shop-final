const asyncHandler = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");
const CustomerAppAccount = require("../models/CustomerAppAccount");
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

const APP_ACCOUNTS_PAGE_SIZE = 25;
const getAppAccounts = asyncHandler(async (req, res) => {
  const { cursor } = req.query;
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor))) {
    throw new AppError("Invalid app account page.", 400);
  }
  const [total, accounts] = await Promise.all([
    CustomerAppAccount.countDocuments({}),
    CustomerAppAccount.find(cursor ? { _id: { $lt: cursor } } : {})
      .select("name whatsappNumber createdAt")
      .sort({ _id: -1 })
      .limit(APP_ACCOUNTS_PAGE_SIZE + 1)
      .lean(),
  ]);
  const items = accounts.slice(0, APP_ACCOUNTS_PAGE_SIZE).map((account) => ({
    id: String(account._id),
    name: account.name,
    whatsappNumber: account.whatsappNumber,
    createdAt: account.createdAt,
  }));
  res.set("Cache-Control", "no-store").json({
    success: true,
    data: { total, items, nextCursor: accounts.length > APP_ACCOUNTS_PAGE_SIZE ? items.at(-1).id : "" },
  });
});

module.exports = { trackPageView, getWebsiteAnalytics, getWhatsAppSpend, getAppAccounts };
