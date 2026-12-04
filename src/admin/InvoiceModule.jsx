import { useEffect, useMemo, useRef, useState } from "react";
import { ChooseSpaceImage } from "./SpacesModule";
import toast from "react-hot-toast";
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  Filter,
  Loader2,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import {
  calculateInvoiceTotals,
  defaultInvoiceForm,
  displayInvoiceStatus,
  emptyInvoiceItem,
  formatCurrency,
  formatDate,
  formToInvoicePayload,
  invoicePrintHtml,
  invoiceTemplates,
  invoiceThemePresets,
  invoiceToForm,
} from "./invoiceUtils";
import "./InvoiceModule.css";

const API_BASE = process.env.REACT_APP_API_URL || process.env.VITE_API_URL || "/api";

function formWithSettings(invoiceNumber, settings) {
  const base = defaultInvoiceForm(invoiceNumber);
  if (!settings) return base;
  return {
    ...base,
    business: { ...base.business, ...settings.business },
    notes: settings.notes,
    signatureLabel: settings.signatureLabel,
    signatureUrl: settings.signatureUrl || "",
  };
}

function getInvoiceRoute() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/admin/invoice";
  if (path === "/admin/invoice/create") return { mode: "create" };
  if (path === "/admin/invoice/history") return { mode: "history" };
  const detail = path.match(/^\/admin\/invoice\/([^/]+)$/);
  if (detail) return { mode: "detail", id: detail[1] };
  return { mode: "dashboard" };
}

function apiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith("/api/")) {
    if (/^https?:\/\//i.test(API_BASE)) return `${API_BASE.replace(/\/api\/?$/i, "")}${path}`;
    return path;
  }
  return `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

function absoluteApiUrl(path) {
  return new URL(apiUrl(path), window.location.origin).href;
}

function validateInvoiceForm(form) {
  const required = [
    [form.business?.name, "Business name is required."],
    [form.business?.contactNumber, "Business contact number is required."],
    [form.business?.email, "Business email is required."],
    [form.business?.address, "Business address is required."],
    [form.customer?.name, "Customer name is required."],
    [form.customer?.phone, "Customer phone number is required."],
    [form.customer?.address, "Customer address is required."],
    [form.invoiceDate, "Invoice date is required."],
    [form.dueDate, "Due date is required."],
  ];
  const missing = required.find(([value]) => !String(value || "").trim());
  if (missing) return missing[1];
  if (!/^\S+@\S+\.\S+$/.test(String(form.business.email))) return "Enter a valid business email address.";
  if (form.customer.email && !/^\S+@\S+\.\S+$/.test(String(form.customer.email))) return "Enter a valid customer email address.";
  if (form.dueDate < form.invoiceDate) return "Due date cannot be before the invoice date.";
  if (!Array.isArray(form.items) || !form.items.length) return "Add at least one invoice item.";
  for (let index = 0; index < form.items.length; index += 1) {
    const item = form.items[index];
    if (!String(item.name || "").trim()) return `Enter a name for item ${index + 1}.`;
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    const discount = Number(item.discount || 0);
    const taxRate = Number(item.taxRate || 0);
    if (!Number.isFinite(quantity) || quantity <= 0) return `Item ${index + 1} quantity must be greater than zero.`;
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return `Item ${index + 1} unit price cannot be negative.`;
    if (!Number.isFinite(discount) || discount < 0 || discount > quantity * unitPrice) {
      return `Item ${index + 1} discount cannot exceed its price.`;
    }
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return `Item ${index + 1} tax must be between 0 and 100%.`;
  }
  return "";
}

export default function InvoiceModule({ apiFetch }) {
  const [route, setRoute] = useState(getInvoiceRoute);
  const [invoices, setInvoices] = useState([]);
  const [stats, setStats] = useState({});
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(defaultInvoiceForm());
  const [filters, setFilters] = useState({ search: "", status: "all", sort: "newest", dateFrom: "", dateTo: "" });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [successInvoice, setSuccessInvoice] = useState(null);
  const [invoiceSettings, setInvoiceSettings] = useState(() => {
    const defaults = defaultInvoiceForm();
    return { business: defaults.business, notes: defaults.notes, signatureLabel: defaults.signatureLabel, signatureUrl: "" };
  });
  const invoiceSettingsRef = useRef(invoiceSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const invoiceRequestRef = useRef(0);

  const totals = useMemo(() => calculateInvoiceTotals(form.items), [form.items]);

  const navigate = (path) => {
    window.history.pushState({}, "", path);
    setRoute(getInvoiceRoute());
  };

  const loadInvoices = async (nextFilters = filters) => {
    const requestId = invoiceRequestRef.current + 1;
    invoiceRequestRef.current = requestId;
    setLoading(true);
    try {
      const query = new URLSearchParams();
      query.set("limit", "80");
      Object.entries(nextFilters).forEach(([key, value]) => {
        if (value) query.set(key, value);
      });
      const response = await apiFetch(`/invoices?${query.toString()}`);
      if (requestId === invoiceRequestRef.current) {
        setInvoices(response.data?.items || []);
        setStats(response.data?.stats || {});
      }
    } catch (error) {
      toast.error(error.message || "Unable to load invoices");
    } finally {
      if (requestId === invoiceRequestRef.current) setLoading(false);
    }
  };

  const loadNextNumber = async () => {
    try {
      const response = await apiFetch("/invoices/next-number");
      return response.data?.invoiceNumber || "Auto generated";
    } catch (_error) {
      return "Auto generated";
    }
  };

  const loadInvoice = async (id) => {
    if (!id) return;
    setLoading(true);
    try {
      const response = await apiFetch(`/invoices/${id}`);
      setSelectedInvoice(response.data);
    } catch (error) {
      toast.error(error.message || "Unable to load invoice");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const onPop = () => setRoute(getInvoiceRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    loadInvoices();
    apiFetch("/invoices/settings").then((response) => {
      invoiceSettingsRef.current = response.data;
      setInvoiceSettings(response.data);
      if (getInvoiceRoute().mode === "create" && !editingId) {
        setForm((current) => formWithSettings(current.invoiceNumber, response.data));
      }
    }).catch((error) => toast.error(error.message || "Invoice settings could not be loaded"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (route.mode === "detail") loadInvoice(route.id);
    if (route.mode === "create" && !editingId) {
      loadNextNumber().then((invoiceNumber) => setForm(formWithSettings(invoiceNumber, invoiceSettingsRef.current)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.mode, route.id]);

  const updateFilters = (patch) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    loadInvoices(next);
  };

  const startCreate = async () => {
    setEditingId("");
    setSuccessInvoice(null);
    setSelectedInvoice(null);
    setForm(formWithSettings(await loadNextNumber(), invoiceSettingsRef.current));
    navigate("/admin/invoice/create");
  };

  const startEdit = (invoice) => {
    setEditingId(invoice._id || invoice.id);
    setSuccessInvoice(null);
    setSelectedInvoice(invoice);
    setForm(invoiceToForm(invoice));
    navigate("/admin/invoice/create");
  };

  const saveInvoice = async () => {
    const validationError = validateInvoiceForm(form);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    setSaving(true);
    try {
      const payload = formToInvoicePayload({ ...form, totals });
      const response = editingId
        ? await apiFetch(`/invoices/${editingId}`, { method: "PUT", body: JSON.stringify(payload) })
        : await apiFetch("/invoices/create", { method: "POST", body: JSON.stringify(payload) });
      setSuccessInvoice(response.data);
      setSelectedInvoice(response.data);
      setEditingId(response.data?._id || response.data?.id || "");
      await loadInvoices();
      toast.success(editingId ? "Invoice updated" : "Invoice saved");
    } catch (error) {
      toast.error(error.message || "Invoice save failed");
    } finally {
      setSaving(false);
    }
  };

  const deleteInvoice = async (invoice) => {
    const id = invoice?._id || invoice?.id;
    if (!id) return;
    if (!window.confirm(`Delete invoice ${invoice.invoiceNumber}?`)) return;
    setLoading(true);
    try {
      await apiFetch(`/invoices/${id}`, { method: "DELETE" });
      setSelectedInvoice(null);
      await loadInvoices();
      navigate("/admin/invoice/history");
      toast.success("Invoice deleted");
    } catch (error) {
      toast.error(error.message || "Invoice delete failed");
    } finally {
      setLoading(false);
    }
  };

  const printInvoice = (invoice) => {
    const printable = invoice || { ...form, totals };
    const printWindow = window.open("", "_blank", "width=920,height=860");
    if (!printWindow) {
      toast.error("Popup blocked. Allow popups to print the invoice.");
      return;
    }
    printWindow.document.open();
    printWindow.document.write(invoicePrintHtml(printable));
    printWindow.document.close();
    printWindow.opener = null;
    printWindow.focus();
    const images = Array.from(printWindow.document.images || []);
    const ready = images.map((image) => image.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
          image.addEventListener("load", resolve, { once: true });
          image.addEventListener("error", resolve, { once: true });
        }));
    Promise.race([
      Promise.all(ready),
      new Promise((resolve) => window.setTimeout(resolve, 1500)),
    ]).then(() => {
      printWindow.focus();
      printWindow.print();
    });
  };

  const downloadPdf = async (invoice) => {
    const id = invoice?._id || invoice?.id;
    if (!id) {
      toast.error("Save the invoice before downloading the PDF.");
      return;
    }
    setPdfLoading(true);
    window.setTimeout(() => setPdfLoading(false), 900);
    window.open(apiUrl(`/invoices/${id}/pdf`), "_blank", "noopener,noreferrer");
  };

  const shareInvoice = async (invoice) => {
    if (!invoice) return;
    const url = absoluteApiUrl(invoice.pdfUrl || `/invoices/${invoice._id || invoice.id}/pdf`);
    try {
      if (navigator.share) {
        await navigator.share({
          title: invoice.invoiceNumber,
          text: `Invoice ${invoice.invoiceNumber} - ${formatCurrency(invoice.totals?.grandTotal)}`,
          url,
        });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast.success("Invoice PDF link copied.");
    } catch (error) {
      if (error?.name !== "AbortError") toast.error(error.message || "Unable to share invoice");
    }
  };

  const uploadLogo = async (file) => {
    if (!file) return;
    const formData = new FormData();
    formData.append("image", file);
    try {
      const response = await apiFetch("/admin/upload/image", { method: "POST", body: formData, timeout: 45000 });
      setForm((current) => ({
        ...current,
        business: {
          ...current.business,
          logoUrl: response.data?.url || "",
          logoPublicId: response.data?.publicId || "",
        },
      }));
      toast.success("Logo uploaded");
    } catch (error) {
      toast.error(error.message || "Logo upload failed");
    }
  };

  const saveSettings = async (draft) => {
    const response = await apiFetch("/invoices/settings", { method: "PUT", body: JSON.stringify(draft) });
    invoiceSettingsRef.current = response.data;
    setInvoiceSettings(response.data);
    if (route.mode === "create" && !editingId) {
      setForm((current) => ({ ...current, business: { ...current.business, ...response.data.business }, notes: response.data.notes, signatureLabel: response.data.signatureLabel, signatureUrl: response.data.signatureUrl || "" }));
    }
    setSettingsOpen(false);
    toast.success("Invoice settings saved");
  };

  const settingsButton = <button className="invoice-ghost invoice-settings-button" type="button" onClick={() => setSettingsOpen(true)}><Settings2 size={17} /> Invoice Settings</button>;
  const settingsDialog = settingsOpen && invoiceSettings && <InvoiceSettingsDialog settings={invoiceSettings} apiFetch={apiFetch} onSave={saveSettings} onClose={() => setSettingsOpen(false)} />;

  if (successInvoice && route.mode === "create") {
    return (
      <section className="invoice-module">
      <div className="invoice-settings-toolbar">{settingsButton}</div>
      <InvoiceSuccessScreen
        invoice={successInvoice}
        onDownload={() => downloadPdf(successInvoice)}
        onPrint={() => printInvoice(successInvoice)}
        onShare={() => shareInvoice(successInvoice)}
        onView={() => navigate(`/admin/invoice/${successInvoice._id || successInvoice.id}`)}
        onCreateAnother={startCreate}
        pdfLoading={pdfLoading}
      />
      {settingsDialog}
      </section>
    );
  }

  return (
    <section className="invoice-module">
      <div className="invoice-settings-toolbar">{settingsButton}</div>
      {route.mode === "dashboard" && (
        <InvoiceDashboard
          stats={stats}
          invoices={invoices.slice(0, 6)}
          loading={loading}
          onCreate={startCreate}
          onHistory={() => navigate("/admin/invoice/history")}
          onOpen={(invoice) => navigate(`/admin/invoice/${invoice._id || invoice.id}`)}
          onRefresh={() => loadInvoices()}
        />
      )}
      {route.mode === "history" && (
        <InvoiceHistory
          invoices={invoices}
          filters={filters}
          loading={loading}
          onChangeFilters={updateFilters}
          onCreate={startCreate}
          onOpen={(invoice) => navigate(`/admin/invoice/${invoice._id || invoice.id}`)}
          onEdit={startEdit}
          onDelete={deleteInvoice}
          onDownload={downloadPdf}
          onPrint={printInvoice}
        />
      )}
      {route.mode === "create" && (
        <InvoiceForm
          form={form}
          setForm={setForm}
          totals={totals}
          saving={saving}
          editing={Boolean(editingId)}
          onSave={saveInvoice}
          onCancel={() => navigate(editingId ? `/admin/invoice/${editingId}` : "/admin/invoice")}
          onPrint={() => printInvoice()}
          onUploadLogo={uploadLogo}
        />
      )}
      {route.mode === "detail" && (
        <InvoiceDetail
          invoice={selectedInvoice}
          loading={loading}
          onBack={() => navigate("/admin/invoice/history")}
          onEdit={startEdit}
          onDelete={deleteInvoice}
          onDownload={downloadPdf}
          onPrint={printInvoice}
          onShare={shareInvoice}
          pdfLoading={pdfLoading}
        />
      )}
      {settingsDialog}
    </section>
  );
}

function InvoiceSettingsDialog({ settings, apiFetch, onSave, onClose }) {
  const [draft, setDraft] = useState(() => ({ ...settings, business: { ...settings.business } }));
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    const onKeyDown = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", onKeyDown); };
  }, [onClose]);

  const setBusiness = (key, value) => setDraft((current) => ({ ...current, business: { ...current.business, [key]: value } }));
  const uploadImage = async (file, target) => {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
      toast.error("Choose an image smaller than 5 MB");
      return;
    }
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append("image", file);
      const response = await apiFetch("/admin/upload/image", { method: "POST", body: formData, timeout: 45000 });
      const url = response.data?.url;
      if (!url) throw new Error("Image upload did not return a URL");
      if (target === "signature") setDraft((current) => ({ ...current, signatureUrl: url }));
      else setBusiness("logoUrl", url);
      toast.success(target === "signature" ? "Signature ready to save" : "Logo ready to save");
    } catch (error) {
      toast.error(error.message || "Image upload failed");
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try { await onSave({ business: draft.business, notes: draft.notes, signatureLabel: draft.signatureLabel, signatureUrl: draft.signatureUrl || "" }); }
    catch (error) { toast.error(error.message || "Could not save invoice settings"); setBusy(false); }
  };

  return (
    <div className="invoice-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="invoice-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="invoice-settings-title" onSubmit={submit} tabIndex={-1} ref={dialogRef}>
        <header className="invoice-settings-head">
          <div><span className="invoice-settings-eyebrow">Invoice preferences</span><h2 id="invoice-settings-title">Invoice Settings</h2><p>These details appear on new customer invoices.</p></div>
          <button className="invoice-icon-button" type="button" onClick={onClose} aria-label="Close invoice settings"><X size={19} /></button>
        </header>
        <div className="invoice-settings-body">
          <section className="invoice-settings-section">
            <h3>Business details</h3><p>Displayed in the invoice header and Bill From area.</p>
            <div className="invoice-settings-fields">
              <label><span>Business name</span><input required maxLength={100} value={draft.business.name || ""} onChange={(event) => setBusiness("name", event.target.value)} /></label>
              <label><span>Phone number</span><input required maxLength={40} value={draft.business.contactNumber || ""} onChange={(event) => setBusiness("contactNumber", event.target.value)} /></label>
              <label><span>Email</span><input type="email" value={draft.business.email || ""} onChange={(event) => setBusiness("email", event.target.value)} /></label>
              <label><span>Website URL</span><input type="url" required value={draft.business.websiteUrl || ""} onChange={(event) => setBusiness("websiteUrl", event.target.value)} placeholder="https://www.prakashshop.in" /></label>
              <label className="wide"><span>Business address</span><textarea required rows={2} maxLength={500} value={draft.business.address || ""} onChange={(event) => setBusiness("address", event.target.value)} /></label>
              <label><span>GSTIN (optional)</span><input maxLength={30} value={draft.business.gstNumber || ""} onChange={(event) => setBusiness("gstNumber", event.target.value)} /></label>
              <label><span>Logo</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => uploadImage(event.target.files?.[0], "logo")} /></label>
              <ChooseSpaceImage disabled={busy} onSelect={(image) => setBusiness("logoUrl", image.url)} />
            </div>
            {draft.business.logoUrl && <img className="invoice-settings-logo" src={draft.business.logoUrl} alt="Invoice logo preview" />}
          </section>
          <section className="invoice-settings-section">
            <h3>Footer and signature</h3><p>Notes and signature appear above the invoice footer.</p>
            <div className="invoice-settings-fields">
              <label className="wide"><span>Notes</span><textarea rows={2} maxLength={500} value={draft.notes || ""} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} /></label>
              <label className="wide"><span>Signature label</span><input maxLength={100} value={draft.signatureLabel || ""} onChange={(event) => setDraft((current) => ({ ...current, signatureLabel: event.target.value }))} /></label>
              <label className="wide"><span>Upload signature image</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => uploadImage(event.target.files?.[0], "signature")} /></label>
              <ChooseSpaceImage disabled={busy} onSelect={(image) => setDraft((current) => ({ ...current, signatureUrl: image.url }))} />
            </div>
            <div className="invoice-settings-signature-area">
              <span>Or draw your signature</span>
              <SignaturePad onUse={(file) => uploadImage(file, "signature")} disabled={busy} />
              {draft.signatureUrl && <div className="invoice-settings-signature-preview"><img src={draft.signatureUrl} alt="Saved signature preview" /><button type="button" onClick={() => setDraft((current) => ({ ...current, signatureUrl: "" }))}>Remove signature</button></div>}
            </div>
          </section>
        </div>
        <footer className="invoice-settings-foot"><span>Applies to invoices created after saving.</span><div><button className="invoice-ghost" type="button" onClick={onClose}>Cancel</button><button className="invoice-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save Settings"}</button></div></footer>
      </form>
    </div>
  );
}

function SignaturePad({ onUse, disabled }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const point = (event) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
  };
  const start = (event) => {
    const canvas = canvasRef.current;
    canvas.setPointerCapture(event.pointerId);
    const context = canvas.getContext("2d");
    const position = point(event);
    context.strokeStyle = "#0f172a";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(position.x, position.y);
    context.lineTo(position.x + 0.1, position.y + 0.1);
    context.stroke();
    drawingRef.current = true;
    setHasInk(true);
  };
  const move = (event) => {
    if (!drawingRef.current) return;
    const position = point(event);
    const context = canvasRef.current.getContext("2d");
    context.lineTo(position.x, position.y);
    context.stroke();
  };
  const stop = () => { drawingRef.current = false; };
  const clear = () => { const canvas = canvasRef.current; canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height); setHasInk(false); };
  const useDrawing = () => canvasRef.current.toBlob((blob) => { if (blob) onUse(new File([blob], "invoice-signature.png", { type: "image/png" })); }, "image/png");
  return <div className="invoice-signature-pad"><canvas ref={canvasRef} width={800} height={200} onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} aria-label="Draw a signature" /><div><button type="button" className="invoice-ghost compact" onClick={clear} disabled={!hasInk || disabled}>Clear</button><button type="button" className="invoice-primary compact" onClick={useDrawing} disabled={!hasInk || disabled}>Use drawn signature</button></div></div>;
}

function InvoiceDashboard({ stats, invoices, loading, onCreate, onHistory, onOpen, onRefresh }) {
  const cards = [
    { label: "Total Invoices", value: stats.totalInvoices || 0, tone: "blue" },
    { label: "Paid", value: stats.paidInvoices || 0, tone: "green" },
    { label: "Pending", value: stats.pendingInvoices || 0, tone: "amber" },
    { label: "Overdue", value: stats.overdueInvoices || 0, tone: "red" },
  ];

  return (
    <div className="invoice-page-grid">
      <div className="invoice-hero glass-panel">
        <div>
          <p className="eyebrow">Invoice Management System</p>
          <h2>Generate branded invoices with live preview, themes, PDF export, and history.</h2>
          <p>Built for fast billing from desktop, tablet, and admin mobile workflows.</p>
        </div>
        <div className="invoice-hero-actions">
          <button className="invoice-primary" type="button" onClick={onCreate}>
            <Plus size={18} />
            Create Invoice
          </button>
          <button className="invoice-ghost" type="button" onClick={onHistory}>
            <FileText size={18} />
            History
          </button>
          <button className="invoice-icon-button" type="button" onClick={onRefresh} aria-label="Refresh invoices">
            <RefreshCw size={18} />
          </button>
        </div>
      </div>

      <div className="invoice-stat-grid">
        {cards.map((card) => (
          <article className={`invoice-stat-card glass-panel ${card.tone}`} key={card.label}>
            <span>{card.label}</span>
            <strong>{card.value}</strong>
            <small>This month ready</small>
          </article>
        ))}
      </div>

      <div className="invoice-two-pane">
        <div className="invoice-panel glass-panel">
          <div className="invoice-panel-head">
            <div>
              <p className="eyebrow">Recent activity</p>
              <h3>Latest Invoices</h3>
            </div>
            <button className="invoice-ghost compact" type="button" onClick={onHistory}>View All</button>
          </div>
          {loading ? <InvoiceLoading /> : null}
          {!loading && invoices.length === 0 ? <p className="muted">No invoices yet. Create the first invoice to start history.</p> : null}
          <div className="invoice-history-stack">
            {invoices.map((invoice) => (
              <InvoiceHistoryCard key={invoice._id || invoice.id} invoice={invoice} onOpen={() => onOpen(invoice)} />
            ))}
          </div>
        </div>
        <div className="invoice-panel glass-panel">
          <div className="invoice-panel-head">
            <div>
              <p className="eyebrow">Premium templates</p>
              <h3>Template System</h3>
            </div>
            <Palette size={20} />
          </div>
          <div className="invoice-template-showcase">
            {invoiceTemplates.map((template) => (
              <div className={`invoice-template-mini ${template.value}`} key={template.value}>
                <span />
                <strong>{template.label}</strong>
                <small>Live preview ready</small>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function InvoiceHistory({ invoices, filters, loading, onChangeFilters, onCreate, onOpen, onEdit, onDelete, onDownload, onPrint }) {
  return (
    <div className="invoice-page-grid">
      <div className="invoice-panel glass-panel">
        <div className="invoice-history-header">
          <div>
            <p className="eyebrow">Invoices</p>
            <h2>Invoice List / History</h2>
          </div>
          <button className="invoice-primary" type="button" onClick={onCreate}>
            <Plus size={18} />
            Create Invoice
          </button>
        </div>
        <div className="invoice-filters">
          <label className="invoice-search">
            <Search size={18} />
            <input
              value={filters.search}
              onChange={(event) => onChangeFilters({ search: event.target.value })}
              placeholder="Search invoice number, customer, phone..."
            />
          </label>
          <SelectControl
            icon={<Filter size={16} />}
            value={filters.status}
            onChange={(status) => onChangeFilters({ status })}
            options={[
              ["all", "All"],
              ["paid", "Paid"],
              ["pending", "Pending"],
              ["partial", "Partial"],
              ["overdue", "Overdue"],
            ]}
          />
          <SelectControl
            value={filters.sort}
            onChange={(sort) => onChangeFilters({ sort })}
            options={[
              ["newest", "Newest"],
              ["oldest", "Oldest"],
              ["amountHigh", "Amount high"],
              ["amountLow", "Amount low"],
              ["dueDate", "Due date"],
            ]}
          />
          <input className="invoice-filter-input" type="date" value={filters.dateFrom} onChange={(event) => onChangeFilters({ dateFrom: event.target.value })} />
          <input className="invoice-filter-input" type="date" value={filters.dateTo} onChange={(event) => onChangeFilters({ dateTo: event.target.value })} />
        </div>

        {loading ? <InvoiceLoading /> : null}
        {!loading && invoices.length === 0 ? <p className="muted">No invoices match the selected filters.</p> : null}
        <div className="invoice-history-stack">
          {invoices.map((invoice) => (
            <InvoiceHistoryCard
              key={invoice._id || invoice.id}
              invoice={invoice}
              onOpen={() => onOpen(invoice)}
              actions={
                <>
                  <button type="button" onClick={() => onEdit(invoice)}><Edit3 size={15} />Edit</button>
                  <button type="button" onClick={() => onDownload(invoice)}><Download size={15} />PDF</button>
                  <button type="button" onClick={() => onPrint(invoice)}><Printer size={15} />Print</button>
                  <button className="danger" type="button" onClick={() => onDelete(invoice)}><Trash2 size={15} />Delete</button>
                </>
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function InvoiceForm({ form, setForm, totals, saving, editing, onSave, onCancel, onPrint, onUploadLogo }) {
  const update = (path, value) => {
    setForm((current) => {
      const [section, key] = path.split(".");
      if (!key) return { ...current, [path]: value };
      return { ...current, [section]: { ...current[section], [key]: value } };
    });
  };

  const updateItem = (index, patch) => {
    setForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    }));
  };

  const addItem = () => setForm((current) => ({ ...current, items: [...current.items, emptyInvoiceItem()] }));
  const removeItem = (index) => {
    setForm((current) => ({
      ...current,
      items: current.items.length > 1 ? current.items.filter((_, itemIndex) => itemIndex !== index) : current.items,
    }));
  };

  return (
    <div className="invoice-create-grid">
      <div className="invoice-form-stack">
        <div className="invoice-panel glass-panel">
          <div className="invoice-panel-head">
            <div>
              <p className="eyebrow">{editing ? "Edit invoice" : "Create Invoice"}</p>
              <h2>Business & Customer Details</h2>
            </div>
            <button className="invoice-ghost compact" type="button" onClick={onCancel}>Cancel</button>
          </div>
          <div className="invoice-form-grid">
            <TextField label="Shop/Business Name" value={form.business.name} onChange={(value) => update("business.name", value)} required />
            <TextField label="Contact Number" value={form.business.contactNumber} onChange={(value) => update("business.contactNumber", value)} required />
            <TextField label="Email Address" value={form.business.email} onChange={(value) => update("business.email", value)} type="email" required />
            <TextField label="Website URL" value={form.business.websiteUrl} onChange={(value) => update("business.websiteUrl", value)} />
            <TextField label="GST Number (optional)" value={form.business.gstNumber} onChange={(value) => update("business.gstNumber", value)} />
            <LogoField value={form.business.logoUrl} onChange={(value) => update("business.logoUrl", value)} onUpload={onUploadLogo}
              onSelect={(image) => setForm((current) => ({
                ...current, business: { ...current.business, logoUrl: image.url, logoPublicId: image.publicId },
              }))} />
            <TextArea label="Shop Address" value={form.business.address} onChange={(value) => update("business.address", value)} required />
          </div>
        </div>

        <div className="invoice-panel glass-panel">
          <h3>Customer Details</h3>
          <div className="invoice-form-grid">
            <TextField label="Customer Name" value={form.customer.name} onChange={(value) => update("customer.name", value)} required />
            <TextField label="Phone Number" value={form.customer.phone} onChange={(value) => update("customer.phone", value)} required />
            <TextField label="WhatsApp Number" value={form.customer.whatsappNumber} onChange={(value) => update("customer.whatsappNumber", value)} />
            <TextField label="Email (optional)" value={form.customer.email} onChange={(value) => update("customer.email", value)} type="email" />
            <TextArea label="Address" value={form.customer.address} onChange={(value) => update("customer.address", value)} required />
          </div>
        </div>

        <div className="invoice-panel glass-panel">
          <h3>Invoice Details</h3>
          <div className="invoice-form-grid">
            <TextField label="Invoice Number" value={form.invoiceNumber} onChange={(value) => update("invoiceNumber", value)} readOnly />
            <TextField label="Order ID (optional)" value={form.orderId} onChange={(value) => update("orderId", value)} />
            <TextField label="Transaction ID (optional)" value={form.transactionId} onChange={(value) => update("transactionId", value)} />
            <TextField label="Invoice Date" value={form.invoiceDate} onChange={(value) => update("invoiceDate", value)} type="date" required />
            <TextField label="Due Date" value={form.dueDate} onChange={(value) => update("dueDate", value)} type="date" required />
            <SelectField
              label="Payment Status"
              value={form.paymentStatus}
              onChange={(value) => update("paymentStatus", value)}
              options={[
                ["paid", "Paid"],
                ["pending", "Pending"],
                ["partial", "Partial"],
              ]}
            />
          </div>
        </div>

        <div className="invoice-panel glass-panel">
          <div className="invoice-panel-head">
            <div>
              <h3>Product / Service Items</h3>
              <p className="muted">Totals update live as you type.</p>
            </div>
            <button className="invoice-ghost compact" type="button" onClick={addItem}>
              <Plus size={16} />
              Add Item
            </button>
          </div>
          <div className="invoice-items-stack">
            {form.items.map((item, index) => (
              <InvoiceItemCard key={index} item={item} index={index} onChange={(patch) => updateItem(index, patch)} onRemove={() => removeItem(index)} canRemove={form.items.length > 1} />
            ))}
          </div>
          <InvoiceTotals totals={totals} />
        </div>

        <div className="invoice-panel glass-panel">
          <InvoiceThemePicker
            template={form.template}
            theme={form.theme}
            onTemplateChange={(template) => update("template", template)}
            onThemeChange={(theme) => setForm((current) => ({ ...current, theme: { ...current.theme, ...theme } }))}
          />
        </div>

        <div className="invoice-panel glass-panel">
          <TextArea label="Notes" value={form.notes} onChange={(value) => update("notes", value)} />
          <TextField label="Signature Label" value={form.signatureLabel} onChange={(value) => update("signatureLabel", value)} />
          <div className="invoice-action-row">
            <button className="invoice-ghost" type="button" onClick={onPrint}>
              <Printer size={17} />
              Print Preview
            </button>
            <button className="invoice-primary" type="button" onClick={onSave} disabled={saving}>
              {saving ? <Loader2 className="spin" size={18} /> : <CheckCircle2 size={18} />}
              {saving ? "Generating..." : editing ? "Update Invoice" : "Generate Invoice"}
            </button>
          </div>
        </div>
      </div>

      <aside className="invoice-preview-sticky">
        <InvoicePreview invoice={{ ...form, totals }} />
      </aside>
    </div>
  );
}

function InvoiceItemCard({ item, index, onChange, onRemove, canRemove }) {
  const calculated = calculateInvoiceTotals([item]);
  return (
    <article className="invoice-item-card">
      <div className="invoice-item-head">
        <strong>Item {index + 1}</strong>
        <button type="button" onClick={onRemove} disabled={!canRemove} aria-label="Remove item">
          <Trash2 size={16} />
        </button>
      </div>
      <div className="invoice-item-grid">
        <TextField label="Product/Service Name" value={item.name} onChange={(value) => onChange({ name: value })} required />
        <TextField label="Quantity" value={item.quantity} onChange={(value) => onChange({ quantity: value })} type="number" min="0.01" step="0.01" />
        <TextField label="Unit Price (Rs.)" value={item.unitPrice} onChange={(value) => onChange({ unitPrice: value })} type="number" min="0" step="0.01" />
        <TextField label="Discount (Rs.)" value={item.discount} onChange={(value) => onChange({ discount: value })} type="number" min="0" step="0.01" />
        <TextField label="Tax %" value={item.taxRate} onChange={(value) => onChange({ taxRate: value })} type="number" min="0" max="100" step="0.01" />
        <div className="invoice-item-total">
          <span>Total Price</span>
          <strong>{formatCurrency(calculated.grandTotal)}</strong>
        </div>
      </div>
    </article>
  );
}

function InvoiceThemePicker({ template, theme, onTemplateChange, onThemeChange }) {
  const colorFields = [
    ["primaryColor", "Theme color"],
    ["accentColor", "Accent color"],
    ["buttonColor", "Button color"],
    ["headerColor", "Header color"],
  ];

  return (
    <div className="invoice-theme-picker">
      <div className="invoice-panel-head">
        <div>
          <p className="eyebrow">Preview & Theme</p>
          <h3>Template and Colors</h3>
        </div>
        <Palette size={20} />
      </div>
      <div className="invoice-template-grid">
        {invoiceTemplates.map((item) => (
          <button
            className={template === item.value ? "active" : ""}
            type="button"
            key={item.value}
            onClick={() => onTemplateChange(item.value)}
          >
            <span className={`template-thumb ${item.value}`} />
            {item.label}
          </button>
        ))}
      </div>
      <div className="invoice-preset-row">
        {invoiceThemePresets.map((preset) => (
          <button
            type="button"
            key={preset.name}
            className="invoice-color-preset"
            onClick={() => onThemeChange(preset)}
            aria-label={`Apply ${preset.name} theme`}
            title={preset.name}
          >
            <span style={{ background: preset.primaryColor }} />
            <span style={{ background: preset.accentColor }} />
          </button>
        ))}
      </div>
      <div className="invoice-color-grid">
        {colorFields.map(([key, label]) => (
          <label className="invoice-color-field" key={key}>
            <span>{label}</span>
            <input type="color" value={theme[key]} onChange={(event) => onThemeChange({ [key]: event.target.value })} />
            <em>{theme[key]}</em>
          </label>
        ))}
      </div>
    </div>
  );
}

function InvoicePreview({ invoice }) {
  const totals = invoice.totals || calculateInvoiceTotals(invoice.items);
  const status = displayInvoiceStatus(invoice);
  const theme = invoice.theme || invoiceThemePresets[0];
  const previewStyle = {
    "--invoice-primary": theme.primaryColor,
    "--invoice-accent": theme.accentColor,
    "--invoice-header": theme.headerColor,
    "--invoice-bg": theme.backgroundColor,
    "--invoice-text": theme.textColor,
  };

  return (
    <div className={`invoice-preview ${invoice.template || "minimal"}`} style={previewStyle}>
      <div className="invoice-preview-header">
        <div className="invoice-preview-brand">
          <PreviewLogo src={invoice.business?.logoUrl} />
          <div>
            <h3>{invoice.business?.name || "Business Name"}</h3>
            <p>{invoice.business?.address || "Business address"}</p>
            <p>{[invoice.business?.contactNumber, invoice.business?.email].filter(Boolean).join(" | ") || "Contact details"}</p>
            <p>{invoice.business?.websiteUrl || "https://www.prakashshop.in"}</p>
          </div>
        </div>
        <div className="invoice-preview-title">
          <strong>INVOICE</strong>
          <span>{invoice.invoiceNumber || "Auto generated"}</span>
          <InvoiceStatusBadge status={status} />
        </div>
      </div>

      <div className="invoice-preview-meta">
        <div>
          <span>Bill To</span>
          <strong>{invoice.customer?.name || "Customer Name"}</strong>
          <small>{invoice.customer?.address || "Customer address"}</small>
          {invoice.customer?.phone ? <small>Phone: {invoice.customer.phone}</small> : null}
          {invoice.customer?.whatsappNumber ? <small>WhatsApp: {invoice.customer.whatsappNumber}</small> : null}
          {invoice.customer?.email ? <small>Email: {invoice.customer.email}</small> : null}
        </div>
        <div>
          <span>Invoice Date</span>
          <strong>{formatDate(invoice.invoiceDate)}</strong>
          <span>Due Date</span>
          <strong>{formatDate(invoice.dueDate)}</strong>
          {(invoice.orderId || invoice.customer?.customerId) ? <><span>Order ID</span><strong>{invoice.orderId || invoice.customer.customerId}</strong></> : null}
          {invoice.transactionId ? <><span>Transaction ID</span><strong>{invoice.transactionId}</strong></> : null}
          {invoice.business?.gstNumber ? <><span>GSTIN</span><strong>{invoice.business.gstNumber}</strong></> : null}
        </div>
      </div>

      <div className="invoice-preview-table-wrap">
        <div className="invoice-preview-table">
          <div className="invoice-preview-row head">
            <span>#</span><span>Item description</span><span>Qty</span><span>Unit price</span><span>Discount</span><span>Tax</span><span>Amount</span>
          </div>
          {(invoice.items || []).map((item, index) => {
            const row = calculateInvoiceTotals([item]);
            return (
              <div className="invoice-preview-row" key={`${item.name}-${index}`}>
                <span>{index + 1}</span>
                <span>{item.name || `Item ${index + 1}`}</span>
                <span>{item.quantity || 0}</span>
                <span>{formatCurrency(item.unitPrice)}</span>
                <span>{formatCurrency(item.discount)}</span>
                <span>{Number(item.taxRate || 0)}%</span>
                <span>{formatCurrency(row.grandTotal)}</span>
              </div>
            );
          })}
        </div>
      </div>

      <InvoiceTotals totals={totals} compact />

      <div className="invoice-preview-footer">
        <p>{invoice.notes || "Thanks for choosing Us"}</p>
        <div>
          {invoice.signatureUrl ? <img className="invoice-preview-signature" src={invoice.signatureUrl} alt="Authorised signature" /> : null}
          <span />
          <small>{invoice.signatureLabel || "Authorised Signature"}</small>
        </div>
      </div>
    </div>
  );
}

function InvoiceStatusBadge({ status }) {
  const safeStatus = String(status || "pending").toLowerCase();
  return <span className={`invoice-status-badge ${safeStatus}`}>{safeStatus}</span>;
}

function InvoiceHistoryCard({ invoice, onOpen, actions }) {
  const status = displayInvoiceStatus(invoice);
  return (
    <article className="invoice-history-card">
      <button type="button" className="invoice-history-main" onClick={onOpen}>
        <span className="invoice-history-icon"><FileText size={18} /></span>
        <span>
          <strong>{invoice.invoiceNumber}</strong>
          <small>{invoice.customer?.name || "Customer"} - {formatDate(invoice.invoiceDate)}</small>
        </span>
        <b>{formatCurrency(invoice.totals?.grandTotal)}</b>
        <InvoiceStatusBadge status={status} />
      </button>
      {actions ? <div className="invoice-history-actions">{actions}</div> : null}
    </article>
  );
}

function InvoiceDetail({ invoice, loading, onBack, onEdit, onDelete, onDownload, onPrint, onShare, pdfLoading }) {
  if (loading) return <InvoiceLoading />;
  if (!invoice) {
    return (
      <div className="invoice-panel glass-panel">
        <p className="muted">Invoice not found.</p>
        <button className="invoice-ghost" type="button" onClick={onBack}>Back to history</button>
      </div>
    );
  }

  return (
    <div className="invoice-detail-grid">
      <div className="invoice-panel glass-panel">
        <div className="invoice-history-header">
          <div>
            <p className="eyebrow">Invoice Detail</p>
            <h2>{invoice.invoiceNumber}</h2>
          </div>
          <InvoiceStatusBadge status={displayInvoiceStatus(invoice)} />
        </div>
        <div className="invoice-action-row">
          <button className="invoice-ghost" type="button" onClick={onBack}>History</button>
          <button className="invoice-ghost" type="button" onClick={() => onEdit(invoice)}><Edit3 size={16} />Edit</button>
          <button className="invoice-ghost" type="button" onClick={() => onPrint(invoice)}><Printer size={16} />Print</button>
          <button className="invoice-primary" type="button" onClick={() => onDownload(invoice)} disabled={pdfLoading}>
            {pdfLoading ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
            Download PDF
          </button>
          <button className="invoice-ghost" type="button" onClick={() => onShare(invoice)}><Share2 size={16} />Share</button>
          <button className="invoice-danger" type="button" onClick={() => onDelete(invoice)}><Trash2 size={16} />Delete</button>
        </div>
        <InvoicePreview invoice={invoice} />
      </div>
      <InvoicePDFViewer invoice={invoice} />
    </div>
  );
}

function InvoicePDFViewer({ invoice }) {
  const url = apiUrl(invoice.pdfUrl || `/invoices/${invoice._id || invoice.id}/pdf`);
  return (
    <aside className="invoice-panel glass-panel invoice-pdf-viewer">
      <div className="invoice-panel-head">
        <div>
          <p className="eyebrow">PDF Preview</p>
          <h3>Downloadable Invoice</h3>
        </div>
        <Eye size={20} />
      </div>
      <iframe title="Invoice PDF" src={url} />
      <a className="invoice-primary" href={url} target="_blank" rel="noreferrer">
        <Download size={17} />
        Open PDF
      </a>
    </aside>
  );
}

function InvoiceSuccessScreen({ invoice, onDownload, onPrint, onShare, onView, onCreateAnother, pdfLoading }) {
  return (
    <div className="invoice-success glass-panel">
      <div className="invoice-success-check">
        <CheckCircle2 size={58} />
      </div>
      <h2>Invoice Generated Successfully</h2>
      <p>Your invoice has been created, saved to the database, and is ready for export.</p>
      <div className="invoice-success-summary">
        <span>Invoice Number</span><strong>{invoice.invoiceNumber}</strong>
        <span>Customer</span><strong>{invoice.customer?.name}</strong>
        <span>Total Amount</span><strong>{formatCurrency(invoice.totals?.grandTotal)}</strong>
        <span>Status</span><InvoiceStatusBadge status={displayInvoiceStatus(invoice)} />
      </div>
      <div className="invoice-action-row center">
        <button className="invoice-primary" type="button" onClick={onView}>View Invoice</button>
        <button className="invoice-ghost" type="button" onClick={onDownload} disabled={pdfLoading}>
          {pdfLoading ? <Loader2 className="spin" size={16} /> : <Download size={16} />}
          Download PDF
        </button>
        <button className="invoice-ghost" type="button" onClick={onPrint}><Printer size={16} />Print</button>
        <button className="invoice-ghost" type="button" onClick={onShare}><Share2 size={16} />Share</button>
        <button className="invoice-ghost" type="button" onClick={onCreateAnother}><Plus size={16} />Create Another</button>
      </div>
    </div>
  );
}

function InvoiceTotals({ totals, compact = false }) {
  return (
    <div className={`invoice-totals ${compact ? "compact" : ""}`}>
      <div><span>Subtotal</span><strong>{formatCurrency(totals.subtotal)}</strong></div>
      <div><span>Discount</span><strong>-{formatCurrency(totals.discountTotal)}</strong></div>
      <div><span>Tax</span><strong>{formatCurrency(totals.taxTotal)}</strong></div>
      <div className="grand"><span>Grand Total</span><strong>{formatCurrency(totals.grandTotal)}</strong></div>
    </div>
  );
}

function PreviewLogo({ src }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return src && !failed
    ? <img src={src} alt="Business logo" onError={() => setFailed(true)} />
    : <span aria-label="Business logo placeholder">PE</span>;
}

function TextField({ label, value, onChange, type = "text", required = false, readOnly = false, min, max, step }) {
  return (
    <label className="invoice-field">
      <span>{label}{required ? " *" : ""}</span>
      <input type={type} value={value ?? ""} readOnly={readOnly} min={min} max={max} step={step} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function TextArea({ label, value, onChange, required = false }) {
  return (
    <label className="invoice-field wide">
      <span>{label}{required ? " *" : ""}</span>
      <textarea value={value ?? ""} onChange={(event) => onChange(event.target.value)} rows={3} />
    </label>
  );
}

function SelectField({ label, value, onChange, options }) {
  return (
    <label className="invoice-field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([optionValue, optionLabel]) => <option value={optionValue} key={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  );
}

function SelectControl({ value, onChange, options, icon }) {
  return (
    <label className="invoice-select-control">
      {icon}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([optionValue, optionLabel]) => <option value={optionValue} key={optionValue}>{optionLabel}</option>)}
      </select>
    </label>
  );
}

function LogoField({ value, onChange, onUpload, onSelect }) {
  return (
    <div className="invoice-field">
      <span>Business Logo</span>
      <div className="invoice-logo-field">
        <span className="invoice-logo-preview">
          {value ? <img src={value} alt="" /> : <FileText size={18} />}
        </span>
        <input value={value || ""} onChange={(event) => onChange(event.target.value)} placeholder="Logo URL" />
        <label className="invoice-upload-button">
          Upload
          <input type="file" accept="image/*" onChange={(event) => onUpload(event.target.files?.[0])} />
        </label>
      </div>
      <ChooseSpaceImage onSelect={onSelect} />
    </div>
  );
}

function InvoiceLoading() {
  return (
    <div className="invoice-loading">
      <Loader2 className="spin" size={20} />
      Loading invoices...
    </div>
  );
}
