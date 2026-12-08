import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ImageIcon, Megaphone, Plus, RefreshCw, Search, Send, X } from "lucide-react";
import { ChooseSpaceImage } from "./SpacesModule";
import "./whatsapp-marketing.css";

const endpoint = "/whatsapp/admin/marketing";
const approved = new Set(["APPROVED", "ACTIVE"]);
const queueInProgress = new Set(["queued", "sending", "processing"]);
const deliveryPollLimitMs = 95_000;
const emptyDraft = { title: "", description: "", imageUrl: "", offerUrlSuffix: "", code: "" };
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const indiaNumber = /^91[6-9]\d{9}$/;
const freshConsentReasons = new Set(["no_consent", "no_opt_in", "consent_required"]);
const reasonLabels = {
  blocked: "Blocked",
  opted_out: "Opted out",
  no_consent: "Consent needed",
  no_opt_in: "Consent needed",
  consent_required: "Consent needed",
  invalid_number: "Invalid number",
  marketing_limit: "WhatsApp marketing limit",
  unsupported_market: "Unsupported market",
  unsupported_number: "Unsupported number",
};
const deliveryErrorLabels = {
  131049: "WhatsApp marketing limit",
  131050: "Recipient opted out of marketing",
};
const campaignStatusLabels = {
  awaiting_delivery: "Awaiting delivery",
  completed_with_errors: "Completed with issues",
};

const idOf = (item) => String(item?.id || item?._id || "");
const canUseTemplate = (template) => template?.canSend ?? approved.has(template?.status);

function formatRetryAfter(value) {
  const date = value && new Date(value);
  return date && Number.isFinite(+date) ? dateTime.format(date) : "";
}

function normalizeNumber(value) {
  if (!/^\+?[\d ()-]+$/.test(value)) return "";
  const digits = value.replace(/[\s()+-]/g, "");
  return !value.startsWith("+") && /^[6-9]\d{9}$/.test(digits) ? "91" + digits : digits;
}

function campaignId() {
  if (window.crypto.randomUUID) return window.crypto.randomUUID();
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function Modal({ title, subtitle, onClose, busy, children, footer }) {
  const ref = useRef(null);
  const heading = useId();
  useEffect(() => {
    const element = ref.current;
    if (!element.open) element.showModal();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = before;
    };
  }, []);

  return createPortal(
    <dialog className="wam-dialog" ref={ref} aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header className="wam-dialog-head">
        <div><h2 id={heading}>{title}</h2><p>{subtitle}</p></div>
        <button type="button" className="wam-icon" aria-label="Close campaign" onClick={onClose} disabled={busy}><X size={19} /></button>
      </header>
      <div className="wam-dialog-body">{children}</div>
      <footer className="wam-dialog-footer">{footer}</footer>
    </dialog>, document.querySelector(".admin-shell") || document.body,
  );
}

function OfferPreview({ draft, template }) {
  const previewBody = template?.bodyText || "A new offer is live at Prakash Electronics!\n\n*Offer* — {{1}}\n*Details* — {{2}}\n\nTap *View Offer* for full details and availability.";
  const text = previewBody.replace(/\{\{\s*([12])\s*\}\}/g, (_placeholder, position) => position === "1"
    ? draft.title || "Offer title" : draft.description || "Offer details appear here.");
  return (
    <section className="wam-preview" aria-label="Message preview">
      <h3>Message preview</h3>
      <div className="wam-message">
        <div className="wam-banner">
          {draft.imageUrl ? <img src={draft.imageUrl} alt="" /> : <ImageIcon size={30} aria-hidden="true" />}
        </div>
        <div className="wam-message-text">
          <p>{text.split(/(\*[^*\n]+\*)/g).map((part, index) => /^\*[^*]+\*$/.test(part)
            ? <strong key={index}>{part.slice(1, -1)}</strong> : part)}</p>
          <small>{template?.footerText ?? "Reply STOP to stop receiving offers."}</small>
        </div>
        <div className="wam-message-button">{template?.urlButtonText || "View Offer"}</div>
        {template?.copyCode && draft.code && <div className="wam-message-button">{template.copyCodeButtonText || "Copy code"} · {draft.code}</div>}
      </div>
    </section>
  );
}

