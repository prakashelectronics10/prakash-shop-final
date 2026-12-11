import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

const ListingContext = createContext(null);

export function ListingDrafts({ kind, form, setForm, apiFetch, categories, uploading = false, children }) {
  return (
    <ListingContext.Provider value={{ kind, form, setForm, apiFetch, categories, uploading }}>
      {children}
    </ListingContext.Provider>
  );
}

function sourceFor(form, imageUrl) {
  const photo = imageUrl || form.imageUrl || form.images?.[0]?.url || form.iconImageUrl || "";
  return { name: (form.name || form.title || "").trim().slice(0, 500), imageUrl: photo };
}

function valueFor(form, field, imageUrl) {
  return field === "imageAlt" ? form.images?.find((item) => item.url === imageUrl)?.alt : form[field];
}

function listingFacts(form, categories, field) {
  const category = categories
    ? categories.find((item) => item._id === form.category)?.name || form.categoryName
    : form.category;
  const specifications = (form.specifications || []).filter((row) => row.label && row.value)
    .map((row) => `${row.label}: ${row.value}`).concat(form.attributeText || "").join("\n").trim();
  const facts = { category, brand: form.brand || form.subCategory, model: form.modelNumber, warranty: form.warranty,
    specifications, shortDescription: form.shortDescription, description: form.description, highlights: form.highlights };
  return Object.fromEntries(Object.entries(facts).filter(([key, value]) => value && key !== field)
    .map(([key, value]) => [key, value.slice(0, 2000)]));
}

export function DraftLabel({ field, imageUrl, htmlFor, children }) {
  const editor = useContext(ListingContext);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const active = useRef(false);
  useEffect(() => () => { active.current = false; }, []);
  const label = <label htmlFor={htmlFor}>{children}</label>;
  if (!editor || !field) return label;

  const { kind, form, setForm, apiFetch, categories, uploading } = editor;
  const source = sourceFor(form, imageUrl);
  const ready = Boolean(source.name || source.imageUrl) && !uploading;
  async function generate() {
    if (active.current || !ready) return;
    active.current = true;
    setPending(true);
    setFeedback("");
    const original = valueFor(form, field, imageUrl);
    try {
      const result = await apiFetch(`/admin/listing-drafts/${kind}`, {
        method: "POST", timeout: 35000,
        body: JSON.stringify({ field, ...source, facts: listingFacts(form, categories, field) }),
      });
      if (!active.current) return;
      const draft = result.data.draft;
      setForm((current) => {
        const now = sourceFor(current, imageUrl);
        if (valueFor(current, field, imageUrl) !== original || now.name !== source.name || now.imageUrl !== source.imageUrl) return current;
        if (field === "imageAlt") {
          return { ...current, images: current.images.map((item) => item.url === imageUrl ? { ...item, alt: draft } : item) };
        }
        return { ...current, [field]: draft };
      });
    } catch (error) {
      if (active.current) setFeedback(error.details?.draftHint || error.message || "Could not generate a draft. Try again.");
    } finally {
      if (active.current) { active.current = false; setPending(false); }
    }
  }
  return (
    <div className="listing-draft-label">
      {label}
      <button type="button" className="listing-draft-button" onClick={generate} disabled={pending || !ready}
        aria-label={`Generate ${children} with AI`} aria-busy={pending}
        title={uploading ? "Waiting for the photo upload" : ready ? `Generate ${children} with AI` : "Enter a name or upload a photo first"}>
        {pending ? <Loader2 size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
        {pending ? "Writing…" : "AI"}
      </button>
      {feedback && <span role="alert" className="listing-draft-error">{feedback}</span>}
    </div>
  );
}

export function GalleryAltField({ image, onChange }) {
  const id = useId();
  return (
    <div className="field">
      <DraftLabel field="imageAlt" imageUrl={image.url} htmlFor={id}>Image description</DraftLabel>
      <input id={id} value={image.alt || ""} onChange={(event) => onChange(event.target.value)}
        placeholder="Accessible image description" />
    </div>
  );
}
