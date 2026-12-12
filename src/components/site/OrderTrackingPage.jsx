import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Clock3, Download, MapPin, PackageCheck, Phone, Search, Truck, UserRound, WalletCards } from "lucide-react";
import { apiRequest, apiUrl } from "../../api/client";
import { invoiceThemePresets } from "../../admin/invoiceUtils";
import { formatINR } from "../../utils/productPricing";
import { prefersReducedMotion } from "../../hooks/usePageScroll";
import trackOrderHero from "../../assets/track-order-hero.webp";
import trackOrderHero480 from "../../assets/track-order-hero-480.webp";
import trackOrderHero800 from "../../assets/track-order-hero-800.webp";
import { OrderReviewLauncher } from "./OrderReviewLauncher";
import { Navbar } from "./Navbar";
import { Footer } from "./Footer";
import { OptimizedImage } from "./OptimizedImage";
import { OrderHistory } from "./OrderHistory";
import "./OrderExperience.css";

const STEPS = [
  { key: "confirmed", title: "Order confirmed", detail: "Payment received and order accepted", icon: Check },
  { key: "shipped", title: "Shipped", detail: "Your products are on their way", icon: PackageCheck },
  { key: "out_for_delivery", title: "Out for delivery", detail: "Your order is with the delivery partner", icon: Truck },
  { key: "delivered", title: "Delivered", detail: "Order delivered successfully", icon: Check },
];

const INVOICE_THEMES = invoiceThemePresets.map((preset) => ({
  value: preset.name.toLowerCase().replace("neon ", ""),
  label: preset.name === "Neon Blue" ? "Neon Blue (Default)" : preset.name,
  swatchStyle: { "--invoice-theme-swatch": `linear-gradient(135deg, ${preset.primaryColor}, ${preset.accentColor})` },
}));

function formatDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return phone || "—";
}