function RecipientPicker({ contacts, selected, setSelected, addContact, busy }) {
  const [search, setSearch] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [inputError, setInputError] = useState("");
  const query = search.trim().toLowerCase();
  const visibleContacts = useMemo(() => contacts.filter(({ number, name }) =>
    String(name || "").toLowerCase().includes(query) || String(number).includes(query.replace(/[\s()+-]/g, ""))),
  [contacts, query]);
  const visibleEligible = visibleContacts.filter(({ eligible }) => eligible);
  const allVisibleSelected = visibleEligible.length > 0 && visibleEligible.every(({ number }) => selected.has(number));

  function toggle(number) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(number)) next.delete(number);
      else next.add(number);
      return next;
    });
  }

  function toggleVisible() {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const { number } of visibleEligible) {
        if (allVisibleSelected) next.delete(number);
        else next.add(number);
      }
      return next;
    });
  }

  function addNumber(event) {
    event.preventDefault();
    const number = normalizeNumber(phone.trim());
    if (!indiaNumber.test(number)) {
      setInputError("Enter a valid 10-digit Indian WhatsApp number.");
      return;
    }
    if (!consent) {
      setInputError("Confirm the contact gave permission to receive WhatsApp offers.");
      return;
    }
    const error = addContact(number);
    setInputError(error || "");
    if (!error) {
      setPhone("");
      setConsent(false);
      setSearch("");
    }
  }

  return (
    <section className="wam-recipients" aria-label="Recipients">
      <div className="wam-heading">
        <h3>Recipients</h3>
        <small>{selected.size} selected · {contacts.length} contacts</small>
      </div>
      <label className="wam-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Search contacts" placeholder="Search name or number" value={search}
          onChange={(event) => setSearch(event.target.value)} />
      </label>
      <div className="wam-recipient-actions">
        <label className="wam-check">
          <input type="checkbox" checked={allVisibleSelected} disabled={busy || !visibleEligible.length} onChange={toggleVisible}
            ref={(element) => { if (element) element.indeterminate = !allVisibleSelected && visibleEligible.some(({ number }) => selected.has(number)); }} />
          <span>{query ? "Select matching contacts" : "Select eligible contacts"}</span>
        </label>
        <button type="button" className="wam-text-button" onClick={() => setSelected(new Set())} disabled={busy || !selected.size}>Clear</button>
      </div>
      <ul className="wam-contact-list" aria-label="WhatsApp contacts" tabIndex={0}>
        {visibleContacts.map(({ number, name, eligible, reason, newContact, retryAfter }) => {
          const retryTime = formatRetryAfter(retryAfter);
          return (
            <li key={number}>
              <label className="wam-contact">
                <input type="checkbox" checked={eligible && selected.has(number)} disabled={!eligible || busy} onChange={() => toggle(number)} />
                <span className="wam-contact-name"><strong>{name || "WhatsApp contact"}</strong><small>+{number}</small></span>
                {(newContact || !eligible) && (
                  <span className="wam-contact-status">
                    {newContact ? "Added" : reasonLabels[reason] || reason || "Unavailable"}
                    {retryTime && <small>Check again after {retryTime}</small>}
                  </span>
                )}
              </label>
            </li>
          );
        })}
        {!visibleContacts.length && <li className="wam-empty">{query ? "No contacts match your search." : "No saved contacts on this account."}</li>}
      </ul>
      <form className="wam-add-contact" onSubmit={addNumber}>
        <div>
          <label className="wam-field">
            <span>Add mobile number</span>
            <input type="tel" inputMode="tel" value={phone} placeholder="+91" onChange={(event) => { setPhone(event.target.value); setInputError(""); }} />
          </label>
          <button className="wam-button" type="submit" disabled={busy || !phone.trim()}><Plus size={16} /> Add</button>
        </div>
        <label className="wam-check">
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>This contact agreed to receive WhatsApp offers.</span>
        </label>
        {inputError && <p className="wam-error" role="alert">{inputError}</p>}
      </form>
    </section>
  );
}

