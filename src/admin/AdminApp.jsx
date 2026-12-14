import { useEffect, useId, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  BadgePercent,
  BrainCircuit,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  LayoutDashboard,
  ChartNoAxesCombined,
  Link2,
  LogOut,
  Mail,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { applyDynamicWebSettings } from "../context/SiteDataContext";
import { getIcon } from "../components/site/iconMap";
import { galleryItemsForSave, moveGalleryItem } from "../utils/gallery";
import { buildPricingPayload, formatINR, resolveProductPricing } from "../utils/productPricing";
import { getDefaultServiceWhatsAppDraft, SERVICE_WHATSAPP_DRAFT_LIMIT } from "../utils/serviceWhatsAppDraft";
import InvoiceModule from "./InvoiceModule";
import AnalyticsModule from "./AnalyticsModule";
import { ProductAnalyticsButton } from "./ProductAnalytics";
import ManageWhatsAppModule from "./ManageWhatsAppModule";
import WhatsAppMarketingModule from "./WhatsAppMarketingModule";
import OrdersModule from "./OrdersModule";
import ProductReviewsModule from "./ProductReviewsModule";
import AdminToggle from "./AdminToggle";
import AdminFormModal from "./AdminFormModal";
import { DraftLabel, GalleryAltField, ListingDrafts } from "./ListingDrafts";
import { ShopCategoryField, getShopCategoryOptions } from "./ShopCategoryField";
import SpacesModule, { ChooseSpaceImage, SpacesProvider } from "./SpacesModule";
import ProductVariantsManager from "./ProductVariantsManager";
import { ProductAttributesEditor, productAttributePayload, productAttributeRows } from "./ProductAttributesEditor";
import { GalleryPreview, GalleryRatioSelect } from "./GalleryPreview";
import "./AdminApp.css";

const API_BASE = process.env.REACT_APP_API_URL || process.env.VITE_API_URL || "/api";
const MIN_STOCK_QUANTITY = 0;
const MAX_STOCK_QUANTITY = 9999;
const ADMIN_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);
const ADMIN_IMAGE_SIZE_LIMIT = 5 * 1024 * 1024;
const ADMIN_ROUTE = "/prakash-control-panel@1999";

function createEmptyAdminData() {
  return {
    dashboard: null,
    products: [],
    categories: [],
    hero: null,
    contact: null,
    offers: [],
    coupons: [],
    bookings: [],
    admins: [],
    notificationEmails: [],
    content: [],
    projectParts: [],
    shopProducts: [],
    shopProductCategories: [],
    projectSliders: [],
    brandsSlider: [],
    autoSlider: { banners: [], products: [] },
    metaCatalog: null,
    webSettings: null,
    pulseAIInstructions: [],
    pulseAIUnavailableDemandSettings: {
      minimumUniqueCustomers: 7,
      trackingPeriodHours: 168,
      trackedDemands: 0,
    },
  };
}

function syncAdminPricingForm(prev, patch) {
  const next = { ...prev, ...patch };
  const pricing = buildPricingPayload({
    mrp: next.mrp,
    discountPercent: next.discountPercent,
    price: next.price,
  });
  return {
    ...next,
    mrp: pricing.mrp ?? "",
    discountPercent: pricing.discountPercent ?? "",
    price: pricing.price ?? "",
  };
}

function formatAdminPriceDetail(product = {}) {
  const pricing = resolveProductPricing(product);
  if (pricing.price === null && pricing.mrp === null) return "Not set";
  if (pricing.showMrp) {
    return `MRP ${formatINR(pricing.mrp)} → ${formatINR(pricing.price)}${pricing.showDiscount ? ` (−${pricing.discountPercent}%)` : ""}`;
  }
  return formatINR(pricing.price ?? pricing.mrp);
}

const sectionCards = [
  { key: "analytics", label: "Analytics", note: "Website performance, Android users and messaging spend", superOnly: true },
  { key: "admins", label: "Admins", note: "Manage admin accounts", superOnly: true },
  { key: "pulseAI", label: "Pulse AI Instructions", note: "Train live responses with editable behavior rules" },
  { key: "manageWhatsApp", label: "Manage WhatsApp", note: "Business accounts, greeting messages, and Cloud API" },
  { key: "marketing", permission: "manageWhatsApp", label: "Marketing", note: "WhatsApp campaigns and recipients" },
  { key: "notificationEmails", label: "Email Notifications", note: "Booking and Pulse AI demand-alert recipients", superOnly: true },
  { key: "bookings", label: "Bookings", note: "Repair requests and status" },
  { key: "orders", label: "Orders", note: "Paid orders, delivery details and status" },
  { key: "productReviews", label: "Ratings and reviews", note: "Moderate verified product reviews" },
  { key: "invoice", permission: "invoices", label: "Invoice", note: "Create invoices, PDFs, and billing history" },
  { key: "offers", label: "Offers", note: "Image and short offer cards" },
  { key: "coupons", label: "Coupons & offers", note: "Public offers and private checkout coupons" },
  { key: "shopHighlights", label: "Shop Highlights", note: "Sticky linked image cards" },
  { key: "services", label: "Our Services", note: "Service/product cards" },
  { key: "spaces", label: "Spaces", note: "Manage and reuse Cloudinary images" },
  { key: "gallery", label: "Gallery", note: "Website gallery photos" },
  { key: "testimonials", label: "Testimonials", note: "Customer reviews" },
  { key: "featuredRepairs", label: "Featured Repairs", note: "Highlighted repair cards" },
  { key: "shopProducts", label: "Shop Products", note: "Public product shop catalog" },
  { key: "shopCategories", permission: "shopProducts", label: "Shop Categories", note: "Manage category names and app images" },
  { key: "autoSliderBanners", label: "AutoSlider Banner", note: "Hero banners and allowed products" },
  { key: "projectParts", label: "Wiring Accessories", note: "Wiring products catalog with brands" },
  { key: "projectSliders", label: "Wiring Accessories Slider", note: "Public page carousel images" },
  { key: "brandsSlider", label: "Brands Slider", note: "Homepage brand logo marquee" },
  { key: "about", label: "About Page", note: "Prakash Electronics reasons cards" },
  { key: "aboutShowcase", permission: "about", label: "About Stories", note: "Desktop circular story cards" },
  { key: "footer", label: "Footer Management", note: "Footer links and map URLs" },
  { key: "webSettings", label: "Web Settings", note: "OG image, favicon, and meta assets" },
];

const editablePermissions = sectionCards
  .filter((item) => !item.superOnly)
  .reduce((permissions, item) => {
    const key = item.permission || item.key;
    if (!permissions.some((permission) => permission.key === key)) {
      permissions.push({ key, label: item.label });
    }
    return permissions;
  }, []);

function canAccessSection(admin, key) {
  if (!admin) return false;
  if (admin.isSuperAdmin) return true;
  if (key === "admins" || key === "analytics") return false;
  const section = sectionCards.find((item) => item.key === key);
  return (admin.permissions || []).includes(section?.permission || key);
}

function visibleSections(admin) {
  return sectionCards.filter((item) => canAccessSection(admin, item.key));
}

const contentKeys = [
  "navbar",
  "shopHighlights",
  "servicesSection",
  "stats",
  "testimonials",
  "gallery",
  "about",
  "aboutShowcase",
  "contactSection",
  "footer",
  "featuredCarousel",
];

const socialIconOptions = [
  { value: "Youtube", label: "YouTube" },
  { value: "Instagram", label: "Instagram" },
  { value: "Facebook", label: "Facebook" },
  { value: "Twitter", label: "Twitter / X" },
  { value: "Whatsapp", label: "WhatsApp" },
  { value: "Linkedin", label: "LinkedIn" },
  { value: "Telegram", label: "Telegram" },
  { value: "Website", label: "Website" },
  { value: "Mail", label: "Email" },
  { value: "Phone", label: "Phone" },
];

const adminIconOptions = [
  "Plug",
  "Wrench",
  "Zap",
  "ShieldCheck",
  "BadgeCheck",
  "Clock",
  "Star",
  "Award",
  "ShoppingBag",
  "Home",
  "Cog",
  "Smartphone",
  "Tv",
  "Fan",
  "AirVent",
  "Wind",
  ...socialIconOptions.map((item) => item.value),
].map((value) => ({ value, label: value }));

const protectedRouteKeys = new Set(["dashboard", ...sectionCards.map((item) => item.key)]);

function routeForSection(key) {
  return key === "dashboard" ? `${ADMIN_ROUTE}/dashboard` : `${ADMIN_ROUTE}/${key}`;
}

function getAdminRouteSection() {
  const path = window.location.pathname.replace(/\/+$/, "") || ADMIN_ROUTE;
  if (path === `${ADMIN_ROUTE}/login`) return "login";
  if (path === ADMIN_ROUTE) return "dashboard";
  if (path.startsWith(`${ADMIN_ROUTE}/`)) {
    const key = path.slice(`${ADMIN_ROUTE}/`.length).split("/")[0] || "dashboard";
    return protectedRouteKeys.has(key) ? key : "dashboard";
  }
  return "dashboard";
}

function replaceAdminRoute(path) {
  if (window.location.pathname !== path) {
    window.history.replaceState({}, "", path);
  }
}

function validationMessage(details) {
  const fieldErrors = details?.fieldErrors || {};
  const firstField = Object.entries(fieldErrors).find(([, messages]) => Array.isArray(messages) && messages.length);
  if (firstField) {
    const [field, messages] = firstField;
    const label = field.replace(/([A-Z])/g, " $1").replace(/^./, (value) => value.toUpperCase());
    return `${label}: ${messages[0]}`;
  }
  return details?.formErrors?.find(Boolean) || "";
}

async function apiFetch(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeout || 25000);
  const { suppressAuthInvalidEvent = false, timeout: _timeout, ...fetchOptions } = options;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: "include",
      headers: isFormData
        ? fetchOptions.headers
        : {
            "Content-Type": "application/json",
            ...(fetchOptions.headers || {}),
          },
      ...fetchOptions,
      signal: fetchOptions.signal || controller.signal,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Request timed out. Please check the server and try again.");
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detailMessage = payload.message === "Validation failed" ? validationMessage(payload.details) : "";
    const error = new Error(detailMessage || payload.message || "Request failed");
    error.status = response.status;
    error.details = payload.details;
    if (response.status === 401 && !suppressAuthInvalidEvent) {
      window.dispatchEvent(new CustomEvent("admin-auth-invalid", { detail: { message: error.message } }));
    }
    throw error;
  }
  return payload;
}

function isTemporaryAdminRequestError(error) {
  if (!error?.status) return true;
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

function linesToArray(value) {
  return String(value || "")
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function arrayToLines(value) {
  return Array.isArray(value) ? value.join("\n") : "";
}

function servicePointsFromLines(value) {
  return String(value || "").split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:[-*•]|\d{1,3}[.)])\s+/u, ""))
    .filter(Boolean);
}

function clampAdminQuantity(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return MIN_STOCK_QUANTITY;
  return Math.min(MAX_STOCK_QUANTITY, Math.max(MIN_STOCK_QUANTITY, parsed));
}

function isValidAdminImage(file, accept = "image/*") {
  if (!file) return { valid: false, message: "Select an image first" };
  const acceptsSvg = String(accept).includes("svg");
  const acceptsIcon = String(accept).includes("icon") || String(accept).includes("ico");
  const supported = ADMIN_IMAGE_TYPES.has(file.type) || (acceptsSvg && file.type === "image/svg+xml") || (acceptsIcon && file.name.toLowerCase().endsWith(".ico"));
  if (!supported) return { valid: false, message: `${file.name} is not a supported image type.` };
  if (file.size > ADMIN_IMAGE_SIZE_LIMIT) return { valid: false, message: `${file.name} is too large. Maximum size is 5MB.` };
  return { valid: true, message: "" };
}

function recordId(item) {
  return item?._id || item?.id || "";
}

function useBatchSelection(items = [], getId = recordId) {
  const ids = useMemo(
    () => (Array.isArray(items) ? items.map((item, index) => String(getId(item, index) || "")).filter(Boolean) : []),
    [items, getId],
  );
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    const validIds = new Set(ids);
    setSelectedIds((current) => {
      const next = current.filter((id) => validIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [ids]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = selectedIds.length;
  const allSelected = ids.length > 0 && selectedCount === ids.length;
  const isIndeterminate = selectedCount > 0 && selectedCount < ids.length;

  const toggleOne = (id, checked) => {
    const key = String(id || "");
    if (!key) return;
    setSelectedIds((current) => {
      if (checked) return current.includes(key) ? current : [...current, key];
      return current.filter((item) => item !== key);
    });
  };

  const selectAll = (checked) => {
    setSelectedIds(checked ? ids : []);
  };

  const clearSelection = () => setSelectedIds([]);

  return {
    ids,
    selectedIds,
    selectedSet,
    selectedCount,
    allSelected,
    isIndeterminate,
    toggleOne,
    selectAll,
    clearSelection,
  };
}

function BatchCheckbox({ label, checked, indeterminate = false, onChange, disabled = false, compact = false }) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate && !checked;
    }
  }, [checked, indeterminate]);

  return (
    <label className={`batch-checkbox ${checked ? "checked" : ""} ${indeterminate ? "indeterminate" : ""} ${compact ? "compact" : ""}`}>
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-label={label}
      />
      <span aria-hidden="true">{checked && <Check size={14} />}</span>
      {!compact && <em>{label}</em>}
    </label>
  );
}

function BatchToolbar({ total, selectedCount, allSelected, isIndeterminate, onSelectAll, onClear, onDelete, disabled, noun = "items" }) {
  if (!total) return null;
  return (
    <div className={`batch-toolbar ${selectedCount ? "has-selection" : ""}`}>
      <BatchCheckbox
        label="Select all"
        checked={allSelected}
        indeterminate={isIndeterminate}
        onChange={onSelectAll}
        disabled={disabled}
      />
      <span className="batch-count">{selectedCount ? `${selectedCount} selected` : `${total} total`}</span>
      <div className="batch-actions">
        {selectedCount > 0 && (
          <button className="batch-clear-button" type="button" onClick={onClear} disabled={disabled}>
            Clear
          </button>
        )}
        <button
          className="batch-delete-button"
          type="button"
          onClick={onDelete}
          disabled={disabled || !selectedCount}
          aria-label={`Delete selected ${noun}`}
        >
          <Trash2 size={16} />
          <span>Delete Selected</span>
        </button>
      </div>
    </div>
  );
}

