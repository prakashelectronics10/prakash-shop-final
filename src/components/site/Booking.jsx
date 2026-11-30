import { useState, useRef, useCallback, useEffect, useId } from "react";
import toast from "react-hot-toast";
import { CalendarClock, MessageCircle, ShoppingBag, Trash2, UploadCloud, Wrench, X, AlertTriangle } from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { getWhatsappHref } from "../../utils/contactDefaults";
import { apiRequest } from "../../api/client";
import { cartItemToBookingProduct, cartStockMessage, getCartStockLimit, useCart } from "../../context/CartContext";
import { Navbar } from "./Navbar";
import { Footer } from "./Footer";
import { OptimizedImage } from "./OptimizedImage";
import { BookingSuccessOverlay } from "./BookingSuccessOverlay";
import { SuggestionSheet } from "./FirstVisitSuggestions";

const initialForm = {
  fullName: "",
  customerEmail: "",
  phoneNumber: "",
  whatsappNumber: "",
  address: "",
  pincode: "",
  landmark: "",
  repairType: null,
  message: "",
};

function normalizeSelectedProduct(product = {}) {
  return {
    productId: String(product.productId || product._id || product.id || product.sourceId || "").trim(),
    productSlug: String(product.productSlug || product.slug || "").trim(),
    productName: String(product.productName || product.name || "Product").trim(),
    productCategory: String(product.productCategory || product.category || "Electronics").trim(),
    originalCategory: String(product.originalCategory || "").trim(),
    productImageUrl: String(product.productImageUrl || product.imageUrl || "").trim(),
    productDescription: String(product.productDescription || product.shortDescription || product.description || "").trim(),
    price: product.price === "" || product.price === undefined ? null : product.price,
    quantity: Math.max(1, Number.parseInt(product.quantity || 1, 10) || 1),
    stockQuantity: Number.parseInt(product.stockQuantity ?? product.availableQuantity ?? product.stock, 10) || undefined,
    sourceType: String(product.sourceType || "").trim(),
    sourceId: String(product.sourceId || product.productId || product._id || product.id || "").trim(),
    bookingSource: String(product.bookingSource || "").trim(),
  };
}

function selectedProductsRepairType(products) {
  if (!products.length) return "";
  const fromCart = products.length > 1 || products.some((product) => product.bookingSource === "cart");
  return fromCart ? "Products by Cart" : "Products";
}

function selectedProductKey(product) {
  return [
    product.sourceType,
    product.productId,
    product.productSlug,
    product.sourceId,
    product.productName,
  ].filter(Boolean).join(":");
}

function selectedProductsSummary(products) {
  if (!products.length) return {};
  const first = products[0];
  const names = products.map((product) => `${product.productName}${product.quantity > 1 ? ` x${product.quantity}` : ""}`);
  const categories = [...new Set(products.map((product) => product.productCategory).filter(Boolean))];
  return {
    productId: first.productId || first.sourceId || "",
    productSlug: first.productSlug || "",
    productName: products.length === 1 ? first.productName : `${products.length} products: ${names.slice(0, 4).join(", ")}${names.length > 4 ? "..." : ""}`,
    productCategory: products.length === 1 ? first.productCategory : categories.slice(0, 3).join(", ") || "Multiple products",
    productImageUrl: first.productImageUrl || "",
    bookingSource: products.length > 1 ? "cart" : first.bookingSource || "product-detail",
  };
}

