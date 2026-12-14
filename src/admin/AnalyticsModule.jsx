import { useEffect, useId, useState } from "react";
import { ArrowUpRight, Bot, ChartNoAxesCombined, Info as InfoIcon, Eye, IndianRupee, MousePointerClick, RefreshCw, ShoppingBag, Users, Wallet, Wrench } from "lucide-react";
import "./AnalyticsModule.css";

const PERIODS = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["year", "This year"]];
const SECTION_LABELS = {
  home: "Homepage", products: "Shop products", product_detail: "Product details", wiring: "Wiring accessories",
  services: "Services", booking: "Repair booking", pulse_ai: "Pulse AI", cart: "Shopping cart", checkout: "Checkout",
  orders: "Order tracking", gallery: "Gallery", about: "About us", contact: "Contact", offers: "Offers & highlights", legal: "Policies",
};

export function compactAnalyticsNumber(value) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const pair = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]].find(([base]) => abs >= base);
  if (!pair) return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
  let [base, suffix] = pair;
  if (Math.round(abs / base * 10) >= 10000 && base < 1e12) {
    base *= 1000;
    suffix = { K: "M", M: "B", B: "T" }[suffix];
  }
  return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value / base)}${suffix}`;
}
const fullNumber = (n) => Number.isFinite(n) ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n) : "—";
const percent = (value) => Number.isFinite(value) ? `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value)}%` : "—";
function money(value, currency = "INR") {
  if (!Number.isFinite(value)) return "—";
  try { return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(value); }
  catch (_) { return `${currency} ${fullNumber(value)}`; }
}
const compactMoney = (value, currency) => Math.abs(value) >= 100000
  ? `${currency === "INR" ? "₹" : `${currency} `}${compactAnalyticsNumber(value)}` : money(value, currency);
const dayLabel = (key) => {
  if (!key) return "—";
  const monthOnly = key.length === 7;
  return new Date(`${key}${monthOnly ? "-01" : ""}T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC", month: "short", ...(monthOnly ? {} : { day: "numeric" }),
  });
};

export function Info({ label, children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <span className="analytics-info" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
    <button type="button" className="analytics-info-button" aria-label={`About ${label}`} aria-expanded={open}
      aria-controls={id} onClick={() => setOpen((value) => !value)}><InfoIcon size={16} aria-hidden="true" /></button>
    {open && <span id={id} className="analytics-info-popover" role="note">{children}</span>}
  </span>;
}

export function PeriodSwitch({ value, onChange, label }) {
  return <div className="analytics-periods" role="group" aria-label={label}>
    {PERIODS.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key}
      onClick={() => onChange(key)}>{text}</button>)}
  </div>;
}

function useReport(apiFetch, path, period, refresh) {
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  useEffect(() => {
    let current = true;
    setState({ loading: true, data: null, error: "" });
    apiFetch(period ? `${path}?period=${period}` : path, { cache: "no-store", timeout: 60000 })
      .then((response) => { if (current) setState({ loading: false, data: response.data, error: "" }); })
      .catch(() => { if (current) setState({ loading: false, data: null, error: "Could not load this report. Please try again." }); });
    return () => { current = false; };
  }, [apiFetch, path, period, refresh]);
  return state;
}

export function Metric({ label, value, fullValue, detail, icon: Icon, color = "teal", info }) {
  return <article className="analytics-metric analytics-card">
    <div className="analytics-metric-top">
      <span className={`analytics-icon ${color}`}><Icon size={19} aria-hidden="true" /></span>
      <Info label={label}>{info}</Info>
    </div>
    <span className="analytics-label">{label}</span>
    <strong className="analytics-number" title={fullValue || value}>{value}</strong>
    <small>{detail}</small>
  </article>;
}

function SectionHeading({ eyebrow, title, info, children }) {
  return <div className="analytics-section-heading">
    <div><span className="analytics-eyebrow">{eyebrow}</span><h2>{title} <Info label={title}>{info}</Info></h2></div>
    {children}
  </div>;
}

function ReportState({ state, retry }) {
  if (state.loading) return <div className="analytics-card analytics-loading" role="status">
    <RefreshCw size={18} className="analytics-spin" /> Loading report…
  </div>;
  if (state.error) return <div className="analytics-card analytics-error" role="alert">
    <span>{state.error}</span><button type="button" className="analytics-refresh" onClick={retry}>Retry</button>
  </div>;
  return null;
}