function CustomerDetails({ customer }) {
  if (!customer) return null;
  const rows = [
    { icon: UserRound, label: "Customer", value: customer.name },
    { icon: Phone, label: "Phone", value: formatPhone(customer.phone) },
    {
      icon: MapPin,
      label: "Delivery address",
      value: [customer.address, customer.pincode ? `PIN ${customer.pincode}` : "", customer.landmark]
        .filter(Boolean)
        .join(" · "),
    },
  ].filter((row) => row.value);

  if (!rows.length && !customer.message) return null;

  return (
    <section className="tracking-customer-card" aria-label="Customer details">
      <div className="tracking-customer-head">
        <span><UserRound size={18} /></span>
        <div>
          <h3>Customer details</h3>
          <p>Delivery information for this Order ID</p>
        </div>
      </div>
      <dl className="tracking-customer-grid">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <div className="tracking-customer-row" key={row.label}>
              <dt><Icon size={15} aria-hidden="true" /> {row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          );
        })}
        {customer.message ? (
          <div className="tracking-customer-row tracking-customer-note">
            <dt>Delivery note</dt>
            <dd>{customer.message}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

function InvoiceThemeSelector({ id, value, onChange }) {
  const selected = INVOICE_THEMES.find((theme) => theme.value === value) || INVOICE_THEMES[0];

  return (
    <>
      <label htmlFor={id}>Invoice theme</label>
      <div className="tracking-invoice-picker" style={selected.swatchStyle}>
        <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
          {INVOICE_THEMES.map((theme) => (
            <option key={theme.value} value={theme.value} style={theme.swatchStyle}>{theme.label}</option>
          ))}
        </select>
        <span className="tracking-invoice-swatch" aria-hidden="true" />
        <ChevronDown className="tracking-invoice-chevron" size={17} aria-hidden="true" />
      </div>
    </>
  );
}

function OrderResult({ order, invoiceTheme, onInvoiceThemeChange, inSheet = false, resultRef }) {
  const headingId = useId();
  const activeIndex = order.orderStatus === "cancelled" ? -1 : STEPS.findIndex((step) => step.key === order.orderStatus);
  const unpaid = ["failed", "pending"].includes(order.paymentStatus);
  const paymentVerified = order.paymentStatus === "paid" && order.paymentMethod !== "cod";
  const chargeRows = Array.isArray(order.additionalCharges) && order.additionalCharges.length
    ? order.additionalCharges
    : [{ name: "Delivery charge", slug: "delivery-charge", amount: order.deliveryCharge || 0 }];
  const customer = order.customer || { name: order.customerName };
  const showDetails = inSheet && Array.isArray(order.items);

  return (
    <section className="tracking-result" ref={resultRef} tabIndex={resultRef ? -1 : undefined} aria-labelledby={inSheet ? undefined : headingId}>
      <header className="tracking-order-head">
        <div>
          {!inSheet && <><p className="order-kicker">Order details</p><h2 id={headingId}>{order.orderId}</h2></>}
          <span>Placed {formatDate(order.placedAt)}</span>
        </div>
        <strong className={`tracking-status-pill ${order.orderStatus}`}>{order.orderStatus.replaceAll("_", " ")}</strong>
      </header>

      {showDetails && <CustomerDetails customer={customer} />}

      {showDetails && <div className="tracking-products">
        <div className="tracking-products-heading"><h3>Items in your order</h3><OrderReviewLauncher key={order.orderId} order={order} /></div>
        {order.items.map((item) => (
          <a
            href={`/product/${encodeURIComponent(item.productSlug || item.productId)}${item.variantCombinationId ? `?v=${encodeURIComponent(item.variantCombinationId)}` : ""}`}
            key={`${item.productId}-${item.variantCombinationId || "base"}-${item.productName}`}
          >
            <div className="tracking-product-thumbnail product-order-thumbnail">
              {item.productImageUrl ? (
                <OptimizedImage
                  src={item.productImageUrl}
                  alt={item.productName}
                  width={160}
                  maxWidth={240}
                  sizes="(max-width: 720px) 64px, 78px"
                  autoSizes
                />
              ) : (
                <PackageCheck size={30} aria-hidden="true" />
              )}
            </div>
            <span>
              <strong>{item.productName}</strong>
              <small>{item.productCategory}{item.variantSummary ? ` · ${item.variantSummary}` : ""}</small>
              <em>{formatINR(item.unitPrice)} × {item.quantity}</em>
            </span>
            <b>{formatINR(item.lineTotal)}</b>
          </a>
        ))}
      </div>}

      <div className="tracking-bottom-grid">
        <section className="order-progress-card">
          <h3>Order progress</h3>
          {!showDetails && paymentVerified && <span className="tracking-payment-chip"><Check size={14} aria-hidden="true" /> Payment verified</span>}
          {order.orderStatus === "cancelled" ? (
            <div className="cancelled-order-note">
              <strong>This order has been cancelled.</strong>
              <span>{order.refund?.status === "processed" ? "Your refund has been processed." : order.refund?.status === "failed" ? "The refund needs administrator attention. Please contact the shop with your Order ID." : "Your refund has been initiated and normally appears in 5–7 working days."}</span>
            </div>
          ) : unpaid ? (
            <p>Fulfilment will begin after payment is confirmed.</p>
          ) : (
            <ol className="order-timeline">
              {STEPS.map((step, index) => {
                const Icon = step.icon;
                const complete = index <= activeIndex;
                const current = index === activeIndex;
                return (
                  <li className={`${complete ? "complete" : ""} ${current ? "current" : ""}`} key={step.key}>
                    <span>{complete ? <Check size={16} /> : <Icon size={16} />}</span>
                    <div><small>{complete ? formatDate(index === activeIndex ? order.statusUpdatedAt : order.placedAt) : "Pending"}</small><strong>{step.title}</strong><p>{step.key === "confirmed" && order.paymentMethod === "cod" ? "Cash on delivery order accepted" : step.detail}</p></div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        {showDetails ? <aside className="tracking-summary-card">
          <h3><WalletCards size={20} /> Order summary</h3>
          <p><span>Items</span><strong>{order.itemCount}</strong></p>
          <p><span>Subtotal</span><strong>{formatINR(order.subtotal)}</strong></p>
          {order.coupon && Number(order.discountTotal || 0) > 0 && <p><span>Coupon {order.coupon.code}</span><strong>−{formatINR(order.discountTotal)}</strong></p>}
          {chargeRows.map((charge) => (
            <p key={charge.slug || charge.name}>
              <span>{charge.name}</span>
              <strong>{Number(charge.amount || 0) ? formatINR(charge.amount) : "Free"}</strong>
            </p>
          ))}
          <p className="tracking-total"><span>{order.paymentMethod === "cod" ? "Due on delivery" : unpaid ? "Amount due" : order.paymentStatus === "refunded" ? "Order total" : "Paid total"}</span><strong>{formatINR(order.total)}</strong></p>
          {paymentVerified && <span className="tracking-payment-chip"><Check size={14} aria-hidden="true" /> Payment verified</span>}
          {!unpaid && order.paymentMethod === "cod" && <small><Check size={15} aria-hidden="true" /> Cash on delivery — payment due</small>}
          {!unpaid && order.paymentMethod !== "cod" && order.paymentStatus === "refunded" && <small><Check size={15} aria-hidden="true" /> Refund processed</small>}
          {order.invoiceDownloadUrl && (
            <div className="tracking-invoice-actions">
              <InvoiceThemeSelector
                id={inSheet ? "history-invoice-template" : "tracking-invoice-template"}
                value={invoiceTheme}
                onChange={onInvoiceThemeChange}
              />
              <a href={`${apiUrl(order.invoiceDownloadUrl)}?theme=${encodeURIComponent(invoiceTheme)}`} download={`Invoice-${order.orderId}.pdf`}>
                <Download size={16} /> Download invoice
              </a>
            </div>
          )}
        </aside> : <aside className="tracking-summary-card">
          <h3>Order details and invoice</h3>
          <p>Use View all orders above and verify your WhatsApp number to see your items, delivery details and invoice.</p>
        </aside>}
      </div>
    </section>
  );
}

export function OrderTrackingPage() {
  const query = new URLSearchParams(window.location.search);
  const historyOnly = query.get("view") === "history";
  const queryId = query.get("id") || "";
  const [orderId, setOrderId] = useState(queryId.toUpperCase());
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invoiceTheme, setInvoiceTheme] = useState("blue");
  const resultRef = useRef(null);
  const latestRequest = useRef(0);

  const findOrder = async (event) => {
    event?.preventDefault();
    const value = orderId.trim().toUpperCase();
    if (!value) return setError("Enter your Order ID");
    const request = ++latestRequest.current;
    setBusy(true);
    setError("");
    try {
      const response = await apiRequest(`/orders/track/${encodeURIComponent(value)}`, { cache: "no-store" });
      if (request !== latestRequest.current) return;
      setResult({ order: response.data, focusResult: Boolean(event) });
      window.history.replaceState({}, "", `/orders?id=${encodeURIComponent(value)}`);
    } catch (requestError) {
      if (request !== latestRequest.current) return;
      setResult(null);
      setError(requestError.message || "Order not found");
    } finally {
      if (request === latestRequest.current) setBusy(false);
    }
  };

  useEffect(() => {
    if (queryId) findOrder();
    // Query ID is intentionally loaded only once on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const details = resultRef.current;
    if (!result?.focusResult || !details) return;
    details.focus({ preventScroll: true });
    details.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "instant" : "smooth" });
  }, [result]);

  return (
    <div className="App order-page">
      <Navbar />
      <main className="order-tracking-page">
        {!historyOnly && <header className="tracking-hero">
          <div className="tracking-hero-visual" aria-hidden="true">
            <span className="tracking-hero-glow" />
            <OptimizedImage
              className="tracking-hero-image"
              src={trackOrderHero480}
              srcSet={`${trackOrderHero480} 480w, ${trackOrderHero800} 800w, ${trackOrderHero} 1280w`}
              alt=""
              width={640}
              height={427}
              sizes="(max-width: 720px) min(300px, 88vw), 420px"
              decoding="async"
              fetchPriority="high"
            />
          </div>
          <p className="order-kicker"><Clock3 size={15} /> Live order tracking</p>
          <h1>Track your order</h1>
          <p>Enter the Order ID you received after confirmation to see the latest delivery status.</p>
          <form onSubmit={findOrder}>
            <label htmlFor="order-id">Order ID</label>
            <div>
              <input id="order-id" value={orderId} onChange={(e) => setOrderId(e.target.value.toUpperCase())} placeholder="PEABC234XYZ" autoComplete="off" />
              <button type="submit" disabled={busy}><Search size={18} /> {busy ? "Finding…" : "Track order"}</button>
            </div>
            {error && <small role="alert">{error}</small>}
          </form>
        </header>}
        <OrderHistory renderDetails={(selected) => (
          <OrderResult order={selected} invoiceTheme={invoiceTheme} onInvoiceThemeChange={setInvoiceTheme} inSheet />
        )} />
        {result?.order && <OrderResult order={result.order} resultRef={resultRef} />}
      </main>
      <Footer />
    </div>
  );
}