export function Booking() {
  const { contact, products = [], loading } = useSiteData();
  const repairChatUrl = getWhatsappHref({ ...contact, whatsappMessage: "REPAIR" });
  const { items: cartItems, clearCart } = useCart();
  const [serviceSlug] = useState(() => new URLSearchParams(window.location.search).get("service")?.trim() || "");
  const selectedService = serviceSlug ? products.find((product) => product.slug === serviceSlug && product.isActive !== false) : null;
  const serviceImage = selectedService?.iconImageUrl || selectedService?.imageUrl;
  const [form, setForm] = useState(initialForm);
  const repairType = form.repairType ?? selectedService?.title ?? "";
  const [images, setImages] = useState([]);
  const [previews, setPreviews] = useState([]);
  const [status, setStatus] = useState("");
  const [emailCheck, setEmailCheck] = useState({ status: "idle", message: "" });
  const [busy, setBusy] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState([]);
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [showWhatsAppSuggestion, setShowWhatsAppSuggestion] = useState(false);
  const fileInputRef = useRef(null);
  const selectionLoadedRef = useRef(false);
  const bookingMessageId = useId();
  const bookingImageUploadId = useId();

  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const updateDigits = (key, value) => update(key, value.replace(/\D/g, "").slice(0, 10));
  const updatePincode = (value) => update("pincode", value.replace(/\D/g, "").slice(0, 6));

  useEffect(() => {
    const email = form.customerEmail.trim().toLowerCase();
    if (!email) {
      setEmailCheck({ status: "idle", message: "" });
      return undefined;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setEmailCheck({ status: "invalid", message: "Invalid email address" });
      return undefined;
    }

    let active = true;
    setEmailCheck({ status: "checking", message: "Verifying email..." });
    const timer = window.setTimeout(async () => {
      try {
        const response = await apiRequest("/public/validate-email", {
          method: "POST",
          body: JSON.stringify({ email }),
          cache: "no-store",
          timeout: 8000,
        });
        if (!active) return;
        setEmailCheck({
          status: response.valid ? "valid" : "invalid",
          message: response.message || (response.valid ? "Email verified" : "Invalid email address"),
        });
      } catch (error) {
        if (!active) return;
        setEmailCheck({ status: "invalid", message: error.message || "Invalid email address" });
      }
    }, 650);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [form.customerEmail]);

  useEffect(() => {
    if (serviceSlug || selectionLoadedRef.current) return;
    selectionLoadedRef.current = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const cartBooking = JSON.parse(sessionStorage.getItem("selectedCartBooking") || "null");
      const cartBookingProducts = Array.isArray(cartBooking?.products) ? cartBooking.products : [];
      const singleProduct = JSON.parse(sessionStorage.getItem("selectedProjectPartBooking") || "null");
      const products = cartBookingProducts.length
        ? cartBookingProducts
        : params.get("source") === "cart" && cartItems.length
          ? cartItems.map(cartItemToBookingProduct)
          : singleProduct?.productName
            ? [singleProduct]
            : [];

      const normalizedProducts = products.map(normalizeSelectedProduct).filter((product) => product.productName);
      if (!normalizedProducts.length) return;
      setSelectedProducts(normalizedProducts);
      setForm((current) => ({
        ...current,
        repairType: current.repairType || selectedProductsRepairType(normalizedProducts),
      }));
    } catch (_error) {
      setSelectedProducts([]);
    }
  }, [cartItems, serviceSlug]);

  const removeSelectedProduct = (productToRemove) => {
    const removeKey = selectedProductKey(productToRemove);
    setSelectedProducts((current) => {
      const next = current.filter((product) => selectedProductKey(product) !== removeKey);
      if (next.length) {
        sessionStorage.setItem("selectedCartBooking", JSON.stringify({
          bookingSource: next.length > 1 ? "cart" : next[0].bookingSource || "product-detail",
          products: next,
          updatedAt: new Date().toISOString(),
        }));
      } else {
        sessionStorage.removeItem("selectedCartBooking");
        sessionStorage.removeItem("selectedProjectPartBooking");
      }

      setForm((formState) => {
        if (!["Products", "Products by Cart"].includes(formState.repairType)) return formState;
        return {
          ...formState,
          repairType: next.length ? selectedProductsRepairType(next) : "",
        };
      });

      return next;
    });
  };

  const processFiles = useCallback((files) => {
    const filesArray = Array.from(files);
    const validFiles = filesArray.filter(file => {
      // Check file type
      if (!file.type.startsWith('image/')) {
        setStatus(`File ${file.name} is not an image`);
        setTimeout(() => setStatus(""), 3000);
        return false;
      }
      // Check file size (5MB limit)
      if (file.size > 5 * 1024 * 1024) {
        setStatus(`File ${file.name} is too large (max 5MB)`);
        setTimeout(() => setStatus(""), 3000);
        return false;
      }
      return true;
    });
    const remainingSlots = 8 - images.length;
    const filesToAdd = validFiles.slice(0, remainingSlots);

    if (validFiles.length > remainingSlots) {
      setStatus(`Only ${remainingSlots} more image${remainingSlots > 1 ? 's' : ''} can be added (max 8 total)`);
      setTimeout(() => setStatus(""), 3000);
    }

    const newImages = [...images, ...filesToAdd];
    const newPreviews = [...previews, ...filesToAdd.map(file => URL.createObjectURL(file))];

    setImages(newImages);
    setPreviews(newPreviews);
  }, [images, previews]);

  const previewsRef = useRef(previews);
  previewsRef.current = previews;

  useEffect(() => () => {
    previewsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch (_error) {
        // ignore
      }
    });
  }, []);

  const revokeAllPreviews = useCallback((urls) => {
    (urls || []).forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch (_error) {
        // ignore
      }
    });
  }, []);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      processFiles(files);
    }
  }, [processFiles]);

  const validateBookingForm = () => {
    if (serviceSlug && !selectedService) return false;
    if (!form.address.trim()) {
      setStatus("Location / address is required.");
      return false;
    }
    if (!/^\d{10}$/.test(form.phoneNumber)) {
      setStatus("Phone number must be exactly 10 digits.");
      return false;
    }
    if (!/^[6-9]\d{9}$/.test(form.whatsappNumber)) {
      setStatus("WhatsApp number must be a valid 10-digit number.");
      return false;
    }
    if (emailCheck.status === "checking") {
      setStatus("Please wait while we verify your email address.");
      return false;
    }
    if (emailCheck.status !== "valid") {
      setStatus(emailCheck.message || "Invalid email address");
      return false;
    }
    if (!/^\d{6}$/.test(form.pincode)) {
      setStatus("Pincode must be exactly 6 digits.");
      return false;
    }
    const invalidStockProduct = selectedProducts.find((product) => {
      const limit = getCartStockLimit(product);
      return limit < 1 || Number(product.quantity || 1) > limit;
    });
    if (invalidStockProduct) {
      setStatus(`${invalidStockProduct.productName}: ${cartStockMessage(invalidStockProduct)}`);
      return false;
    }
    return true;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setStatus("");
    if (!validateBookingForm()) return;
    setBusy(true);
    try {
      const payload = new FormData();
      Object.entries({ ...form, repairType }).forEach(([key, value]) => payload.append(key, value));
      if (selectedService) payload.append("serviceSlug", selectedService.slug);
      if (selectedProducts.length) {
        const summary = selectedProductsSummary(selectedProducts);
        payload.append("products", JSON.stringify(selectedProducts));
        payload.append("productId", summary.productId || "");
        payload.append("productSlug", summary.productSlug || "");
        payload.append("productName", summary.productName || "");
        payload.append("productCategory", summary.productCategory || "");
        payload.append("productImageUrl", summary.productImageUrl || "");
        payload.append("bookingSource", summary.bookingSource || "product-detail");
      }
      images.forEach((image) => payload.append("images", image));
      await apiRequest("/public/bookings", { method: "POST", body: payload });
      const source = new URLSearchParams(window.location.search).get("source");
      const isCartBooking = source === "cart" || selectedProducts.length > 1 || selectedProducts.some((product) => product.bookingSource === "cart");
      revokeAllPreviews(previews);
      setForm(initialForm);
      setImages([]);
      setPreviews([]);
      setSelectedProducts([]);
      setEmailCheck({ status: "idle", message: "" });
      if (!serviceSlug) {
        sessionStorage.removeItem("selectedProjectPartBooking");
        sessionStorage.removeItem("selectedCartBooking");
        if (isCartBooking) clearCart();
      }
      setStatus("Booking confirm ho gayi. WhatsApp confirmation aapko jald bheji jayegi.");
      toast.success("Booking confirmed. WhatsApp par confirmation jald milegi.", { id: "booking-submit" });
      setShowSuccessAnimation(true);
    } catch (error) {
      setStatus(error.message || "Unable to submit booking.");
      toast.error(error.message || "Unable to submit booking.", { id: "booking-submit" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="App">
      <Navbar />
      <BookingSuccessOverlay
        open={showSuccessAnimation}
        onDone={() => setShowSuccessAnimation(false)}
      />
      {showWhatsAppSuggestion && (
        <SuggestionSheet
          suggestion="whatsapp"
          whatsappHref={repairChatUrl}
          onDismiss={() => setShowWhatsAppSuggestion(false)}
        />
      )}
      <main className="relative min-h-screen overflow-hidden pt-32 pb-20">
        <div className="pointer-events-none absolute left-1/2 top-20 hidden h-96 w-[80%] -translate-x-1/2 rounded-full bg-gradient-primary opacity-20 blur-3xl md:block" />
        <div className="relative mx-auto grid max-w-6xl gap-8 px-4 lg:grid-cols-[0.8fr_1.2fr] lg:items-start">
          <aside className="rounded-3xl glass-strong border-glow p-6 shadow-elegant">
            <span className="inline-flex rounded-full glass px-4 py-1.5 text-xs font-medium text-accent">
              Repair Booking
            </span>
            <h1 className="mt-5 font-display text-4xl font-bold leading-tight sm:text-5xl">
              Book your <span className="text-gradient">repair</span> or <span className="text-gradient">Services</span> with ease
            </h1>
            <p className="mt-4 text-muted-foreground">
              Share your contact details, location, repair type and a photo. The booking time is recorded automatically.
            </p>
            {repairChatUrl && (
              <button
                type="button"
                aria-haspopup="dialog"
                className="mt-4 inline-flex items-center gap-2 rounded-xl border px-4 py-2 font-semibold disabled:opacity-60"
                onClick={() => setShowWhatsAppSuggestion(true)}
                disabled={busy || showSuccessAnimation}
              >
                <MessageCircle size={18} aria-hidden="true" /> Book a repair on WhatsApp
              </button>
            )}
            <div className="mt-5 flex items-start gap-3 rounded-2xl border p-4 text-sm" style={{ backgroundColor: "rgba(250, 31, 31, 0.51)", borderColor: "rgb(251, 57, 36)", color: "#92400e" }}>
              <span className="inline-flex w-8 items-center justify-center rounded-full text-amber-900" style={{ backgroundColor: "rgba(255, 0, 0, 0.95)", color: "#fff", padding: "6px" }}>
                <AlertTriangle className="h-4 w-4" />
              </span>
              <div>
                <p className="font-semibold" style={{ color: "#fb7070" }}>Warning</p>
                <p style={{ color: "white" }}>Enter your valid email address to receive booking confirmation and updates.</p>
              </div>
            </div>
            <div className="mt-6 flex items-center gap-3 rounded-2xl glass p-4 text-sm text-muted-foreground">
              <CalendarClock className="h-5 w-5 text-accent" />
              {new Date().toLocaleString("en-IN", {
                weekday: "long",
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
            
            {selectedProducts.length > 0 && (
              <div className="booking-products-preview">
                <div className="booking-products-preview-head">
                  <span>Selected Products</span>
                  <strong>{selectedProducts.reduce((sum, product) => sum + product.quantity, 0)} item{selectedProducts.reduce((sum, product) => sum + product.quantity, 0) > 1 ? "s" : ""}</strong>
                </div>
                <div className="booking-products-preview-list">
                  {selectedProducts.map((product) => (
                    <article className="booking-product-preview-card" key={selectedProductKey(product)}>
                      {product.productImageUrl ? (
                        <OptimizedImage src={product.productImageUrl} alt={product.productName} width={72} height={72} className="h-16 w-16 rounded-xl object-contain bg-white/5" />
                      ) : (
                        <span className="grid h-16 w-16 place-items-center rounded-xl bg-white/10"><ShoppingBag className="h-6 w-6 text-accent" /></span>
                      )}
                      <div>
                        <strong>{product.productName}</strong>
                        <small>{product.productCategory}{product.originalCategory ? ` / ${product.originalCategory}` : ""}</small>
                        <span>Qty {product.quantity}</span>
                        <span>{cartStockMessage(product)}</span>
                      </div>
                      <button
                        className="booking-product-unselect"
                        type="button"
                        onClick={() => removeSelectedProduct(product)}
                        aria-label={`Remove ${product.productName} from booking`}
                        title="Remove product"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </article>
                  ))}
                </div>
            
              </div>
            )}
          </aside>

          <form onSubmit={submit} className="rounded-3xl glass-strong border-glow p-5 shadow-elegant md:p-8">
            {selectedService ? (
              <div className="mb-5 flex items-center gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-3">
                <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-white text-blue-700">
                  {serviceImage ? (
                    <OptimizedImage src={serviceImage} alt="" width={48} height={48} maxWidth={144} className="h-12 w-12 object-cover" />
                  ) : <Wrench className="h-5 w-5" aria-hidden="true" />}
                </div>
                <div className="min-w-0 break-words">
                  <p className="text-xs font-semibold text-blue-700">Selected service</p>
                  <p className="mt-0.5 font-semibold text-slate-900">{selectedService.title}</p>
                </div>
              </div>
            ) : serviceSlug && (
              <p className="mb-5 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-slate-700" role="status">
                {loading ? "Loading your selected service…" : <>This service is unavailable. <a className="font-semibold text-blue-700 underline" href="/#services">Choose another service</a>.</>}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full Name" placeholder="e.g. Rahul kumar" value={form.fullName} onChange={(v) => update("fullName", v)} required />
              <div>
                <Field label="Email" type="email" placeholder="name@example.com" value={form.customerEmail} onChange={(v) => update("customerEmail", v)} required />
                {emailCheck.message && (
                  <p className={`mt-2 text-xs ${emailCheck.status === "valid" ? "text-emerald-400" : "text-red-300"}`}>
                    {emailCheck.message}
                  </p>
                )}
              </div>
              <Field label="Phone Number" type="tel" inputMode="numeric" maxLength={10} pattern="\d{10}" placeholder="10 digit mobile number" value={form.phoneNumber} onChange={(v) => updateDigits("phoneNumber", v)} required />
              <Field label="WhatsApp Number" type="tel" inputMode="numeric" maxLength={10} pattern="\d{10}" placeholder="10 digit WhatsApp number" value={form.whatsappNumber} onChange={(v) => updateDigits("whatsappNumber", v)} required />
              <Field label="What do you want Repair or Service?" value={repairType} onChange={(v) => update("repairType", v)} placeholder="Fan, induction, torch..." required />
            </div>
            <div className="mt-4">
              <Field
                label="Location / Address"
                value={form.address}
                placeholder="Area, city or delivery address"
                onChange={(value) => update("address", value)}
                required
              />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                label="Pincode"
                type="tel"
                inputMode="numeric"
                maxLength={6}
                pattern="\d{6}"
                placeholder="6 digit PIN code"
                value={form.pincode}
                onChange={updatePincode}
                required
              />
              <Field
                label="Landmark"
                placeholder="e.g. Near main road, opposite school"
                value={form.landmark}
                onChange={(value) => update("landmark", value)}
              />
            </div>
            <div className="mt-4">
              <label htmlFor={bookingMessageId} className="mb-2 block text-sm font-medium text-muted-foreground">Message (Optional)</label>
              <textarea
                id={bookingMessageId}
                value={form.message}
                placeholder="Describe the issue or any specific instructions..."
                onChange={(event) => update("message", event.target.value)}
                rows={4}
                className="w-full rounded-xl glass border border-border bg-transparent px-4 py-3 text-sm outline-none transition-colors focus:border-primary"
              />
            </div>
            <div className="mt-4">
              <label htmlFor={bookingImageUploadId} className="mb-2 block text-sm font-medium text-muted-foreground">
                Image Upload ({images.length}/8)
              </label>
              <div
                className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl glass border border-dashed p-5 text-center transition-[transform,opacity,border-color,background-color] duration-300 ${isDragging
                    ? "border-primary bg-primary/10 scale-[1.02]"
                    : "border-primary/40 hover:border-primary/60"
                  }`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label="Upload repair images"
              >
                <UploadCloud className={`h-8 w-8 transition-colors ${isDragging ? "text-primary animate-bounce" : "text-accent"}`} />
                <span className="text-sm text-muted-foreground">
                  {images.length > 0 ? `${images.length} image${images.length > 1 ? 's' : ''} selected` :
                    isDragging ? "Drop images here..." : "Upload repair images (max 8) - Drag & drop or click to browse"}
                </span>
                <input
                  id={bookingImageUploadId}
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    const files = event.target.files;
                    if (files.length > 0) {
                      processFiles(files);
                    }
                  }}
                />
              </div>

              {previews.length > 0 && (
                <div className="mt-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {previews.map((preview, index) => (
                      <div key={index} className="relative group">
                        <OptimizedImage
                          src={preview}
                          alt={`Repair upload ${index + 1}`}
                          width={160}
                          height={112}
                          loading="eager"
                          fallbackSrc={null}
                          className="w-full h-24 sm:h-28 object-cover rounded-xl transition-opacity duration-300 group-hover:opacity-70"
                        />
                        <button
                          type="button"
                          aria-label={`Remove repair image ${index + 1}`}
                          title={`Remove repair image ${index + 1}`}
                          onClick={() => {
                            const newImages = images.filter((_, i) => i !== index);
                            const newPreviews = previews.filter((_, i) => i !== index);
                            setImages(newImages);
                            setPreviews(newPreviews);
                            URL.revokeObjectURL(preview);
                          }}
                          className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                        >
                          <div className="bg-red-500 text-white rounded-full p-2 shadow-lg">
                            <X className="h-4 w-4" />
                          </div>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={
                busy
                || Boolean(serviceSlug && !selectedService)
                || emailCheck.status === "checking"
                || emailCheck.status !== "valid"
                || form.pincode.length !== 6
                || !form.address.trim()
              }
              className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-gradient-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground shadow-glow transition-transform hover:scale-[1.02] disabled:opacity-60"
            >
              {busy ? "Submitting..." : "Submit Booking"}
            </button>
            {status && <p className="mt-4 text-center text-sm text-muted-foreground">{status}</p>}
          </form>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function Field({ label, value, onChange, placeholder = "", required = false, type = "text", inputMode, maxLength, pattern }) {
  const fieldId = useId();
  return (
    <div>
      <label htmlFor={fieldId} className="mb-2 block text-sm font-medium text-muted-foreground">
        {label}{required ? <span className="text-red-400" aria-hidden="true"> *</span> : null}
      </label>
      <input
        id={fieldId}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        required={required}
        inputMode={inputMode}
        maxLength={maxLength}
        pattern={pattern}
        className="w-full rounded-xl glass border border-border bg-transparent px-4 py-3 text-sm outline-none transition-colors focus:border-primary"
      />
    </div>
  );
}