function AppAccountsReport({ apiFetch, revision, onRetry }) {
  const [pages, setPages] = useState([""]);
  const cursor = pages.at(-1);
  const path = "/admin/analytics/app-accounts" + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : "");
  const report = useReport(apiFetch, path, null, revision);
  if (!report.data) return <ReportState state={report} retry={onRetry} />;
  const { total, items, nextCursor } = report.data;
  return <div className="analytics-app-accounts">
    <Metric label="Registered app users" value={compactAnalyticsNumber(total)} fullValue={fullNumber(total)}
      detail="All-time verified customer accounts" icon={Users} color="blue"
      info="Counts customer app accounts registered with a verified WhatsApp number."/>
    <section className="analytics-card analytics-app-account-list">
      <div className="analytics-card-header"><div><h3>App accounts</h3><p>Newest registrations first</p></div></div>
      {items.length === 0 ? <p className="analytics-empty">No accounts on this page.</p> : (
        <ul className="analytics-app-account-rows">
          {items.map((account) => <li key={account.id}>
            <div><strong>{account.name || "Customer"}</strong><span>{account.whatsappNumber ? `+91 ${account.whatsappNumber}` : "—"}</span></div>
            {account.createdAt && <time dateTime={account.createdAt}>{new Date(account.createdAt).toLocaleDateString("en-IN", {
              day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
            })}</time>}
          </li>)}
        </ul>
      )}
      <div className="analytics-app-account-pages">
        <button type="button" className="analytics-refresh" disabled={pages.length === 1}
          onClick={() => setPages((current) => current.slice(0, -1))}>Previous</button>
        <span>Page {pages.length}</span>
        <button type="button" className="analytics-refresh" disabled={!nextCursor}
          onClick={() => setPages((current) => [...current, nextCursor])}>Next</button>
      </div>
    </section>
  </div>;
}