function App() {
  const [theme, setTheme] = useState("dark");
  const [admin, setAdmin] = useState(null);
  const [active, setActiveState] = useState(() => {
    const routeSection = getAdminRouteSection();
    return routeSection === "login" ? "dashboard" : routeSection;
  });
  const [navOpen, setNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authRestoreError, setAuthRestoreError] = useState("");
  const [dataLoadWarning, setDataLoadWarning] = useState("");
  const [authRetryKey, setAuthRetryKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [data, setData] = useState(createEmptyAdminData);

  const navigateAdmin = (key, options = {}) => {
    const safeKey = protectedRouteKeys.has(key) ? key : "dashboard";
    setActiveState(safeKey);
    setNavOpen(false);
    const path = routeForSection(safeKey);
    if (options.replace) {
      replaceAdminRoute(path);
    } else if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
  };
  const setActive = navigateAdmin;

  useEffect(() => {
    if (!navOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [navOpen]);

  const refresh = async (currentAdmin = admin) => {
    const canProducts = canAccessSection(currentAdmin, "services") || canAccessSection(currentAdmin, "featuredRepairs");
    const canContent = ["gallery", "shopHighlights", "testimonials", "about", "footer"].some((key) => canAccessSection(currentAdmin, key));
    const canProjectParts = canAccessSection(currentAdmin, "projectParts") || canAccessSection(currentAdmin, "featuredRepairs");
    const canProjectSliders = canAccessSection(currentAdmin, "projectSliders") || canAccessSection(currentAdmin, "featuredRepairs");
    const canBrandsSlider = canAccessSection(currentAdmin, "brandsSlider");
    const canCoupons = canAccessSection(currentAdmin, "coupons");
    const canShopProducts = canAccessSection(currentAdmin, "shopProducts") || canCoupons;
    const canWebSettings = canAccessSection(currentAdmin, "webSettings");
    const canAutoSlider = canAccessSection(currentAdmin, "autoSliderBanners") || canShopProducts;
    const canNotificationEmails = canAccessSection(currentAdmin, "notificationEmails");
    const canPulseAI = canAccessSection(currentAdmin, "pulseAI");
    const canManageMetaCatalog = Boolean(currentAdmin?.isSuperAdmin);

    const requests = [
      { key: "dashboard", label: "dashboard", enabled: true, load: () => apiFetch("/admin/dashboard"), read: (result) => result.data, empty: null },
      { key: "admins", label: "admins", enabled: canAccessSection(currentAdmin, "admins"), load: () => apiFetch("/admin/admins"), read: (result) => result.data || [], empty: [] },
      { key: "notificationEmails", label: "booking notifications", enabled: canNotificationEmails, load: () => apiFetch("/admin/notification-emails"), read: (result) => result.data || [], empty: [] },
      { key: "pulseAIUnavailableDemandSettings", label: "Pulse AI demand settings", enabled: canNotificationEmails, load: () => apiFetch("/admin/pulse-ai-demand-settings", { cache: "no-store" }), read: (result) => result.data || {}, empty: { minimumUniqueCustomers: 7, trackingPeriodHours: 168, trackedDemands: 0 } },
      { key: "pulseAIInstructions", label: "Pulse AI instructions", enabled: canPulseAI, load: () => apiFetch("/admin/pulse-ai-instructions", { cache: "no-store" }), read: (result) => result.data || [], empty: [] },
      { key: "products", label: "services", enabled: canProducts, load: () => apiFetch("/admin/products?limit=100"), read: (result) => result.data?.items || [], empty: [] },
      { key: "categories", label: "categories", enabled: canProducts, load: () => apiFetch("/admin/categories"), read: (result) => result.data || [], empty: [] },
      { key: "contact", label: "footer contact", enabled: canAccessSection(currentAdmin, "footer"), load: () => apiFetch("/admin/contact"), read: (result) => result.data, empty: null },
      { key: "offers", label: "offers", enabled: canAccessSection(currentAdmin, "offers"), load: () => apiFetch("/admin/offers"), read: (result) => result.data || [], empty: [] },
      { key: "coupons", label: "coupons and offers", enabled: canCoupons, load: () => apiFetch("/admin/coupons", { cache: "no-store" }), read: (result) => result.data || [], empty: [] },
      { key: "bookings", label: "bookings", enabled: canAccessSection(currentAdmin, "bookings"), load: () => apiFetch("/admin/bookings"), read: (result) => result.data || [], empty: [] },
      { key: "content", label: "site content", enabled: canContent, load: () => apiFetch("/admin/site-content"), read: (result) => result.data || [], empty: [] },
      { key: "projectParts", label: "wiring accessories", enabled: canProjectParts, load: () => apiFetch("/project-parts/admin/project-parts?limit=200"), read: (result) => result.data?.items || [], empty: [] },
      { key: "shopProductCategories", label: "shop product categories", enabled: canAccessSection(currentAdmin, "shopProducts"), load: () => apiFetch("/shop-products/admin/category-cards", { cache: "no-store" }), read: (result) => result.data || [], empty: [] },
      { key: "shopProducts", label: "shop products", enabled: canShopProducts, load: () => apiFetch("/shop-products/admin/products?limit=200"), read: (result) => result.data?.items || [], empty: [] },
      { key: "projectSliders", label: "wiring sliders", enabled: canProjectSliders, load: () => apiFetch("/project-parts/admin/project-part-sliders"), read: (result) => result.data || [], empty: [] },
      { key: "brandsSlider", label: "brand slider", enabled: canBrandsSlider, load: () => apiFetch("/brand-sliders/admin"), read: (result) => result.data || [], empty: [] },
      { key: "webSettings", label: "web settings", enabled: canWebSettings, load: () => apiFetch("/admin/web-settings"), read: (result) => result.data, empty: null },
      { key: "autoSlider", label: "auto slider", enabled: canAutoSlider, load: () => apiFetch("/admin/auto-slider-banners"), read: (result) => result.data || { banners: [], products: [] }, empty: { banners: [], products: [] } },
      { key: "metaCatalog", label: "Meta Catalog status", enabled: canManageMetaCatalog, load: () => apiFetch("/admin/meta-catalog/status", { cache: "no-store" }), read: (result) => result.data || null, empty: null },
    ];

    const results = await Promise.all(requests.map(async (request) => {
      if (!request.enabled) return { ...request, skipped: true };
      try {
        const response = await request.load();
        return { ...request, value: request.read(response) };
      } catch (error) {
        return { ...request, error };
      }
    }));

    setData((current) => {
      const next = { ...current };
      results.forEach((result) => {
        if (result.skipped) next[result.key] = result.empty;
        else if (!result.error) next[result.key] = result.value;
      });
      return next;
    });

    const failed = results.filter((result) => result.error);
    setDataLoadWarning(failed.length
      ? `Could not refresh ${failed.map((result) => result.label).join(", ")}. Other admin sections remain available.`
      : "");
  };

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      const routeSection = getAdminRouteSection();
      if (routeSection !== "login") {
        setActiveState(routeSection);
      }
      try {
        const me = await apiFetch("/auth/me");
        if (!mounted) return;
        setAuthRestoreError("");
        setAdmin(me.admin);
        if (routeSection === "login") {
          navigateAdmin("dashboard", { replace: true });
        }
        await refresh(me.admin);
      } catch (error) {
        if (mounted) {
          if (isTemporaryAdminRequestError(error)) {
            setAuthRestoreError(error.message || "Unable to restore admin session. Check the connection and try again.");
          } else {
            setAuthRestoreError("");
            setAdmin(null);
            setData(createEmptyAdminData());
            replaceAdminRoute(`${ADMIN_ROUTE}/login`);
          }
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }
    bootstrap();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authRetryKey]);

  useEffect(() => {
    if (admin && active !== "dashboard" && !canAccessSection(admin, active)) {
      navigateAdmin("dashboard", { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, admin]);

  useEffect(() => {
    const handleInvalidSession = (event) => {
      setAuthRestoreError("");
      setAdmin(null);
      setData(createEmptyAdminData());
      setActiveState("dashboard");
      setMessage(event.detail?.message || "Session expired. Please login again.");
      replaceAdminRoute(`${ADMIN_ROUTE}/login`);
    };
    window.addEventListener("admin-auth-invalid", handleInvalidSession);
    return () => window.removeEventListener("admin-auth-invalid", handleInvalidSession);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const routeSection = getAdminRouteSection();
      if (routeSection === "login") {
        if (admin) navigateAdmin("dashboard", { replace: true });
        return;
      }
      if (!admin) {
        replaceAdminRoute(`${ADMIN_ROUTE}/login`);
        return;
      }
      setActiveState(routeSection);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin]);

  const logout = async () => {
    await apiFetch("/auth/logout", { method: "POST", body: JSON.stringify({}), suppressAuthInvalidEvent: true }).catch(() => undefined);
    setAuthRestoreError("");
    setDataLoadWarning("");
    setAdmin(null);
    setData(createEmptyAdminData());
    setActiveState("dashboard");
    replaceAdminRoute(`${ADMIN_ROUTE}/login`);
  };

  const runAction = async (action, successText = "Saved") => {
    setBusy(true);
    try {
      const result = await action();
      if (result === false || result?.cancelled) {
        return;
      }
      await refresh();
      window.dispatchEvent(new CustomEvent("admin-action-saved"));
      toast.success(successText);
    } catch (error) {
      toast.error(error.message || "Unable to save changes");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className={`admin-shell ${theme}`}><div className="loader-card">Loading admin...</div></div>;
  }

  if (!admin && authRestoreError) {
    return (
      <div className={`admin-shell ${theme}`}>
        <div className="loader-card">
          <p>{authRestoreError}</p>
          <button type="button" className="primary-button" onClick={() => { setLoading(true); setAuthRetryKey((value) => value + 1); }}>
            Retry session restore
          </button>
        </div>
      </div>
    );
  }

  if (!admin) {
    return (
      <div className={`admin-shell ${theme}`}>
        <LoginScreen
          onAuthenticated={async (nextAdmin) => {
            setMessage("");
            setAuthRestoreError("");
            setAdmin(nextAdmin);
            navigateAdmin("dashboard", { replace: true });
            await refresh(nextAdmin);
          }}
          message={message}
        />
      </div>
    );
  }

  return (
    <SpacesProvider apiFetch={apiFetch} enabled={canAccessSection(admin, "spaces")}>
    <div className={`admin-shell ${theme} ${navOpen ? "nav-open" : "nav-closed"}`}>
      {navOpen ? (
        <button
          className="admin-sidebar-scrim"
          type="button"
          aria-label="Close menu"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <aside className="sidebar glass-panel" aria-label="Admin navigation">
        <div className="sidebar-head">
          <div className="brand-lock">
            <div className="brand-mark">PE</div>
            <div>
              <strong>Prakash Admin</strong>
              <span>{admin.email}</span>
            </div>
          </div>
          <button
            className="sidebar-close-button"
            type="button"
            onClick={() => setNavOpen(false)}
            aria-label="Hide menu"
          >
            <PanelLeftClose size={18} />
          </button>
        </div>

        <nav className="nav-stack">
          <button
            type="button"
            className={active === "dashboard" ? "active" : ""}
            onClick={() => setActive("dashboard")}
          >
            <LayoutDashboard size={18} />
            <span>Dashboard</span>
          </button>
          {visibleSections(admin).map((item) => (
            <button
              key={item.key}
              type="button"
              className={active === item.key ? "active" : ""}
              onClick={() => setActive(item.key)}
            >
              {item.key === "analytics" ? <ChartNoAxesCombined size={18} /> : <ShieldCheck size={18} />}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <button className="ghost-button icon-text sidebar-logout" type="button" onClick={logout}>
            <LogOut size={17} />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar glass-panel">
          <div className="topbar-title-row">
            <button
              className="mobile-nav-button"
              type="button"
              onClick={() => setNavOpen((current) => !current)}
              aria-label={navOpen ? "Hide menu" : "Show menu"}
              aria-expanded={navOpen}
            >
              {navOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
              <span>{navOpen ? "Close" : "Menu"}</span>
            </button>
            <div>
              <p className="eyebrow">{admin.isSuperAdmin ? "Main owner panel" : admin.tag || "Admin panel"}</p>
              <h1>{pageTitle(active)}</h1>
            </div>
          </div>
          <div className="top-actions">
            <AdminToggle
              className="theme-toggle"
              label="Theme"
              accessibleLabel="Light theme"
              checked={theme === "light"}
              onChange={(light) => setTheme(light ? "light" : "dark")}
            />
            <button className="ghost-button icon-text topbar-logout" type="button" onClick={logout}>
              <LogOut size={17} />
              <span>Logout</span>
            </button>
          </div>
        </header>

        {dataLoadWarning && (
          <div className="notice glass-panel admin-data-warning" role="status">
            <span>{dataLoadWarning}</span>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => refresh(admin)}>
              Retry
            </button>
          </div>
        )}

        {active === "dashboard" && (
          <DashboardPage dashboard={data.dashboard} admin={admin} setActive={setActive} />
        )}
        {active === "analytics" && admin.isSuperAdmin && <AnalyticsModule apiFetch={apiFetch} />}
        {active === "admins" && (
          <AdminManager admins={data.admins} currentAdmin={admin} runAction={runAction} busy={busy} />
        )}
        {active === "notificationEmails" && (
          <NotificationEmailManager
            emails={data.notificationEmails}
            demandSettings={data.pulseAIUnavailableDemandSettings}
            runAction={runAction}
            busy={busy}
          />
        )}
        {active === "pulseAI" && (
          <PulseAIInstructionsManager instructions={data.pulseAIInstructions} runAction={runAction} busy={busy} />
        )}
        {active === "manageWhatsApp" && (
          <ManageWhatsAppModule apiFetch={apiFetch} />
        )}
        {active === "marketing" && (
          <WhatsAppMarketingModule apiFetch={apiFetch} offers={data.offers} />
        )}
        {active === "bookings" && (
          <BookingsManager bookings={data.bookings} runAction={runAction} busy={busy} />
        )}
        {active === "orders" && (
          <OrdersModule apiFetch={apiFetch} />
        )}
        {active === "productReviews" && (
          <ProductReviewsModule apiFetch={apiFetch} />
        )}
        {active === "invoice" && (
          <InvoiceModule apiFetch={apiFetch} />
        )}
        {active === "services" && (
          <ProductManager
            title="Our Services"
            products={data.products.filter((product) => !product.isFeatured)}
            categories={data.categories}
            runAction={runAction}
            busy={busy}
          />
        )}
        {active === "featuredRepairs" && (
          <ProductManager
            title="Featured Repairs"
            products={data.products.filter((product) => product.isFeatured)}
            categories={data.categories}
            runAction={runAction}
            busy={busy}
            featuredDefault
          />
        )}
        {active === "projectParts" && (
          <ProjectPartsManager canViewAnalytics={canAccessSection(admin, "orders")} parts={data.projectParts} metaCatalog={data.metaCatalog} runAction={runAction} busy={busy} />
        )}
        {active === "shopProducts" && (
          <ShopProductsManager canViewAnalytics={canAccessSection(admin, "orders")} products={data.shopProducts} categories={data.shopProductCategories.map(({ name }) => name)} metaCatalog={data.metaCatalog} runAction={runAction} busy={busy} />
        )}
        {active === "shopCategories" && (
          <ShopCategoryManager cards={data.shopProductCategories} runAction={runAction} busy={busy} />
        )}
        {active === "coupons" && (
          <CouponManager coupons={data.coupons} products={data.shopProducts} runAction={runAction} busy={busy} />
        )}
        {active === "autoSliderBanners" && (
          <AutoSliderBannerManager banners={data.autoSlider.banners} products={data.autoSlider.products} runAction={runAction} busy={busy} />
        )}
        {active === "projectSliders" && (
          <ProjectSlidersManager sliders={data.projectSliders} runAction={runAction} busy={busy} />
        )}
        {active === "brandsSlider" && (
          <BrandsSliderManager brands={data.brandsSlider} runAction={runAction} busy={busy} />
        )}
        {active === "gallery" && (
          <GalleryManager content={data.content} runAction={runAction} busy={busy} />
        )}
        {active === "shopHighlights" && (
          <ShopHighlightsManager content={data.content} runAction={runAction} busy={busy} />
        )}
        {active === "offers" && (
          <OfferManager offers={data.offers} runAction={runAction} busy={busy} canMarket={canAccessSection(admin, "marketing")} />
        )}
        {active === "testimonials" && (
          <TestimonialsManager content={data.content} runAction={runAction} busy={busy} />
        )}
        {active === "about" && (
          <AboutManager content={data.content} runAction={runAction} busy={busy} />
        )}
        {active === "aboutShowcase" && (
          <AboutShowcaseManager content={data.content} runAction={runAction} busy={busy} />
        )}
        {active === "footer" && (
          <FooterManager content={data.content} contact={data.contact} runAction={runAction} busy={busy} />
        )}
        {active === "webSettings" && (
          <WebSettingsManager settings={data.webSettings} runAction={runAction} busy={busy} />
        )}
        {active === "spaces" && canAccessSection(admin, "spaces") && <SpacesModule />}
      </main>
    </div>
    </SpacesProvider>
  );
}

function pageTitle(active) {
  if (active === "dashboard") return "Dashboard";
  return sectionCards.find((item) => item.key === active)?.label || "Admin";
}

const emptyPulseAIInstruction = {
  title: "",
  instruction: "",
  scope: "general",
  target: "",
  priority: 100,
  isActive: true,
  linkAction: {
    enabled: false,
    title: "",
    description: "",
    url: "",
    type: "auto",
    trigger: "",
    ctaLabel: "Open Link",
    openInNewTab: true,
  },
};

function pulseAILinkActionError(linkAction = {}) {
  if (!linkAction.enabled) return "";
  if (!String(linkAction.title || "").trim()) return "Add a heading for the link card.";
  if (!String(linkAction.trigger || "").trim()) return "Describe exactly when this link should appear.";
  const url = String(linkAction.url || "").trim();
  if (!url) return "Add the destination URL or internal route.";
  try {
    if (/^\/(?:product|product-detail)(?:\/|$)/i.test(new URL(url, window.location.origin).pathname)) {
      return "Product detail links are shown through Pulse AI product suggestion cards only.";
    }
  } catch (_error) {
    // The URL-specific validation below supplies the actionable error.
  }
  if (url.startsWith("/") && !url.startsWith("//")) {
    return linkAction.type === "external" ? "External links need a full HTTPS URL." : "";
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return "Only HTTPS external URLs are allowed.";
    if (linkAction.type === "internal" && parsed.hostname !== window.location.hostname && !/^(www\.)?prakashshop\.in$/i.test(parsed.hostname)) {
      return "Internal absolute URLs must use the Prakash Shop domain.";
    }
  } catch (_error) {
    return "Use an internal route beginning with / or a full HTTPS URL.";
  }
  return "";
}

function detectedPulseAILinkType(linkAction = {}) {
  if (linkAction.type && linkAction.type !== "auto") return linkAction.type;
  const url = String(linkAction.url || "").trim();
  if (url.startsWith("/") && !url.startsWith("//")) return "internal";
  try {
    const hostname = new URL(url).hostname;
    return hostname === window.location.hostname || /^(www\.)?prakashshop\.in$/i.test(hostname) ? "internal" : "external";
  } catch (_error) {
    return "external";
  }
}

function PulseAIInstructionsManager({ instructions = [], runAction, busy }) {
  const [form, setForm] = useState(emptyPulseAIInstruction);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const linkActionError = pulseAILinkActionError(form.linkAction);

  const setLinkAction = (patch) => setForm((current) => ({
    ...current,
    linkAction: { ...current.linkAction, ...patch },
  }));

  const reset = () => {
    setEditingId("");
    setForm(emptyPulseAIInstruction);
    setFormOpen(false);
  };

  const edit = (item) => {
    setEditingId(recordId(item));
    setForm({
      title: item.title || "",
      instruction: item.instruction || "",
      scope: item.scope || "general",
      target: item.target || "",
      priority: Number(item.priority ?? 100),
      isActive: item.isActive !== false,
      linkAction: {
        enabled: item.linkAction?.enabled === true,
        title: item.linkAction?.title || "",
        description: item.linkAction?.description || "",
        url: item.linkAction?.url || "",
        type: item.linkAction?.type || "auto",
        trigger: item.linkAction?.trigger || "",
        ctaLabel: item.linkAction?.ctaLabel || "Open Link",
        openInNewTab: item.linkAction?.openInNewTab !== false,
      },
    });
    setFormOpen(true);
  };

  const payloadFor = (item) => ({
    title: String(item.title || "").trim(),
    instruction: String(item.instruction || "").trim(),
    scope: item.scope || "general",
    target: String(item.target || "").trim(),
    priority: Number(item.priority ?? 100),
    isActive: item.isActive !== false,
    linkAction: {
      enabled: item.linkAction?.enabled === true,
      title: String(item.linkAction?.title || "").trim(),
      description: String(item.linkAction?.description || "").trim(),
      url: String(item.linkAction?.url || "").trim(),
      type: item.linkAction?.type || "auto",
      trigger: String(item.linkAction?.trigger || "").trim(),
      ctaLabel: String(item.linkAction?.ctaLabel || "Open Link").trim() || "Open Link",
      openInNewTab: item.linkAction?.openInNewTab !== false,
    },
  });

  const save = (event) => {
    event.preventDefault();
    if (!form.title.trim() || !form.instruction.trim() || linkActionError) return;
    runAction(async () => {
      await apiFetch(editingId ? `/admin/pulse-ai-instructions/${editingId}` : "/admin/pulse-ai-instructions", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payloadFor(form)),
      });
      reset();
    }, editingId ? "Pulse AI instruction updated. It is live for the next response." : "Pulse AI instruction saved. It is live for the next response.");
  };

  const toggle = (item) => runAction(async () => {
    await apiFetch(`/admin/pulse-ai-instructions/${recordId(item)}`, {
      method: "PUT",
      body: JSON.stringify({ ...payloadFor(item), isActive: item.isActive === false }),
    });
  }, item.isActive === false ? "Instruction activated for the next Pulse AI response." : "Instruction paused.");

  const remove = (item) => {
    if (!window.confirm(`Delete “${item.title}”? This instruction will stop affecting Pulse AI immediately.`)) return;
    runAction(async () => {
      await apiFetch(`/admin/pulse-ai-instructions/${recordId(item)}`, { method: "DELETE" });
      if (editingId === recordId(item)) reset();
    }, "Pulse AI instruction deleted.");
  };

  return (
    <div className="manager-grid list-only pulse-ai-admin-manager">
      <section className="list-panel glass-panel pulse-ai-rules-list">
        <div className="list-panel-toolbar">
          <div className="list-heading">
            <div>
              <p className="eyebrow">Instruction library</p>
              <h2>Manage live rules</h2>
            </div>
            <span className="pulse-ai-rule-count">{instructions.length} total</span>
          </div>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(emptyPulseAIInstruction);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add instruction
          </button>
        </div>
        {!instructions.length ? (
          <div className="pulse-ai-rules-empty">
            <BrainCircuit size={28} />
            <strong>No custom instructions yet</strong>
            <p>Add the first rule to customize Pulse AI's answers.</p>
          </div>
        ) : (
          <div className="pulse-ai-rule-stack">
            {instructions.map((item) => (
              <article className={`pulse-ai-rule-card ${item.isActive === false ? "paused" : "active"}`} key={recordId(item)}>
                <div className="pulse-ai-rule-card-head">
                  <div>
                    <span className="pulse-ai-rule-status">{item.isActive === false ? "Paused" : "Live now"}</span>
                    <h3>{item.title}</h3>
                  </div>
                  <b>Priority {item.priority ?? 100}</b>
                </div>
                <p className="pulse-ai-rule-instruction" title={item.instruction}>
                  {item.instruction}
                </p>
                <div className="pulse-ai-rule-meta">
                  <span>{item.scope || "general"}</span>
                  {item.target ? <span>Target: {item.target}</span> : null}
                  <span>Updated {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "just now"}</span>
                </div>
                {item.linkAction?.enabled ? (
                  <div className="pulse-ai-rule-link-summary">
                    <span className="pulse-ai-smart-link-badge"><Link2 size={13} /> Smart link active</span>
                    <div>
                      <strong>{item.linkAction.title || "Linked action"}</strong>
                      <small>{detectedPulseAILinkType(item.linkAction) === "internal" ? "Internal" : "External"} · {item.linkAction.trigger || "No trigger provided"}</small>
                      <code title={item.linkAction.url}>{item.linkAction.url}</code>
                    </div>
                  </div>
                ) : null}
                <div className="button-row pulse-ai-rule-actions">
                  <button type="button" className="admin-action-btn icon-text" onClick={() => edit(item)} disabled={busy}>
                    <Pencil size={15} /> Edit
                  </button>
                  <button type="button" className="admin-action-btn" onClick={() => toggle(item)} disabled={busy}>
                    {item.isActive === false ? "Activate" : "Pause"}
                  </button>
                  <button type="button" className="admin-action-btn danger" onClick={() => remove(item)} disabled={busy}>
                    <Trash2 size={15} /> Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit AI instruction" : "Add AI instruction"}
        subtitle="Saved active rules are read from the database for every new Pulse AI reply—no deployment or model retraining is required."
        onClose={reset}
        wide
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || !form.title.trim() || !form.instruction.trim() || Boolean(linkActionError)} onClick={save}>
              {busy ? "Saving..." : editingId ? "Update instruction" : "Save & activate"}
            </button>
            <button className="ghost-button" type="button" onClick={reset} disabled={busy}>Cancel</button>
          </>
        )}
      >
        <div className="pulse-ai-admin-intro">
          <span><BrainCircuit size={22} /></span>
          <div>
            <p className="eyebrow">Live behavior controls</p>
            <small>Be specific about when the rule applies. Customer requirements, stock, and compatibility remain the source of truth.</small>
          </div>
        </div>
        <Input
          label="Instruction name"
          value={form.title}
          onChange={(title) => setForm((current) => ({ ...current, title }))}
          placeholder="Example: Prefer Havells for premium switches"
        />
        <Textarea
          label="Instruction for Pulse AI"
          value={form.instruction}
          onChange={(instruction) => setForm((current) => ({ ...current, instruction }))}
          rows={8}
        />
        <small className="field-hint pulse-ai-instruction-hint">Be specific about when the rule applies and the response you expect. Customer requirements, real stock, and product compatibility always remain the source of truth.</small>
        <div className="two-col">
          <Select
            label="Scope"
            value={form.scope}
            onChange={(scope) => setForm((current) => ({ ...current, scope: scope || "general" }))}
            options={[
              { value: "general", label: "General behavior" },
              { value: "products", label: "Products" },
              { value: "services", label: "Services / repairs" },
              { value: "website", label: "Website information" },
              { value: "page", label: "Specific page" },
            ]}
          />
          <Input
            label="Target (optional)"
            value={form.target}
            onChange={(target) => setForm((current) => ({ ...current, target }))}
            placeholder="Product, category, service, or route"
          />
        </div>
        <div className="two-col pulse-ai-rule-controls">
          <Input
            label="Priority (0–1000)"
            type="number"
            value={form.priority}
            onChange={(priority) => setForm((current) => ({ ...current, priority }))}
          />
          <Toggle
            className="pulse-ai-active-toggle"
            label="Activate immediately after save"
            checked={form.isActive}
            onChange={(isActive) => setForm((current) => ({ ...current, isActive }))}
          />
        </div>
        <section className={`pulse-ai-link-editor ${form.linkAction.enabled ? "enabled" : ""}`}>
          <div className="pulse-ai-link-editor-head">
            <span className="pulse-ai-link-editor-icon"><Link2 size={18} /></span>
            <div>
              <strong>Smart Link / Action Card</strong>
              <small>Optionally show one trusted destination only when its intent matches the customer.</small>
            </div>
            <Toggle
              className="pulse-ai-link-toggle"
              accessibleLabel="Enable Smart Link / Action Card"
              label={form.linkAction.enabled ? "Enabled" : "Disabled"}
              checked={form.linkAction.enabled}
              onChange={(enabled) => setLinkAction({ enabled })}
            />
          </div>
          {form.linkAction.enabled ? (
            <div className="pulse-ai-link-fields">
              <div className="two-col">
                <Input
                  label="Card heading"
                  value={form.linkAction.title}
                  onChange={(title) => setLinkAction({ title })}
                  placeholder="Havells Fan Warranty Registration"
                />
                <Input
                  label="CTA label"
                  value={form.linkAction.ctaLabel}
                  onChange={(ctaLabel) => setLinkAction({ ctaLabel })}
                  placeholder="Open Link"
                />
              </div>
              <Textarea
                label="When should this link appear?"
                value={form.linkAction.trigger}
                onChange={(trigger) => setLinkAction({ trigger })}
                rows={3}
                placeholder="Show only when a customer asks to register or check warranty for a Havells fan."
              />
              <Textarea
                label="Short description (optional)"
                value={form.linkAction.description}
                onChange={(description) => setLinkAction({ description })}
                rows={2}
                placeholder="Register or check your eligible fan warranty."
              />
              <div className="two-col pulse-ai-link-url-row">
                <Input
                  label="Destination URL or route"
                  value={form.linkAction.url}
                  onChange={(url) => setLinkAction({ url })}
                  placeholder="/warranty or https://brand.example/register"
                />
                <Select
                  label="Link type"
                  value={form.linkAction.type}
                  onChange={(type) => setLinkAction({ type: type || "auto" })}
                  options={[
                    { value: "auto", label: "Auto detect" },
                    { value: "internal", label: "Internal website link" },
                    { value: "external", label: "External secure link" },
                  ]}
                />
              </div>
              <div className="pulse-ai-link-safety-row">
                <span className={`pulse-ai-link-type-preview ${detectedPulseAILinkType(form.linkAction)}`}>
                  {detectedPulseAILinkType(form.linkAction) === "internal" ? <Link2 size={14} /> : <ExternalLink size={14} />}
                  {detectedPulseAILinkType(form.linkAction) === "internal" ? "Internal destination" : "External destination"}
                </span>
                <Toggle
                  label="Open external link in a new tab"
                  checked={detectedPulseAILinkType(form.linkAction) === "external" && form.linkAction.openInNewTab}
                  disabled={detectedPulseAILinkType(form.linkAction) === "internal"}
                  onChange={(openInNewTab) => setLinkAction({ openInNewTab })}
                />
              </div>
              {linkActionError ? <p className="form-error pulse-ai-link-error">{linkActionError}</p> : null}
              <small className="field-hint">Pulse AI receives only this action's ID and intent. The server validates and supplies the saved URL, so the model cannot replace it.</small>
            </div>
          ) : null}
        </section>
      </AdminFormModal>
    </div>
  );
}

function LoginScreen({ onAuthenticated, message }) {
  const [form, setForm] = useState({ email: "", password: "" });
  const [challenge, setChallenge] = useState(null);
  const [otp, setOtp] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [timeLeft, setTimeLeft] = useState(0);

  useEffect(() => {
    if (!challenge?.expiresAt) return undefined;
    const tick = () => {
      setTimeLeft(Math.max(0, Math.ceil((new Date(challenge.expiresAt).getTime() - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [challenge?.expiresAt]);

  const submitCredentials = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/auth/login", {
        method: "POST",
        body: JSON.stringify(form),
        suppressAuthInvalidEvent: true,
      });
      setChallenge(response);
      setOtp("");
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setBusy(false);
    }
  };

  const submitOtp = async (event) => {
    event.preventDefault();
    if (!challenge?.challengeId) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ challengeId: challenge.challengeId, otp }),
        suppressAuthInvalidEvent: true,
      });
      await onAuthenticated(response.admin);
    } catch (otpError) {
      setError(otpError.message);
    } finally {
      setBusy(false);
    }
  };

  const resendOtp = async () => {
    if (!challenge?.challengeId) return;
    setResending(true);
    setError("");
    try {
      const response = await apiFetch("/auth/otp/resend", {
        method: "POST",
        body: JSON.stringify({ challengeId: challenge.challengeId }),
        suppressAuthInvalidEvent: true,
      });
      setChallenge(response);
      setOtp("");
    } catch (resendError) {
      setError(resendError.message);
    } finally {
      setResending(false);
    }
  };

  if (challenge) {
    return (
      <div className="login-wrap">
        <form className="login-card glass-panel" onSubmit={submitOtp}>
          <div className="brand-mark large">PE</div>
          <p className="eyebrow">Email OTP verification</p>
          <h1>Verify OTP</h1>
          <p className="muted">A 6-digit OTP was sent to {challenge.email}. Complete this step to create the secure admin session.</p>
          <Input label="OTP Code" value={otp} onChange={(value) => setOtp(value.replace(/\D/g, "").slice(0, 6))} />
          <div className="otp-meta">
            <span>{timeLeft > 0 ? `Expires in ${formatCountdown(timeLeft)}` : "OTP expired"}</span>
            <button className="link-button" type="button" disabled={resending} onClick={resendOtp}>
              {resending ? "Resending..." : "Resend OTP"}
            </button>
          </div>
          <button className="primary-button" disabled={busy || otp.length !== 6}>
            {busy ? "Verifying..." : "Verify and enter"}
          </button>
          <button className="ghost-button" type="button" disabled={busy} onClick={() => { setChallenge(null); setOtp(""); setError(""); }}>
            Change email
          </button>
          {(error || message) && <p className="form-error">{error || message}</p>}
        </form>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <form
        className="login-card glass-panel"
        onSubmit={submitCredentials}
      >
        <div className="brand-mark large">PE</div>
        <p className="eyebrow">Protected admin access</p>
        <h1>Admin Login</h1>
        <p className="muted">Email, password, and OTP verification are required before any admin route can open.</p>
        <Input label="Email" type="email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
        <div className="field">
          <label>Password</label>
          <div className="password-field">
            <input
              type={showPassword ? "text" : "password"}
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
            />
            <button type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Hide password" : "Show password"}>
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>
        <button className="primary-button" disabled={busy || !form.email || !form.password}>
          {busy ? "Checking..." : "Send OTP"}
        </button>
        {(error || message) && <p className="form-error">{error || message}</p>}
      </form>
    </div>
  );
}

function DashboardPage({ dashboard, admin, setActive }) {
  const cards = visibleSections(admin);
  const visibleStats = [
    canAccessSection(admin, "bookings") && { label: "Booking orders", value: dashboard?.bookings || 0, key: "bookings" },
    canAccessSection(admin, "orders") && { label: "Paid customer orders", value: dashboard?.orders || 0, key: "orders" },
    canAccessSection(admin, "admins") && { label: "Admin accounts", value: dashboard?.admins || 0, key: "admins" },
    canAccessSection(admin, "notificationEmails") && { label: "Notification emails", value: dashboard?.notificationEmails || 0, key: "notificationEmails" },
    canAccessSection(admin, "featuredRepairs") && { label: "Featured Repairs cards", value: dashboard?.featuredRepairs || 0, key: "featuredRepairs" },
    canAccessSection(admin, "shopProducts") && { label: "Shop products", value: dashboard?.shopProducts || 0, key: "shopProducts" },
    canAccessSection(admin, "about") && { label: "About Prakash Electronics cards", value: dashboard?.aboutCards || 0, key: "about" },
    canAccessSection(admin, "aboutShowcase") && { label: "About story cards", value: dashboard?.aboutStories || 0, key: "aboutShowcase" },
    canAccessSection(admin, "gallery") && { label: "Gallery images", value: dashboard?.galleryImages || 0, key: "gallery" },
    canAccessSection(admin, "shopHighlights") && { label: "Shop Highlights cards", value: dashboard?.shopHighlights || 0, key: "shopHighlights" },
    canAccessSection(admin, "testimonials") && { label: "Testimonials cards", value: dashboard?.testimonials || 0, key: "testimonials" },
    canAccessSection(admin, "services") && { label: "Our Services cards", value: dashboard?.products || 0, key: "services" },
    canAccessSection(admin, "offers") && { label: "Offers cards", value: dashboard?.offers || 0, key: "offers" },
  ].filter(Boolean);

  return (
    <div className="page-grid dashboard-page">
      <section className="dashboard-hero glass-panel" aria-label="Admin overview">
        <div className="dashboard-hero-copy">
          <span className="dashboard-hero-kicker">Secure control center</span>
          <h2>Prakash Electronics admin dashboard</h2>
          <p>Manage booking flow, product catalog, repair cards, offers, gallery, and service content from a responsive command surface designed for fast day-to-day operations.</p>
        </div>
        <div className="dashboard-hero-metrics">
          <div className="dashboard-hero-metric">
            <span>Visible sections</span>
            <strong>{cards.length}</strong>
          </div>
          <div className="dashboard-hero-metric">
            <span>Live content blocks</span>
            <strong>{visibleStats.length}</strong>
          </div>
        </div>
      </section>

      <section className="stat-grid" aria-label="Overview statistics">
        {visibleStats.map((item) => (
          <StatCard key={item.key} label={item.label} value={item.value} onClick={() => setActive(item.key)} />
        ))}
      </section>

      <section className="section-card-grid" aria-label="Management sections">
        {cards.map((card) => (
          <button key={card.key} className="management-card glass-panel" onClick={() => setActive(card.key)}>
            <span>{card.label.slice(0, 2).toUpperCase()}</span>
            <strong>{card.label}</strong>
            <small>{card.note}</small>
          </button>
        ))}
      </section>
    </div>
  );
}

function StatCard({ label, value, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className="stat-card glass-panel" onClick={onClick} type={onClick ? "button" : undefined}>
      <span>{label}</span>
      <strong>{value}</strong>
    </Tag>
  );
}

function adminInitials(admin = {}) {
  return String(admin.name || admin.email || "Admin")
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function adminAvatarUrl(admin = {}) {
  return admin.avatarUrl || admin.imageUrl || admin.profileImage || admin.photoUrl || "";
}

function AdminAccountAvatar({ admin }) {
  const [failed, setFailed] = useState(false);
  const url = adminAvatarUrl(admin);
  return (
    <span className="admin-account-avatar">
      {url && !failed ? <img src={url} alt="" onError={() => setFailed(true)} /> : adminInitials(admin)}
    </span>
  );
}

function adminPermissionSummary(permissions = []) {
  const labels = permissions.map((key) => sectionCards.find((card) => (card.permission || card.key) === key)?.label || key);
  if (!labels.length) return "No section access";
  const visible = labels.slice(0, 3);
  return `${visible.join(", ")}${labels.length > visible.length ? ` +${labels.length - visible.length} more` : ""}`;
}

function AdminManager({ admins, currentAdmin, runAction, busy }) {
  const empty = { name: "", email: "", role: "admin", password: "", tag: "employee", permissions: [], adminAndroidAppAccess: false, receivePulseAIUnavailableAlerts: true, isActive: true };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [pendingCreate, setPendingCreate] = useState(null);
  const [ownerOtp, setOwnerOtp] = useState("");
  const [newAdminOtp, setNewAdminOtp] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createTimeLeft, setCreateTimeLeft] = useState(0);

  useEffect(() => {
    if (!pendingCreate?.expiresAt) return undefined;
    const tick = () => {
      setCreateTimeLeft(Math.max(0, Math.ceil((new Date(pendingCreate.expiresAt).getTime() - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [pendingCreate?.expiresAt]);

  const togglePermission = (key) => {
    setForm((current) => {
      const permissions = new Set(current.permissions || []);
      if (permissions.has(key)) permissions.delete(key);
      else permissions.add(key);
      return { ...current, permissions: Array.from(permissions) };
    });
  };

  const edit = (item) => {
    if (item.isSuperAdmin) return;
    setEditingId(item._id || item.id);
    setForm({
      name: item.name || "",
      email: item.email || "",
      role: ["admin", "manager", "employee", "editor"].includes(item.role) ? item.role : "admin",
      password: "",
      tag: item.tag || "employee",
      permissions: item.permissions || [],
      adminAndroidAppAccess: Boolean(item.adminAndroidAppAccess),
      receivePulseAIUnavailableAlerts: item.receivePulseAIUnavailableAlerts !== false,
      isActive: item.isActive !== false,
    });
    setPendingCreate(null);
    setOwnerOtp("");
    setNewAdminOtp("");
    setCreateError("");
    setFormOpen(true);
  };

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setPendingCreate(null);
    setOwnerOtp("");
    setNewAdminOtp("");
    setCreateError("");
    setFormOpen(false);
  };

  const save = () => {
    if (editingId) {
      return runAction(async () => {
        await apiFetch(`/admin/admins/${editingId}`, {
          method: "PUT",
          body: JSON.stringify({
            name: form.name,
            role: form.role,
            tag: form.tag,
            permissions: form.permissions || [],
            adminAndroidAppAccess: Boolean(form.adminAndroidAppAccess),
            receivePulseAIUnavailableAlerts: form.receivePulseAIUnavailableAlerts !== false,
            isActive: form.isActive !== false,
            ...(form.password ? { password: form.password } : {}),
          }),
        });
        reset();
      }, "Admin account updated");
    }

    setCreateBusy(true);
    setCreateError("");
    return apiFetch("/admin/admins", {
      method: "POST",
      body: JSON.stringify({
        name: form.name,
        email: form.email,
        role: form.role,
        password: form.password,
        tag: form.tag,
        permissions: form.permissions || [],
        adminAndroidAppAccess: Boolean(form.adminAndroidAppAccess),
        receivePulseAIUnavailableAlerts: form.receivePulseAIUnavailableAlerts !== false,
      }),
    })
      .then((response) => {
        setPendingCreate(response);
        setOwnerOtp("");
        setNewAdminOtp("");
      })
      .catch((error) => {
        const message = error.message || "Unable to start admin creation";
        setCreateError(message);
        toast.error(message);
      })
      .finally(() => setCreateBusy(false));
  };

  const verifyCreate = () => runAction(async () => {
    if (!pendingCreate?.challengeId) return false;
    await apiFetch("/admin/admins/verify-create", {
      method: "POST",
      body: JSON.stringify({ challengeId: pendingCreate.challengeId, ownerOtp, newAdminOtp }),
    });
    reset();
  }, "Admin account added");

  const resendCreateOtp = async () => {
    if (!pendingCreate?.challengeId) return;
    setResendBusy(true);
    setCreateError("");
    try {
      const response = await apiFetch("/admin/admins/resend-create-otp", {
        method: "POST",
        body: JSON.stringify({ challengeId: pendingCreate.challengeId }),
      });
      setPendingCreate(response);
      setOwnerOtp("");
      setNewAdminOtp("");
    } catch (error) {
      const message = error.message || "Unable to resend the OTPs";
      setCreateError(message);
      toast.error(message);
    } finally {
      setResendBusy(false);
    }
  };

  const remove = (item) => runAction(async () => {
    if (!window.confirm(`Delete admin ${item.email}?`)) return;
    await apiFetch(`/admin/admins/${item._id || item.id}`, { method: "DELETE" });
  }, "Admin account deleted");

  const toggleUnavailableDemandAlerts = (item) => runAction(async () => {
    await apiFetch(`/admin/admins/${item._id || item.id}`, {
      method: "PUT",
      body: JSON.stringify({
        receivePulseAIUnavailableAlerts: item.receivePulseAIUnavailableAlerts === false,
      }),
    });
  }, item.receivePulseAIUnavailableAlerts === false
    ? "Pulse AI unavailable-demand emails enabled for this admin"
    : "Pulse AI unavailable-demand emails disabled for this admin");

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Admin Accounts</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setPendingCreate(null);
              setOwnerOtp("");
              setNewAdminOtp("");
              setCreateError("");
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Admin
          </button>
        </div>
        {!admins.length && <p className="muted">No admin accounts found.</p>}
        {admins.map((item) => (
          <div className="list-item compact admin-account-row" key={item._id || item.id}>
            <AdminAccountAvatar admin={item} />
            <div className="admin-account-details">
              <strong>{item.name || item.email}</strong>
              <span>
                {item.email === currentAdmin?.email ? "Current login" : item.tag || item.role || "admin"}
                {item.lastLoginAt ? ` - Last login ${formatDateTime(item.lastLoginAt)}` : ""}
              </span>
              <small>{item.email}</small>
              <small>{item.isSuperAdmin || item.adminAndroidAppAccess ? "Android app access enabled" : "Android app access disabled"}</small>
              <small>{item.receivePulseAIUnavailableAlerts !== false ? "Pulse AI demand alerts enabled" : "Pulse AI demand alerts disabled"}</small>
              <small>{adminPermissionSummary(item.permissions || [])}</small>
            </div>
            <span className={`status-badge ${item.isActive ? "repaired" : ""}`}>
              {item.isSuperAdmin ? "Owner" : item.isActive ? "Active" : "Inactive"}
            </span>
            <div className="admin-account-actions">
              <button
                type="button"
                className="admin-demand-alert-toggle"
                onClick={() => toggleUnavailableDemandAlerts(item)}
                disabled={busy || item.isActive === false}
              >
                <Mail size={14} /> Demand email {item.receivePulseAIUnavailableAlerts !== false ? "On" : "Off"}
              </button>
              {!item.isSuperAdmin && <button type="button" onClick={() => edit(item)}>Edit</button>}
              {!item.isSuperAdmin && <button className="danger" type="button" onClick={() => remove(item)}>Delete</button>}
            </div>
          </div>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Admin" : "Add Admin"}
        subtitle="Only main owner can manage admins. New admin creation requires OTP verification on both the main admin email and the new admin email."
        onClose={reset}
        wide
        footer={!pendingCreate ? (
          <>
            <button className="primary-button" type="button" disabled={busy || createBusy || !form.name || (!editingId && (!form.email || form.password.length < 8))} onClick={save}>
              {busy || createBusy ? "Saving..." : editingId ? "Update Admin" : "Send OTP to Create"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        ) : null}
      >
        <Input label="Admin Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
        {!editingId && (
          <Input label="Admin Email" type="email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
        )}
        {editingId && <Detail label="Admin Email" value={form.email} />}
        <div className="three-col">
          <Select
            label="Role"
            value={form.role}
            onChange={(role) => setForm({ ...form, role })}
            options={[
              { value: "admin", label: "Admin" },
              { value: "manager", label: "Manager" },
              { value: "employee", label: "Employee" },
              { value: "editor", label: "Editor (legacy)" },
            ]}
          />
          <Input label="Tag" value={form.tag} onChange={(tag) => setForm({ ...form, tag })} />
          <Input
            label={editingId ? "New Password (optional)" : "Password"}
            type="password"
            value={form.password}
            onChange={(password) => setForm({ ...form, password })}
          />
        </div>
        {editingId && (
          <Toggle label="Active account" checked={form.isActive !== false} onChange={(isActive) => setForm({ ...form, isActive })} />
        )}
        <Toggle
          label="Admin Android App Access"
          checked={Boolean(form.adminAndroidAppAccess)}
          onChange={(adminAndroidAppAccess) => setForm({ ...form, adminAndroidAppAccess })}
        />
        <Toggle
          label="Receive Pulse AI unavailable product/service demand emails"
          checked={form.receivePulseAIUnavailableAlerts !== false}
          onChange={(receivePulseAIUnavailableAlerts) => setForm({ ...form, receivePulseAIUnavailableAlerts })}
        />
        <div className="repeatable-block">
          <div className="repeatable-head">
            <h3>Section Access</h3>
          </div>
          <div className="permission-grid">
            {editablePermissions.map((permission) => (
              <Toggle
                key={permission.key}
                selection
                label={permission.label}
                checked={(form.permissions || []).includes(permission.key)}
                onChange={() => togglePermission(permission.key)}
              />
            ))}
          </div>
        </div>
        {pendingCreate && (
          <div className="otp-confirm-panel">
            <p className="eyebrow">Dual email verification</p>
            <h3>Verify main owner and new admin emails</h3>
            <p className="muted">Owner OTP was sent to {pendingCreate.ownerEmail || pendingCreate.email}. New admin OTP was sent to {pendingCreate.newAdminEmail}.</p>
            <div className="two-col">
              <Input label="Main Admin OTP" value={ownerOtp} onChange={(value) => setOwnerOtp(value.replace(/\D/g, "").slice(0, 6))} />
              <Input label="New Admin OTP" value={newAdminOtp} onChange={(value) => setNewAdminOtp(value.replace(/\D/g, "").slice(0, 6))} />
            </div>
            <div className="otp-meta">
              <span>{createTimeLeft > 0 ? `Expires in ${formatCountdown(createTimeLeft)}` : "OTP expired"}</span>
              <button className="link-button" type="button" disabled={resendBusy} onClick={resendCreateOtp}>
                {resendBusy ? "Resending..." : "Resend both OTPs"}
              </button>
            </div>
            <div className="button-row">
              <button className="primary-button" type="button" disabled={busy || ownerOtp.length !== 6 || newAdminOtp.length !== 6} onClick={verifyCreate}>
                {busy ? "Verifying..." : "Verify and Create Admin"}
              </button>
              <button className="ghost-button" type="button" onClick={() => { setPendingCreate(null); setOwnerOtp(""); setNewAdminOtp(""); }}>
                Cancel OTP
              </button>
            </div>
            {createError && <p className="form-error">{createError}</p>}
          </div>
        )}
        {!pendingCreate && createError && <p className="form-error">{createError}</p>}
      </AdminFormModal>
    </div>
  );
}

function NotificationEmailManager({ emails, demandSettings = {}, runAction, busy }) {
  const empty = { email: "", label: "", isEnabled: true, receivePulseAIUnavailableAlerts: true, source: "manual" };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [demandSettingsForm, setDemandSettingsForm] = useState({
    minimumUniqueCustomers: Number(demandSettings.minimumUniqueCustomers || 7),
    trackingPeriodHours: Number(demandSettings.trackingPeriodHours || 168),
  });
  const enabledCount = emails.filter((item) => item.isEnabled !== false).length;
  const disabledCount = emails.length - enabledCount;
  const unavailableAlertCount = emails.filter((item) => item.source === "manual" && item.receivePulseAIUnavailableAlerts === true).length;
  const lastSent = emails
    .map((item) => item.lastDeliveryAt)
    .filter(Boolean)
    .sort((a, b) => new Date(b) - new Date(a))[0];

  useEffect(() => {
    setDemandSettingsForm({
      minimumUniqueCustomers: Number(demandSettings.minimumUniqueCustomers || 7),
      trackingPeriodHours: Number(demandSettings.trackingPeriodHours || 168),
    });
  }, [demandSettings.minimumUniqueCustomers, demandSettings.trackingPeriodHours]);

  const saveDemandSettings = () => runAction(async () => {
    await apiFetch("/admin/pulse-ai-demand-settings", {
      method: "PUT",
      body: JSON.stringify({
        minimumUniqueCustomers: Number(demandSettingsForm.minimumUniqueCustomers),
        trackingPeriodHours: Number(demandSettingsForm.trackingPeriodHours),
      }),
    });
  }, "Pulse AI unavailable-demand threshold updated instantly");

  const reset = () => {
    setForm(empty);
    setEditingId("");
    setFormOpen(false);
  };

  const edit = (item) => {
    setEditingId(item._id || item.id);
    setForm({
      email: item.email || "",
      label: item.label || "",
      isEnabled: item.isEnabled !== false,
      receivePulseAIUnavailableAlerts: item.receivePulseAIUnavailableAlerts === true,
      source: item.source || "manual",
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    await apiFetch(editingId ? `/admin/notification-emails/${editingId}` : "/admin/notification-emails", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(form),
    });
    reset();
  }, editingId ? "Notification email updated" : "Notification email added");

  const remove = (item) => runAction(async () => {
    if (!window.confirm(`Delete notification email ${item.email}?`)) return;
    await apiFetch(`/admin/notification-emails/${item._id || item.id}`, { method: "DELETE" });
  }, "Notification email deleted");

  const toggle = (item) => runAction(async () => {
    await apiFetch(`/admin/notification-emails/${item._id || item.id}`, {
      method: "PUT",
      body: JSON.stringify({
        email: item.email,
        label: item.label || "",
        isEnabled: item.isEnabled === false,
        receivePulseAIUnavailableAlerts: item.receivePulseAIUnavailableAlerts === true,
      }),
    });
  }, item.isEnabled === false ? "Booking notifications enabled" : "Booking notifications disabled");

  const toggleUnavailableAlerts = (item) => runAction(async () => {
    await apiFetch(`/admin/notification-emails/${item._id || item.id}`, {
      method: "PUT",
      body: JSON.stringify({
        email: item.email,
        label: item.label || "",
        isEnabled: item.isEnabled !== false,
        receivePulseAIUnavailableAlerts: item.receivePulseAIUnavailableAlerts !== true,
      }),
    });
  }, item.receivePulseAIUnavailableAlerts === true
    ? "Pulse AI demand alerts disabled for this email"
    : "Pulse AI demand alerts enabled for this email");

  return (
    <div className="manager-grid list-only notification-email-page">
      <section className="glass-panel notification-email-editor">
        <p className="eyebrow">Notification delivery</p>
        <h2>Email Notifications</h2>
        <p className="muted">Manage booking recipients and additional addresses for Pulse AI unavailable product/service demand alerts. Admin-account demand alerts are controlled from Admin Accounts.</p>
        <div className="pulse-ai-demand-settings-panel">
          <div>
            <p className="eyebrow">Aggregated demand rule</p>
            <h3>Unavailable electrical demand threshold</h3>
            <p className="muted">Only electrical/electronics products, related spares/accessories, and services are tracked. One customer counts once per requested item in the rolling period.</p>
          </div>
          <div className="two-col">
            <Input
              label="Minimum unique customers"
              type="number"
              value={demandSettingsForm.minimumUniqueCustomers}
              onChange={(value) => setDemandSettingsForm((current) => ({ ...current, minimumUniqueCustomers: value }))}
            />
            <Select
              label="Tracking period"
              value={Number(demandSettingsForm.trackingPeriodHours)}
              onChange={(trackingPeriodHours) => setDemandSettingsForm((current) => ({ ...current, trackingPeriodHours }))}
              options={[
                { value: 24, label: "24 hours" },
                { value: 168, label: "7 days" },
                { value: 720, label: "30 days" },
              ]}
            />
          </div>
          <div className="pulse-ai-demand-settings-footer">
            <span>{Number(demandSettings.trackedDemands || 0)} relevant unavailable demand type(s) active in this period</span>
            <button
              className="primary-button"
              type="button"
              disabled={busy || Number(demandSettingsForm.minimumUniqueCustomers) < 2 || Number(demandSettingsForm.minimumUniqueCustomers) > 100}
              onClick={saveDemandSettings}
            >
              Save demand rule
            </button>
          </div>
          <small className="field-hint">Duplicate protection: after an alert, the same demand needs another full threshold cohort of new unique customers and must pass the cooldown before another email can be sent.</small>
        </div>
        <div className="notification-analytics">
          <Detail label="Booking Enabled" value={enabledCount} />
          <Detail label="Booking Disabled" value={disabledCount} />
          <Detail label="Pulse AI Demand Alerts" value={unavailableAlertCount} />
          <Detail label="Last Sent" value={formatDateTime(lastSent) || "No delivery yet"} />
        </div>
      </section>

      <section className="list-panel glass-panel notification-recipients-panel">
        <div className="list-panel-toolbar">
          <h2>Notification Recipients</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Email
          </button>
        </div>
        {!emails.length && <p className="muted">No custom notification emails yet. Active admin account emails will still receive booking alerts.</p>}
        <div className="notification-recipient-grid">
          {emails.map((item) => (
            <article className="notification-recipient-card" key={item._id || item.id}>
              <div className="notification-recipient-card-main">
                <div className="notification-recipient-avatar" aria-hidden="true">
                  <Mail size={18} />
                </div>
                <div className="notification-recipient-copy">
                  <strong>{item.label || item.email}</strong>
                  <span>{item.email}</span>
                  <small>{item.source === "adminAccount" ? "Admin account recipient" : "Additional email recipient"}</small>
                  <small>{item.lastDeliveryAt ? `Last delivered ${formatDateTime(item.lastDeliveryAt)}` : "No delivery recorded yet"}</small>
                </div>
              </div>
              <div className="notification-recipient-card-meta">
                <span className={`status-badge ${item.isEnabled !== false ? "repaired" : ""}`}>
                  {item.isEnabled !== false ? "Booking On" : "Booking Off"}
                </span>
                {item.source === "manual" ? (
                  <span className={`status-badge ${item.receivePulseAIUnavailableAlerts === true ? "warning" : ""}`}>
                    Demand alerts {item.receivePulseAIUnavailableAlerts === true ? "On" : "Off"}
                  </span>
                ) : (
                  <small className="notification-managed-note">Demand alerts managed in Admin Accounts</small>
                )}
              </div>
              <div className={`notification-recipient-card-actions${item.source === "manual" ? " has-four" : ""}`}>
                <button type="button" className="admin-action-btn" onClick={() => toggle(item)}>
                  {item.isEnabled !== false ? "Booking Off" : "Booking On"}
                </button>
                {item.source === "manual" ? (
                  <button type="button" className="admin-action-btn" onClick={() => toggleUnavailableAlerts(item)}>
                    Toggle alerts
                  </button>
                ) : null}
                <button type="button" className="admin-action-btn" onClick={() => edit(item)}>Edit</button>
                <button className="admin-action-btn danger" type="button" onClick={() => remove(item)}>Delete</button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Notification Email" : "Add Notification Email"}
        subtitle="Booking recipients and Pulse AI unavailable demand alert addresses."
        onClose={reset}
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || !form.email} onClick={save}>
              {editingId ? "Update Email" : "Add Email"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <div className="two-col">
          <Input label="Recipient Email" type="email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
          <Input label="Label / Team Member" value={form.label} onChange={(label) => setForm({ ...form, label })} />
        </div>
        <Toggle label="Receive booking notifications" checked={form.isEnabled !== false} onChange={(isEnabled) => setForm({ ...form, isEnabled })} />
        <Toggle
          label={form.source === "adminAccount"
            ? "Pulse AI demand emails are managed from Admin Accounts"
            : "Receive Pulse AI unavailable product/service demand emails"}
          checked={form.receivePulseAIUnavailableAlerts === true}
          disabled={form.source === "adminAccount"}
          onChange={(receivePulseAIUnavailableAlerts) => setForm({ ...form, receivePulseAIUnavailableAlerts })}
        />
      </AdminFormModal>
    </div>
  );
}

function ProductManager({ title = "Our Services", products, categories, runAction, busy, featuredDefault = false }) {
  const empty = {
    title: "",
    slug: "",
    category: "",
    categoryName: "",
    iconName: "Plug",
    iconImageUrl: "",
    badge: "",
    seoTitle: "",
    seoDescription: "",
    shortDescription: "",
    description: "",
    imageUrl: "",
    highlights: "",
    detailEyebrow: "",
    detailOverview: "",
    detailWhatsAppDraft: null,
    detailIdealFor: "",
    detailSteps: "",
    detailFeatures: "",
    isActive: true,
    isFeatured: featuredDefault,
    displayOrder: 0,
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [openProductId, setOpenProductId] = useState("");
  const batch = useBatchSelection(products);

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const edit = (product) => {
    setEditingId(product._id);
    setOpenProductId(product._id);
    setForm({
      title: product.title || "",
      slug: product.slug || "",
      category: product.category?._id || product.category || "",
      categoryName: product.category?.name || product.categoryName || "",
      iconName: product.iconName || "Plug",
      iconImageUrl: product.iconImageUrl || product.iconUrl || "",
      badge: product.badge || "",
      seoTitle: product.seoTitle || "",
      seoDescription: product.seoDescription || "",
      shortDescription: product.shortDescription || "",
      description: product.description || "",
      imageUrl: product.imageUrl || "",
      highlights: arrayToLines(product.highlights),
      detailEyebrow: product.detail?.eyebrow || "",
      detailOverview: product.detail?.overview || "",
      detailWhatsAppDraft: product.detail?.whatsappDraft || null,
      detailIdealFor: arrayToLines(product.detail?.idealFor),
      detailSteps: arrayToLines(product.detail?.steps),
      detailFeatures: arrayToLines(product.detail?.features),
      isActive: product.isActive !== false,
      isFeatured: Boolean(product.isFeatured),
      displayOrder: product.displayOrder || 0,
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    const category = categories.find((item) => item._id === form.category);
    const payload = {
      title: form.title,
      slug: form.slug,
      category: form.category,
      categoryName: category?.name || form.categoryName,
      iconName: form.iconName,
      iconImageUrl: form.iconImageUrl,
      badge: form.badge,
      seoTitle: form.seoTitle,
      seoDescription: form.seoDescription,
      shortDescription: form.shortDescription,
      description: form.description,
      imageUrl: form.imageUrl,
      highlights: servicePointsFromLines(form.highlights),
      detail: {
        eyebrow: form.detailEyebrow,
        overview: form.detailOverview,
        ...(form.detailWhatsAppDraft !== null ? { whatsappDraft: form.detailWhatsAppDraft } : {}),
        idealFor: servicePointsFromLines(form.detailIdealFor),
        steps: servicePointsFromLines(form.detailSteps),
        features: servicePointsFromLines(form.detailFeatures),
      },
      isActive: form.isActive,
      isFeatured: featuredDefault ? true : form.isFeatured,
      displayOrder: Number(form.displayOrder || 0),
    };
    await apiFetch(editingId ? `/admin/products/${editingId}` : "/admin/products", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, "Product saved");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} ${title.toLowerCase()} item${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/admin/products/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openProductId)) setOpenProductId("");
    batch.clearSelection();
  }, `${title} deleted`);

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>{title}</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add {title}
          </button>
        </div>
        {!products.length && <p className="muted">No {title.toLowerCase()} yet.</p>}
        <BatchToolbar
          total={products.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun={title}
        />
        {products.map((product) => (
          <AccordionCard
            key={product._id}
            id={product._id}
            openId={openProductId}
            onToggle={setOpenProductId}
            imageUrl={product.imageUrl}
            title={product.title}
            meta={product.category?.name || product.categoryName || "No category"}
            status={product.isActive === false ? "Inactive" : "Active"}
            selectable
            checked={batch.selectedSet.has(product._id)}
            selected={batch.selectedSet.has(product._id)}
            selectLabel={`Select ${product.title || title}`}
            onSelect={(checked) => batch.toggleOne(product._id, checked)}
            disabled={busy}
          >
            <p>{product.shortDescription || product.description || "No description added."}</p>
            <div className="detail-grid compact-details">
              <Detail label="Slug" value={product.slug || "Not set"} />
              <Detail label="Badge" value={product.badge || "None"} />
              <Detail label="Display Order" value={product.displayOrder ?? 0} />
              <Detail label="Featured" value={product.isFeatured ? "Yes" : "No"} />
            </div>
            <div className="button-row">
              <button type="button" onClick={() => edit(product)}>Edit</button>
              <button className="danger" type="button" onClick={() => runAction(() => apiFetch(`/admin/products/${product._id}`, { method: "DELETE" }), "Product deleted")}>
                Delete
              </button>
            </div>
          </AccordionCard>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? `Edit ${title}` : `Add ${title}`}
        onClose={reset}
        wide
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy} onClick={save}>Save {title}</button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <ListingDrafts key={editingId || "new"} kind="service" form={form} setForm={setForm} apiFetch={apiFetch} categories={categories} uploading={imageUploading}>
        <div className="two-col">
          <Input aiField="title" label="Title" value={form.title} onChange={(nextTitle) => setForm({ ...form, title: nextTitle })} />
          <Input aiField="slug" label="Slug" value={form.slug} onChange={(slug) => setForm({ ...form, slug })} />
          <Select
            label="Category"
            value={form.category}
            onChange={(category) => setForm({ ...form, category })}
            options={categories.map((item) => ({ value: item._id, label: item.name }))}
          />
          <IconPickerInput label="Icon" value={form.iconName} onChange={(iconName) => setForm({ ...form, iconName })} />
          <Input aiField="badge" label="Badge" value={form.badge} onChange={(badge) => setForm({ ...form, badge })} />
          <Input label="Display order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
        </div>
        <ImageField onUploadingChange={setImageUploading} label="Icon image URL" value={form.iconImageUrl} onChange={(iconImageUrl) => setForm((current) => ({ ...current, iconImageUrl }))} />
        <Textarea aiField="shortDescription" label="Short description" value={form.shortDescription} onChange={(shortDescription) => setForm({ ...form, shortDescription })} />
        <Textarea aiField="description" label="Full description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <ImageField onUploadingChange={setImageUploading} value={form.imageUrl} onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))} />
        <Textarea aiField="highlights" label="Highlights, one per line" value={form.highlights} onChange={(highlights) => setForm({ ...form, highlights })} />
        <div className="two-col">
          <Input aiField="detailEyebrow" label="Detail eyebrow" value={form.detailEyebrow} onChange={(detailEyebrow) => setForm({ ...form, detailEyebrow })} />
          <Textarea aiField="detailOverview" label="Detail overview" value={form.detailOverview} onChange={(detailOverview) => setForm({ ...form, detailOverview })} />
        </div>
        <p className="muted">Start each service point on a new line. Commas can stay inside a point.</p>
        <div className="three-col">
          <Textarea aiField="detailIdealFor" label="Ideal for, one point per line" value={form.detailIdealFor} onChange={(detailIdealFor) => setForm({ ...form, detailIdealFor })} />
          <Textarea aiField="detailSteps" label="How it works, one step per line" value={form.detailSteps} onChange={(detailSteps) => setForm({ ...form, detailSteps })} />
          <Textarea aiField="detailFeatures" label="Features, one point per line" value={form.detailFeatures} onChange={(detailFeatures) => setForm({ ...form, detailFeatures })} />
        </div>
        <div className="field">
          <DraftLabel field="detailWhatsAppDraft" htmlFor="service-whatsapp-draft">WhatsApp draft</DraftLabel>
          <textarea
            id="service-whatsapp-draft"
            rows={4}
            maxLength={SERVICE_WHATSAPP_DRAFT_LIMIT}
            aria-describedby="service-whatsapp-draft-hint"
            value={form.detailWhatsAppDraft ?? getDefaultServiceWhatsAppDraft({
              title: form.title,
              slug: form.slug,
              detail: { idealFor: servicePointsFromLines(form.detailIdealFor) },
            })}
            onChange={(event) => setForm({ ...form, detailWhatsAppDraft: event.target.value })}
          />
          <small className="muted" id="service-whatsapp-draft-hint">
            Customers can edit this message in WhatsApp before sending. Clear this field and save to restore the suggested draft.
          </small>
        </div>
        <div className="admin-form-section">
          <h3>Search preview</h3>
          <Input aiField="seoTitle" label="SEO title (optional)" value={form.seoTitle} onChange={(seoTitle) => setForm({ ...form, seoTitle })} />
          <Textarea aiField="seoDescription" label="SEO description (optional)" rows={3} value={form.seoDescription} onChange={(seoDescription) => setForm({ ...form, seoDescription })} />
        </div>
        <div className="toggle-row">
          <Toggle label="Active" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
          {!featuredDefault && <Toggle label="Featured" checked={form.isFeatured} onChange={(isFeatured) => setForm({ ...form, isFeatured })} />}
        </div>
        </ListingDrafts>
      </AdminFormModal>
    </div>
  );
}

const emptyShopCategory = { name: "", imageUrl: "", imagePublicId: "" };

function ShopCategoryManager({ cards, runAction, busy }) {
  const [form, setForm] = useState(emptyShopCategory);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const reset = () => {
    setForm(emptyShopCategory);
    setEditing(false);
  };
  const save = (event) => {
    event.preventDefault();
    if (busy || uploading || !form.name.trim()) return;
    runAction(async () => {
      await apiFetch("/shop-products/admin/category-cards", { method: "PUT", body: JSON.stringify(form) });
      reset();
    }, "Shop category saved");
  };
  return (
    <div className="manager-grid">
      <form className="editor glass-panel" onSubmit={save}>
        <h2>{editing ? "Edit category image" : "Add shop category"}</h2>
        <label className="field">
          <span>Category name</span>
          <input required maxLength={120} readOnly={editing} value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
        </label>
        <ImageField key={editing ? form.name : "new"} label="Category image URL" value={form.imageUrl}
          hint="This image appears under Shop by category in the Android app."
          onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl, imagePublicId: "" }))}
          onMultipleUpload={([image]) => {
            if (image) setForm((current) => ({ ...current, imageUrl: image.url, imagePublicId: image.publicId || "" }));
          }}
          onUploadingChange={setUploading} />
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={busy || uploading || !form.name.trim()}>Save category</button>
          {editing && <button type="button" className="ghost-button" onClick={reset} disabled={busy || uploading}>Add another category</button>}
        </div>
      </form>
      <section className="list-panel glass-panel">
        <h2>Shop categories</h2>
        {!cards.length && <p className="muted">No shop categories yet.</p>}
        {cards.map((card) => (
          <div className="list-item shop-category-card-row" key={card.name}>
            {card.imageUrl ? <img src={card.imageUrl} alt="" loading="lazy" /> : <span className="shop-category-card-placeholder" aria-hidden="true">{[...card.name][0]}</span>}
            <div><strong>{card.name}</strong><span>{card.imageUrl ? "Image set" : "Default icon"}</span></div>
            <button type="button" disabled={busy || uploading} aria-label={`Edit ${card.name} image`}
              onClick={() => { setForm(card); setEditing(true); }}>Edit</button>
          </div>
        ))}
      </section>
    </div>
  );
}

// Legacy editor retained for existing data migrations; hidden from navigation.
// eslint-disable-next-line no-unused-vars
function CategoryManager({ categories, runAction, busy }) {
  const empty = { name: "", slug: "", description: "", imageUrl: "", isActive: true, displayOrder: 0 };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");

  const save = () => runAction(async () => {
    await apiFetch(editingId ? `/admin/categories/${editingId}` : "/admin/categories", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(form),
    });
    setForm(empty);
    setEditingId("");
  }, "Category saved");

  return (
    <div className="manager-grid">
      <section className="editor glass-panel">
        <h2>{editingId ? "Edit Category" : "Add Category"}</h2>
        <div className="two-col">
          <Input label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <Input label="Slug" value={form.slug} onChange={(slug) => setForm({ ...form, slug })} />
          <Input label="Display order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
        </div>
        <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} />
        <Toggle label="Active" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
        <button className="primary-button" disabled={busy} onClick={save}>Save Category</button>
      </section>

      <section className="list-panel glass-panel">
        <h2>Categories</h2>
        {categories.map((category) => (
          <div className="list-item compact" key={category._id}>
            <div>
              <strong>{category.name}</strong>
              <span>{category.slug}</span>
            </div>
            <button onClick={() => { setEditingId(category._id); setForm(category); }}>Edit</button>
            <button className="danger" onClick={() => runAction(() => apiFetch(`/admin/categories/${category._id}`, { method: "DELETE" }), "Category deleted")}>
              Delete
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}

// eslint-disable-next-line no-unused-vars
function HeroManager({ hero, runAction, busy }) {
  const [form, setForm] = useState(() => heroToForm(hero));

  useEffect(() => {
    setForm(heroToForm(hero));
  }, [hero]);

  const save = () => runAction(() => apiFetch("/admin/hero", {
    method: "PUT",
    body: JSON.stringify({
      eyebrow: form.eyebrow,
      title: form.title,
      highlight: form.highlight,
      titleSuffix: form.titleSuffix,
      description: form.description,
      primaryCta: { label: form.primaryLabel, href: form.primaryHref },
      secondaryCta: { label: form.secondaryLabel, href: form.secondaryHref },
      image: { url: form.imageUrl, alt: form.imageAlt },
      trustBadges: form.trustBadges.filter((item) => item.label || item.iconName),
      floatingBadges: form.floatingBadges.filter((item) => item.label || item.value),
      isActive: true,
    }),
  }), "Hero saved");

  return (
    <section className="editor glass-panel single">
      <h2>Hero Section</h2>
      <div className="two-col">
        <Input label="Eyebrow" value={form.eyebrow} onChange={(eyebrow) => setForm({ ...form, eyebrow })} />
        <Input label="Title" value={form.title} onChange={(title) => setForm({ ...form, title })} />
        <Input label="Highlight" value={form.highlight} onChange={(highlight) => setForm({ ...form, highlight })} />
        <Input label="Title suffix" value={form.titleSuffix} onChange={(titleSuffix) => setForm({ ...form, titleSuffix })} />
        <Input label="Primary CTA label" value={form.primaryLabel} onChange={(primaryLabel) => setForm({ ...form, primaryLabel })} />
        <Input label="Primary CTA href" value={form.primaryHref} onChange={(primaryHref) => setForm({ ...form, primaryHref })} />
        <Input label="Secondary CTA label" value={form.secondaryLabel} onChange={(secondaryLabel) => setForm({ ...form, secondaryLabel })} />
        <Input label="Secondary CTA href" value={form.secondaryHref} onChange={(secondaryHref) => setForm({ ...form, secondaryHref })} />
      </div>
      <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
      <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} />
      <Input label="Image alt" value={form.imageAlt} onChange={(imageAlt) => setForm({ ...form, imageAlt })} />
      <RepeatableRows
        title="Trust Badges"
        items={form.trustBadges}
        emptyItem={{ iconName: "ShieldCheck", label: "" }}
        onChange={(trustBadges) => setForm({ ...form, trustBadges })}
        renderItem={(badge, update) => (
          <div className="two-col">
            <IconPickerInput label="Icon" value={badge.iconName} onChange={(iconName) => update({ iconName })} />
            <Input label="Label" value={badge.label} onChange={(label) => update({ label })} />
          </div>
        )}
      />
      <RepeatableRows
        title="Floating Badges"
        items={form.floatingBadges}
        emptyItem={{ label: "", value: "" }}
        onChange={(floatingBadges) => setForm({ ...form, floatingBadges })}
        renderItem={(badge, update) => (
          <div className="two-col">
            <Input label="Label" value={badge.label} onChange={(label) => update({ label })} />
            <Input label="Value" value={badge.value} onChange={(value) => update({ value })} />
          </div>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save Hero</button>
    </section>
  );
}

function heroToForm(hero) {
  return {
    eyebrow: hero?.eyebrow || "",
    title: hero?.title || "",
    highlight: hero?.highlight || "",
    titleSuffix: hero?.titleSuffix || "",
    description: hero?.description || "",
    primaryLabel: hero?.primaryCta?.label || "",
    primaryHref: hero?.primaryCta?.href || "",
    secondaryLabel: hero?.secondaryCta?.label || "",
    secondaryHref: hero?.secondaryCta?.href || "",
    imageUrl: hero?.image?.url || "",
    imageAlt: hero?.image?.alt || "",
    trustBadges: hero?.trustBadges?.length ? hero.trustBadges : [{ iconName: "ShieldCheck", label: "" }],
    floatingBadges: hero?.floatingBadges?.length ? hero.floatingBadges : [{ label: "", value: "" }],
  };
}

// eslint-disable-next-line no-unused-vars
function ContactManager({ contact, runAction, busy }) {
  const [form, setForm] = useState(() => contactToForm(contact));

  useEffect(() => {
    setForm(contactToForm(contact));
  }, [contact]);

  const save = () => runAction(() => apiFetch("/admin/contact", {
    method: "PUT",
    body: JSON.stringify({
      ...form,
      socialLinks: form.socialLinks.filter((item) => item.platform || item.url),
    }),
  }), "Contact saved");

  return (
    <section className="editor glass-panel single">
      <h2>Contact Details</h2>
      <div className="two-col">
        <Input label="Phone" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} />
        <Input label="Alternate phone" value={form.alternatePhone} onChange={(alternatePhone) => setForm({ ...form, alternatePhone })} />
        <Input label="WhatsApp number" value={form.whatsappNumber} onChange={(whatsappNumber) => setForm({ ...form, whatsappNumber })} />
        <Input label="Email" value={form.email} onChange={(email) => setForm({ ...form, email })} />
        <Input label="Short address" value={form.shortAddress} onChange={(shortAddress) => setForm({ ...form, shortAddress })} />
        <Input label="Formspree endpoint" value={form.formspreeEndpoint} onChange={(formspreeEndpoint) => setForm({ ...form, formspreeEndpoint })} />
      </div>
      <Textarea label="WhatsApp message" value={form.whatsappMessage} onChange={(whatsappMessage) => setForm({ ...form, whatsappMessage })} />
      <Textarea label="Address" value={form.address} onChange={(address) => setForm({ ...form, address })} />
      <Textarea label="Google map embed URL" value={form.googleMapEmbedUrl} onChange={(googleMapEmbedUrl) => setForm({ ...form, googleMapEmbedUrl })} />
      <Textarea label="Street view embed URL" value={form.streetViewEmbedUrl} onChange={(streetViewEmbedUrl) => setForm({ ...form, streetViewEmbedUrl })} />
      <RepeatableRows
        title="Social Links"
        items={form.socialLinks}
        emptyItem={{ platform: "Facebook", url: "" }}
        onChange={(socialLinks) => setForm({ ...form, socialLinks })}
        renderItem={(link, update) => (
          <div className="two-col">
            <Input label="Platform" value={link.platform} onChange={(platform) => update({ platform })} />
            <Input label="URL" value={link.url} onChange={(url) => update({ url })} />
          </div>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save Contact</button>
    </section>
  );
}

let galleryDraftSequence = 0;

function ensureGalleryItemIds(items) {
  const seen = new Set();
  return items.map((item) => {
    let id = String(item.id || item._id || "");
    if (!id || seen.has(id)) id = `gallery-${Date.now()}-${++galleryDraftSequence}`;
    seen.add(id);
    return item.id === id ? item : { ...item, id };
  });
}

function GalleryManager({ content, runAction, busy }) {
  const contentMap = useMemo(
    () => Object.fromEntries(content.map((doc) => [doc.key, doc.value])),
    [content],
  );
  const [form, setForm] = useState(() => contentToForm("gallery", contentMap.gallery));

  useEffect(() => {
    setForm(contentToForm("gallery", contentMap.gallery));
  }, [contentMap]);

  const save = () => runAction(async () => {
    await apiFetch("/admin/site-content/gallery", {
      method: "PUT",
      body: JSON.stringify({ value: formToContent("gallery", form) }),
    });
  }, "Gallery saved");

  const addUploadedImages = (images = []) => {
    const uploadedItems = images
      .filter((image) => image?.url)
      .map((image) => ({
        imageUrl: image.url,
        imagePublicId: image.publicId || "",
        label: image.alt || image.name || (image.originalName ? image.originalName.replace(/\.[^.]+$/, "") : "Gallery image"),
        caption: "",
        aspectRatio: "1:1",
      }));
    if (!uploadedItems.length) return;
    setForm((current) => ({ ...current, items: ensureGalleryItemIds([...current.items, ...uploadedItems]) }));
  };

  return (
    <section className="editor glass-panel single">
      <h2>Gallery Section</h2>
      <SectionHeadingFields form={form} setForm={setForm} includeDescription={false} />
      <ImageField
        label="Bulk Gallery Upload"
        value=""
        onChange={() => undefined}
        multiple
        onMultipleUpload={addUploadedImages}
      />
      <GalleryPreview
        items={form.items}
        busy={busy}
        onRatioChange={(id, aspectRatio) => setForm((current) => ({
          ...current,
          items: current.items.map((item) => item.id === id ? { ...item, aspectRatio } : item),
        }))}
        onMove={(id, targetId) => setForm((current) => ({
          ...current,
          items: moveGalleryItem(current.items, id, targetId),
        }))}
      />
      <RepeatableRows
        title="Gallery Items"
        items={form.items}
        emptyItem={{ imageUrl: "", label: "", caption: "", aspectRatio: "1:1" }}
        onChange={(items) => setForm((current) => ({ ...current, items: ensureGalleryItemIds(items) }))}
        enableBatchDelete
        renderItem={(item, update) => (
          <>
            <div className="two-col">
              <Input label="Label" value={item.label} onChange={(label) => update({ label })} />
              <GalleryRatioSelect item={item} disabled={busy} onChange={(aspectRatio) => update({ aspectRatio })} />
            </div>
            <ImageField value={item.imageUrl || item.src || item.url} onChange={(imageUrl) => update({ imageUrl, src: imageUrl, url: imageUrl, imagePublicId: "", publicId: "", originalUrl: "" })} />
            <Textarea label="Caption" value={item.caption} onChange={(caption) => update({ caption })} />
          </>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save Gallery</button>
    </section>
  );
}

function ShopHighlightsManager({ content, runAction, busy }) {
  const contentMap = useMemo(
    () => Object.fromEntries(content.map((doc) => [doc.key, doc.value])),
    [content],
  );
  const [form, setForm] = useState(() => ({
    eyebrow: "Discover",
    title: "Shop",
    highlight: "highlights",
    ...contentToForm("shopHighlights", contentMap.shopHighlights),
  }));

  useEffect(() => {
    setForm({
      eyebrow: "Discover",
      title: "Shop",
      highlight: "highlights",
      ...contentToForm("shopHighlights", contentMap.shopHighlights),
    });
  }, [contentMap]);

  const save = () => runAction(async () => {
    await apiFetch("/admin/site-content/shopHighlights", {
      method: "PUT",
      body: JSON.stringify({ value: formToContent("shopHighlights", form) }),
    });
  }, "Shop Highlights saved");

  const addUploadedImages = (images = []) => {
    const uploadedItems = images
      .filter((image) => image?.url)
      .map((image, index) => ({
        imageUrl: image.url,
        originalUrl: image.originalUrl || "",
        imagePublicId: image.publicId || "",
        alt: image.alt || image.name || (image.originalName
          ? image.originalName.replace(/\.[^.]+$/, "")
          : `Shop highlight ${(form.items || []).length + index + 1}`),
        linkUrl: "",
      }));
    if (!uploadedItems.length) return;
    setForm((current) => ({ ...current, items: [...(current.items || []), ...uploadedItems] }));
  };

  const items = Array.isArray(form.items) ? form.items : [];

  return (
    <section className="editor glass-panel single shop-highlights-admin">
      <div>
        <p className="eyebrow">Homepage content</p>
        <h2>Shop Highlights</h2>
        <p className="muted">Image-only cards stack while visitors scroll. Each card can open an optional internal or external link.</p>
      </div>
      <SectionHeadingFields form={form} setForm={setForm} includeDescription={false} />
      <ImageField
        label="Bulk highlight image upload"
        hint="Recommended aspect ratio: 12:5 (1440 x 600 px or larger). Upload up to 8 JPG, PNG, WebP, or AVIF images at once; maximum 5 MB each."
        value=""
        onChange={() => undefined}
        multiple
        onMultipleUpload={addUploadedImages}
      />

      {items.length ? (
        <div className="admin-highlight-preview-grid" aria-label="Published highlight previews">
          {items.map((item, index) => (
            <figure key={`${item.imageUrl || index}-${index}`}>
              <img src={item.imageUrl || item.src} alt={item.alt || `Shop highlight ${index + 1}`} />
              <figcaption>{item.linkUrl || "No destination link"}</figcaption>
            </figure>
          ))}
        </div>
      ) : null}

      <RepeatableRows
        title="Highlight Cards"
        items={items}
        emptyItem={{ imageUrl: "", imagePublicId: "", originalUrl: "", alt: "", linkUrl: "" }}
        onChange={(nextItems) => setForm({ ...form, items: nextItems })}
        enableBatchDelete
        getItemTitle={(item, index) => item.alt || `Shop highlight ${index + 1}`}
        getItemMeta={(item) => item.linkUrl || "No destination link"}
        renderItem={(item, update) => (
          <>
            <ImageField
              label="Card image"
              hint="Recommended aspect ratio: 12:5 (1440 x 600 px or larger)."
              value={item.imageUrl || item.src}
              onChange={(imageUrl) => update({ imageUrl, src: imageUrl, url: imageUrl, imagePublicId: "", publicId: "", originalUrl: "" })}
            />
            <div className="two-col">
              <Input label="Image alt text" value={item.alt} onChange={(alt) => update({ alt })} />
              <Input
                label="Destination URL (optional)"
                value={item.linkUrl}
                placeholder="https://example.com or /products"
                onChange={(linkUrl) => update({ linkUrl })}
              />
            </div>
          </>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>
        {busy ? "Saving..." : "Save Shop Highlights"}
      </button>
    </section>
  );
}

function contactToForm(contact) {
  return {
    phone: contact?.phone || "",
    alternatePhone: contact?.alternatePhone || "",
    whatsappNumber: contact?.whatsappNumber || "",
    whatsappMessage: contact?.whatsappMessage || "",
    email: contact?.email || "",
    address: contact?.address || "",
    shortAddress: contact?.shortAddress || "",
    googleMapEmbedUrl: contact?.googleMapEmbedUrl || "",
    streetViewEmbedUrl: contact?.streetViewEmbedUrl || "",
    formspreeEndpoint: contact?.formspreeEndpoint || "https://formspree.io/f/xeeooogp",
    socialLinks: contact?.socialLinks?.length ? contact.socialLinks : [{ platform: "Facebook", url: "" }],
  };
}

function OfferManager({ offers, runAction, busy, canMarket }) {
  const empty = { title: "", description: "", code: "", imageUrl: "", ctaLabel: "Book now", ctaHref: "#contact", isActive: true, displayOrder: 0 };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openOfferId, setOpenOfferId] = useState("");
  const [marketingOffer, setMarketingOffer] = useState(null);
  const batch = useBatchSelection(offers);

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const save = () => runAction(async () => {
    const response = await apiFetch(editingId ? `/admin/offers/${editingId}` : "/admin/offers", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(form),
    });
    if (response.data?._id) setOpenOfferId(response.data._id);
    reset();
  }, "Offer saved");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} offer${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/admin/offers/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openOfferId)) setOpenOfferId("");
    batch.clearSelection();
  }, "Offers deleted");

  return (
    <div className="manager-grid list-only offer-manager">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Offers</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Offer
          </button>
        </div>
        {!offers.length && <p className="muted">No offers yet.</p>}
        <BatchToolbar
          total={offers.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="offers"
        />
        {offers.map((offer) => (
          <AccordionCard
            key={offer._id}
            id={offer._id}
            openId={openOfferId}
            onToggle={setOpenOfferId}
            imageUrl={offer.imageUrl}
            title={offer.title}
            meta={offer.code || "No code"}
            status={offer.isActive === false ? "Inactive" : "Active"}
            selectable
            checked={batch.selectedSet.has(offer._id)}
            selected={batch.selectedSet.has(offer._id)}
            selectLabel={`Select ${offer.title || "offer"}`}
            onSelect={(checked) => batch.toggleOne(offer._id, checked)}
            disabled={busy}
          >
            <div className={`offer-expanded${offer.imageUrl ? " has-image" : ""}`}>
              {offer.imageUrl && <img src={offer.imageUrl} alt={offer.title || "Offer artwork"} loading="lazy" />}
              <div className="offer-expanded-details">
                {offer.description && <p>{offer.description}</p>}
                <div className="detail-grid compact-details">
                  <Detail label="CTA" value={offer.ctaLabel || "Not set"} />
                  <Detail label="Display order" value={offer.displayOrder ?? 0} />
                  <Detail label="Link" value={offer.ctaHref || "Not set"} />
                  <Detail label="Code" value={offer.code || "—"} />
                </div>
              </div>
            </div>
            <div className="button-row">
              {canMarket && (
                <button className="offer-marketing-button icon-text" type="button" disabled={busy || offer.isActive === false ||
                  (offer.startsAt && new Date(offer.startsAt) > new Date()) ||
                  (offer.endsAt && new Date(offer.endsAt) <= new Date())} onClick={() => setMarketingOffer(offer)}>
                  <Send size={15} /> Send on WhatsApp
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpenOfferId(offer._id);
                  setEditingId(offer._id);
                  setForm({ ...empty, ...offer });
                  setFormOpen(true);
                }}
              >
                Edit
              </button>
              <button className="danger" type="button" onClick={() => runAction(() => apiFetch(`/admin/offers/${offer._id}`, { method: "DELETE" }), "Offer deleted")}>
                Delete
              </button>
            </div>
          </AccordionCard>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Offer" : "Add Offer"}
        onClose={reset}
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy} onClick={save}>Save Offer</button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <div className="two-col">
          <Input label="Title" value={form.title} onChange={(nextTitle) => setForm({ ...form, title: nextTitle })} />
          <Input label="Code" value={form.code} onChange={(code) => setForm({ ...form, code })} />
          <Input label="CTA label" value={form.ctaLabel} onChange={(ctaLabel) => setForm({ ...form, ctaLabel })} />
          <Input label="CTA href" value={form.ctaHref} onChange={(ctaHref) => setForm({ ...form, ctaHref })} />
          <Input label="Display order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
        </div>
        <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} />
        <Toggle label="Active" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
      </AdminFormModal>
      {marketingOffer && <WhatsAppMarketingModule apiFetch={apiFetch} offer={marketingOffer} onClose={() => setMarketingOffer(null)} />}
    </div>
  );
}

function BookingMessages({ bookingId, busy }) {
  const [body, setBody] = useState("");
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [sending, setSending] = useState(false);
  const pendingMessage = useRef(null);
  const path = `/admin/bookings/${bookingId}/messages`;

  useEffect(() => {
    let current = true;
    setState({ loading: true, error: "", data: null });
    apiFetch(path, { cache: "no-store" })
      .then((result) => {
        if (current) setState({ loading: false, error: "", data: result.data });
      })
      .catch((error) => {
        if (current) setState({ loading: false, error: error.message, data: null });
      });
    return () => { current = false; };
  }, [path, retry]);

  const send = async (event) => {
    event.preventDefault();
    const message = body.trim();
    if (!message || busy || sending || !state.data?.canSend) return;
    if (pendingMessage.current?.body !== message) {
      pendingMessage.current = { id: crypto.randomUUID(), body: message };
    }
    setSending(true);
    try {
      const result = await apiFetch(path, { method: "POST", body: JSON.stringify(pendingMessage.current) });
      setState({ loading: false, error: "", data: result.data });
      setBody("");
      pendingMessage.current = null;
      toast.success("Message sent to the customer app");
    } catch (error) {
      toast.error(error.message || "Could not send the booking message");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="booking-messages-panel">
      <h3>Message customer in the app</h3>
      {state.loading && <p className="muted" role="status">Loading messages…</p>}
      {state.error && <p className="muted" role="alert">{state.error} <button type="button" className="ghost-button" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
      {state.data?.messages.length > 0 && (
        <ul className="booking-messages-list">
          {state.data.messages.map((message) => <li key={message.id}>
            <p>{message.body}</p>
            <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)}</time>
          </li>)}
        </ul>
      )}
      {state.data && (state.data.canSend ? (
        <form onSubmit={send}>
          <p className="muted">The customer will see this in their repair booking details.</p>
          <label className="field">
            <span>Customer message</span>
            <textarea rows={3} maxLength={1000} required value={body} disabled={busy || sending} onChange={(event) => setBody(event.target.value)} />
          </label>
          <button type="submit" className="primary-button" disabled={busy || sending || !body.trim()}>
            <Send size={16} /> {sending ? "Sending…" : "Send message"}
          </button>
        </form>
      ) : <p className="muted">This booking is not linked to an app account or a verified WhatsApp booking.</p>)}
    </section>
  );
}

function BookingsManager({ bookings, runAction, busy }) {
  const [selected, setSelected] = useState(null);
  const batch = useBatchSelection(bookings);
  const activeBooking = selected ? bookings.find((booking) => booking._id === selected._id) || selected : null;

  const bookingProducts = (booking) => {
    const items = Array.isArray(booking?.products) ? booking.products.filter((item) => item?.productName) : [];
    if (items.length) return items;
    if (!booking?.productName) return [];
    return [{
      productName: booking.productName,
      productCategory: booking.productCategory,
      productImageUrl: booking.productImageUrl,
      quantity: 1,
    }];
  };

  const bookingTitle = (booking) => {
    const items = bookingProducts(booking);
    if (!items.length) return booking.repairType;
    if (items.length === 1) return items[0].productName;
    return `${items.length} products: ${items.slice(0, 3).map((item) => item.productName).join(", ")}${items.length > 3 ? "..." : ""}`;
  };

  const bookingImage = (booking) => bookingProducts(booking)[0]?.productImageUrl || booking.productImageUrl || "";

  const bookingMeta = (booking) => {
    const items = bookingProducts(booking);
    const categories = [...new Set(items.map((item) => item.productCategory).filter(Boolean))];
    return categories.join(", ") || booking.bookingSource || formatDateTime(booking.requestedAt || booking.createdAt);
  };

  const activeProducts = bookingProducts(activeBooking);

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} booking${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/admin/bookings/${id}`, { method: "DELETE" })));
    if (activeBooking && batch.selectedSet.has(activeBooking._id)) setSelected(null);
    batch.clearSelection();
  }, "Bookings deleted");

  return (
    <div className="manager-grid">
      <section className="list-panel glass-panel">
        <h2>Bookings</h2>
        {!bookings.length && <p className="muted">No booking requests yet.</p>}
        <BatchToolbar
          total={bookings.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="bookings"
        />
        {bookings.map((booking) => (
          <div
            className={`booking-row has-selection ${batch.selectedSet.has(booking._id) ? "batch-selected" : ""}`}
            key={booking._id}
            onClick={() => setSelected(booking)}
          >
            <span className="batch-row-check" onClick={(event) => event.stopPropagation()}>
              <BatchCheckbox
                compact
                label={`Select booking from ${booking.fullName || "customer"}`}
                checked={batch.selectedSet.has(booking._id)}
                onChange={(checked) => batch.toggleOne(booking._id, checked)}
                disabled={busy}
              />
            </span>
            {bookingImage(booking) ? (
              <img className="booking-thumb" src={bookingImage(booking)} alt={bookingTitle(booking) || "Booked product"} />
            ) : (
              <span className="booking-thumb placeholder">No image</span>
            )}
            <div>
              <strong>{booking.fullName}</strong>
              <span>{booking.phoneNumber}</span>
            </div>
            <div>
              <strong>{bookingTitle(booking)}</strong>
              <span>{bookingMeta(booking)}</span>
            </div>
            <span className="status-badge">{booking.bookingSource || "manual"}</span>
            <span className={`status-badge ${booking.status}`}>{booking.status === "repaired" ? "Repaired" : "Pending"}</span>
            <span className={`status-badge ${emailStatusClass(booking.emailNotification?.status)}`}>{emailStatusLabel(booking.emailNotification?.status)}</span>
          </div>
        ))}
      </section>

      <section className="editor glass-panel">
        <h2>Booking Details</h2>
        {!activeBooking && <p className="muted">Select a booking to view customer details.</p>}
        {activeBooking && (
          <>
            {activeProducts.length > 0 && (
              <div className="booking-products-details">
                <h3>Products Details</h3>
                <div className="booking-products-card-grid">
                  {activeProducts.map((product, index) => (
                    <article className="booking-product-detail-card" key={`${product.productId || product.productSlug || product.productName}-${index}`}>
                      <div className="booking-product-detail-image">
                        {product.productImageUrl ? (
                          <img src={product.productImageUrl} alt={product.productName} />
                        ) : (
                          <span>No image</span>
                        )}
                        <small>{index + 1}</small>
                      </div>
                      <div className="booking-product-detail-content">
                        <strong>{product.productName}</strong>
                        <span>{product.productCategory || "Product"}</span>
                      </div>
                      <small className="booking-product-qty-badge">Qty {Number(product.quantity || 1)}</small>
                    </article>
                  ))}
                </div>
              </div>
            )}
            {/* Display multiple images if available */}
            {activeBooking.images && activeBooking.images.length > 0 && (
              <div className="mb-4">
                <h4 className="text-sm font-medium text-muted-foreground mb-2">Images ({activeBooking.images.length})</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activeBooking.images.map((image, index) => (
                    <img
                      key={index}
                      src={image.url}
                      alt={`Booking attachment ${index + 1}`}
                      className="w-full h-32 object-cover rounded-lg cursor-pointer hover:opacity-80 transition-opacity"
                      onClick={() => window.open(image.url, '_blank')}
                    />
                  ))}
                </div>
              </div>
            )}
            {/* Display single image for backward compatibility */}
            {!activeBooking.images || activeBooking.images.length === 0 ? (
              activeBooking.imageUrl && <img className="detail-image" src={activeBooking.imageUrl} alt="" />
            ) : null}
            <div className="detail-grid">
              <Detail label="Name" value={activeBooking.fullName} />
              <Detail label="Phone" value={activeBooking.phoneNumber} />
              <Detail label="WhatsApp" value={activeBooking.whatsappNumber} />
              <Detail label="Repair Type" value={activeBooking.repairType} />
              <Detail label="Product Name" value={bookingTitle(activeBooking) || "Not linked"} />
              <Detail label="Product Category" value={bookingMeta(activeBooking) || "Not linked"} />
              <Detail label="Booking Source" value={activeBooking.bookingSource || "manual"} />
              <Detail label="Date / Day / Time" value={formatDateTime(activeBooking.requestedAt || activeBooking.createdAt, true)} />
              <Detail label="Status" value={activeBooking.status} />
              <Detail label="Email Delivery" value={emailStatusLabel(activeBooking.emailNotification?.status)} />
              <Detail label="Email Recipients" value={(activeBooking.emailNotification?.recipients || []).join(", ") || "Not sent"} />
              <Detail label="Failed Emails" value={(activeBooking.emailNotification?.failedRecipients || []).join(", ") || "None"} />
              <Detail label="Email Sent At" value={formatDateTime(activeBooking.emailNotification?.sentAt) || "Not sent"} />
              <Detail label="Email Provider" value={activeBooking.emailNotification?.provider || "Auto"} />
            </div>
            {activeBooking.emailNotification?.error && <Detail label="Email Error" value={activeBooking.emailNotification.error} />}
            {Array.isArray(activeBooking.emailNotification?.logs) && activeBooking.emailNotification.logs.length > 0 && (
              <div className="notification-log-panel">
                <h3>Notification Logs</h3>
                {activeBooking.emailNotification.logs.slice(-6).reverse().map((log, index) => (
                  <div className="notification-log-row" key={`${log.at || index}-${log.recipient || index}`}>
                    <span className={`status-badge ${emailStatusClass(log.status)}`}>{emailStatusLabel(log.status)}</span>
                    <strong>{log.recipient || "System"}</strong>
                    <small>{formatDateTime(log.at)}{log.provider ? ` - ${log.provider}` : ""}{log.error ? ` - ${log.error}` : ""}</small>
                  </div>
                ))}
              </div>
            )}
            <Detail label="Address" value={activeBooking.address} />
            <Detail label="Pincode" value={activeBooking.pincode || "Not provided"} />
            <Detail label="Landmark" value={activeBooking.landmark || "Not provided"} />
            <Detail label="Message from customer" value={activeBooking.message || "No message"} />
            <BookingMessages key={activeBooking._id} bookingId={activeBooking._id} busy={busy} />
            <div className="button-row">
              <button
                className="ghost-button"
                disabled={busy}
                onClick={() => runAction(() => apiFetch(`/admin/bookings/${activeBooking._id}/retry-email`, { method: "POST", body: JSON.stringify({}) }), "Booking email notification retried")}
              >
                <Send size={16} /> Retry Email
              </button>
              <button
                className="primary-button"
                disabled={busy || activeBooking.status === "repaired"}
                onClick={() => runAction(() => apiFetch(`/admin/bookings/${activeBooking._id}/repaired`, { method: "PATCH", body: JSON.stringify({}) }), "Booking marked as repaired")}
              >
                Mark as Repaired
              </button>
              <button
                className="ghost-button danger-text"
                disabled={busy}
                onClick={() => runAction(async () => {
                  await apiFetch(`/admin/bookings/${activeBooking._id}`, { method: "DELETE" });
                  setSelected(null);
                }, "Booking deleted")}
              >
                Delete Booking
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function TestimonialsManager({ content, runAction, busy }) {
  const contentMap = useMemo(() => Object.fromEntries(content.map((doc) => [doc.key, doc.value])), [content]);
  const [form, setForm] = useState(() => contentToForm("testimonials", contentMap.testimonials));

  useEffect(() => {
    setForm(contentToForm("testimonials", contentMap.testimonials));
  }, [contentMap]);

  const save = () => runAction(() => apiFetch("/admin/site-content/testimonials", {
    method: "PUT",
    body: JSON.stringify({ value: formToContent("testimonials", form) }),
  }), "Testimonials saved");

  return (
    <section className="editor glass-panel single">
      <h2>Testimonials</h2>
      <SectionHeadingFields form={form} setForm={setForm} includeDescription={false} />
      <RepeatableRows
        title="Testimonials"
        items={form.items}
        emptyItem={{ name: "", role: "", rating: 5, text: "", avatar: "", imageUrl: "" }}
        onChange={(items) => setForm({ ...form, items })}
        enableBatchDelete
        renderItem={(item, update) => (
          <>
            <div className="three-col">
              <Input label="Customer name" value={item.name} onChange={(name) => update({ name })} />
              <Input label="Place / Role" value={item.role} onChange={(role) => update({ role })} />
              <Input label="Rating" type="number" value={item.rating} onChange={(rating) => update({ rating })} />
            </div>
            <Textarea label="Review text" value={item.text} onChange={(text) => update({ text })} />
            <ImageField value={item.imageUrl || ""} onChange={(imageUrl) => update({ imageUrl })} />
            <Input label="Avatar initials" value={item.avatar} onChange={(avatar) => update({ avatar })} />
          </>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save Testimonials</button>
    </section>
  );
}

function AboutManager({ content, runAction, busy }) {
  const contentMap = useMemo(() => Object.fromEntries(content.map((doc) => [doc.key, doc.value])), [content]);
  const [form, setForm] = useState(() => contentToForm("about", contentMap.about));

  useEffect(() => {
    setForm(contentToForm("about", contentMap.about));
  }, [contentMap]);

  const save = () => runAction(() => apiFetch("/admin/site-content/about", {
    method: "PUT",
    body: JSON.stringify({ value: formToContent("about", form) }),
  }), "About cards saved");

  return (
    <section className="editor glass-panel single">
      <h2>About Prakash Electronics</h2>
      <SectionHeadingFields form={form} setForm={setForm} />
      <RepeatableRows
        title="About Cards"
        items={form.reasons}
        emptyItem={{ iconName: "ShieldCheck", title: "", desc: "" }}
        onChange={(reasons) => setForm({ ...form, reasons })}
        enableBatchDelete
        renderItem={(reason, update) => (
          <>
            <div className="two-col">
              <IconPickerInput label="Icon" value={reason.iconName} onChange={(iconName) => update({ iconName })} />
              <Input label="Title" value={reason.title} onChange={(title) => update({ title })} />
            </div>
            <Textarea label="Description" value={reason.desc} onChange={(desc) => update({ desc })} />
          </>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save About Cards</button>
    </section>
  );
}

function AboutShowcaseManager({ content, runAction, busy }) {
  const contentMap = useMemo(() => Object.fromEntries(content.map((doc) => [doc.key, doc.value])), [content]);
  const [form, setForm] = useState(() => contentToForm("aboutShowcase", contentMap.aboutShowcase));

  useEffect(() => {
    setForm(contentToForm("aboutShowcase", contentMap.aboutShowcase));
  }, [contentMap]);

  const save = () => runAction(() => apiFetch("/admin/site-content/aboutShowcase", {
    method: "PUT",
    body: JSON.stringify({ value: formToContent("aboutShowcase", form) }),
  }), "About stories saved");

  return (
    <section className="editor glass-panel single">
      <h2>About Stories</h2>
      <p className="muted">These animated cards appear only on the desktop About page.</p>
      <SectionHeadingFields form={form} setForm={setForm} />
      <Toggle label="Autoplay stories" checked={form.autoplay !== false} onChange={(autoplay) => setForm({ ...form, autoplay })} />
      <RepeatableRows
        title="Story Cards"
        items={form.items}
        emptyItem={{ name: "", designation: "", quote: "", imageUrl: "", isActive: true }}
        onChange={(items) => setForm({ ...form, items })}
        getItemTitle={(item) => item.name || "New story"}
        getItemMeta={(item) => item.designation || "Desktop About page card"}
        enableBatchDelete
        renderItem={(item, update) => (
          <>
            <div className="two-col">
              <Input label="Name / Title" value={item.name} onChange={(name) => update({ name })} />
              <Input label="Designation / Subtitle" value={item.designation} onChange={(designation) => update({ designation })} />
            </div>
            <Textarea label="Story / Quote" value={item.quote} onChange={(quote) => update({ quote })} />
            <ImageField
              label="Portrait image"
              hint="Recommended: square image, at least 1200 x 1200 px. Use a clear, high-quality JPG, PNG, WebP, or AVIF."
              value={item.imageUrl || ""}
              onChange={(imageUrl) => update({ imageUrl, src: imageUrl, url: imageUrl, imagePublicId: "", publicId: "" })}
            />
            <Toggle label="Show this story" checked={item.isActive !== false} onChange={(isActive) => update({ isActive })} />
          </>
        )}
      />
      <button className="primary-button" disabled={busy} onClick={save}>Save About Stories</button>
    </section>
  );
}

function FooterManager({ content, contact, runAction, busy }) {
  const contentMap = useMemo(() => Object.fromEntries(content.map((doc) => [doc.key, doc.value])), [content]);
  const [form, setForm] = useState(() => ({
    ...contentToForm("footer", contentMap.footer),
    googleMapEmbedUrl: contact?.googleMapEmbedUrl || "",
    streetViewEmbedUrl: contact?.streetViewEmbedUrl || "",
  }));

  useEffect(() => {
    setForm({
      ...contentToForm("footer", contentMap.footer),
      googleMapEmbedUrl: contact?.googleMapEmbedUrl || "",
      streetViewEmbedUrl: contact?.streetViewEmbedUrl || "",
    });
  }, [contentMap, contact]);

  const save = () => runAction(async () => {
    await apiFetch("/admin/site-content/footer", {
      method: "PUT",
      body: JSON.stringify({ value: formToContent("footer", form) }),
    });
    await apiFetch("/admin/contact", {
      method: "PUT",
      body: JSON.stringify({
        ...contactToForm(contact),
        googleMapEmbedUrl: form.googleMapEmbedUrl,
        streetViewEmbedUrl: form.streetViewEmbedUrl,
      }),
    });
  }, "Footer saved");

  return (
    <section className="editor glass-panel single">
      <h2>Footer Management</h2>
      <Input label="Brand name" value={form.brandName} onChange={(brandName) => setForm({ ...form, brandName })} />
      <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
      <div className="two-col">
        <Textarea label="Footer links, one per line" value={form.quickLinks} onChange={(quickLinks) => setForm({ ...form, quickLinks })} />
        <Textarea label="Service links, one per line" value={form.serviceLinks} onChange={(serviceLinks) => setForm({ ...form, serviceLinks })} />
      </div>
      <div className="two-col">
        <Input label="Google Map iframe URL" value={form.googleMapEmbedUrl} onChange={(googleMapEmbedUrl) => setForm({ ...form, googleMapEmbedUrl })} />
        <Input label="Street View iframe URL" value={form.streetViewEmbedUrl} onChange={(streetViewEmbedUrl) => setForm({ ...form, streetViewEmbedUrl })} />
      </div>
      <RepeatableRows
        title="Social Media Links"
        items={form.socialLinks}
        emptyItem={{ title: "", url: "", iconName: "Youtube" }}
        onChange={(socialLinks) => setForm({ ...form, socialLinks })}
        getItemTitle={(item) => item.title || "Social media link"}
        getItemMeta={(item) => item.url || "External link opens in a new tab"}
        renderItem={(item, update) => (
          <>
            <div className="three-col">
              <Input label="Link title" value={item.title} onChange={(title) => update({ title })} />
              <Select label="Icon" value={item.iconName || item.platform || "Website"} onChange={(iconName) => update({ iconName })} options={socialIconOptions} />
              <Input label="External URL" value={item.url} onChange={(url) => update({ url })} />
            </div>
          </>
        )}
      />
      <div className="two-col">
        <Input label="Copyright text" value={form.copyrightPrefix} onChange={(copyrightPrefix) => setForm({ ...form, copyrightPrefix })} />
        <Input label="Credit text" value={form.creditText} onChange={(creditText) => setForm({ ...form, creditText })} />
      </div>
      <button className="primary-button" disabled={busy} onClick={save}>Save Footer</button>
    </section>
  );
}

function ProjectPartsManager({ parts, metaCatalog, runAction, busy, canViewAnalytics }) {
  const empty = {
    name: "",
    slug: "",
    category: "Wiring Products",
    subCategory: "",
    shortDescription: "",
    description: "",
    mrp: "",
    discountPercent: "",
    price: "",
    stock: 1,
    availability: "In Stock",
    imageUrl: "",
    images: [],
    tags: "",
    specifications: [],
    attributeText: "",
    sku: "",
    brand: "",
    gtin: "",
    mpn: "",
    manufacturer: "",
    modelNumber: "",
    condition: "new",
    productType: "",
    googleProductCategory: "",
    warranty: "",
    weightValue: "",
    weightUnit: "kg",
    shippingDeliveryEstimate: "",
    shippingChargeNote: "",
    seoTitle: "",
    seoDescription: "",
    isActive: true,
    isFeatured: false,
    isTopProduct: false,
    displayOrder: 0,
    hasVariants: false,
    variantGroups: [],
    variantCombinations: [],
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openId, setOpenId] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const batch = useBatchSelection(parts);

  const categorySuggestions = useMemo(
    () => [...new Set(parts.map((part) => String(part.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [parts],
  );

  const subCategorySuggestions = useMemo(() => {
    const source = form.category
      ? parts.filter((part) => part.category === form.category)
      : parts;
    return [...new Set(source.map((part) => String(part.subCategory || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }, [form.category, parts]);

  const groupedParts = useMemo(() => {
    const groups = new Map();
    parts.forEach((part) => {
      const categoryName = String(part.category || "Uncategorized").trim() || "Uncategorized";
      const brandName = String(part.subCategory || "").trim() || "Unbranded";
      if (!groups.has(categoryName)) groups.set(categoryName, new Map());
      const brands = groups.get(categoryName);
      if (!brands.has(brandName)) brands.set(brandName, []);
      brands.get(brandName).push(part);
    });

    return [...groups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([categoryName, brandMap]) => {
        const brands = [...brandMap.entries()]
          .sort((a, b) => {
            if (a[0] === "Unbranded") return 1;
            if (b[0] === "Unbranded") return -1;
            return a[0].localeCompare(b[0]);
          })
          .map(([brandName, brandParts]) => ({ brandName, parts: brandParts }));
        return {
          categoryName,
          brands,
          count: brands.reduce((sum, brand) => sum + brand.parts.length, 0),
        };
      });
  }, [parts]);

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const edit = (part) => {
    setEditingId(part._id || part.id);
    setForm({
      name: part.name || "",
      slug: part.slug || "",
      category: part.category || "Wiring Products",
      subCategory: part.subCategory || "",
      shortDescription: part.shortDescription || "",
      description: part.description || "",
      mrp: part.mrp ?? "",
      discountPercent: part.discountPercent ?? "",
      price: part.price ?? "",
      stock: clampAdminQuantity(part.stock ?? 1),
      availability: part.availability || "In Stock",
      imageUrl: part.imageUrl || "",
      images: Array.isArray(part.images) ? part.images : [],
      tags: arrayToLines(part.tags),
      specifications: productAttributeRows(part.specifications),
      attributeText: "",
      sku: part.sku || "",
      brand: part.brand || part.subCategory || "",
      gtin: part.gtin || "",
      mpn: part.mpn || "",
      manufacturer: part.manufacturer || "",
      modelNumber: part.modelNumber || "",
      condition: part.condition || "new",
      productType: part.productType || "",
      googleProductCategory: part.googleProductCategory || "",
      warranty: part.warranty || "",
      weightValue: part.weight?.value ?? "",
      weightUnit: part.weight?.unit || "kg",
      shippingDeliveryEstimate: part.shipping?.deliveryEstimate || "",
      shippingChargeNote: part.shipping?.chargeNote || "",
      seoTitle: part.seoTitle || "",
      seoDescription: part.seoDescription || "",
      isActive: part.isActive !== false,
      isFeatured: Boolean(part.isFeatured),
      isTopProduct: part.isTopProduct === true,
      displayOrder: part.displayOrder || 0,
      hasVariants: part.hasVariants === true,
      variantGroups: Array.isArray(part.variantGroups) ? part.variantGroups : [],
      variantCombinations: Array.isArray(part.variantCombinations) ? part.variantCombinations : [],
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    const pricing = buildPricingPayload(form);
    const { attributeText, ...fields } = form;
    const payload = {
      ...fields,
      category: String(form.category || "").trim() || "Wiring Products",
      subCategory: String(form.subCategory || "").trim(),
      mrp: pricing.mrp,
      discountPercent: pricing.discountPercent,
      price: pricing.price,
      stock: clampAdminQuantity(form.stock),
      displayOrder: Number(form.displayOrder || 0),
      tags: linesToArray(form.tags),
      images: form.images,
      specifications: productAttributePayload(form.specifications, attributeText),
      weight: { value: form.weightValue === "" ? null : Number(form.weightValue), unit: form.weightUnit },
      shipping: { deliveryEstimate: form.shippingDeliveryEstimate, chargeNote: form.shippingChargeNote },
      isTopProduct: form.isTopProduct === true,
      hasVariants: form.hasVariants === true,
      variantGroups: form.hasVariants ? form.variantGroups : [],
      variantCombinations: form.hasVariants ? form.variantCombinations : [],
    };
    await apiFetch(editingId ? `/project-parts/admin/project-parts/${editingId}` : "/project-parts/admin/project-parts", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, editingId ? "Wiring accessory updated" : "Wiring accessory added");

  const remove = (part) => runAction(async () => {
    if (!window.confirm(`Delete ${part.name}?`)) return;
    await apiFetch(`/project-parts/admin/project-parts/${part._id || part.id}`, { method: "DELETE" });
  }, "Wiring accessory deleted");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} wiring accessor${batch.selectedIds.length > 1 ? "ies" : "y"}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/project-parts/admin/project-parts/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openId)) setOpenId("");
    batch.clearSelection();
  }, "Wiring accessories deleted");

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel wiring-admin-list">
        <div className="list-panel-toolbar">
          <h2>Wiring Accessories</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Product
          </button>
        </div>
        <MetaCatalogControls metaCatalog={metaCatalog} runAction={runAction} busy={busy} />
        {!parts.length && <p className="muted">No wiring products added yet.</p>}
        <BatchToolbar
          total={parts.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="wiring accessories"
        />
        {groupedParts.map(({ categoryName, brands, count }) => (
          <div className="wiring-admin-group" key={categoryName}>
            <div className="wiring-admin-group-head">
              <h3>{categoryName}</h3>
              <span>{count} item{count > 1 ? "s" : ""}</span>
            </div>
            {brands.map(({ brandName, parts: brandParts }) => (
              <div className="wiring-admin-brand" key={`${categoryName}-${brandName}`}>
                <div className="wiring-admin-brand-head">
                  <h4>{brandName}</h4>
                  <span>{brandParts.length}</span>
                </div>
                {brandParts.map((part) => (
                  <AccordionCard
                    key={part._id || part.id}
                    id={part._id || part.id}
                    openId={openId}
                    onToggle={setOpenId}
                    imageUrl={part.imageUrl}
                    title={part.name}
                    meta={`${part.availability || "Available"}${part.isTopProduct ? " · Top" : ""}`}
                    status={part.isActive ? "Active" : "Hidden"}
                    selectable
                    checked={batch.selectedSet.has(part._id || part.id)}
                    selected={batch.selectedSet.has(part._id || part.id)}
                    selectLabel={`Select ${part.name || "product"}`}
                    onSelect={(checked) => batch.toggleOne(part._id || part.id, checked)}
                    summaryAction={canViewAnalytics && <ProductAnalyticsButton product={part} sourceType="project-part" apiFetch={apiFetch} disabled={busy} />}
                    disabled={busy}
                  >
                    <Detail label="Category" value={part.category || "Wiring Products"} />
                    <Detail label="Brand" value={part.subCategory || "Not set"} />
                    <Detail label="Price" value={formatAdminPriceDetail(part)} />
                    <Detail label="Quantity" value={part.stock ?? 1} />
                    <Detail label="Variants" value={part.hasVariants ? `${part.variantGroups?.length || 0} groups · ${part.variantCombinations?.length || 0} combos` : "No"} />
                    <Detail label="Top Products" value={part.isTopProduct ? "Yes" : "No"} />
                    <MetaSyncStatus product={part} sourceType="project-part" runAction={runAction} busy={busy} canManage={Boolean(metaCatalog)} />
                    <p className="muted">{part.shortDescription || part.description || "No description."}</p>
                    <div className="button-row">
                      <button type="button" onClick={() => edit(part)}>Edit</button>
                      <button className="danger" type="button" onClick={() => remove(part)}>Delete</button>
                    </div>
                  </AccordionCard>
                ))}
              </div>
            ))}
          </div>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Wiring Product" : "Add Wiring Product"}
        subtitle="Manage wiring accessories shown on the public Wiring Accessories page. Type a new category/brand or pick an existing one."
        onClose={reset}
        wide
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || imageUploading || !form.name} onClick={save}>
              {imageUploading ? "Uploading image..." : busy ? "Saving..." : editingId ? "Update Product" : "Add Product"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <ListingDrafts key={editingId || "new"} kind="wiring-product" form={form} setForm={setForm} apiFetch={apiFetch} uploading={imageUploading}>
        <div className="two-col">
          <Input aiField="name" label="Product Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <Input aiField="slug" label="Slug (optional)" value={form.slug} onChange={(slug) => setForm({ ...form, slug })} />
        </div>
        <div className="two-col">
          <SuggestField aiField="category"
            label="Category"
            value={form.category}
            onChange={(category) => setForm({ ...form, category, subCategory: "" })}
            suggestions={categorySuggestions}
            placeholder="Type or select category"
          />
          <SuggestField
            label="Sub-category (Brand)"
            value={form.subCategory}
            onChange={(subCategory) => setForm({ ...form, subCategory })}
            suggestions={subCategorySuggestions}
            placeholder="Type or select brand"
          />
        </div>
        <div className="three-col">
          <Input
            label="MRP (₹)"
            type="number"
            value={form.mrp}
            onChange={(mrp) => setForm((prev) => syncAdminPricingForm(prev, { mrp }))}
          />
          <Input
            label="Discount %"
            type="number"
            value={form.discountPercent}
            onChange={(discountPercent) => setForm((prev) => syncAdminPricingForm(prev, { discountPercent }))}
          />
          <Input
            label="Selling Price (₹)"
            type="number"
            value={form.price}
            onChange={(price) => setForm((prev) => syncAdminPricingForm(prev, { price }))}
          />
        </div>
        <p className="muted" style={{ marginTop: "-0.35rem" }}>
          Selling price auto-calculates from MRP and Discount %. Leave discount empty to set selling price manually.
        </p>
        <div className="two-col">
          <QuantityControl label="Quantity" value={form.stock} onChange={(stock) => setForm({ ...form, stock })} />
          <div />
        </div>
        <Textarea aiField="shortDescription" label="Short Description" value={form.shortDescription} onChange={(shortDescription) => setForm({ ...form, shortDescription })} />
        <Textarea aiField="description" label="Full Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))} onUploadingChange={setImageUploading} />
        <div className="admin-form-section">
          <h3>Product gallery</h3>
          <p className="muted">Upload additional views for the product thumbnail strip and fullscreen viewer.</p>
          <ImageField label="Upload additional images" value="" onChange={() => {}} multiple onUploadingChange={setImageUploading} onMultipleUpload={(uploaded) => setForm((current) => ({ ...current, images: [...current.images, ...uploaded.map((item, index) => ({ url: item.url, publicId: item.publicId || "", alt: `${current.name || "Product"} image ${current.images.length + index + 2}` }))].filter((item, index, list) => item.url && list.findIndex((candidate) => candidate.url === item.url) === index).slice(0, 8) }))} />
          {form.images.length > 0 && <div className="admin-product-gallery-list">{form.images.map((image, index) => <div key={`${image.url}-${index}`}><img src={image.url} alt="" /><GalleryAltField image={image} onChange={(alt) => setForm((current) => ({ ...current, images: current.images.map((item) => item.url === image.url ? { ...item, alt } : item) }))} /><button type="button" onClick={() => setForm((current) => ({ ...current, images: current.images.filter((_, itemIndex) => itemIndex !== index) }))}>Remove</button></div>)}</div>}
        </div>
        <div className="three-col">
          <Select
            label="Availability"
            value={form.availability}
            onChange={(availability) => setForm({ ...form, availability })}
            dropUp
            options={[
              { value: "In Stock", label: "In Stock" },
              { value: "Low Stock", label: "Low Stock" },
              { value: "Not Available", label: "Not Available" },
            ]}
          />
          <Input label="Display Order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
          <Textarea aiField="tags" label="Tags (comma or line separated)" rows={2} value={form.tags} onChange={(tags) => setForm({ ...form, tags })} />
        </div>
        <ProductAttributesEditor
          rows={form.specifications}
          onChange={(specifications) => setForm((current) => ({ ...current, specifications }))}
          attributeText={form.attributeText}
          onAttributeTextChange={(attributeText) => setForm((current) => ({ ...current, attributeText }))}
        />
        <div className="admin-form-section">
          <h3>Merchant information</h3>
          <p className="muted">Use genuine manufacturer identifiers only; leave unissued GTIN/MPN values blank.</p>
          <div className="three-col">
            <Input label="SKU (auto if blank)" value={form.sku} onChange={(sku) => setForm({ ...form, sku })} />
            <Input label="Brand" value={form.brand} onChange={(brand) => setForm({ ...form, brand })} />
            <Input label="GTIN / EAN / UPC" value={form.gtin} onChange={(gtin) => setForm({ ...form, gtin })} />
          </div>
          <div className="three-col">
            <Input label="MPN" value={form.mpn} onChange={(mpn) => setForm({ ...form, mpn })} />
            <Input label="Manufacturer" value={form.manufacturer} onChange={(manufacturer) => setForm({ ...form, manufacturer })} />
            <Input label="Model number" value={form.modelNumber} onChange={(modelNumber) => setForm({ ...form, modelNumber })} />
          </div>
          <div className="three-col">
            <Select label="Condition" value={form.condition} onChange={(condition) => setForm({ ...form, condition })} options={[{ value: "new", label: "New" }, { value: "refurbished", label: "Refurbished" }, { value: "used", label: "Used" }]} />
            <Input aiField="productType" label="Product type" value={form.productType} onChange={(productType) => setForm({ ...form, productType })} />
            <Input label="Google product category" value={form.googleProductCategory} onChange={(googleProductCategory) => setForm({ ...form, googleProductCategory })} />
          </div>
          <div className="three-col">
            <Input label="Warranty" value={form.warranty} onChange={(warranty) => setForm({ ...form, warranty })} />
            <Input label="Weight" type="number" value={form.weightValue} onChange={(weightValue) => setForm({ ...form, weightValue })} />
            <Select label="Weight unit" value={form.weightUnit} onChange={(weightUnit) => setForm({ ...form, weightUnit })} options={[{ value: "kg", label: "kg" }, { value: "g", label: "g" }]} />
          </div>
          <div className="two-col">
            <Input label="Delivery estimate" value={form.shippingDeliveryEstimate} onChange={(shippingDeliveryEstimate) => setForm({ ...form, shippingDeliveryEstimate })} />
            <Input label="Delivery charge note" value={form.shippingChargeNote} onChange={(shippingChargeNote) => setForm({ ...form, shippingChargeNote })} />
          </div>
          <Input aiField="seoTitle" label="SEO title (optional)" value={form.seoTitle} onChange={(seoTitle) => setForm({ ...form, seoTitle })} />
          <Textarea aiField="seoDescription" label="SEO description (optional)" rows={3} value={form.seoDescription} onChange={(seoDescription) => setForm({ ...form, seoDescription })} />
        </div>
        <ProductVariantsManager
          apiFetch={apiFetch}
          productName={form.name}
          value={{ hasVariants: form.hasVariants, variantGroups: form.variantGroups, variantCombinations: form.variantCombinations }}
          onChange={(next) => setForm((current) => ({
            ...current,
            hasVariants: next.hasVariants === true,
            variantGroups: next.variantGroups || [],
            variantCombinations: next.variantCombinations || [],
          }))}
        />
        <div className="two-col">
          <Toggle label="Active on public page" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
          <Toggle label="Featured item" checked={form.isFeatured} onChange={(isFeatured) => setForm({ ...form, isFeatured })} />
        </div>
        <Toggle
          label="Show in Top Products"
          checked={form.isTopProduct}
          onChange={(isTopProduct) => setForm({ ...form, isTopProduct })}
        />
        </ListingDrafts>
      </AdminFormModal>
    </div>
  );
}

function CouponManager({ coupons = [], products = [], runAction, busy }) {
  const emptyCoupon = {
    title: "",
    code: "",
    description: "",
    visibility: "public",
    discountType: "percent",
    discountValue: 10,
    maxDiscountAmount: "",
    minimumSubtotal: 0,
    appliesToAll: true,
    productIds: [],
    categories: "",
    bannerImageUrl: "",
    bannerImagePublicId: "",
    imageLayout: "banner",
    startsAt: "",
    endsAt: "",
    displayOrder: 0,
    isActive: true,
  };
  const [form, setForm] = useState(emptyCoupon);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openId, setOpenId] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const batch = useBatchSelection(coupons);
  const categories = useMemo(
    () => [...new Set(products.map((item) => String(item.category || "").trim()).filter(Boolean))].sort(),
    [products],
  );

  const toLocalDateTime = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const adjusted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjusted.toISOString().slice(0, 16);
  };
  const toIsoDate = (value) => value ? new Date(value).toISOString() : null;
  const reset = () => { setEditingId(""); setForm(emptyCoupon); setFormOpen(false); };
  const edit = (coupon) => {
    const id = coupon._id || coupon.id;
    setEditingId(id);
    setOpenId(id);
    setForm({
      title: coupon.title || "",
      code: coupon.code || "",
      description: coupon.description || "",
      visibility: coupon.visibility || "public",
      discountType: coupon.discountType || "percent",
      discountValue: coupon.discountValue ?? 10,
      maxDiscountAmount: coupon.maxDiscountAmount ?? "",
      minimumSubtotal: coupon.minimumSubtotal ?? 0,
      appliesToAll: coupon.appliesToAll === true,
      productIds: (coupon.productIds || []).map((item) => String(item?._id || item)),
      categories: arrayToLines(coupon.categories),
      bannerImageUrl: coupon.bannerImageUrl || "",
      bannerImagePublicId: coupon.bannerImagePublicId || "",
      imageLayout: coupon.imageLayout || "banner",
      startsAt: toLocalDateTime(coupon.startsAt),
      endsAt: toLocalDateTime(coupon.endsAt),
      displayOrder: coupon.displayOrder || 0,
      isActive: coupon.isActive !== false,
    });
    setFormOpen(true);
  };
  const toggleProduct = (id) => setForm((current) => ({
    ...current,
    productIds: current.productIds.includes(id)
      ? current.productIds.filter((value) => value !== id)
      : [...current.productIds, id],
  }));
  const save = () => runAction(async () => {
    const payload = {
      ...form,
      code: String(form.code || "").trim().toUpperCase().replace(/\s+/g, ""),
      discountValue: Number(form.discountValue),
      maxDiscountAmount: form.maxDiscountAmount === "" ? null : Number(form.maxDiscountAmount),
      minimumSubtotal: Number(form.minimumSubtotal || 0),
      productIds: form.appliesToAll ? [] : form.productIds,
      categories: form.appliesToAll ? [] : linesToArray(form.categories),
      bannerImageUrl: form.visibility === "public" ? form.bannerImageUrl : "",
      bannerImagePublicId: form.visibility === "public" ? form.bannerImagePublicId : "",
      startsAt: toIsoDate(form.startsAt),
      endsAt: toIsoDate(form.endsAt),
      displayOrder: Number(form.displayOrder || 0),
    };
    await apiFetch(editingId ? `/admin/coupons/${editingId}` : "/admin/coupons", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, editingId ? "Coupon updated" : "Coupon created");
  const remove = (coupon) => runAction(async () => {
    if (!window.confirm(`Delete ${coupon.title || coupon.code}?`)) return false;
    await apiFetch(`/admin/coupons/${coupon._id || coupon.id}`, { method: "DELETE" });
  }, "Coupon deleted");
  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} selected coupon${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/admin/coupons/${id}`, { method: "DELETE" })));
    batch.clearSelection();
    reset();
  }, "Selected coupons deleted");

  return (
    <div className="manager-grid list-only coupon-admin-manager">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Coupons &amp; public offers</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(emptyCoupon);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add coupon
          </button>
        </div>
        <p className="muted">{coupons.length} coupon{coupons.length === 1 ? "" : "s"} configured.</p>
        <BatchToolbar total={coupons.length} selectedCount={batch.selectedCount} allSelected={batch.allSelected} isIndeterminate={batch.isIndeterminate} onSelectAll={batch.selectAll} onClear={batch.clearSelection} onDelete={deleteSelected} disabled={busy} noun="coupons" />
        {coupons.map((coupon) => {
          const id = coupon._id || coupon.id;
          return <AccordionCard key={id} id={id} openId={openId} onToggle={setOpenId} imageUrl={coupon.visibility === "public" ? coupon.bannerImageUrl : ""} title={coupon.title} meta={`${coupon.code} · ${coupon.discountType === "percent" ? `${coupon.discountValue}%` : formatINR(coupon.discountValue)} off`} status={`${coupon.visibility === "public" ? "Public" : "Private"} · ${coupon.isActive ? "Active" : "Inactive"}`} selectable checked={batch.selectedSet.has(id)} selected={batch.selectedSet.has(id)} onSelect={(checked) => batch.toggleOne(id, checked)} disabled={busy}>
            <Detail label="Scope" value={coupon.appliesToAll ? "All shop products" : `${coupon.productIds?.length || 0} product(s), ${coupon.categories?.length || 0} category(s)`} />
            <Detail label="Schedule" value={`${coupon.startsAt ? new Date(coupon.startsAt).toLocaleString("en-IN") : "Now"} — ${coupon.endsAt ? new Date(coupon.endsAt).toLocaleString("en-IN") : "No expiry"}`} />
            <p className="muted">{coupon.description || "No public description."}</p>
            <div className="button-row"><button type="button" onClick={() => edit(coupon)}>Edit</button><button className="danger" type="button" onClick={() => remove(coupon)}>Delete</button></div>
          </AccordionCard>;
        })}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit coupon or offer" : "Create coupon or offer"}
        subtitle="Public coupons appear as offers. Private codes remain hidden until a customer applies one."
        onClose={reset}
        wide
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || imageUploading || !form.title || !form.code || Number(form.discountValue) <= 0} onClick={save}>{imageUploading ? "Uploading…" : busy ? "Saving…" : editingId ? "Update coupon" : "Create coupon"}</button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <div className="coupon-admin-heading">
          <span><BadgePercent size={25} /></span>
          <div><p className="muted">Configure discount rules, eligibility, and optional public offer banners.</p></div>
        </div>
        <div className="two-col">
          <Input label="Offer title" value={form.title} onChange={(nextTitle) => setForm({ ...form, title: nextTitle })} placeholder="Festive electronics offer" />
          <Input label="Coupon code" value={form.code} onChange={(code) => setForm({ ...form, code: code.toUpperCase().replace(/\s+/g, "") })} placeholder="SAVE10" />
        </div>
        <Textarea label="Customer-facing description" value={form.description} onChange={(description) => setForm({ ...form, description })} rows={3} />
        <div className="three-col">
          <Select label="Coupon visibility" value={form.visibility} onChange={(visibility) => setForm({ ...form, visibility })} options={[{ value: "public", label: "Public offer" }, { value: "private", label: "Private coupon" }]} />
          <Select label="Discount type" value={form.discountType} onChange={(discountType) => setForm({ ...form, discountType })} options={[{ value: "percent", label: "Percentage" }, { value: "fixed", label: "Fixed amount" }]} />
          <Input label={form.discountType === "percent" ? "Discount (%)" : "Discount (₹)"} type="number" value={form.discountValue} onChange={(discountValue) => setForm({ ...form, discountValue })} />
        </div>
        <div className="three-col">
          <Input label="Minimum eligible subtotal (₹)" type="number" value={form.minimumSubtotal} onChange={(minimumSubtotal) => setForm({ ...form, minimumSubtotal })} />
          <Input label="Maximum discount (₹, optional)" type="number" value={form.maxDiscountAmount} onChange={(maxDiscountAmount) => setForm({ ...form, maxDiscountAmount })} />
          <Input label="Display order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
        </div>
        <div className="two-col">
          <Input label="Starts at (optional)" type="datetime-local" value={form.startsAt} onChange={(startsAt) => setForm({ ...form, startsAt })} />
          <Input label="Ends at (optional)" type="datetime-local" value={form.endsAt} onChange={(endsAt) => setForm({ ...form, endsAt })} />
        </div>
        <div className="two-col">
          <Toggle label="Active" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
          <Toggle label="Apply to every shop product" checked={form.appliesToAll} onChange={(appliesToAll) => setForm({ ...form, appliesToAll })} />
        </div>
        {!form.appliesToAll && (
          <div className="admin-form-section coupon-scope-editor">
            <h3>Eligible products and categories</h3>
            <p className="muted">Choose one or more products, categories, or both.</p>
            {categories.length > 0 && (
              <div className="coupon-category-quick-picks">
                {categories.map((category) => <button type="button" key={category} onClick={() => setForm((current) => ({ ...current, categories: [current.categories, category].filter(Boolean).join("\n") }))}>{category}</button>)}
              </div>
            )}
            <Textarea label="Categories (comma or line separated)" rows={3} value={form.categories} onChange={(value) => setForm({ ...form, categories: value })} />
            <div className="coupon-product-picker">
              {products.map((product) => {
                const id = String(product._id || product.id);
                return (
                  <AdminToggle
                    key={id}
                    selection
                    accessibleLabel={product.name}
                    checked={form.productIds.includes(id)}
                    onChange={() => toggleProduct(id)}
                    label={(
                      <span className="coupon-product-option">
                        {product.imageUrl ? <img src={product.imageUrl} alt="" /> : <BadgePercent size={18} aria-hidden="true" />}
                        <b>{product.name}</b>
                        <small>{product.category || "Electronics"}</small>
                      </span>
                    )}
                  />
                );
              })}
            </div>
          </div>
        )}
        {form.visibility === "public" && (
          <div className="admin-form-section">
            <h3>Public offer banner <small>(optional)</small></h3>
            <p className="muted">The full image keeps its original proportions on mobile and desktop.</p>
            <Select label="Offer image layout" value={form.imageLayout} onChange={(imageLayout) => setForm({ ...form, imageLayout })} options={[{ value: "banner", label: "Large image above offer details" }, { value: "thumbnail", label: "Small image beside heading and description" }]} />
            <ImageField
              label="Banner image"
              value={form.bannerImageUrl}
              onChange={(bannerImageUrl) => setForm((current) => ({ ...current, bannerImageUrl, bannerImagePublicId: "" }))}
              onMultipleUpload={(uploaded) => setForm((current) => ({ ...current, bannerImagePublicId: uploaded?.[0]?.publicId || "" }))}
              onUploadingChange={setImageUploading}
            />
          </div>
        )}
      </AdminFormModal>
    </div>
  );
}

function ShopProductsManager({ products, categories, metaCatalog, runAction, busy, canViewAnalytics }) {
  const empty = {
    name: "",
    slug: "",
    category: "Electronics",
    shortDescription: "",
    description: "",
    mrp: "",
    discountPercent: "",
    price: "",
    quantity: 1,
    availability: "In Stock",
    imageUrl: "",
    images: [],
    tags: "",
    specifications: [],
    attributeText: "",
    sku: "",
    brand: "",
    gtin: "",
    mpn: "",
    manufacturer: "",
    modelNumber: "",
    condition: "new",
    productType: "",
    googleProductCategory: "",
    warranty: "",
    weightValue: "",
    weightUnit: "kg",
    dimensionLength: "",
    dimensionWidth: "",
    dimensionHeight: "",
    dimensionUnit: "cm",
    shippingServiceArea: "",
    shippingDispatchTime: "",
    shippingDeliveryEstimate: "",
    shippingChargeNote: "",
    seoTitle: "",
    seoDescription: "",
    isActive: true,
    showInHeroSlider: false,
    isTopProduct: false,
    displayOrder: 0,
    hasVariants: false,
    variantGroups: [],
    variantCombinations: [],
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openId, setOpenId] = useState("");
  const [imageUploading, setImageUploading] = useState(false);
  const batch = useBatchSelection(products);
  const categorySuggestions = useMemo(
    () => getShopCategoryOptions(categories, products), [categories, products],
  );

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const edit = (product) => {
    setEditingId(product._id || product.id);
    setOpenId(product._id || product.id);
    setForm({
      name: product.name || "",
      slug: product.slug || "",
      category: product.category || "Electronics",
      shortDescription: product.shortDescription || "",
      description: product.description || "",
      mrp: product.mrp ?? "",
      discountPercent: product.discountPercent ?? "",
      price: product.price ?? "",
      quantity: clampAdminQuantity(product.quantity ?? 1),
      availability: product.availability || "In Stock",
      imageUrl: product.imageUrl || "",
      images: Array.isArray(product.images) ? product.images : [],
      tags: arrayToLines(product.tags),
      specifications: productAttributeRows(product.specifications),
      attributeText: "",
      sku: product.sku || "",
      brand: product.brand || "",
      gtin: product.gtin || "",
      mpn: product.mpn || "",
      manufacturer: product.manufacturer || "",
      modelNumber: product.modelNumber || "",
      condition: product.condition || "new",
      productType: product.productType || "",
      googleProductCategory: product.googleProductCategory || "",
      warranty: product.warranty || "",
      weightValue: product.weight?.value ?? "",
      weightUnit: product.weight?.unit || "kg",
      dimensionLength: product.dimensions?.length ?? "",
      dimensionWidth: product.dimensions?.width ?? "",
      dimensionHeight: product.dimensions?.height ?? "",
      dimensionUnit: product.dimensions?.unit || "cm",
      shippingServiceArea: product.shipping?.serviceArea || "",
      shippingDispatchTime: product.shipping?.dispatchTime || "",
      shippingDeliveryEstimate: product.shipping?.deliveryEstimate || "",
      shippingChargeNote: product.shipping?.chargeNote || "",
      seoTitle: product.seoTitle || "",
      seoDescription: product.seoDescription || "",
      isActive: product.isActive !== false,
      showInHeroSlider: product.showInHeroSlider === true,
      isTopProduct: product.isTopProduct === true,
      displayOrder: product.displayOrder || 0,
      hasVariants: product.hasVariants === true,
      variantGroups: Array.isArray(product.variantGroups) ? product.variantGroups : [],
      variantCombinations: Array.isArray(product.variantCombinations) ? product.variantCombinations : [],
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    const pricing = buildPricingPayload(form);
    const { attributeText, ...fields } = form;
    const payload = {
      ...fields,
      mrp: pricing.mrp,
      discountPercent: pricing.discountPercent,
      price: pricing.price,
      quantity: clampAdminQuantity(form.quantity),
      displayOrder: Number(form.displayOrder || 0),
      tags: linesToArray(form.tags),
      specifications: productAttributePayload(form.specifications, attributeText),
      images: form.images,
      weight: { value: form.weightValue === "" ? null : Number(form.weightValue), unit: form.weightUnit },
      dimensions: {
        length: form.dimensionLength === "" ? null : Number(form.dimensionLength),
        width: form.dimensionWidth === "" ? null : Number(form.dimensionWidth),
        height: form.dimensionHeight === "" ? null : Number(form.dimensionHeight),
        unit: form.dimensionUnit,
      },
      shipping: {
        serviceArea: form.shippingServiceArea,
        dispatchTime: form.shippingDispatchTime,
        deliveryEstimate: form.shippingDeliveryEstimate,
        chargeNote: form.shippingChargeNote,
      },
      isTopProduct: form.isTopProduct === true,
      hasVariants: form.hasVariants === true,
      variantGroups: form.hasVariants ? form.variantGroups : [],
      variantCombinations: form.hasVariants ? form.variantCombinations : [],
    };
    await apiFetch(editingId ? `/shop-products/admin/products/${editingId}` : "/shop-products/admin/products", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, editingId ? "Shop product updated" : "Shop product added");

  const remove = (product) => runAction(async () => {
    if (!window.confirm(`Delete ${product.name}?`)) return;
    await apiFetch(`/shop-products/admin/products/${product._id || product.id}`, { method: "DELETE" });
  }, "Shop product deleted");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} shop product${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/shop-products/admin/products/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openId)) setOpenId("");
    batch.clearSelection();
  }, "Shop products deleted");

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Shop Products</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Product
          </button>
        </div>
        <MetaCatalogControls metaCatalog={metaCatalog} runAction={runAction} busy={busy} />
        {!products.length && <p className="muted">No shop products added yet.</p>}
        <BatchToolbar
          total={products.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="shop products"
        />
        {products.map((product) => (
          <AccordionCard
            key={product._id || product.id}
            id={product._id || product.id}
            openId={openId}
            onToggle={setOpenId}
            imageUrl={product.imageUrl}
            title={product.name}
            meta={`${product.category || "Electronics"} - ${product.availability || "Available"}${product.isTopProduct ? " · Top" : ""}`}
            status={product.isActive ? "Active" : "Hidden"}
            selectable
            checked={batch.selectedSet.has(product._id || product.id)}
            selected={batch.selectedSet.has(product._id || product.id)}
            selectLabel={`Select ${product.name || "shop product"}`}
            onSelect={(checked) => batch.toggleOne(product._id || product.id, checked)}
            summaryAction={canViewAnalytics && <ProductAnalyticsButton product={product} sourceType="shop-product" apiFetch={apiFetch} disabled={busy} />}
            disabled={busy}
          >
            <Detail label="Price" value={formatAdminPriceDetail(product)} />
            <Detail label="Quantity" value={product.quantity ?? 1} />
            <Detail label="Variants" value={product.hasVariants ? `${product.variantGroups?.length || 0} groups · ${product.variantCombinations?.length || 0} combos` : "No"} />
            <Detail label="Top Products" value={product.isTopProduct ? "Yes" : "No"} />
            <MetaSyncStatus product={product} sourceType="shop-product" runAction={runAction} busy={busy} canManage={Boolean(metaCatalog)} />
            <p className="muted">{product.shortDescription || product.description || "No description."}</p>
            <div className="button-row">
              <button type="button" onClick={() => edit(product)}>Edit</button>
              <button className="danger" type="button" onClick={() => remove(product)}>Delete</button>
            </div>
          </AccordionCard>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Shop Product" : "Add Shop Product"}
        subtitle="Manage products shown on the public /products page. Categories are dynamic from this field."
        onClose={reset}
        wide
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || imageUploading || !form.name} onClick={save}>
              {imageUploading ? "Uploading image..." : busy ? "Saving..." : editingId ? "Update Product" : "Add Product"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <ListingDrafts key={editingId || "new"} kind="shop-product" form={form} setForm={setForm} apiFetch={apiFetch} uploading={imageUploading}>
        <div className="two-col">
          <Input aiField="name" label="Product Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
          <Input aiField="slug" label="Slug (optional)" value={form.slug} onChange={(slug) => setForm({ ...form, slug })} />
        </div>
        <div className="three-col">
          <ShopCategoryField suggestions={categorySuggestions} value={form.category} onChange={(category) => setForm((current) => ({ ...current, category }))} />
          <QuantityControl label="Quantity" value={form.quantity} onChange={(quantity) => setForm({ ...form, quantity })} />
          <Input label="Display Order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
        </div>
        <div className="three-col">
          <Input
            label="MRP (₹)"
            type="number"
            value={form.mrp}
            onChange={(mrp) => setForm((prev) => syncAdminPricingForm(prev, { mrp }))}
          />
          <Input
            label="Discount %"
            type="number"
            value={form.discountPercent}
            onChange={(discountPercent) => setForm((prev) => syncAdminPricingForm(prev, { discountPercent }))}
          />
          <Input
            label="Selling Price (₹)"
            type="number"
            value={form.price}
            onChange={(price) => setForm((prev) => syncAdminPricingForm(prev, { price }))}
          />
        </div>
        <p className="muted" style={{ marginTop: "-0.35rem" }}>
          Selling price auto-calculates from MRP and Discount %. Leave discount empty to set selling price manually.
        </p>
        <div className="two-col">
          <Select
            label="Availability"
            value={form.availability}
            onChange={(availability) => setForm({ ...form, availability })}
            options={[
              { value: "In Stock", label: "In Stock" },
              { value: "Low Stock", label: "Low Stock" },
              { value: "Not Available", label: "Not Available" },
            ]}
          />
          <div />
        </div>
        <Textarea aiField="shortDescription" label="Short Description" value={form.shortDescription} onChange={(shortDescription) => setForm({ ...form, shortDescription })} />
        <Textarea aiField="description" label="Full Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <ImageField
          value={form.imageUrl}
          onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))}
          onUploadingChange={setImageUploading}
        />
        <div className="admin-form-section">
          <h3>Product gallery</h3>
          <p className="muted">Add up to 8 extra product views. These appear as thumbnails and in the fullscreen gallery.</p>
          <ImageField
            label="Upload additional images"
            value=""
            onChange={() => {}}
            multiple
            onMultipleUpload={(uploaded) => setForm((current) => ({
              ...current,
              images: [...current.images, ...uploaded.map((item, index) => ({ url: item.url, publicId: item.publicId || "", alt: `${current.name || "Product"} image ${current.images.length + index + 2}` }))]
                .filter((item, index, list) => item.url && list.findIndex((candidate) => candidate.url === item.url) === index)
                .slice(0, 8),
            }))}
            onUploadingChange={setImageUploading}
          />
          {form.images.length > 0 && <div className="admin-product-gallery-list">{form.images.map((image, index) => (
            <div key={`${image.url}-${index}`}><img src={image.url} alt="" /><GalleryAltField image={image} onChange={(alt) => setForm((current) => ({ ...current, images: current.images.map((item) => item.url === image.url ? { ...item, alt } : item) }))} /><button type="button" onClick={() => setForm((current) => ({ ...current, images: current.images.filter((_, itemIndex) => itemIndex !== index) }))}>Remove</button></div>
          ))}</div>}
        </div>
        <Textarea aiField="tags" label="Tags / Keywords (comma or line separated)" rows={3} value={form.tags} onChange={(tags) => setForm({ ...form, tags })} />
        <ProductAttributesEditor
          rows={form.specifications}
          onChange={(specifications) => setForm((current) => ({ ...current, specifications }))}
          attributeText={form.attributeText}
          onAttributeTextChange={(attributeText) => setForm((current) => ({ ...current, attributeText }))}
        />
        <div className="admin-form-section">
          <h3>Merchant &amp; product identity</h3>
          <p className="muted">Use real manufacturer identifiers only. Leave GTIN or MPN blank when the manufacturer has not issued one.</p>
          <div className="three-col">
            <Input label="SKU (auto if blank)" value={form.sku} onChange={(sku) => setForm({ ...form, sku })} />
            <Input label="Brand" value={form.brand} onChange={(brand) => setForm({ ...form, brand })} />
            <Input label="GTIN / EAN / UPC" value={form.gtin} onChange={(gtin) => setForm({ ...form, gtin })} />
          </div>
          <div className="three-col">
            <Input label="MPN" value={form.mpn} onChange={(mpn) => setForm({ ...form, mpn })} />
            <Input label="Manufacturer" value={form.manufacturer} onChange={(manufacturer) => setForm({ ...form, manufacturer })} />
            <Input label="Model number" value={form.modelNumber} onChange={(modelNumber) => setForm({ ...form, modelNumber })} />
          </div>
          <div className="three-col">
            <Select label="Condition" value={form.condition} onChange={(condition) => setForm({ ...form, condition })} options={[{ value: "new", label: "New" }, { value: "refurbished", label: "Refurbished" }, { value: "used", label: "Used" }]} />
            <Input aiField="productType" label="Product type" value={form.productType} onChange={(productType) => setForm({ ...form, productType })} />
            <Input label="Google product category" value={form.googleProductCategory} onChange={(googleProductCategory) => setForm({ ...form, googleProductCategory })} />
          </div>
          <Input label="Warranty" value={form.warranty} onChange={(warranty) => setForm({ ...form, warranty })} />
        </div>
        <div className="admin-form-section">
          <h3>Package &amp; shipping</h3>
          <div className="three-col">
            <Input label="Weight" type="number" value={form.weightValue} onChange={(weightValue) => setForm({ ...form, weightValue })} />
            <Select label="Weight unit" value={form.weightUnit} onChange={(weightUnit) => setForm({ ...form, weightUnit })} options={[{ value: "kg", label: "kg" }, { value: "g", label: "g" }]} />
            <Input label="Service area" value={form.shippingServiceArea} onChange={(shippingServiceArea) => setForm({ ...form, shippingServiceArea })} />
          </div>
          <div className="three-col">
            <Input label="Length" type="number" value={form.dimensionLength} onChange={(dimensionLength) => setForm({ ...form, dimensionLength })} />
            <Input label="Width" type="number" value={form.dimensionWidth} onChange={(dimensionWidth) => setForm({ ...form, dimensionWidth })} />
            <Input label="Height" type="number" value={form.dimensionHeight} onChange={(dimensionHeight) => setForm({ ...form, dimensionHeight })} />
          </div>
          <div className="three-col">
            <Select label="Dimension unit" value={form.dimensionUnit} onChange={(dimensionUnit) => setForm({ ...form, dimensionUnit })} options={[{ value: "cm", label: "cm" }, { value: "in", label: "inches" }]} />
            <Input label="Dispatch time" value={form.shippingDispatchTime} onChange={(shippingDispatchTime) => setForm({ ...form, shippingDispatchTime })} />
            <Input label="Delivery estimate" value={form.shippingDeliveryEstimate} onChange={(shippingDeliveryEstimate) => setForm({ ...form, shippingDeliveryEstimate })} />
          </div>
          <Input label="Delivery charge note" value={form.shippingChargeNote} onChange={(shippingChargeNote) => setForm({ ...form, shippingChargeNote })} />
        </div>
        <div className="admin-form-section">
          <h3>Search preview</h3>
          <Input aiField="seoTitle" label="SEO title (optional)" value={form.seoTitle} onChange={(seoTitle) => setForm({ ...form, seoTitle })} />
          <Textarea aiField="seoDescription" label="SEO description (optional)" rows={3} value={form.seoDescription} onChange={(seoDescription) => setForm({ ...form, seoDescription })} />
        </div>
        <ProductVariantsManager
          apiFetch={apiFetch}
          productName={form.name}
          value={{
            hasVariants: form.hasVariants,
            variantGroups: form.variantGroups,
            variantCombinations: form.variantCombinations,
          }}
          onChange={(next) => setForm((current) => ({
            ...current,
            hasVariants: next.hasVariants === true,
            variantGroups: next.variantGroups || [],
            variantCombinations: next.variantCombinations || [],
          }))}
        />
        <div className="two-col">
          <Toggle label="Active on public page" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
          <Toggle label="Show in Hero Slider" checked={form.showInHeroSlider} onChange={(showInHeroSlider) => setForm({ ...form, showInHeroSlider })} />
        </div>
        <Toggle
          label="Show in Top Products"
          checked={form.isTopProduct}
          onChange={(isTopProduct) => setForm({ ...form, isTopProduct })}
        />
        </ListingDrafts>
      </AdminFormModal>
    </div>
  );
}

function MetaCatalogControls({ metaCatalog, runAction, busy }) {
  if (!metaCatalog) return null;
  const jobs = metaCatalog.jobs || {};
  const test = () => runAction(
    () => apiFetch("/admin/meta-catalog/test", { method: "POST", body: JSON.stringify({}) }),
    "Meta Catalog connection successful",
  );
  const syncAll = () => runAction(async () => {
    if (!window.confirm("Queue every shop product and wiring accessory for Meta Catalog sync?")) return false;
    return apiFetch("/admin/meta-catalog/sync-all", { method: "POST", body: JSON.stringify({}) });
  }, "All products queued for Meta Catalog sync");
  const retryFailed = () => runAction(
    () => apiFetch("/admin/meta-catalog/retry-failed", { method: "POST", body: JSON.stringify({}) }),
    "Failed Meta Catalog jobs queued again",
  );

  return (
    <div className="meta-catalog-toolbar" role="status">
      <div>
        <strong>Meta Catalog</strong>
        <span className={metaCatalog.configured ? "configured" : "not-configured"}>
          {metaCatalog.configured ? `${metaCatalog.graphApiVersion} configured` : "Setup required"}
        </span>
        <small>{jobs.pending || 0} pending · {jobs.failed || 0} failed</small>
      </div>
      <div className="button-row">
        <button type="button" className="ghost-button icon-text" disabled={busy} onClick={test}>
          <ShieldCheck size={15} /> Test connection
        </button>
        <button type="button" className="ghost-button icon-text" disabled={busy} onClick={syncAll}>
          <RefreshCw size={15} /> Sync all products
        </button>
        {(jobs.failed || 0) > 0 && (
          <button type="button" className="ghost-button icon-text" disabled={busy} onClick={retryFailed}>
            <RefreshCw size={15} /> Retry failed
          </button>
        )}
      </div>
    </div>
  );
}

function MetaSyncStatus({ product, sourceType, runAction, busy, canManage }) {
  const meta = product.metaCatalog || {};
  const status = meta.status || "not_synced";
  const labels = {
    not_synced: "Not synced",
    pending: "Pending",
    syncing: "Syncing",
    synced: "Synced",
    failed: "Failed",
  };
  const retry = () => runAction(
    () => apiFetch(`/admin/meta-catalog/products/${sourceType}/${product._id || product.id}/sync`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
    "Meta Catalog sync queued",
  );
  return (
    <div className="meta-sync-row">
      <span className={`meta-sync-badge ${status}`}>Meta: {labels[status] || status}</span>
      {meta.lastSyncedAt && <small>Last synced {formatDateTime(meta.lastSyncedAt)}</small>}
      {status === "failed" && meta.error && <small className="meta-sync-error" title={meta.error}>{meta.error}</small>}
      {canManage && ["failed", "not_synced"].includes(status) && (
        <button type="button" className="ghost-button" disabled={busy} onClick={retry}>Retry sync</button>
      )}
    </div>
  );
}

const DEFAULT_BANNER_STAGE_COLOR = "#F0F6FF";

function normalizeBannerStageColor(value) {
  const color = typeof value === "string" ? value.trim() : "";
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : "";
}

function AutoSliderBannerManager({ banners, products, runAction, busy }) {
  const empty = {
    imageUrl: "",
    title: "",
    alt: "",
    link: "",
    displayOrder: 0,
    isActive: true,
    stageBackgroundColor: DEFAULT_BANNER_STAGE_COLOR,
    notificationMessage: "",
    notificationIncludeImage: true,
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const stageColor = normalizeBannerStageColor(form.stageBackgroundColor);
  const previewStageColor = stageColor || DEFAULT_BANNER_STAGE_COLOR;
  const reset = () => { setEditingId(""); setForm(empty); setFormOpen(false); };
  const save = () => {
    if (busy || !form.imageUrl || !stageColor) return;
    return runAction(async () => {
      await apiFetch(editingId ? `/admin/auto-slider-banners/${editingId}` : "/admin/auto-slider-banners", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({
          ...form,
          link: String(form.link || "").trim(),
          displayOrder: Number(form.displayOrder || 0),
          stageBackgroundColor: stageColor,
        }),
      });
      reset();
    }, editingId ? "Hero banner updated" : "Hero banner added");
  };
  const edit = (banner) => {
    setEditingId(banner._id || banner.id);
    setForm({
      imageUrl: banner.imageUrl || "",
      title: banner.title || "",
      alt: banner.alt || "",
      link: banner.link || "",
      displayOrder: banner.displayOrder || 0,
      isActive: banner.isActive !== false,
      stageBackgroundColor: normalizeBannerStageColor(banner.stageBackgroundColor) || DEFAULT_BANNER_STAGE_COLOR,
      notificationMessage: banner.notificationMessage || "",
      notificationIncludeImage: banner.notificationIncludeImage !== false,
    });
    setFormOpen(true);
  };
  const remove = (banner) => runAction(async () => {
    if (!window.confirm(`Delete ${banner.title || "this banner"}?`)) return false;
    await apiFetch(`/admin/auto-slider-banners/${banner._id || banner.id}`, { method: "DELETE" });
  }, "Hero banner deleted");

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>AutoSlider Banner</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Banner
          </button>
        </div>
        {!banners.length && <p className="muted">No custom banners yet. Product slides can still appear when enabled in Shop Products.</p>}
        {banners.map((banner) => {
          const savedColor = normalizeBannerStageColor(banner.stageBackgroundColor) || DEFAULT_BANNER_STAGE_COLOR;
          return (
            <div className="list-item" key={banner._id || banner.id}>
              <img className="thumb" src={banner.imageUrl} alt={banner.alt || banner.title || "Hero banner"} />
              <div>
                <strong>{banner.title || "Untitled banner"}</strong>
                <span>Order {banner.displayOrder || 0} · {banner.isActive ? "Enabled" : "Disabled"}{banner.link ? ` · Link: ${banner.link}` : ""}</span>
                <small className="banner-stage-swatch">
                  <span aria-hidden="true" style={{ backgroundColor: savedColor }} />
                  App background {savedColor}
                </small>
              </div>
              <div className="button-row">
                <button type="button" onClick={() => edit(banner)}>Edit</button>
                <button className="danger" type="button" onClick={() => remove(banner)}>Delete</button>
              </div>
            </div>
          );
        })}
        <h3 className="mt-6">Enabled Shop Product Slides</h3>
        {!products.length && <p className="muted">No products are enabled for the Hero Slider.</p>}
        {products.map((product) => {
          const productId = String(product.slug || product._id || product.id || "").trim();
          const detailLink = productId ? `/product/${encodeURIComponent(productId)}` : "";
          return (
            <div className="list-item" key={product._id || product.id}>
              <img className="thumb" src={product.imageUrl} alt={product.name} />
              <div>
                <strong>{product.name}</strong>
                <span>
                  {product.isActive ? "Active" : "Hidden on public site"}
                  {detailLink ? ` · Auto link: ${detailLink}` : ""}
                </span>
              </div>
            </div>
          );
        })}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Hero Banner" : "Add Hero Banner"}
        subtitle="Custom banners and products marked “Show in Hero Slider” rotate automatically on the home page."
        onClose={reset}
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || !form.imageUrl || !stageColor} onClick={save}>
              {busy ? "Saving..." : editingId ? "Update Banner" : "Add Banner"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <label className="field">
          <span>App push notification message</span>
          <textarea
            rows={3}
            maxLength={240}
            value={form.notificationMessage}
            onChange={(event) => setForm((current) => ({ ...current, notificationMessage: event.target.value }))}
            placeholder="Tell shoppers what’s new"
          />
          <small className="muted">Sent when this banner first goes live. Leave blank to use the standard announcement.</small>
        </label>
        <Toggle
          label="Include the banner image in the push notification"
          checked={form.notificationIncludeImage}
          onChange={(notificationIncludeImage) => setForm((current) => ({ ...current, notificationIncludeImage }))}
        />
        <fieldset className="field banner-stage-field">
          <legend>App Home background color</legend>
          <div className="banner-stage-controls">
            <input
              type="color"
              aria-label="Pick the app Home background color"
              value={previewStageColor}
              onChange={(event) => {
                const stageBackgroundColor = event.target.value.toUpperCase();
                setForm((current) => ({ ...current, stageBackgroundColor }));
              }}
            />
            <input
              type="text"
              aria-label="App Home background color HEX"
              aria-invalid={!stageColor}
              aria-describedby={stageColor ? "banner-stage-hint" : "banner-stage-error"}
              placeholder={DEFAULT_BANNER_STAGE_COLOR}
              maxLength={7}
              value={form.stageBackgroundColor}
              onChange={(event) => {
                const stageBackgroundColor = event.target.value;
                setForm((current) => ({ ...current, stageBackgroundColor }));
              }}
            />
          </div>
          {stageColor ? (
            <span className="muted" id="banner-stage-hint">Shown around this banner on the app Home screen.</span>
          ) : (
            <span className="field-error" id="banner-stage-error" role="status">Enter a color like #F0F6FF.</span>
          )}
        </fieldset>
        <ImageField
          value={form.imageUrl}
          previewBackground={previewStageColor}
          onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))}
        />
        <div className="two-col">
          <Input label="Banner Title" value={form.title} onChange={(title) => setForm({ ...form, title })} />
          <Input label="Image alt text" value={form.alt} onChange={(alt) => setForm({ ...form, alt })} />
        </div>
        <Input
          label="Click Link (optional)"
          value={form.link}
          onChange={(link) => setForm({ ...form, link })}
          placeholder="/product/speaker or https://..."
        />
        <p className="muted" style={{ marginTop: "-0.35rem" }}>
          When a visitor taps this banner on the homepage, they go to this link. Product slides from Shop Products auto-use that product’s detail page.
        </p>
        <div className="two-col">
          <Input label="Display Order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
          <Toggle label="Enabled in Hero Slider" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
        </div>
      </AdminFormModal>
    </div>
  );
}

function ProjectSlidersManager({ sliders, runAction, busy }) {
  const empty = {
    imageUrl: "",
    title: "",
    description: "",
    displayOrder: 0,
    isActive: true,
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openId, setOpenId] = useState("");
  const batch = useBatchSelection(sliders);

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const edit = (slider) => {
    setEditingId(slider._id || slider.id);
    setForm({
      imageUrl: slider.imageUrl || "",
      title: slider.title || "",
      description: slider.description || "",
      displayOrder: slider.displayOrder || 0,
      isActive: slider.isActive !== false,
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    const payload = { ...form, displayOrder: Number(form.displayOrder || 0) };
    await apiFetch(editingId ? `/project-parts/admin/project-part-sliders/${editingId}` : "/project-parts/admin/project-part-sliders", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, editingId ? "Wiring slider updated" : "Wiring slider added");

  const remove = (slider) => runAction(async () => {
    if (!window.confirm(`Delete slider ${slider.title}?`)) return;
    await apiFetch(`/project-parts/admin/project-part-sliders/${slider._id || slider.id}`, { method: "DELETE" });
  }, "Wiring slider deleted");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} wiring slider${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/project-parts/admin/project-part-sliders/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openId)) setOpenId("");
    batch.clearSelection();
  }, "Wiring accessories sliders deleted");

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Wiring Accessories Slider</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Slider
          </button>
        </div>
        {!sliders.length && <p className="muted">No slider images added yet.</p>}
        <BatchToolbar
          total={sliders.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="wiring sliders"
        />
        {sliders.map((slider) => (
          <AccordionCard
            key={slider._id || slider.id}
            id={slider._id || slider.id}
            openId={openId}
            onToggle={setOpenId}
            imageUrl={slider.imageUrl}
            title={slider.title}
            meta={`Display order ${slider.displayOrder || 0}`}
            status={slider.isActive ? "Active" : "Hidden"}
            selectable
            checked={batch.selectedSet.has(slider._id || slider.id)}
            selected={batch.selectedSet.has(slider._id || slider.id)}
            selectLabel={`Select ${slider.title || "wiring slider"}`}
            onSelect={(checked) => batch.toggleOne(slider._id || slider.id, checked)}
            disabled={busy}
          >
            <p className="muted">{slider.description || "No description."}</p>
            <div className="button-row">
              <button type="button" onClick={() => edit(slider)}>Edit</button>
              <button className="danger" type="button" onClick={() => remove(slider)}>Delete</button>
            </div>
          </AccordionCard>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Slider Image" : "Add Slider Image"}
        subtitle="These banners render on the public Wiring Accessories page carousel."
        onClose={reset}
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || !form.title || !form.imageUrl} onClick={save}>
              {busy ? "Saving..." : editingId ? "Update Slider" : "Add Slider"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} />
        {form.imageUrl ? (
          <div className="accordion-card open">
            <div className="accordion-body">
              <p className="muted">Realtime preview</p>
              <img className="preview wide" src={form.imageUrl} alt={form.title || "Slider preview"} />
            </div>
          </div>
        ) : null}
        <Input label="Slider Title" value={form.title} onChange={(title) => setForm({ ...form, title })} />
        <Textarea label="Short Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <div className="two-col">
          <Input label="Display Order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
          <Toggle label="Active on public page" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
        </div>
      </AdminFormModal>
    </div>
  );
}

function BrandsSliderManager({ brands, runAction, busy }) {
  const empty = {
    imageUrl: "",
    name: "",
    displayOrder: 0,
    isActive: true,
  };
  const [form, setForm] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [openId, setOpenId] = useState("");
  const batch = useBatchSelection(brands);

  const reset = () => {
    setEditingId("");
    setForm(empty);
    setFormOpen(false);
  };

  const edit = (brand) => {
    setEditingId(brand._id || brand.id);
    setForm({
      imageUrl: brand.imageUrl || "",
      name: brand.name || "",
      displayOrder: brand.displayOrder || 0,
      isActive: brand.isActive !== false,
    });
    setFormOpen(true);
  };

  const save = () => runAction(async () => {
    const payload = {
      ...form,
      name: form.name || "Brand",
      displayOrder: Number(form.displayOrder || 0),
    };
    await apiFetch(editingId ? `/brand-sliders/admin/${editingId}` : "/brand-sliders/admin", {
      method: editingId ? "PUT" : "POST",
      body: JSON.stringify(payload),
    });
    reset();
  }, editingId ? "Brand logo updated" : "Brand logo added");

  const remove = (brand) => runAction(async () => {
    if (!window.confirm(`Delete brand logo ${brand.name || ""}?`)) return;
    await apiFetch(`/brand-sliders/admin/${brand._id || brand.id}`, { method: "DELETE" });
  }, "Brand logo deleted");

  const deleteSelected = () => runAction(async () => {
    if (!batch.selectedIds.length) return false;
    if (!window.confirm(`Delete ${batch.selectedIds.length} brand logo${batch.selectedIds.length > 1 ? "s" : ""}?`)) return false;
    await Promise.all(batch.selectedIds.map((id) => apiFetch(`/brand-sliders/admin/${id}`, { method: "DELETE" })));
    if (batch.selectedSet.has(editingId)) reset();
    if (batch.selectedSet.has(openId)) setOpenId("");
    batch.clearSelection();
  }, "Brand logos deleted");

  const addUploadedImages = (uploaded) => runAction(async () => {
    const items = (Array.isArray(uploaded) ? uploaded : [])
      .filter((image) => image?.url)
      .map((image, index) => ({
        imageUrl: image.url,
        imagePublicId: image.publicId || "",
        name: image.originalName ? image.originalName.replace(/\.[^.]+$/, "") : "Brand",
        displayOrder: (brands.length || 0) + index + 1,
        isActive: true,
      }));
    if (!items.length) return false;
    await Promise.all(items.map((item) => apiFetch("/brand-sliders/admin", {
      method: "POST",
      body: JSON.stringify(item),
    })));
  }, `${(Array.isArray(uploaded) ? uploaded : []).filter((image) => image?.url).length || 0} brand logos uploaded`);

  return (
    <div className="manager-grid list-only">
      <section className="list-panel glass-panel">
        <div className="list-panel-toolbar">
          <h2>Brands Slider</h2>
          <button
            type="button"
            className="primary-button icon-text"
            onClick={() => {
              setEditingId("");
              setForm(empty);
              setFormOpen(true);
            }}
            disabled={busy}
          >
            <Plus size={16} /> Add Brand
          </button>
        </div>
        {!brands.length && <p className="muted">No brand logos added yet.</p>}
        <BatchToolbar
          total={brands.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={busy}
          noun="brand logos"
        />
        {brands.map((brand) => (
          <AccordionCard
            key={brand._id || brand.id}
            id={brand._id || brand.id}
            openId={openId}
            onToggle={setOpenId}
            imageUrl={brand.imageUrl}
            title={brand.name || "Brand"}
            meta={`Display order ${brand.displayOrder || 0}`}
            status={brand.isActive !== false ? "Active" : "Hidden"}
            selectable
            checked={batch.selectedSet.has(brand._id || brand.id)}
            selected={batch.selectedSet.has(brand._id || brand.id)}
            selectLabel={`Select ${brand.name || "brand logo"}`}
            onSelect={(checked) => batch.toggleOne(brand._id || brand.id, checked)}
            disabled={busy}
          >
            <div className="button-row">
              <button type="button" onClick={() => edit(brand)}>Edit</button>
              <button className="danger" type="button" onClick={() => remove(brand)}>Delete</button>
            </div>
          </AccordionCard>
        ))}
      </section>

      <AdminFormModal
        open={formOpen}
        title={editingId ? "Edit Brand Logo" : "Add Brand Logo"}
        subtitle="These logos scroll in an infinite marquee under the homepage hero banner. No cards — just clean logos."
        onClose={reset}
        footer={(
          <>
            <button className="primary-button" type="button" disabled={busy || !form.imageUrl} onClick={save}>
              {busy ? "Saving..." : editingId ? "Update Brand" : "Add Brand"}
            </button>
            <button className="ghost-button" type="button" onClick={reset}>Cancel</button>
          </>
        )}
      >
        <ImageField value={form.imageUrl} onChange={(imageUrl) => setForm({ ...form, imageUrl })} label="Brand logo" />
        {form.imageUrl ? (
          <div className="accordion-card open">
            <div className="accordion-body">
              <p className="muted">Realtime preview</p>
              <img className="preview wide" src={form.imageUrl} alt={form.name || "Brand preview"} style={{ objectFit: "contain", maxHeight: 120, background: "rgba(255,255,255,0.06)" }} />
            </div>
          </div>
        ) : null}
        <ImageField
          label="Bulk brand upload"
          value=""
          onChange={() => undefined}
          multiple
          onMultipleUpload={addUploadedImages}
        />
        <Input label="Brand name (alt text)" value={form.name} onChange={(name) => setForm({ ...form, name })} />
        <div className="two-col">
          <Input label="Display Order" type="number" value={form.displayOrder} onChange={(displayOrder) => setForm({ ...form, displayOrder })} />
          <Toggle label="Active on homepage" checked={form.isActive} onChange={(isActive) => setForm({ ...form, isActive })} />
        </div>
      </AdminFormModal>
    </div>
  );
}

function WebSettingsManager({ settings, runAction, busy }) {
  const publishSettingsUpdate = (nextSettings) => {
    applyDynamicWebSettings(nextSettings);
    localStorage.setItem("prakash:web-settings-updated", String(Date.now()));
  };

  const uploadAsset = (type, file) => runAction(async () => {
    if (!file) throw new Error("Select an image first");
    const formData = new FormData();
    formData.append("image", file);
    const response = await apiFetch(`/admin/web-settings/${type}`, { method: "POST", body: formData });
    publishSettingsUpdate(response.data);
  }, type === "og-image" ? "OG image processed and published" : "Favicon set processed and published");

  const deleteAsset = (type) => runAction(async () => {
    const label = type === "og-image" ? "OG image" : "favicon";
    if (!window.confirm(`Delete current ${label}?`)) return;
    const response = await apiFetch(`/admin/web-settings/${type}`, { method: "DELETE" });
    publishSettingsUpdate(response.data);
  }, type === "og-image" ? "OG image removed" : "Favicon removed");

  const applySpaceImage = async (type, image) => {
    const response = await apiFetch(`/admin/web-settings/${type}/from-spaces`, {
      method: "POST", body: JSON.stringify({ spaceImageId: image.id }), timeout: 45000,
    });
    await runAction(() => publishSettingsUpdate(response.data),
      type === "og-image" ? "OG image processed and published" : "Favicon set processed and published");
  };

  const ogImage = settings?.ogImage || {};
  const favicon = settings?.favicon || {};
  const appleTouchIcon = settings?.appleTouchIcon || {};
  const faviconSizes = settings?.faviconSizes || [];

  return (
    <div className="web-settings-grid">
      <section className="editor glass-panel web-settings-hero">
        <p className="eyebrow">Dynamic website branding</p>
        <h2>Web Settings</h2>
        <p className="muted">
          Uploads are processed on the server before Cloudinary storage. Public pages read these values from the database and update meta tags and icons automatically.
        </p>
      </section>

      <AssetUploadCard
        title="Website OG Image"
        description="Used by Facebook, WhatsApp, LinkedIn, Twitter/X, and other social previews."
        recommended="Recommended final size: 1200 x 630 px"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        current={ogImage}
        previewClassName="web-og-preview"
        onUpload={(file) => uploadAsset("og-image", file)}
        onSelect={(image) => applySpaceImage("og-image", image)}
        onDelete={() => deleteAsset("og-image")}
        busy={busy}
      />

      <AssetUploadCard
        title="Website Icon / Favicon"
        description="Supports PNG, ICO, and SVG uploads. The server generates browser-friendly PNG favicon sizes."
        recommended="Generated sizes: 16x16, 32x32, 48x48, 180x180 Apple icon, plus 192x192 and 512x512 app icons"
        accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml"
        current={favicon}
        secondary={appleTouchIcon}
        previewClassName="web-icon-preview"
        onUpload={(file) => uploadAsset("favicon", file)}
        onSelect={(image) => applySpaceImage("favicon", image)}
        onDelete={() => deleteAsset("favicon")}
        busy={busy}
      />

      <section className="list-panel glass-panel web-settings-details">
        <h2>Processed Favicon Set</h2>
        {!faviconSizes.length && <p className="muted">No favicon sizes generated yet.</p>}
        <div className="favicon-size-grid">
          {faviconSizes.map((asset) => (
            <div className="favicon-size-card" key={`${asset.width}-${asset.publicId}`}>
              {asset.url && <img src={asset.url} alt={`${asset.width} by ${asset.height} favicon`} />}
              <strong>{asset.width} x {asset.height}</strong>
              <span>{asset.format?.toUpperCase() || "PNG"}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function AssetUploadCard({
  title,
  description,
  recommended,
  accept,
  current,
  secondary,
  previewClassName,
  onUpload,
  onSelect,
  onDelete,
  busy,
}) {
  const [file, setFile] = useState(null);
  const [localPreview, setLocalPreview] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState("");

  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  const chooseFile = (selectedFile) => {
    if (!selectedFile) return;
    const validation = isValidAdminImage(selectedFile, accept);
    if (!validation.valid) {
      setUploadError(validation.message);
      return;
    }
    setUploadError("");
    if (localPreview) URL.revokeObjectURL(localPreview);
    setFile(selectedFile);
    setLocalPreview(URL.createObjectURL(selectedFile));
  };

  const submit = async () => {
    if (!file) {
      setUploadError("Select an image first");
      return;
    }
    await onUpload(file);
    setFile(null);
    if (localPreview) URL.revokeObjectURL(localPreview);
    setLocalPreview("");
  };

  const activePreview = localPreview || current?.url || "";

  return (
    <section className="editor glass-panel web-upload-card">
      <div className="web-upload-head">
        <div>
          <h2>{title}</h2>
          <p className="muted">{description}</p>
        </div>
        <span>{recommended}</span>
      </div>

      <div
        className={`web-upload-drop ${dragActive ? "drag-active" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragActive(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragActive(false);
          chooseFile(event.dataTransfer.files?.[0]);
        }}
      >
        <input id={`upload-${title}`} type="file" accept={accept} onChange={(event) => chooseFile(event.target.files?.[0])} />
        <label htmlFor={`upload-${title}`}>
          <UploadCloud size={24} />
          <strong>{file ? file.name : dragActive ? "Drop image here" : "Choose image"}</strong>
          <small>{file ? "Preview ready. Save to process and publish." : "Drag an image here or click to browse"}</small>
        </label>
      </div>
      <ChooseSpaceImage disabled={busy} onSelect={async (image) => {
        await onSelect(image);
        setFile(null);
        setLocalPreview("");
        setUploadError("");
      }} />
      {uploadError && <span className="field-error">{uploadError}</span>}

      <div className="web-preview-grid">
        <div className="web-preview-panel">
          <span>{localPreview ? "Before processing" : "Current preview"}</span>
          {activePreview ? (
            <img className={previewClassName} src={activePreview} alt={`${title} preview`} />
          ) : (
            <div className={`${previewClassName} empty-preview`}>No image</div>
          )}
        </div>
        <div className="web-preview-panel">
          <span>Published processed asset</span>
          {current?.url ? (
            <>
              <img className={previewClassName} src={current.url} alt={`${title} processed preview`} />
              <div className="asset-meta">
                <strong>{current.width || "-"} x {current.height || "-"}</strong>
                <small>{current.format?.toUpperCase() || "IMAGE"} {current.bytes ? `${Math.round(current.bytes / 1024)} KB` : ""}</small>
              </div>
            </>
          ) : (
            <div className={`${previewClassName} empty-preview`}>Not published</div>
          )}
          {secondary?.url && (
            <small className="muted">Apple touch icon: {secondary.width} x {secondary.height}</small>
          )}
        </div>
      </div>

      <div className="button-row">
        <button className="primary-button" type="button" disabled={busy || !file} onClick={submit}>
          {busy ? "Processing..." : "Save Processed Image"}
        </button>
        <button className="ghost-button" type="button" disabled={busy || !current?.url} onClick={onDelete}>
          Delete / Change
        </button>
      </div>
    </section>
  );
}

function Detail({ label, value }) {
  return (
    <div className="detail-item">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatDateTime(value, long = false) {
  if (!value) return "";
  return new Date(value).toLocaleString("en-IN", {
    weekday: long ? "long" : undefined,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function emailStatusLabel(status) {
  if (status === "sent") return "Email sent";
  if (status === "partial") return "Partially sent";
  if (status === "failed") return "Email failed";
  if (status === "retrying") return "Retrying";
  if (status === "queued") return "Queued";
  if (status === "not_configured") return "Email not configured";
  if (status === "pending") return "Email pending";
  return "Email pending";
}

function emailStatusClass(status) {
  if (status === "sent") return "repaired";
  if (status === "partial") return "warning";
  if (status === "failed") return "failed";
  if (status === "retrying" || status === "queued") return "warning";
  if (status === "not_configured") return "warning";
  return "";
}

function formatCountdown(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// eslint-disable-next-line no-unused-vars
function ContentManager({ content, runAction, busy }) {
  const contentMap = useMemo(
    () => Object.fromEntries(content.map((doc) => [doc.key, doc.value])),
    [content],
  );
  const [key, setKey] = useState("gallery");
  const [form, setForm] = useState(() => contentToForm("gallery", contentMap.gallery));

  useEffect(() => {
    setForm(contentToForm(key, contentMap[key]));
  }, [contentMap, key]);

  const save = () => runAction(async () => {
    await apiFetch(`/admin/site-content/${key}`, {
      method: "PUT",
      body: JSON.stringify({ value: formToContent(key, form) }),
    });
  }, "Content saved");

  return (
    <section className="editor glass-panel single">
      <h2>Content Studio</h2>
      <p className="muted">Select a section and update its fields.</p>
      <div className="content-tabs">
        {contentKeys.map((item) => (
          <button key={item} className={key === item ? "active" : ""} onClick={() => setKey(item)}>
            {item}
          </button>
        ))}
      </div>
      <ContentSectionForm sectionKey={key} form={form} setForm={setForm} />
      <button className="primary-button" disabled={busy} onClick={save}>Save Content</button>
    </section>
  );
}

function ContentSectionForm({ sectionKey, form, setForm }) {
  if (sectionKey === "navbar") {
    return (
      <>
        <div className="two-col">
          <Input label="Brand name" value={form.brandName} onChange={(brandName) => setForm({ ...form, brandName })} />
          <Input label="CTA label" value={form.ctaLabel} onChange={(ctaLabel) => setForm({ ...form, ctaLabel })} />
        </div>
        <RepeatableRows
          title="Navigation Links"
          items={form.links}
          emptyItem={{ href: "#", label: "" }}
          onChange={(links) => setForm({ ...form, links })}
          renderItem={(link, update) => (
            <div className="two-col">
              <Input label="Label" value={link.label} onChange={(label) => update({ label })} />
              <Input label="Link" value={link.href} onChange={(href) => update({ href })} />
            </div>
          )}
        />
      </>
    );
  }

  if (["servicesSection", "testimonials", "gallery", "about", "contactSection", "featuredCarousel"].includes(sectionKey)) {
    return (
      <>
        <SectionHeadingFields form={form} setForm={setForm} includeDescription={!["testimonials", "gallery", "featuredCarousel"].includes(sectionKey)} />
        {sectionKey === "testimonials" && (
          <RepeatableRows
            title="Testimonials"
            items={form.items}
            emptyItem={{ name: "", role: "", rating: 5, text: "", avatar: "" }}
            onChange={(items) => setForm({ ...form, items })}
            renderItem={(item, update) => (
              <>
                <div className="three-col">
                  <Input label="Name" value={item.name} onChange={(name) => update({ name })} />
                  <Input label="Role / Place" value={item.role} onChange={(role) => update({ role })} />
                  <Input label="Rating" type="number" value={item.rating} onChange={(rating) => update({ rating })} />
                </div>
                <Textarea label="Review text" value={item.text} onChange={(text) => update({ text })} />
                <Input label="Avatar initials" value={item.avatar} onChange={(avatar) => update({ avatar })} />
              </>
            )}
          />
        )}
        {sectionKey === "gallery" && (
          <RepeatableRows
            title="Gallery Items"
            items={form.items}
            emptyItem={{ imageUrl: "", label: "", caption: "", span: "" }}
            onChange={(items) => setForm({ ...form, items })}
            renderItem={(item, update) => (
              <>
                <div className="two-col">
                  <Input label="Label" value={item.label} onChange={(label) => update({ label })} />
                  <Select
                    label="Layout size"
                    value={item.span}
                    onChange={(span) => update({ span })}
                    options={[
                      { value: "", label: "Normal" },
                      { value: "md:col-span-2", label: "Wide" },
                      { value: "md:row-span-2", label: "Tall" },
                      { value: "md:col-span-2 md:row-span-2", label: "Large" },
                      { value: "md:col-span-3", label: "Extra wide" },
                    ]}
                  />
                </div>
                <ImageField value={item.imageUrl || item.src} onChange={(imageUrl) => update({ imageUrl })} />
                <Textarea label="Caption" value={item.caption} onChange={(caption) => update({ caption })} />
              </>
            )}
          />
        )}
        {sectionKey === "about" && (
          <RepeatableRows
            title="About Reasons"
            items={form.reasons}
            emptyItem={{ iconName: "ShieldCheck", title: "", desc: "" }}
            onChange={(reasons) => setForm({ ...form, reasons })}
            renderItem={(reason, update) => (
              <>
                <div className="two-col">
                  <IconPickerInput label="Icon" value={reason.iconName} onChange={(iconName) => update({ iconName })} />
                  <Input label="Title" value={reason.title} onChange={(title) => update({ title })} />
                </div>
                <Textarea label="Description" value={reason.desc} onChange={(desc) => update({ desc })} />
              </>
            )}
          />
        )}
        {sectionKey === "contactSection" && (
          <Input label="Submit button label" value={form.submitLabel} onChange={(submitLabel) => setForm({ ...form, submitLabel })} />
        )}
      </>
    );
  }

  if (sectionKey === "stats") {
    return (
      <RepeatableRows
        title="Stats"
        items={form.items}
        emptyItem={{ value: 0, label: "", suffix: "+" }}
        onChange={(items) => setForm({ ...form, items })}
        renderItem={(item, update) => (
          <div className="three-col">
            <Input label="Value" type="number" value={item.value} onChange={(value) => update({ value })} />
            <Input label="Label" value={item.label} onChange={(label) => update({ label })} />
            <Input label="Suffix" value={item.suffix} onChange={(suffix) => update({ suffix })} />
          </div>
        )}
      />
    );
  }

  if (sectionKey === "footer") {
    return (
      <>
        <Input label="Brand name" value={form.brandName} onChange={(brandName) => setForm({ ...form, brandName })} />
        <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
        <Textarea label="Quick links, one per line" value={form.quickLinks} onChange={(quickLinks) => setForm({ ...form, quickLinks })} />
        <Textarea label="Service links, one per line" value={form.serviceLinks} onChange={(serviceLinks) => setForm({ ...form, serviceLinks })} />
        <div className="two-col">
          <Input label="Copyright text" value={form.copyrightPrefix} onChange={(copyrightPrefix) => setForm({ ...form, copyrightPrefix })} />
          <Input label="Credit text" value={form.creditText} onChange={(creditText) => setForm({ ...form, creditText })} />
        </div>
      </>
    );
  }

  return null;
}

function SectionHeadingFields({ form, setForm, includeDescription = true }) {
  return (
    <>
      <div className="three-col">
        <Input label="Eyebrow" value={form.eyebrow} onChange={(eyebrow) => setForm({ ...form, eyebrow })} />
        <Input label="Title" value={form.title} onChange={(title) => setForm({ ...form, title })} />
        <Input label="Highlight" value={form.highlight} onChange={(highlight) => setForm({ ...form, highlight })} />
      </div>
      {includeDescription && (
        <Textarea label="Description" value={form.description} onChange={(description) => setForm({ ...form, description })} />
      )}
    </>
  );
}

function contentToForm(key, value = {}) {
  if (key === "gallery") {
    const items = (value.items || []).filter(Boolean).map((item, index) => ({ item, order: Number(item.displayOrder ?? index) }));
    items.sort((a, b) => a.order - b.order);
    return { ...value, items: ensureGalleryItemIds(items.map(({ item }) => item)) };
  }
  if (key === "footer") {
    return {
      ...value,
      quickLinks: arrayToLines(value.quickLinks),
      serviceLinks: arrayToLines(value.serviceLinks),
      socialLinks: value.socialLinks || [],
    };
  }
  if (key === "testimonials") {
    return {
      ...value,
      items: (value.items || []).map((item) => ({
        ...item,
        text: item.text || item.quote || item.review || "",
        imageUrl: item.imageUrl || item.photoUrl || item.url || "",
        avatar: item.avatar || String(item.name || "")
          .split(/\s+/)
          .map((part) => part[0])
          .join("")
          .slice(0, 2)
          .toUpperCase(),
      })),
    };
  }
  if (key === "aboutShowcase") {
    return {
      eyebrow: value.eyebrow || "Our story",
      title: value.title || "Experience built around",
      highlight: value.highlight || "real service",
      description: value.description || "",
      autoplay: value.autoplay !== false,
      items: (value.items || []).map((item) => ({
        ...item,
        name: item.name || item.title || "",
        designation: item.designation || item.role || "",
        quote: item.quote || item.text || item.description || "",
        imageUrl: item.imageUrl || item.src || item.url || "",
        isActive: item.isActive !== false,
      })),
    };
  }
  return {
    ...value,
    links: value.links || [],
    items: value.items || [],
    reasons: value.reasons || [],
  };
}

function formToContent(key, form) {
  if (key === "footer") {
    return {
      ...form,
      quickLinks: linesToArray(form.quickLinks),
      serviceLinks: linesToArray(form.serviceLinks),
      socialLinks: (form.socialLinks || [])
        .filter((item) => item.title || item.url)
        .map((item) => ({
          title: item.title || "",
          url: item.url || "",
          iconName: item.iconName || item.platform || "Website",
        })),
    };
  }

  if (key === "stats") {
    return {
      items: (form.items || [])
        .filter((item) => item.label || item.value)
        .map((item) => ({ ...item, value: Number(item.value || 0) })),
    };
  }

  if (key === "testimonials") {
    return {
      eyebrow: form.eyebrow || "",
      title: form.title || "",
      highlight: form.highlight || "",
      items: (form.items || [])
        .filter((item) => item.name || item.text || item.quote || item.review)
        .map((item) => {
          const text = item.text || item.quote || item.review || "";
          const imageUrl = item.imageUrl || item.photoUrl || item.url || "";
          return {
            ...item,
            text,
            quote: text,
            review: text,
            imageUrl,
            photoUrl: imageUrl,
            rating: Number(item.rating || 5),
          };
        }),
    };
  }

  if (key === "aboutShowcase") {
    return {
      eyebrow: form.eyebrow || "Our story",
      title: form.title || "Experience built around",
      highlight: form.highlight || "real service",
      description: form.description || "",
      autoplay: form.autoplay !== false,
      items: (form.items || [])
        .filter((item) => item.imageUrl && (item.name || item.quote))
        .map((item, index) => ({
          name: item.name || "Prakash Electronics",
          designation: item.designation || "Customer story",
          quote: item.quote || "",
          imageUrl: item.imageUrl || "",
          imagePublicId: item.imagePublicId || "",
          isActive: item.isActive !== false,
          displayOrder: index + 1,
        })),
    };
  }

  if (key === "gallery") {
    return {
      eyebrow: form.eyebrow || "",
      title: form.title || "",
      highlight: form.highlight || "",
      items: galleryItemsForSave(form.items || []),
    };
  }

  if (key === "shopHighlights") {
    return {
      eyebrow: form.eyebrow || "Discover",
      title: form.title || "Shop",
      highlight: form.highlight || "highlights",
      items: (form.items || []).filter((item) => item.imageUrl || item.src),
    };
  }

  if (key === "about") {
    return {
      eyebrow: form.eyebrow || "",
      title: form.title || "",
      highlight: form.highlight || "",
      description: form.description || "",
      reasons: (form.reasons || []).filter((item) => item.title || item.desc),
    };
  }

  if (key === "navbar") {
    return {
      brandName: form.brandName || "",
      ctaLabel: form.ctaLabel || "",
      links: (form.links || []).filter((item) => item.label || item.href),
    };
  }

  return form;
}

function RepeatableRows({ title, items = [], emptyItem, onChange, renderItem, getItemTitle, getItemMeta, enableBatchDelete = false }) {
  const safeItems = Array.isArray(items) ? items : [];
  const [openIndex, setOpenIndex] = useState(null);
  const batch = useBatchSelection(safeItems, (_item, index) => String(index));
  const updateAt = (index, patch) => {
    onChange(safeItems.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  };
  const removeAt = (index) => {
    onChange(safeItems.filter((_, itemIndex) => itemIndex !== index));
    setOpenIndex((current) => {
      if (current === index) return null;
      if (current > index) return current - 1;
      return current;
    });
  };
  const add = () => {
    onChange([...safeItems, { ...emptyItem }]);
    setOpenIndex(safeItems.length);
  };
  const deleteSelected = () => {
    if (!batch.selectedIds.length) return;
    if (!window.confirm(`Delete ${batch.selectedIds.length} ${title.toLowerCase()} item${batch.selectedIds.length > 1 ? "s" : ""}?`)) return;
    onChange(safeItems.filter((_, index) => !batch.selectedSet.has(String(index))));
    setOpenIndex(null);
    batch.clearSelection();
  };

  return (
    <div className="repeatable-block">
      <div className="repeatable-head">
        <h3>{title}</h3>
        <button className="ghost-button" type="button" onClick={add}>Add</button>
      </div>
      {safeItems.length === 0 && <p className="muted">No items yet. Click Add to create one.</p>}
      {enableBatchDelete && (
        <BatchToolbar
          total={safeItems.length}
          selectedCount={batch.selectedCount}
          allSelected={batch.allSelected}
          isIndeterminate={batch.isIndeterminate}
          onSelectAll={batch.selectAll}
          onClear={batch.clearSelection}
          onDelete={deleteSelected}
          disabled={false}
          noun={title}
        />
      )}
      {safeItems.map((item, index) => (
        <div className={`repeatable-item ${openIndex === index ? "open" : ""} ${batch.selectedSet.has(String(index)) ? "batch-selected" : ""}`} key={index}>
          <div className={`repeatable-row-top ${enableBatchDelete ? "has-selection" : ""}`}>
            {enableBatchDelete && (
              <span className="batch-row-check" onClick={(event) => event.stopPropagation()}>
                <BatchCheckbox
                  compact
                  label={`Select ${getItemTitle?.(item, index) || item.title || item.label || item.name || `${title} #${index + 1}`}`}
                  checked={batch.selectedSet.has(String(index))}
                  onChange={(checked) => batch.toggleOne(String(index), checked)}
                />
              </span>
            )}
            <button
              className="repeatable-toggle"
              type="button"
              onClick={() => setOpenIndex((current) => (current === index ? null : index))}
              aria-expanded={openIndex === index}
            >
              <span>
                <strong>{getItemTitle?.(item, index) || item.title || item.label || item.name || `${title} #${index + 1}`}</strong>
                <small>{getItemMeta?.(item, index) || item.caption || item.role || item.desc || "Tap to edit details"}</small>
              </span>
              <b>{openIndex === index ? "Hide" : "Open"}</b>
            </button>
          </div>
          <div className="repeatable-item-body">
            <div className="repeatable-item-actions">
              <button className="danger subtle-button" type="button" onClick={() => removeAt(index)}>Delete</button>
            </div>
            {renderItem(item, (patch) => updateAt(index, patch), index)}
          </div>
        </div>
      ))}
    </div>
  );
}

function AccordionCard({
  id,
  openId,
  onToggle,
  imageUrl,
  title,
  meta,
  status,
  children,
  summaryAction,
  selectable = false,
  checked = false,
  selected = false,
  selectLabel = "Select item",
  onSelect,
  disabled = false,
}) {
  const isOpen = openId === id;
  return (
    <article className={`accordion-card ${isOpen ? "open" : ""} ${selected ? "batch-selected" : ""}`}>
      <div className={`accordion-top ${selectable ? "has-selection" : ""}`}>
        {selectable && (
          <span className="batch-row-check" onClick={(event) => event.stopPropagation()}>
            <BatchCheckbox compact label={selectLabel} checked={checked} onChange={onSelect} disabled={disabled} />
          </span>
        )}
        <button
          className={`accordion-summary ${imageUrl ? "" : "no-image"}`}
          type="button"
          onClick={() => onToggle(isOpen ? "" : id)}
          aria-expanded={isOpen}
        >
          {imageUrl && <img src={imageUrl} alt="" />}
          <span>
            <strong>{title || "Untitled"}</strong>
            <small>{meta || "No details"}</small>
          </span>
          {status && <em>{status}</em>}
          <b>{isOpen ? "Hide" : "Open"}</b>
        </button>
      </div>
      {summaryAction && <div className="accordion-quick-actions">{summaryAction}</div>}
      {isOpen && <div className="accordion-body">{children}</div>}
    </article>
  );
}

function ImageField({ value, onChange, label = "Image URL", hint = "", multiple = false, onMultipleUpload, onUploadingChange, accept = "image/*", previewBackground }) {
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [localPreview, setLocalPreview] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [previewHidden, setPreviewHidden] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadedPublicId, setUploadedPublicId] = useState("");
  const previewUrlRef = useRef("");

  useEffect(() => {
    setPreviewHidden(false);
    setUploadError("");
  }, [value]);

  useEffect(() => {
    const hidePreview = () => {
      setLocalPreview("");
      setUploadedPublicId("");
      setPreviewHidden(true);
    };
    window.addEventListener("admin-action-saved", hidePreview);
    return () => window.removeEventListener("admin-action-saved", hidePreview);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (!uploading) {
      setUploadProgress(0);
      return undefined;
    }
    setUploadProgress(12);
    const timer = window.setInterval(() => {
      setUploadProgress((current) => Math.min(92, current + 12));
    }, 220);
    return () => window.clearInterval(timer);
  }, [uploading]);

  useEffect(() => {
    onUploadingChange?.(uploading);
    return () => onUploadingChange?.(false);
  }, [onUploadingChange, uploading]);

  const setPreviewFromFile = (file) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const objectUrl = URL.createObjectURL(file);
    previewUrlRef.current = objectUrl;
    setLocalPreview(objectUrl);
    setPreviewHidden(false);
  };

  const uploadFiles = async (files) => {
    const selectedFiles = Array.from(files || []);
    if (!selectedFiles.length) return;
    setUploadError("");
    const validFiles = selectedFiles.filter((file) => {
      const result = isValidAdminImage(file, accept);
      if (!result.valid) setUploadError(result.message);
      return result.valid;
    });
    if (!validFiles.length) return;

    const filesToUpload = multiple ? validFiles.slice(0, 8) : [validFiles[0]];
    setPreviewFromFile(filesToUpload[0]);
    setUploadedPublicId("");
    setUploading(true);
    try {
      const formData = new FormData();
      if (filesToUpload.length > 1) {
        filesToUpload.forEach((file) => formData.append("images", file));
        const response = await apiFetch("/admin/upload/images", { method: "POST", body: formData, timeout: 45000 });
        const uploaded = response.data || [];
        const first = uploaded[0];
        if (first) {
          onChange(first.url);
          setLocalPreview(first.url);
          setUploadedPublicId(first.publicId || "");
        }
        onMultipleUpload?.(uploaded);
      } else {
        formData.append("image", filesToUpload[0]);
        const response = await apiFetch("/admin/upload/image", { method: "POST", body: formData, timeout: 45000 });
        onChange(response.data.url);
        setLocalPreview(response.data.url);
        setUploadedPublicId(response.data.publicId || "");
        onMultipleUpload?.([response.data]);
      }
      setUploadProgress(100);
      setUploadError("");
    } catch (error) {
      setUploadError(error.message || "Image upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (event) => {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    uploadFiles(event.dataTransfer.files);
  };

  const deletePreview = async () => {
    const imageUrl = value || localPreview;
    if (!imageUrl) return;
    setUploadError("");
    setDeleting(true);
    try {
      if (!multiple && uploadedPublicId && localPreview === imageUrl) {
        await apiFetch("/admin/upload/image", {
          method: "DELETE",
          body: JSON.stringify({ url: imageUrl, publicId: uploadedPublicId }),
        });
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = "";
      }
      setLocalPreview("");
      setUploadedPublicId("");
      setPreviewHidden(true);
      onChange("");
    } catch (error) {
      setUploadError(error.message || "Image delete failed");
    } finally {
      setDeleting(false);
    }
  };

  const previewSrc = previewHidden ? "" : localPreview || value;

  return (
    <div className="field">
      <label>{label}</label>
      {hint ? <small className="field-hint">{hint}</small> : null}
      <div className="image-field">
        <input value={value || ""} onChange={(event) => onChange(event.target.value)} />
      </div>
      <div
        className={`admin-upload-dropzone ${dragActive ? "drag-active" : ""} ${uploading ? "uploading" : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragActive(false);
        }}
        onDrop={handleDrop}
      >
        <UploadCloud size={24} />
        <div>
          <strong>{uploading ? "Uploading image..." : dragActive ? "Drop image here" : "Drag & drop image"}</strong>
          <small>{multiple ? "Drop up to 8 images or use the upload button" : "Drop an image or use the upload button"}</small>
        </div>
        <label className="upload-button">
          {uploading ? "Uploading..." : "Upload"}
          <input
            type="file"
            accept={accept}
            multiple={multiple}
            onChange={(event) => {
              uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </label>
      </div>
      <ChooseSpaceImage disabled={uploading || deleting} multiple={Boolean(multiple && onMultipleUpload)} onSelect={(selected) => {
        const images = Array.isArray(selected) ? selected : [selected];
        if (!images.length) return;
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = "";
        setLocalPreview(images[0].url);
        setPreviewHidden(false);
        setUploadedPublicId("");
        setUploadError("");
        onChange(images[0].url);
        onMultipleUpload?.(images);
      }} />
      {uploading && (
        <div className="upload-progress" aria-label={`Upload progress ${uploadProgress}%`}>
          <span style={{ width: `${uploadProgress}%` }} />
        </div>
      )}
      {uploadError && <span className="field-error">{uploadError}</span>}
      {previewSrc && (
        <button
          className={previewBackground ? "image-preview-card banner-stage-preview" : "image-preview-card"}
          type="button"
          style={previewBackground ? { backgroundColor: previewBackground } : undefined}
          onClick={deletePreview}
          disabled={deleting || uploading}
          aria-label="Delete uploaded image"
        >
          <img className="preview" src={previewSrc} alt="" />
          <span className="image-preview-overlay">
            <Trash2 size={18} />
            <b>{deleting ? "Deleting..." : "Delete"}</b>
          </span>
        </button>
      )}
    </div>
  );
}

function Input({ label, value, onChange, type = "text", placeholder = "", aiField }) {
  const id = useId();
  return (
    <div className="field">
      <DraftLabel field={aiField} htmlFor={id}>{label}</DraftLabel>
      <input id={id}
        type={type}
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function SuggestField({ label, value, onChange, suggestions = [], placeholder = "Type or select", aiField, stacked = false }) {
  const id = useId();
  const listId = `suggest-${label.replace(/\s+/g, "-").toLowerCase()}`;
  const options = suggestions.filter(Boolean);

  return (
    <div className="field suggest-field">
      <DraftLabel field={aiField} htmlFor={id}>{label}</DraftLabel>
      <div className={stacked ? "suggest-field-controls suggest-field-stacked" : "suggest-field-controls"}>
        <input id={id}
          list={listId}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
        <select
          value=""
          aria-label={`Select existing ${label.toLowerCase()}`}
          onChange={(event) => {
            if (event.target.value) onChange(event.target.value);
          }}
        >
          <option value="">{stacked ? "Choose an existing category" : "Existing..."}</option>
          {options.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      </div>
      <datalist id={listId}>
        {options.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
    </div>
  );
}

function IconPickerInput({ label, value, onChange }) {
  const Icon = getIcon(value, ShieldCheck);
  const listId = `admin-icons-${label.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <div className="field icon-picker-field">
      <label>{label}</label>
      <div className="icon-picker-control">
        <span className="icon-picker-preview">
          <Icon size={18} />
        </span>
        <input
          list={listId}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Search or select icon"
        />
        <datalist id={listId}>
          {adminIconOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </datalist>
      </div>
    </div>
  );
}

function QuantityControl({ label = "Quantity", value, onChange }) {
  const quantity = clampAdminQuantity(value);
  const updateQuantity = (nextValue) => onChange(clampAdminQuantity(nextValue));

  return (
    <div className="field">
      <label>{label}</label>
      <div className="admin-qty-control">
        <button
          type="button"
          onClick={() => updateQuantity(quantity - 1)}
          disabled={quantity <= MIN_STOCK_QUANTITY}
          aria-label={`Decrease ${label.toLowerCase()}`}
        >
          <Minus size={15} />
        </button>
        <input
          type="number"
          min={MIN_STOCK_QUANTITY}
          max={MAX_STOCK_QUANTITY}
          value={quantity}
          onChange={(event) => updateQuantity(event.target.value)}
          onBlur={(event) => updateQuantity(event.target.value)}
        />
        <button type="button" onClick={() => updateQuantity(quantity + 1)} aria-label={`Increase ${label.toLowerCase()}`}>
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}

function Select({ label, value, onChange, options, dropUp = false }) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <div className="field">
      <label>{label}</label>
      <div className={`glass-select ${open ? "open" : ""} ${dropUp ? "drop-up" : ""}`}>
        <button
          type="button"
          className="glass-select-trigger"
          onClick={() => setOpen((current) => !current)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          aria-haspopup="listbox"
          aria-expanded={open}
        >
          <span>{selected?.label || "Select"}</span>
          <b aria-hidden="true">v</b>
        </button>
        <div className="glass-select-menu" role="listbox">
          <button
            type="button"
            className={!value ? "selected" : ""}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            Select
          </button>
          {options.map((option) => (
            <button
              type="button"
              key={option.value}
              className={option.value === value ? "selected" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
              role="option"
              aria-selected={option.value === value}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Textarea({ label, value, onChange, rows = 4, aiField }) {
  const id = useId();
  return (
    <div className="field">
      <DraftLabel field={aiField} htmlFor={id}>{label}</DraftLabel>
      <textarea id={id} rows={rows} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function Toggle({ className = "", ...props }) {
  return <AdminToggle className={`toggle-line ${className}`.trim()} {...props} />;
}

export default App;
