const ORDERS_PER_PAGE = 5;
const ITEMS_PER_PAGE = 10;
const CHOICE_FIELDS = "orderId createdAt paidAt paymentStatus paymentMethod orderStatus items.productName items.variantSummary items.quantity";
const STATUS_FIELDS = "orderId createdAt paidAt statusUpdatedAt orderStatus paymentStatus paymentMethod total refund.status refund.amount";
const ITEM_FIELDS = "items.productName items.variantSummary items.quantity items.unitPrice items.lineTotal subtotal discountTotal additionalCharges.name additionalCharges.amount deliveryCharge";
const DELIVERY_FIELDS = "customer.name customer.address customer.pincode customer.landmark";

const ORDER_DATE = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

function indianOrderDay(date) {
  const calendarDate = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(+calendarDate) || calendarDate.toISOString().slice(0, 10) !== date) return null;
  const start = new Date(`${date}T00:00:00+05:30`);
  return { $gte: start, $lt: new Date(+start + 86400000) };
}

function orderDate(order) {
  const date = order.paidAt || (order.paymentMethod === "cod" && order.orderStatus !== "awaiting_payment" ? order.createdAt : null);
  return date && Number.isFinite(+new Date(date)) ? ORDER_DATE.format(new Date(date)) : undefined;
}

function customerDetails(customer = {}) {
  return { name: customer.name, address: customer.address, pincode: customer.pincode, landmark: customer.landmark || undefined };
}

function dateFields(order) {
  return { placedAtIndia: orderDate(order),
    createdAtIndia: order.createdAt && Number.isFinite(+new Date(order.createdAt)) ? ORDER_DATE.format(new Date(order.createdAt)) : null,
    paymentCompletedAtIndia: order.paidAt && Number.isFinite(+new Date(order.paidAt)) ? ORDER_DATE.format(new Date(order.paidAt)) : null };
}
async function listCallerOrders(Order, ownership, date, page, dateBasis = "confirmed") {
  const day = indianOrderDay(date);
  if (!day) return { status: "invalid_date", message: "Ask for a valid calendar date." };
  const dateFilter = dateBasis === "created" ? { createdAt: day } : dateBasis === "paid" ? { paidAt: day } : { $or: [{ paidAt: day }, { paidAt: null, createdAt: day }] };
  const [result] = await Order.aggregate([
    { $match: { ...ownership, ...dateFilter } },
    { $project: { ...Object.fromEntries(CHOICE_FIELDS.split(" ").map((field) => [field, 1])),
      placedAt: dateBasis === "created" ? "$createdAt" : { $ifNull: ["$paidAt", "$createdAt"] } } },
    { $facet: {
      orders: [{ $sort: { placedAt: -1, _id: -1 } }, { $skip: (page - 1) * ORDERS_PER_PAGE }, { $limit: ORDERS_PER_PAGE }],
      count: [{ $count: "total" }],
    } },
  ]).option({ maxTimeMS: 5000 });
  const total = result?.count?.[0]?.total || 0;
  return {
    status: total ? "orders_found" : "no_orders_on_date", date, dateBasis, page, total,
    hasMore: page * ORDERS_PER_PAGE < total,
    orders: (result?.orders || []).map((order, index) => ({
      choice: (page - 1) * ORDERS_PER_PAGE + index + 1,
      reference: order.orderId, paymentStatus: order.paymentStatus, orderStatus: order.orderStatus,
      ...dateFields(order),
      products: (order.items || []).slice(0, 3).map(({ productName, variantSummary, quantity }) => ({ productName, variantSummary, quantity })),
      moreProducts: Math.max(0, (order.items?.length || 0) - 3),
    })),
  };
}

async function readCallerOrder(Order, ownership, reference, view, page) {
  const includeItems = view === "items" || view === "all";
  const includeDelivery = view === "delivery" || view === "all";
  const projection = [STATUS_FIELDS, includeItems && ITEM_FIELDS, includeDelivery && DELIVERY_FIELDS].filter(Boolean).join(" ");
  const order = await Order.findOne({ ...ownership, orderId: reference }).select(projection).maxTimeMS(5000).lean();
  if (!order) return { status: "not_found_for_this_caller" };
  const offset = (page - 1) * ITEMS_PER_PAGE;
  return {
    status: order.orderStatus, paymentStatus: order.paymentStatus, paymentMethod: order.paymentMethod,
    reference: order.orderId, ...dateFields(order),
    lastUpdatedAtIndia: order.statusUpdatedAt ? ORDER_DATE.format(new Date(order.statusUpdatedAt)) : undefined,
    totalINR: order.total,
    ...(order.refund?.status && order.refund.status !== "not_required" && { refund: order.refund }),
    ...(includeItems && { items: (order.items || []).slice(offset, offset + ITEMS_PER_PAGE), page,
      hasMore: offset + ITEMS_PER_PAGE < (order.items?.length || 0), subtotalINR: order.subtotal,
      discountINR: order.discountTotal, additionalCharges: order.additionalCharges, deliveryChargeINR: order.deliveryCharge }),
    ...(includeDelivery && { delivery: customerDetails(order.customer) }),
  };
}

async function readLatestCallerDelivery(Order, ownership) {
  const order = await Order.findOne(ownership).select(`${DELIVERY_FIELDS} orderId createdAt paidAt`)
    .sort({ createdAt: -1, _id: -1 }).maxTimeMS(5000).lean();
  return order ? { status: "found", reference: order.orderId, ...dateFields(order),
    delivery: customerDetails(order.customer) } : { status: "not_found_for_this_caller" };
}

module.exports = { listCallerOrders, readCallerOrder, readLatestCallerDelivery };
