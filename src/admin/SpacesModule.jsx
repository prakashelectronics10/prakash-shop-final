import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Grid2X2, ImageIcon, Images, List, Pencil, Plus, RefreshCw, Search, UploadCloud, X } from "lucide-react";
import "./SpacesModule.css";

const ENDPOINT = "/admin/spaces/images";
const IMAGE_FILES = "image/jpeg,image/png,image/webp,image/avif,image/gif";
const SpacesContext = createContext(null);

export function SpacesProvider({ apiFetch, enabled, children }) {
  return <SpacesContext.Provider value={enabled ? apiFetch : null}>{children}</SpacesContext.Provider>;
}

function SpacesDialog({ title, onClose, busy, children, wide }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog ref={ref} className={`spaces-dialog ${wide ? "spaces-dialog-wide" : ""}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
      <header className="spaces-dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="spaces-icon-button" onClick={onClose} disabled={busy} aria-label="Close"><X size={19} /></button>
      </header>
      <div className="spaces-dialog-content">{children}</div>
    </dialog>, document.querySelector(".admin-shell") || document.body,
  );
}

function imageInfo(image) {
  return [image.format?.toUpperCase(), image.width && image.height ? `${image.width} × ${image.height}` : "",
    image.bytes ? `${Math.max(1, Math.round(image.bytes / 1024))} KB` : ""].filter(Boolean).join(" · ");
}

function ImageThumbnail({ image }) {
  const [failed, setFailed] = useState(false);
  return image.thumbnailUrl && !failed
    ? <img src={image.thumbnailUrl} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
    : <ImageIcon size={28} aria-hidden="true" />;
}

function ImagePreview({ image }) {
  return (
    <div className="spaces-preview">
      {image.previewUrl ? <img src={image.previewUrl} alt={image.alt || image.name} /> : <p>This asset has restricted delivery.</p>}
      <dl><div><dt>File</dt><dd>{imageInfo(image) || "Unknown format"}</dd></div>
        <div><dt>Cloudinary ID</dt><dd>{image.publicId}</dd></div>
        {image.alt && <div><dt>Alt text</dt><dd>{image.alt}</dd></div>}</dl>
    </div>
  );
}

function ImageEditor({ mode, image, onSave, onClose, pending }) {
  const [name, setName] = useState(image?.name || "");
  const [alt, setAlt] = useState(image?.alt || "");
  const [file, setFile] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [localUrl, setLocalUrl] = useState("");
  const [error, setError] = useState("");
  const replace = mode === "replace";
  const needsFile = mode !== "edit";
  useEffect(() => {
    if (!file) { setLocalUrl(""); return undefined; }
    const url = URL.createObjectURL(file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function chooseFile(event) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    if (selected.size > 5 * 1024 * 1024 || !IMAGE_FILES.split(",").includes(selected.type)) {
      event.target.value = "";
      setError("Choose a JPG, PNG, WebP, AVIF or GIF up to 5 MB.");
      setFile(null);
      return;
    }
    setError("");
    setFile(selected);
  }

  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    setError("");
    try { await onSave({ file, name: name.trim(), alt: alt.trim() }); }
    catch (failure) { setError(failure.message || "Could not save the image."); }
  }

  return (
    <form className="spaces-editor" onSubmit={submit}>
      {needsFile && (
        <label className="spaces-file">
          <UploadCloud size={22} aria-hidden="true" />
          <span>{file?.name || "Choose image"}<small>JPG, PNG, WebP, AVIF or GIF · up to 5 MB</small></span>
          <input type="file" accept={IMAGE_FILES} required onChange={chooseFile} />
        </label>
      )}
      {(localUrl || image?.thumbnailUrl) && <img className="spaces-editor-image" src={localUrl || image.thumbnailUrl} alt={localUrl ? "Selected file preview" : image.alt || image.name} />}
      {replace ? <label className="spaces-confirm">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>Replace this file everywhere it is used. The Cloudinary asset ID stays the same.</span>
      </label> : <>
        <label>Image name<input value={name} required={mode === "edit"} maxLength={120} placeholder="Defaults to the file name" onChange={(event) => setName(event.target.value)} /></label>
        <label>Alt text<input value={alt} maxLength={240} placeholder="Describe the image" onChange={(event) => setAlt(event.target.value)} /></label>
      </>}
      {error && <p role="alert" className="spaces-error">{error}</p>}
      <footer className="spaces-actions">
        <button type="button" className="spaces-button" onClick={onClose} disabled={pending}>Cancel</button>
        <button type="submit" className="spaces-button spaces-primary" disabled={pending || (needsFile && !file) || (replace && !confirmed)}>
          {pending ? "Saving…" : replace ? "Replace image" : mode === "upload" ? "Upload image" : "Save details"}
        </button>
      </footer>
    </form>
  );
}

function ImageLibrary({ apiFetch, onSelect, multiple, canSelect }) {
  const picker = Boolean(onSelect);
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState("");
  const [total, setTotal] = useState(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState(() => {
    try { return localStorage.getItem("admin-spaces-view") === "list" ? "list" : "grid"; } catch { return "grid"; }
  });
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState(new Set());
  const [modal, setModal] = useState(null);
  const loadedQuery = useRef("");
  const loadController = useRef(null);

  async function loadImages(search, cursor) {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (search) params.set("query", search);
    if (cursor) params.set("cursor", cursor);
    const queryString = params.toString();
    try {
      const response = await apiFetch(`${ENDPOINT}${queryString ? `?${queryString}` : ""}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const data = response.data;
      loadedQuery.current = search;
      setItems((old) => cursor ? [...new Map([...old, ...data.items].map((image) => [image.id, image])).values()] : data.items);
      if (!cursor) setSelected(new Set());
      setNextCursor(data.nextCursor);
      setTotal(data.total);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || "Could not load Cloudinary images.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void loadImages("");
    return () => loadController.current?.abort();
    // The library fetches once on mount, then on explicit search and refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleSelection(id) {
    setSelected((previous) => {
      const next = multiple ? new Set(previous) : new Set();
      if (previous.has(id)) next.delete(id);
      else if (next.size < 8) next.add(id);
      return next;
    });
  }

  async function useImages() {
    setPending(true);
    setError("");
    try {
      const images = await Promise.all([...selected].map(async (id) => (await apiFetch(`${ENDPOINT}/${encodeURIComponent(id)}/select`, { method: "POST" })).data));
      await onSelect(multiple ? images : images[0]);
    } catch (failure) {
      setError(failure.message || "Could not select the image.");
    } finally {
      setPending(false);
    }
  }

  async function saveImage({ file, name, alt }) {
    setPending(true);
    const { mode, image } = modal;
    const entry = image ? `${ENDPOINT}/${encodeURIComponent(image.id)}` : ENDPOINT;
    try {
      let response;
      if (mode === "edit") {
        response = await apiFetch(entry, { method: "PATCH", body: JSON.stringify({ name, alt }) });
      } else {
        const body = new FormData();
        body.append("image", file);
        if (mode === "replace") body.append("version", image.version);
        else {
          if (name) body.append("name", name);
          body.append("alt", alt);
        }
        response = await apiFetch(mode === "replace" ? `${entry}/file` : entry, {
          method: mode === "replace" ? "PUT" : "POST", body, timeout: 45000,
        });
      }
      if (mode === "upload" && !loadedQuery.current) {
        setItems((old) => [response.data, ...old.filter((item) => item.id !== response.data.id)]);
        setTotal((old) => typeof old === "number" ? old + 1 : old);
      } else if (mode !== "upload") {
        setItems((old) => old.map((item) => item.id === image.id ? response.data : item));
      }
      setNotice({ upload: "Image added to Spaces.", edit: "Image details saved.", replace: "Image replaced." }[mode]);
      setModal(null);
    } finally {
      setPending(false);
    }
  }

  const title = modal?.mode === "preview" ? modal.image.name
    : { upload: "Add image", edit: "Edit image details", replace: "Replace image" }[modal?.mode];
  return (
    <section className={`spaces-library ${picker ? "spaces-picker" : "glass-panel"}`} aria-label="Cloudinary image library">
      {!picker && <header className="spaces-heading"><div><h2>Spaces</h2><p>Browse and manage your Cloudinary images.</p></div>
        <button type="button" className="spaces-button spaces-primary" onClick={() => setModal({ mode: "upload" })}><Plus size={17} /> Add image</button></header>}
      <div className="spaces-browser-body">
        <div className="spaces-toolbar">
          <form className="spaces-search" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void loadImages(query.trim()); }}>
            <Search size={17} aria-hidden="true" /><input aria-label="Search images" placeholder="Search image names or IDs" value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
            <button type="submit" className="spaces-button">Search</button>
          </form>
          <div className="spaces-views" aria-label="View options">
            <button type="button" className="spaces-icon-button" aria-label="Card view" title="Card view" aria-pressed={view === "grid"} onClick={() => { setView("grid"); try { localStorage.setItem("admin-spaces-view", "grid"); } catch {} }}><Grid2X2 size={17} /></button>
            <button type="button" className="spaces-icon-button" aria-label="List view" title="List view" aria-pressed={view === "list"} onClick={() => { setView("list"); try { localStorage.setItem("admin-spaces-view", "list"); } catch {} }}><List size={17} /></button>
            <button type="button" className="spaces-icon-button" aria-label="Refresh images" title="Refresh images" disabled={loading} onClick={() => void loadImages(loadedQuery.current)}><RefreshCw size={16} /></button>
          </div>
        </div>
        <div className="spaces-status" aria-live="polite">
          {loading ? "Loading images…" : total === null ? "" : `${total.toLocaleString()} ${total === 1 ? "image" : "images"}`}
          {notice && <span>{notice}</span>}
        </div>
        {error && <p className="spaces-error" role="alert">{error}</p>}
        {!loading && !items.length && !error && <p className="spaces-empty">{loadedQuery.current ? "No images match your search." : "No images found."}</p>}
        <ul className={`spaces-assets spaces-${view}`}>
          {items.map((image) => (
            <li key={image.id} className={`spaces-asset ${selected.has(image.id) ? "spaces-selected" : ""}`}>
              <button type="button" className="spaces-thumb" aria-label={`Preview ${image.name}`} onClick={() => setModal({ mode: "preview", image })}>
                <ImageThumbnail key={image.thumbnailUrl} image={image} />
              </button>
              <div className="spaces-meta"><strong title={image.name}>{image.name}</strong>
                <small>{imageInfo(image) || "Image"}{!image.selectable && " · Restricted"}</small>
                {image.folder && <small className="spaces-folder" title={image.folder}>{image.folder}</small>}
              </div>
              <div className="spaces-asset-actions">
                {picker ? <button type="button" className="spaces-button" aria-pressed={selected.has(image.id)}
                  disabled={pending || !image.selectable || (canSelect && !canSelect(image))}
                  onClick={() => toggleSelection(image.id)}>{selected.has(image.id) ? <><Check size={15} /> Selected</> : "Select"}</button> : <>
                  <button type="button" className="spaces-icon-button" title="Edit details" aria-label={`Edit ${image.name}`} disabled={!image.canEdit} onClick={() => setModal({ mode: "edit", image })}><Pencil size={16} /></button>
                  <button type="button" className="spaces-button" disabled={!image.canReplace} onClick={() => setModal({ mode: "replace", image })}>Replace</button>
                </>}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <footer className="spaces-actions">
        {nextCursor && <button type="button" className="spaces-button" disabled={loading} onClick={() => void loadImages(loadedQuery.current, nextCursor)}>Load more</button>}
        {picker && <button type="button" className="spaces-button spaces-primary" disabled={pending || !selected.size} onClick={useImages}>
          {pending ? "Selecting…" : multiple ? `Use selected (${selected.size})` : "Use image"}
        </button>}
      </footer>
      {modal && <SpacesDialog title={title} onClose={() => setModal(null)} busy={pending}>
        {modal.mode === "preview" ? <ImagePreview image={modal.image} /> :
          <ImageEditor mode={modal.mode} image={modal.image} onSave={saveImage} onClose={() => setModal(null)} pending={pending} />}
      </SpacesDialog>}
    </section>
  );
}

export function ChooseSpaceImage({ onSelect, disabled, multiple, canSelect, label = "Choose from Spaces" }) {
  const apiFetch = useContext(SpacesContext);
  const [open, setOpen] = useState(false);
  if (!apiFetch) return null;
  return (
    <div className="spaces-picker-field">
      <button type="button" className="spaces-button" disabled={disabled} onClick={() => setOpen(true)}><Images size={16} /> {label}</button>
      {open && <SpacesDialog title="Choose from Spaces" onClose={() => setOpen(false)} wide>
        <ImageLibrary apiFetch={apiFetch} multiple={multiple} canSelect={canSelect}
          onSelect={async (image) => { await onSelect(image); setOpen(false); }} />
      </SpacesDialog>}
    </div>
  );
}

export default function SpacesModule() {
  const apiFetch = useContext(SpacesContext);
  return apiFetch ? <ImageLibrary apiFetch={apiFetch} /> : null;
}
