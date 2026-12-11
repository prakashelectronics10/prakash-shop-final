import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesCombined, Eye, IndianRupee, ShoppingBag, Package, Star, Sparkles, RefreshCw, Percent, Info as InfoIcon } from "lucide-react";
import AdminFormModal from "./AdminFormModal";
import { compactAnalyticsNumber as compact, Info, PeriodSwitch, Metric, Timeline } from "./AnalyticsModule";
import "./ProductAnalytics.css";

const exact = (value) => Number.isFinite(value) ? value.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—";
const rupees = (value) => Number.isFinite(value) ? `₹${exact(value)}` : "—";
const compactMoney = (value) => Number.isFinite(value) ? `₹${compact(value)}` : "—";
const mode = (key, label, monetary = false) => ({ key, label, format: monetary ? compactMoney : compact, exact: monetary ? rupees : exact });
const modes = [mode("views", "Views"), mode("units", "Units sold"), mode("revenue", "Revenue", true)];
const salesInfo = "Paid, non-cancelled, non-refunded orders. Revenue is this product's item total after allocated coupon discounts, excluding delivery charges. Periods use payment confirmation date (India time).";

function ProductReport({ data }) {
  const { lifetime, selected, stock, rating, completeViewCoverage, coverageStart, range } = data;
  const metrics = [
    ["Detail views", selected.trackedViews, Eye, "blue", completeViewCoverage ? "Recorded visits" : "Recorded portion only", "Tracked detail visits; repeat opens within 30 minutes in the same browser session are suppressed. Not unique people."],
    ["Units sold", selected.units, Package, "teal", "Paid units", salesInfo],
    ["Paid orders", selected.orders, ShoppingBag, "violet", "Distinct orders", salesInfo],
    ["Product revenue", selected.revenue, IndianRupee, "green", "After coupon discounts", salesInfo, true],
    ["Avg. selling price", selected.averageUnitPrice, IndianRupee, "blue", "Per paid unit", "Net item revenue divided by sold units.", true],
    ["Coupon savings", selected.discount, IndianRupee, "amber", "Allocated to this product", "Total coupon discounts applied to this product's paid items.", true],
    ["Orders / 100 views", selected.ordersPer100Views, Percent, "violet", "Website only · estimate", "Paid website orders divided by tracked detail visits × 100; not a unique-customer conversion rate. Hidden when historical view coverage is incomplete."],
  ];
  return <div className="product-analytics-report analytics-module">
    <div className="product-analytics-lifetime">
      <div className="product-analytics-heading"><span>Lifetime performance</span><Info label="Lifetime performance">Existing lifetime detail views plus all paid product items, including paid records without a confirmation timestamp. Counts do not include unpaid COD.</Info></div>
      <div className="product-analytics-lifetime-grid">
        {[
          ["Views", lifetime.views, false], ["Units sold", lifetime.units, false],
          ["Paid orders", lifetime.orders, false], ["Revenue", lifetime.revenue, true],
        ].map(([label, value, currency]) => <div key={label}><small>{label}</small><strong title={currency ? rupees(value) : exact(value)}>{currency ? compactMoney(value) : compact(value)}</strong></div>)}
      </div>
    </div>
    <div className={`analytics-coverage ${completeViewCoverage ? "" : "partial"}`}>
      <InfoIcon size={15} aria-hidden="true" /> {range.fromDay} – {range.toDay} · IST
      {!completeViewCoverage && <span>{coverageStart ? `Historical daily views available only since ${coverageStart} (first day partial).` : "Daily view tracking has not recorded data yet."} Earlier views are not reported as zero.</span>}
    </div>
    <div className="product-analytics-metric-grid">
      {metrics.map(([label, value, icon, color, detail, info, currency]) => <Metric key={label} label={label} value={currency ? compactMoney(value) : compact(value)}
        fullValue={currency ? rupees(value) : exact(value)} detail={detail} icon={icon} color={color} info={info} />)}
    </div>
    <Timeline entries={data.trend} modes={modes} title="Performance trend" description="Select a metric and tap any bar to inspect the recorded value." />
    <div className="product-analytics-status-grid">
      <article className="analytics-card product-analytics-status"><Package size={19}/><div><small>Current availability</small><strong>{stock.units == null ? `${stock.availableVariants}/${stock.totalVariants} variants` : `${exact(stock.units)} units`}</strong><small>{data.product.isActive ? stock.availability : "Listing hidden"}</small></div></article>
      <article className="analytics-card product-analytics-status"><Star size={19}/><div><small>Customer rating</small><strong>{rating?.average != null ? `${rating.average.toFixed(1)} / 5` : "—"}</strong><small>{rating == null ? "Rating unavailable" : `${compact(rating.total)} submitted ratings`}</small></div></article>
    </div>
    <div className="product-analytics-status-grid">
      <article className="analytics-card"><h3 className="product-analytics-section-title">Sales channels</h3>
        {data.channels.length ? data.channels.map((row, index) => <div className="product-analytics-breakdown" key={`${row.channel}-${index}`}>
          <div><strong>{row.channel === "whatsapp" ? "WhatsApp" : row.channel === "website" ? "Website" : "Other"}</strong><small>{compact(row.orders)} orders · {compact(row.units)} units</small></div><b>{compactMoney(row.revenue)}</b>
          <div className="analytics-mini-track"><span style={{width: `${selected.revenue > 0 ? row.revenue / selected.revenue * 100 : 0}%`}} /></div>
        </div>) : <p className="analytics-empty">No paid sales in this period.</p>}
      </article>
      <article className="analytics-card"><h3 className="product-analytics-section-title">Best-selling variants</h3>
        {data.variants.length ? data.variants.map((row) => <div className="product-analytics-breakdown" key={row.id}><div><strong>{row.label}</strong><small>{compact(row.units)} units</small></div><b>{compactMoney(row.revenue)}</b></div>) : <p className="analytics-empty">No recorded variant sales in this period.</p>}
      </article>
    </div>
    <article className="analytics-card product-analytics-insights">
      <h3 className="product-analytics-section-title"><Sparkles size={18}/> Smart insights</h3>
      <p className="analytics-empty">Based on verified product and order data, not AI estimates.</p>
      {data.insights.map((insight, index) => <p className={`product-analytics-insight ${insight.type}`} key={index}><span aria-hidden="true" />{insight.text}</p>)}
    </article>
    {lifetime.undatedOrders > 0 && <p className="analytics-empty">{compact(lifetime.undatedOrders)} paid orders without a confirmation date count in lifetime totals only.</p>}
  </div>;
}