export function Timeline({ entries, modes, title, description }) {
  const [metric, setMetric] = useState(modes[0].key);
  const [active, setActive] = useState(null);
  const mode = modes.find((item) => item.key === metric) || modes[0];
  const selected = entries.find((item) => item.key === active) || entries.at(-1);
  const max = Math.max(1, ...entries.map((item) => Math.max(0, item[metric] || 0)));
  const labelStep = Math.max(1, Math.ceil(entries.length / 8));
  return <article className="analytics-card analytics-chart">
    <div className="analytics-card-header">
      <div><h3>{title}</h3><p>{description}</p></div>
      <div className="analytics-chart-switch" role="group" aria-label={`${title} metric`}>
        {modes.map((item) => <button type="button" key={item.key} aria-pressed={metric === item.key}
          onClick={() => setMetric(item.key)}>{item.label}</button>)}
      </div>
    </div>
    <div className="analytics-chart-focus" aria-live="polite">
      <span>{selected ? dayLabel(selected.key) : "No data"}</span>
      <strong>{selected && selected.reported !== false && Number.isFinite(selected[metric]) ? (mode.exact || fullNumber)(selected[metric]) : "—"}</strong>
      <span>{mode.label}</span>
    </div>
    <div className="analytics-chart-body">
      <div className="analytics-axis" aria-hidden="true">
        {[max, max * .75, max * .5, max * .25, 0].map((value, index) => <span key={index}>{mode.format(value)}</span>)}
      </div>
      <div className="analytics-chart-scroll">
        <div className="analytics-bars" style={{ gridTemplateColumns: `repeat(${Math.max(entries.length, 1)}, minmax(29px, 1fr))` }}>
          {entries.map((item, index) => (
            <button type="button" className={`analytics-bar-button ${selected?.key === item.key ? "selected" : ""}`} key={item.key}
              aria-label={`${dayLabel(item.key)}: ${item.reported === false || !Number.isFinite(item[metric]) ? "No reported data" : (mode.exact || fullNumber)(item[metric])} ${mode.label}`}
              onMouseEnter={() => setActive(item.key)} onFocus={() => setActive(item.key)} onClick={() => setActive(item.key)}>
              <span className="analytics-bar-slot">
                <span className={`analytics-bar ${item.reported === false || !Number.isFinite(item[metric]) ? "unreported" : ""}`}
                  style={{ height: `${Math.max(item[metric] > 0 ? 2 : 0, Math.max(0, item[metric] || 0) / max * 100)}%` }} />
              </span>
              <span className="analytics-tick">{index % labelStep === 0 || index === entries.length - 1 ? dayLabel(item.key) : "\u00a0"}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  </article>;
}

function FunnelRow({ label, count, denominator, rate, color }) {
  const ratio = denominator > 0 ? Math.min(100, Math.max(0, count / denominator * 100)) : 0;
  return <div className="analytics-funnel-row">
    <div><span>{label}</span><strong>{compactAnalyticsNumber(count)} <small>{percent(rate)}</small></strong></div>
    <div className="analytics-funnel-track"><span className={color} style={{ width: `${ratio}%` }} /></div>
  </div>;
}

function WebsiteReport({ data }) {
  const m = data.metrics, c = data.commerce;
  const maxSection = Math.max(1, ...data.sections.map((s) => s.views));
  return <>
    <div className="analytics-coverage" role="status">
      <span className="analytics-dot" />
      {data.coverageStart ? `Visitor tracking available from ${dayLabel(data.coverageStart)}, ${data.coverageStart.slice(0, 4)}. ` : "Visitor tracking has just started. No tracked visits yet. "}
      <span>Historical commerce totals are available separately; missing visitor history is not backfilled.</span>
    </div>
    <div className="analytics-metrics">
      <Metric label="Unique visitors" value={compactAnalyticsNumber(m.visitors)} fullValue={fullNumber(m.visitors)} icon={Users} detail="Distinct tracked browsers" info="One browser is counted once per selected period. Different devices or cleared storage can count as separate visitors; opted-out visitors and known bots are excluded."/>
      <Metric label="Page views" value={compactAnalyticsNumber(m.views)} fullValue={fullNumber(m.views)} icon={Eye} color="blue" detail={`${fullNumber(m.viewsPerVisitor)} views per visitor`} info="Recorded public page entries, including repeat visits. This is not the same as unique people."/>
      <Metric label="Exploration rate" value={percent(m.explorationRate)} icon={MousePointerClick} color="violet" detail={`${compactAnalyticsNumber(m.explored)} visitors explored`} info="A visitor is considered explored after visiting at least three different tracked website sections in the selected period. This is an engagement proxy, not a claim that they viewed every page."/>
      <Metric label="Pulse AI engagement" value={percent(m.pulseRate)} icon={Bot} color="amber" detail={`${compactAnalyticsNumber(m.chatted)} visitors chatted`} info="Unique tracked visitors who received at least one successful Pulse AI chat response, divided by all unique tracked visitors. Merely opening Pulse AI does not count."/>
      <Metric label="Conversion rate" value={percent(m.conversionRate)} icon={ArrowUpRight} color="green" detail={`${compactAnalyticsNumber(m.converted)} visitors converted`} info="Tracked visitors with a paid product order or submitted repair booking in this period, divided by all tracked visitors. Visitors doing both count only once."/>
    </div>
    <div className="analytics-main-grid">
      <Timeline entries={data.trend} modes={[{ key: "visitors", label: "Visitors", format: compactAnalyticsNumber }, { key: "views", label: "Views", format: compactAnalyticsNumber }]}
        title="Traffic over time" description="Tap a bar for the exact period value. Visitor counts are unique within each bucket."/>
      <article className="analytics-card analytics-funnel">
        <div className="analytics-card-header"><div><h3>Visitor journey <Info label="Visitor journey">Each stage uses unique tracked browsers. Purchase and booking percentages below are measured among explorers, not all website visitors.</Info></h3><p>From browsing to taking action</p></div></div>
        <FunnelRow label="Entered website" count={m.visitors} denominator={m.visitors} rate={m.visitors ? 100 : null} color="blue"/>
        <FunnelRow label="Explored 3+ sections" count={m.explored} denominator={m.visitors} rate={m.explorationRate} color="teal"/>
        <div className="analytics-funnel-divider">Among explorers</div>
        <FunnelRow label="Purchased products" count={m.exploredBought} denominator={m.explored} rate={m.exploredPurchaseRate} color="green"/>
        <FunnelRow label="Booked a repair" count={m.exploredBooked} denominator={m.explored} rate={m.exploredBookingRate} color="violet"/>
        <FunnelRow label="Either action (deduplicated)" count={m.exploredConverted} denominator={m.explored} rate={m.exploredConversionRate} color="amber"/>
      </article>
    </div>
    <div className="analytics-main-grid lower">
      <article className="analytics-card analytics-top-pages">
        <div className="analytics-card-header"><div><h3>Most visited sections <Info label="Most visited sections">The website records broad sections rather than individual products or private URL details.</Info></h3><p>Ranked by page views</p></div></div>
        {data.sections.length ? data.sections.slice(0, 8).map((section, index) => <div key={section.key} className="analytics-top-row">
          <span className="analytics-rank">{String(index + 1).padStart(2, "0")}</span>
          <div><span>{SECTION_LABELS[section.key] || section.key}</span><div className="analytics-mini-track"><span style={{ width: `${section.views / maxSection * 100}%` }}/></div></div>
          <b title={fullNumber(section.views)}>{compactAnalyticsNumber(section.views)}</b>
        </div>) : <p className="analytics-empty">Section insights will appear as visitors browse the website.</p>}
      </article>
      <article className="analytics-card analytics-commerce">
        <div className="analytics-card-header"><div><h3>Business outcomes <Info label="Business outcomes">Actual paid, non-cancelled website orders and submitted website repair booking records for this period, including orders made before visitor tracking was installed. Untracked records do not enter conversion percentages.</Info></h3><p>From verified business records</p></div></div>
        {[
          [IndianRupee, "Paid website revenue", money(c.revenue), "Excludes cancelled / refunded orders"],
          [ShoppingBag, "Paid product orders", compactAnalyticsNumber(c.paidOrders), `${fullNumber(c.attributedOrders)} with visitor attribution · ${percent(m.purchaseRate)} of tracked visitors purchased`],
          [Wrench, "Repair bookings", compactAnalyticsNumber(c.repairBookings), `${fullNumber(c.attributedBookings)} with visitor attribution · ${percent(m.bookingRate)} of tracked visitors booked`],
          [Bot, "Pulse AI responses", compactAnalyticsNumber(m.chatMessages), "Successful responses from tracked visitors"],
        ].map(([Icon, label, value, detail]) => <div className="analytics-outcome" key={label}>
          <span className="analytics-icon teal"><Icon size={18}/></span><div><span>{label}</span><small>{detail}</small></div><strong>{value}</strong>
        </div>)}
      </article>
    </div>
  </>;
}

function SpendReport({ data }) {
  if (data.status === "unavailable") return <article className="analytics-card analytics-empty-state">
    <span className="analytics-icon amber"><Wallet size={23}/></span>
    <h3>WhatsApp billing data unavailable</h3>
    <p>{data.accounts ? "Meta did not return usable pricing analytics. Check the connected business accounts’ access tokens and WhatsApp business management permission." : "Connect a WhatsApp Business account to load Meta pricing analytics."}</p>
    <small>No spend has been estimated or displayed as zero.</small>
  </article>;
  return <>
    <div className={`analytics-coverage ${data.status === "partial" ? "partial" : ""}`}>
      <span className="analytics-dot" /> {data.reportedAccounts} of {data.accounts} configured business accounts returned pricing data. {data.status === "partial" ? "Partial totals only. " : ""}
      <span>Provider-reported charges may lag and differ from the final tax-inclusive invoice.</span>
    </div>
    {data.currencies.map((group) => {
      const reported = group.trend.some((item) => item.reported);
      const maxCategory = Math.max(1e-8, ...group.categories.map((item) => Math.abs(item.cost)));
      return <div className="analytics-spend-currency" key={group.currency}>
        <div className="analytics-spend-summary">
          <div className="analytics-card analytics-spend-total"><span className="analytics-icon teal"><Wallet size={20}/></span>
            <span>Total messaging spend <Info label="Messaging spend">Meta pricing analytics reports approximate charges for delivered messages in the configured WABA currency. It does not represent a bank debit or include unrelated service fees or taxes.</Info></span>
            <strong title={reported ? money(group.cost, group.currency) : undefined}>{reported ? compactMoney(group.cost, group.currency) : "—"}</strong>
            <small>{group.currency} · {dayLabel(data.range.fromDay)} – {dayLabel(data.range.toDay)} (UTC)</small>
          </div>
          <Metric label="Messages delivered" value={reported ? compactAnalyticsNumber(group.volume) : "—"} fullValue={reported ? fullNumber(group.volume) : undefined} detail="Meta-reported message volume" icon={ChartNoAxesCombined} color="blue" info="Total delivery volume returned by Meta, including free messages when included in the pricing report."/>
          <Metric label="Average spend / delivery" value={reported && group.volume ? money(group.cost / group.volume, group.currency) : "—"} detail="Total cost divided by reported volume" icon={IndianRupee} color="violet" info="An average across the returned delivery volume, not a category rate or an invoice price."/>
        </div>
        {!reported && <p className="analytics-card analytics-empty">Meta returned no pricing rows for this period. Recent or empty periods can be unavailable; no zero charge is assumed.</p>}
        <div className="analytics-main-grid">
          <Timeline entries={group.trend} modes={[{ key: "cost", label: "Spend", format: (n) => compactMoney(n, group.currency), exact: (n) => money(n, group.currency) }, { key: "volume", label: "Volume", format: compactAnalyticsNumber }]}
            title={`Messaging spend · ${group.currency}`} description="Provider billing period in UTC. Missing buckets are shown as unreported."/>
          <article className="analytics-card analytics-top-pages">
            <div className="analytics-card-header"><div><h3>Spend by category <Info label="Spend by category">Meta pricing categories, such as marketing, utility and authentication. Free categories can have delivery volume but no charge.</Info></h3><p>Provider-reported category breakdown</p></div></div>
            {group.categories.length ? group.categories.map((item) => <div className="analytics-category" key={item.category}>
              <div><span>{item.category.toLowerCase().replace(/_/g, " ")}</span><strong>{money(item.cost, group.currency)}</strong></div>
              <div className="analytics-mini-track"><span style={{ width: `${Math.abs(item.cost) / maxCategory * 100}%` }}/></div>
              <small>{compactAnalyticsNumber(item.volume)} delivered</small>
            </div>) : <p className="analytics-empty">No category breakdown available.</p>}
          </article>
        </div>
      </div>;
    })}
    <p className="analytics-fetched">Last fetched {new Date(data.fetchedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST · Different currencies are never added together.</p>
  </>;
}

export default function AnalyticsModule({ apiFetch }) {
  const [period, setPeriod] = useState("month");
  const [spendPeriod, setSpendPeriod] = useState("month");
  const [revision, setRevision] = useState(0);
  const [spendRevision, setSpendRevision] = useState(0);
  const [appAccountsRevision, setAppAccountsRevision] = useState(0);
  const traffic = useReport(apiFetch, "/admin/analytics/website", period, revision);
  const spend = useReport(apiFetch, "/admin/analytics/whatsapp-spend", spendPeriod, spendRevision);
  return <div className="analytics-module">
    <section className="analytics-intro analytics-card">
      <div className="analytics-intro-copy"><span className="analytics-eyebrow"><ChartNoAxesCombined size={16}/> Business intelligence</span>
        <h2>Know what moves your business.</h2><p>Understand customer discovery, engagement and conversion, alongside your WhatsApp messaging investment.</p>
      </div>
      <button type="button" className="analytics-refresh" onClick={() => {
        setRevision((n) => n + 1);
        setSpendRevision((n) => n + 1);
        setAppAccountsRevision((n) => n + 1);
      }} disabled={traffic.loading || spend.loading}><RefreshCw size={16}/> Refresh reports</button>
    </section>
    <SectionHeading eyebrow="Android app" title="Customer accounts" info="Only super admins can view verified customer accounts and their registration dates." />
    <AppAccountsReport apiFetch={apiFetch} revision={appAccountsRevision} onRetry={() => setAppAccountsRevision((n) => n + 1)} />
    <SectionHeading eyebrow="Website performance · IST" title="Audience & engagement" info="Calendar periods use India Standard Time. Week starts Monday. Unique visitors are anonymous browser identifiers; historic visitor data cannot be reconstructed.">
      <PeriodSwitch label="Website analytics period" value={period} onChange={setPeriod}/>
    </SectionHeading>
    {traffic.data ? <WebsiteReport data={traffic.data}/> : <ReportState state={traffic} retry={() => setRevision((n) => n + 1)}/>}
    <SectionHeading eyebrow="Spend intelligence · Meta UTC" title="WhatsApp messaging spend" info="Read-only pricing analytics from your connected WhatsApp business accounts. Calendar day, week, month and year use Meta's UTC reporting buckets. Charges are approximate until Meta bills them.">
      <PeriodSwitch label="WhatsApp spend period" value={spendPeriod} onChange={setSpendPeriod}/>
    </SectionHeading>
    {spend.data ? <SpendReport data={spend.data}/> : <ReportState state={spend} retry={() => setSpendRevision((n) => n + 1)}/>}
  </div>;
}