function CampaignResult({ campaign, statusError, deliveryCheckPaused }) {
  const { total, delivered = 0, awaitingDelivery = 0, failed = 0, skipped = 0, unconfirmed = 0, limited = 0 } = campaign;
  const running = queueInProgress.has(campaign.status);
  const hasLimitedRecipients = limited > 0 || campaign.recipients?.some(({ errorCode, reason }) =>
    Number(errorCode) === 131049 || reason === "marketing_limit");
  return (
    <section className="wam-result" aria-live="polite">
      <h3>{running ? "Campaign in progress" : "Campaign summary"}</h3>
      <p>{total} recipient{total === 1 ? "" : "s"}</p>
      <dl>
        <div><dt>Delivered</dt><dd>{delivered}</dd></div>
        <div><dt>Awaiting delivery</dt><dd>{awaitingDelivery}</dd></div>
        <div><dt>Failed</dt><dd>{failed}</dd></div>
        <div><dt>Skipped</dt><dd>{skipped}</dd></div>
        {unconfirmed > 0 && <div><dt>Unconfirmed</dt><dd>{unconfirmed}</dd></div>}
      </dl>
      {hasLimitedRecipients && (
        <p className="wam-notice">WhatsApp limited marketing delivery for one or more recipients (131049). Wait at least 24 hours before trying those numbers again.</p>
      )}
      {awaitingDelivery > 0 && (
        <p className="wam-muted">
          {deliveryCheckPaused || campaign.status !== "awaiting_delivery"
            ? "Delivery receipts can arrive later. Use Refresh status to check again."
            : "Waiting for delivery confirmation from WhatsApp."}
        </p>
      )}
      {statusError && <p className="wam-error" role="status">{statusError}</p>}
      {campaign.recipients?.length > 0 && (
        <ul className="wam-result-list" aria-label="Recipients who need attention">
          {campaign.recipients.map(({ number, status, reason, errorCode, retryAfter }, index) => {
            const label = deliveryErrorLabels[errorCode] || reasonLabels[reason] ||
              campaignStatusLabels[status] || status?.replace(/_/g, " ") || "Queued";
            const retryTime = formatRetryAfter(retryAfter);
            return (
              <li key={number || index}><strong>{number ? "+" + number : "WhatsApp contact"}</strong>
                <span className="wam-result-recipient-status">
                  {label}{errorCode ? " · Meta " + errorCode : ""}
                  {retryTime && <small>Check again after {retryTime}</small>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function WhatsAppMarketingModule({ offer, offers: availableOffers = [], onClose, apiFetch }) {
  const [draft, setDraft] = useState(emptyDraft);
  const [modalOpen, setModalOpen] = useState(Boolean(offer));
  const [step, setStep] = useState("recipients");
  const [requestedAccount, setRequestedAccount] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [audience, setAudience] = useState(null);
  const [audienceError, setAudienceError] = useState("");
  const [audienceLoading, setAudienceLoading] = useState(true);
  const [selected, setSelected] = useState(new Set());
  const [manual, setManual] = useState([]);
  const [campaign, setCampaign] = useState(null);
  const [campaigns, setCampaigns] = useState(null);
  const [submitError, setSubmitError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [deliveryCheckPaused, setDeliveryCheckPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const audienceAccount = useRef("");
  const request = useRef(null);
  const sending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const query = requestedAccount ? "?" + new URLSearchParams({ accountId: requestedAccount }) : "";
    setAudienceLoading(true);
    setAudienceError("");
    apiFetch(endpoint + "/audience" + query, { signal: controller.signal, cache: "no-store" }).then(({ data }) => {
      if (controller.signal.aborted) return;
      const sameAccount = audienceAccount.current === data.accountId;
      const eligible = (data.contacts || []).filter(({ eligible }) => eligible).map(({ number }) => number);
      audienceAccount.current = data.accountId;
      setAudience(data);
      if (!sameAccount) setManual([]);
      if (!sameAccount) setSelected(new Set(eligible));
    }).catch((error) => {
      if (!controller.signal.aborted) setAudienceError(error.message || "Could not load the WhatsApp audience.");
    }).finally(() => {
      if (!controller.signal.aborted) setAudienceLoading(false);
    });
    return () => controller.abort();
  }, [apiFetch, requestedAccount, refresh]);

  const activeCampaign = idOf(campaign);
  const activeAccount = audience?.accountId;
  const campaignState = campaign?.status;
  useEffect(() => {
    if (offer || !activeAccount) return undefined;
    const controller = new AbortController();
    const query = new URLSearchParams({ accountId: activeAccount });
    apiFetch(endpoint + "/campaigns?" + query, { signal: controller.signal, cache: "no-store" }).then(({ data }) => {
      if (!controller.signal.aborted && Array.isArray(data)) setCampaigns(data);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [apiFetch, offer, activeAccount, refresh, activeCampaign, campaignState]);

  useEffect(() => {
    const awaitingReceipt = campaignState === "awaiting_delivery";
    if (!activeCampaign || !activeAccount || (!queueInProgress.has(campaignState) && !awaitingReceipt)) return undefined;
    let timeout;
    const controller = new AbortController();
    const receiptTimeout = awaitingReceipt ? window.setTimeout(() => {
      controller.abort();
      window.clearTimeout(timeout);
      setStatusError("");
      setDeliveryCheckPaused(true);
    }, deliveryPollLimitMs) : undefined;
    async function updateStatus() {
      try {
        const query = new URLSearchParams({ accountId: activeAccount });
        const response = await apiFetch(endpoint + "/campaigns/" + encodeURIComponent(activeCampaign) + "?" + query,
          { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        setCampaign(response.data);
        setStatusError("");
        if (response.data?.status !== "awaiting_delivery" && !queueInProgress.has(response.data?.status)) return;
      } catch {
        if (controller.signal.aborted) return;
        setStatusError("Could not refresh the campaign. Trying again shortly.");
      }
      timeout = window.setTimeout(updateStatus, 2500);
    }
    timeout = window.setTimeout(updateStatus, 1200);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      window.clearTimeout(receiptTimeout);
    };
  }, [apiFetch, activeCampaign, activeAccount, campaignState]);

  const contacts = useMemo(() => {
    const entries = new Map((audience?.contacts || []).map((contact) => [String(contact.number), { ...contact, number: String(contact.number) }]));
    for (const number of manual) {
      const current = entries.get(number);
      if (!current || current.eligible || freshConsentReasons.has(current.reason)) {
        entries.set(number, { ...current, number, eligible: true, newContact: true });
      }
    }
    return [...entries.values()];
  }, [audience, manual]);
  const destinations = audience?.offers ?? availableOffers.filter(({ isActive, startsAt, endsAt }) =>
    isActive !== false && (!startsAt || new Date(startsAt) <= new Date()) && (!endsAt || new Date(endsAt) > new Date()));
  const currentDraft = offer ? {
    title: offer.title || "", description: (offer.description || "See the offer page for details.") +
      (offer.endsAt && Number.isFinite(+new Date(offer.endsAt))
        ? " Valid through " + new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(offer.endsAt)) + "."
        : ""),
    code: offer.code || "", imageUrl: offer.imageUrl || "/logo512.png", offerUrlSuffix: idOf(offer),
  } : { ...draft, imageUrl: draft.imageUrl || destinations.find((item) => idOf(item) === draft.offerUrlSuffix)?.imageUrl || "/logo512.png" };
  const template = audience?.template;
  const actualTemplate = !currentDraft.code.trim() && template?.copyCode ? template.noCode : template;
  const templateReady = canUseTemplate(actualTemplate);
  const offerReady = Boolean(currentDraft.title.trim() && currentDraft.offerUrlSuffix && (offer || currentDraft.description.trim()));
  const validCode = currentDraft.code.trim().length <= 20 && !/\s/.test(currentDraft.code.trim());
  const selectedNumbers = contacts.filter(({ number, eligible }) => eligible && selected.has(number)).map(({ number }) => number);
  const indiaCount = selectedNumbers.filter((number) => indiaNumber.test(number)).length;
  const indiaRate = Number(audience?.pricing?.indiaRate ?? 0.8631);
  const estimatedCost = indiaCount * indiaRate;
  const allowSend = Boolean(templateReady && offerReady && validCode && selectedNumbers.length && !busy && !audienceLoading && !audienceError);

  function addContact(number) {
    const previous = contacts.find((contact) => contact.number === number);
    if (previous?.eligible) {
      setSelected((values) => new Set([...values, number]));
      return "";
    }
    if (previous && !freshConsentReasons.has(previous.reason)) {
      if (previous.reason === "marketing_limit") {
        const retryTime = formatRetryAfter(previous.retryAfter);
        return retryTime ? "WhatsApp marketing limit. Check again after " + retryTime + "." :
          "WhatsApp marketing limit. Wait at least 24 hours before trying again.";
      }
      return reasonLabels[previous.reason] || "This contact cannot receive marketing messages.";
    }
    setManual((values) => [...values, number]);
    setSelected((values) => new Set([...values, number]));
    return "";
  }

  function chooseDestination(id) {
    const source = destinations.find((item) => idOf(item) === id);
    setDraft((previous) => ({
      ...previous,
      offerUrlSuffix: id,
      title: previous.title || source?.title || "",
      description: previous.description || source?.description || "",
      imageUrl: previous.imageUrl || source?.imageUrl || "",
      code: previous.code || source?.code || "",
    }));
  }

  function openRecipients(event) {
    event.preventDefault();
    setSubmitError("");
    setStep("recipients");
    setModalOpen(true);
    setRefresh((value) => value + 1);
  }

  function close() {
    if (sending.current) return;
    setModalOpen(false);
    if (offer) onClose?.();
  }

  async function send() {
    if (!allowSend || step !== "confirm" || sending.current) return;
    sending.current = true;
    setBusy(true);
    setSubmitError("");
    const fields = {
      accountId: activeAccount,
      ...(offer ? { offerId: idOf(offer) } : {
        title: currentDraft.title.trim(), description: currentDraft.description.trim(),
        imageUrl: currentDraft.imageUrl.trim(), offerUrlSuffix: currentDraft.offerUrlSuffix, code: currentDraft.code.trim(),
      }),
      numbers: selectedNumbers,
      newContacts: manual.filter((number) => selectedNumbers.includes(number)).map((number) => ({ number, consent: true })),
    };
    const fingerprint = JSON.stringify(fields);
    try {
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, id: campaignId() };
      const response = await apiFetch(endpoint + "/campaigns", {
        method: "POST", body: JSON.stringify({ ...fields, requestId: request.current.id }),
      });
      request.current = null;
      setCampaign(response.data);
      setStatusError("");
      setDeliveryCheckPaused(false);
      setStep("result");
    } catch (error) {
      setSubmitError(error.message || "The campaign could not be submitted. Try again.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function openCampaign(id) {
    if (busy) return;
    setBusy(true);
    setStatusError("");
    try {
      const query = new URLSearchParams({ accountId: activeAccount });
      const { data } = await apiFetch(endpoint + "/campaigns/" + encodeURIComponent(id) + "?" + query, { cache: "no-store" });
      setCampaign(data);
      setDeliveryCheckPaused(false);
      setStep("result");
      setModalOpen(true);
    } catch (error) {
      setStatusError(error.message || "Could not load the campaign.");
    } finally {
      setBusy(false);
    }
  }

  const accountPicker = audience?.accounts?.length > 0 && (
    <label className="wam-field">
      <span>WhatsApp account</span>
      <select value={requestedAccount || activeAccount} disabled={busy || audienceLoading || (modalOpen && step !== "recipients")}
        onChange={(event) => {
          setAudienceLoading(true);
          setRequestedAccount(event.target.value);
          setCampaign(null);
          setCampaigns(null);
        }}>
        {audience.accounts.map((account) => <option key={idOf(account)} value={idOf(account)}>{account.label}</option>)}
      </select>
    </label>
  );
  const approval = template && !templateReady && (
    <p className="wam-notice" role="status">
      {template.copyCode && !currentDraft.code.trim() && canUseTemplate(template)
        ? "Add an offer code or configure an approved template without a Copy code button."
        : "Template status: " + String(actualTemplate?.status || template.status || "Unknown").replace(/_/g, " ") + ". Sending is available after approval."}
    </p>
  );
  const cost = (
    <div className="wam-cost">
      <strong>{rupees.format(estimatedCost)} estimated</strong>
      <small>{indiaCount} India recipient{indiaCount === 1 ? "" : "s"} · ₹{indiaRate.toFixed(4)} per delivered message{selectedNumbers.length > indiaCount ? " · Other markets excluded" : ""}</small>
    </div>
  );
  const status = audienceError ? <p className="wam-error" role="alert">{audienceError}</p>
    : audienceLoading ? <p className="wam-muted" role="status">Loading WhatsApp contacts and template…</p>
      : !activeAccount ? <p className="wam-notice">An active WhatsApp account is required.</p> : null;

  return (
    <>
      {!offer && (
        <section className="wam-module glass-panel">
          <header className="wam-heading">
            <div><h2><Megaphone size={20} /> WhatsApp Marketing</h2><p>Create an offer message and choose your audience.</p></div>
            <button type="button" className="wam-button" disabled={audienceLoading}
              onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} /> Refresh</button>
          </header>
          {status}
          <div className="wam-compose">
            <form onSubmit={openRecipients} className="wam-draft">
              {accountPicker}
              <label className="wam-field">
                <span>Published offer link</span>
                <select required value={draft.offerUrlSuffix} onChange={(event) => chooseDestination(event.target.value)}>
                  <option value="">Choose an offer</option>
                  {destinations.map((item) => <option key={idOf(item)} value={idOf(item)}>{item.title}</option>)}
                </select>
              </label>
              <label className="wam-field">
                <span>Offer title</span>
                <input required maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              </label>
              <label className="wam-field">
                <span>Offer details</span>
                <textarea rows={3} required maxLength={600} value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
              </label>
              <label className="wam-field">
                <span>Banner image URL</span>
                <input maxLength={2000} value={draft.imageUrl} onChange={(event) => setDraft({ ...draft, imageUrl: event.target.value })} />
              </label>
              <ChooseSpaceImage onSelect={(image) => setDraft((current) => ({ ...current, imageUrl: image.url || image.previewUrl }))} />
              <label className="wam-field">
                <span>Offer code <small>Optional</small></span>
                <input maxLength={20} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value })} />
              </label>
              <button className="wam-button wam-primary" type="submit" disabled={!activeAccount || audienceLoading}><Send size={16} /> Send</button>
            </form>
            <OfferPreview draft={currentDraft} template={actualTemplate || template} />
          </div>
          {campaigns && (
            <section className="wam-history" aria-label="Recent campaigns">
              <h3>Recent campaigns</h3>
              {statusError && !modalOpen && <p className="wam-error" role="alert">{statusError}</p>}
              {campaigns.length ? <ul className="wam-result-list">
                {campaigns.map((item) => (
                  <li key={idOf(item)}>
                    <div><strong>{item.title}</strong>
                      <small>{item.createdAt && dateTime.format(new Date(item.createdAt))} · {campaignStatusLabels[item.status] || item.status?.replace(/_/g, " ")} · {item.delivered || 0}/{item.total} delivered</small>
                    </div>
                    <button type="button" className="wam-text-button" disabled={busy || audienceLoading} onClick={() => openCampaign(idOf(item))}>View details</button>
                  </li>
                ))}
              </ul> : <p className="wam-muted">No recent campaigns for this account.</p>}
            </section>
          )}
        </section>
      )}
      {modalOpen && (
        <Modal title={step === "result" ? "WhatsApp campaign" : "Send WhatsApp offer"}
          subtitle={currentDraft.title} onClose={close} busy={busy}
          footer={step === "result" ? <>
            <button type="button" className="wam-button" disabled={busy} onClick={() => openCampaign(activeCampaign)}><RefreshCw size={16} /> Refresh status</button>
            <button type="button" className="wam-button wam-primary" disabled={busy} onClick={close}><Check size={16} /> Done</button>
          </>
            : <>{cost}<div className="wam-footer-actions">
              <button type="button" className="wam-button" disabled={busy} onClick={step === "confirm" ? () => setStep("recipients") : close}>
                {step === "confirm" ? "Back" : "Cancel"}
              </button>
              <button type="button" className="wam-button wam-primary" disabled={!allowSend}
                onClick={step === "confirm" ? send : () => setStep("confirm")}>
                <Send size={16} /> {busy ? "Submitting…" : step === "confirm" ? "Confirm and send" : "Review and send"}
              </button>
            </div></>}>
          {step === "recipients" && (
            <div className="wam-recipient-layout">
              <div>
                {accountPicker}
                {status}
                {approval}
                {!offerReady && <p className="wam-notice">Complete the offer title and details, and select a published offer.</p>}
                {!validCode && <p className="wam-error" role="alert">Use an offer code of up to 20 characters without spaces.</p>}
                {activeAccount && <RecipientPicker key={activeAccount} contacts={contacts} selected={new Set(selectedNumbers)} setSelected={setSelected} addContact={addContact}
                  busy={audienceLoading || busy} />}
                {(approval || audienceError) && <button type="button" className="wam-button wam-status-refresh" onClick={() => setRefresh((value) => value + 1)}
                  disabled={audienceLoading}><RefreshCw size={15} /> Refresh status</button>}
              </div>
              <OfferPreview draft={currentDraft} template={actualTemplate || template} />
            </div>
          )}
          {step === "confirm" && (
            <section className="wam-confirmation">
              <h3>Send to {selectedNumbers.length} selected recipient{selectedNumbers.length === 1 ? "" : "s"}?</h3>
              <p>Confirm to queue this offer on {audience?.accounts?.find((account) => idOf(account) === activeAccount)?.label || "the selected account"}.</p>
              {submitError && <p className="wam-error" role="alert">{submitError}</p>}
            </section>
          )}
          {step === "result" && campaign &&
            <CampaignResult campaign={campaign} statusError={statusError} deliveryCheckPaused={deliveryCheckPaused} />}
        </Modal>
      )}
    </>
  );
}