function AnalyticsDialog({ product, sourceType, apiFetch, onClose }) {
  const [period, setPeriod] = useState("month");
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState({ loading: true, data: null, error: false });
  const id = product._id || product.id;
  useEffect(() => {
    let current = true;
    const path = sourceType === "project-part" ? "/project-parts/admin/project-parts" : "/shop-products/admin/products";
    setState({ loading: true, data: null, error: false });
    apiFetch(`${path}/${encodeURIComponent(id)}/analytics?period=${period}`, { cache: "no-store", timeout: 30000 })
      .then((response) => { if (current) setState({ loading: false, data: response.data || null, error: !response.data }); })
      .catch(() => { if (current) setState({ loading: false, data: null, error: true }); });
    return () => { current = false; };
  }, [id, sourceType, apiFetch, period, refresh]);
  return <AdminFormModal open wide title="Product analytics" subtitle="Sales, demand and inventory performance" onClose={onClose}>
    <div className="product-analytics">
      <div className="product-analytics-identity">{product.imageUrl && <img src={product.imageUrl} alt="" />}<div><strong>{product.name}</strong><small>{product.category || (sourceType === "project-part" ? "Wiring accessories" : "Shop product")}</small></div></div>
      <div className="product-analytics-controls"><PeriodSwitch value={period} onChange={setPeriod} label="Product analytics period"/><button className="analytics-refresh" aria-label="Refresh analytics" type="button" disabled={state.loading} onClick={() => setRefresh((i) => i+1)}><RefreshCw size={16}/></button></div>
      {state.loading ? <div role="status" className="analytics-loading"><RefreshCw size={18} className="analytics-spin"/> Loading product analytics…</div>
        : state.error ? <div role="alert" className="analytics-error">Unable to load this report. <button type="button" className="analytics-refresh" onClick={() => setRefresh((i) => i+1)}>Retry</button></div>
        : <ProductReport data={state.data}/>}
    </div>
  </AdminFormModal>;
}

export function ProductAnalyticsButton({ product, sourceType, apiFetch, disabled }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const close = useCallback(() => { setOpen(false); trigger.current?.focus(); }, []);
  const root = typeof document !== "undefined" && (document.querySelector(".admin-shell") || document.body);
  return <><button ref={trigger} type="button" className="product-analytics-chip" disabled={disabled} onClick={() => setOpen(true)} aria-haspopup="dialog"><ChartNoAxesCombined size={15} aria-hidden="true"/> View Analytics</button>
    {open && root && createPortal(<AnalyticsDialog product={product} sourceType={sourceType} apiFetch={apiFetch} onClose={close}/>, root)}</>;
}
