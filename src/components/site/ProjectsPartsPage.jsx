import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Filter, PackageSearch, ShoppingBag, ShoppingCart, Tag, X, Zap } from "lucide-react";
import { apiRequest } from "../../api/client";
import { requestCatalogResults } from "../../api/catalogSearch";
import { SCIENCE_PROJECTS_CATEGORY, cartStockMessage, getCartStockLimit, useCart, useCartActions, useCartQuantity } from "../../context/CartContext";
import { useSwipeNavigation } from "../../hooks/useSwipeNavigation";
import { Navbar } from "./Navbar";
import { Footer } from "./Footer";
import { OptimizedImage } from "./OptimizedImage";
import { ProductShareButton } from "./ProductShareButton";
import { ProductPriceDisplay } from "./ProductPriceDisplay";
import { ProductRatingBadge } from "./ProductRatingBadge";
import { CatalogInfiniteLoader } from "./CatalogInfiniteLoader";
import { CatalogSearchField, CatalogSearchStatus } from "./CatalogSearchField";
import { ProgressSliderDots } from "./ProgressSliderDots";
import { RelatedProductsSection } from "./RelatedProductsSection";
import { ProductReviewsSection } from "./ProductReviewsSection";
import { CatalogGridSkeleton, EmptyProductsState, ProductDetailSkeleton } from "./StateLottie";
import { applyProductPageMeta, getProductSharePath } from "../../utils/productShare";
import { trackProductPageView } from "../../utils/productViews";
import {
  formatTagQuery,
  getTagSearchHref,
  normalizeTag,
  readSearchQueryFromLocation,
} from "../../utils/productSearch";
import { CANONICAL_WIRING_PARTS_PATH } from "../../utils/routes";
import {
  CATALOG_CACHE_TTL_MS,
  WIRING_CATALOG_CACHE_KEY,
  readCatalogCache,
  writeCatalogCache,
} from "../../utils/catalogCache";
import { notifyCartResult } from "../../utils/cartToast";

const fallbackSlides = [
  {
    imageUrl: "https://images.unsplash.com/photo-1621905252507-b35492cc74b4?auto=format&fit=crop&w=1400&q=80",
    title: "Wiring accessories for every home",
    description: "Switches, sockets, wires, MCBs, and trusted electrical brands.",
  },
  {
    imageUrl: "https://images.unsplash.com/photo-1558618666-fcd25c85cd64?auto=format&fit=crop&w=1400&q=80",
    title: "Premium electrical fittings",
    description: "Browse wiring products by category and brand with clear stock details.",
  },
];
const CATALOG_BATCH_SIZE = 24;

function mergePartItems(current, incoming) {
  const byId = new Map();
  [...current, ...incoming].forEach((item) => {
    byId.set(item._id || item.slug, item);
  });
  return [...byId.values()];
}

function useDebouncedValue(value, delay = 220) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [delay, value]);
  return debounced;
}

const WiringPartCard = memo(function WiringPartCard({ part, onAddToCart, eager = false }) {
  const cartQuantity = useCartQuantity(part, { sourceType: "project-part" });
  const detailUrl = getProductSharePath(part);
  const stockLimit = getCartStockLimit(part);
  const atStockLimit = stockLimit > 0 && cartQuantity >= stockLimit;

  return (
    <article className="part-card">
      <ProductShareButton product={part} compact />
      <a className="part-card-main" href={detailUrl}>
        <div className="part-image project-part-image">
          {part.imageUrl ? (
            <OptimizedImage
              src={part.imageUrl}
              alt={part.name}
              className="project-part-card-image"
              loading={eager ? "eager" : "lazy"}
              decoding="async"
              fetchPriority={eager ? "auto" : "low"}
              width={480}
              height={360}
              maxWidth={720}
              sizes="(min-width: 1024px) min(280px, 25vw), (min-width: 760px) min(280px, 50vw), 46vw"
              autoSizes
            />
          ) : <PackageSearch size={48} />}
          <ProductRatingBadge summary={part.ratingSummary} />
          <span className={`part-status ${String(part.availability || "").toLowerCase().replace(/\s+/g, "-")}`}>
            {part.availability || "Available"}
          </span>
        </div>
        <div className="part-card-body">
          <span className="part-category">{part.category || "Wiring Products"}</span>
          {part.subCategory ? <span className="part-subcategory">{part.subCategory}</span> : null}
          <h3>{part.name}</h3>
          <div className="part-tags" />
          <p>{part.shortDescription || part.description || "Wiring accessory available in shop."}</p>
          <small className="stock-limit-text">{cartStockMessage(part)}</small>
        </div>
      </a>
      <div className="part-card-foot cart-card-foot">
        <ProductPriceDisplay product={part} size="card" />
        <div className="product-card-actions">
          {part.hasVariants ? (
            <a className="cart-icon-button" href={detailUrl} aria-label={`Choose options for ${part.name}`}>
              <ShoppingCart size={17} /> <span>Choose options</span>
            </a>
          ) : <button
            className={`cart-icon-button ${cartQuantity ? "added" : ""}`}
            type="button"
            onClick={() => onAddToCart(part)}
            aria-label={`Add ${part.name} to cart`}
            title={stockLimit < 1 ? "Out of stock" : atStockLimit ? cartStockMessage(part) : "Add to Cart"}
            disabled={stockLimit < 1 || atStockLimit}
          >
            {cartQuantity ? <Check size={17} /> : <ShoppingCart size={17} />}
            <span>
              {stockLimit < 1
                ? "Out of Stock"
                : atStockLimit
                  ? "Stock Limit"
                  : cartQuantity
                    ? `Added (${cartQuantity})`
                    : "Add to Cart"}
            </span>
          </button>}
        </div>
      </div>
    </article>
  );
});

export function ProjectsPartsPage() {
  const { addItem } = useCartActions();
  const cachedCatalog = useMemo(
    () => readCatalogCache(WIRING_CATALOG_CACHE_KEY, { ttlMs: CATALOG_CACHE_TTL_MS, allowStale: true }),
    [],
  );
  const [parts, setParts] = useState(() => cachedCatalog?.data?.parts || []);
  const [sliders, setSliders] = useState(() => cachedCatalog?.data?.sliders || []);
  const [taxonomy, setTaxonomy] = useState(() => cachedCatalog?.data?.taxonomy || { categories: [], subCategoriesByCategory: {} });
  const [page, setPage] = useState(() => cachedCatalog?.data?.page || 1);
  const [catalogTotal, setCatalogTotal] = useState(() => cachedCatalog?.data?.total || cachedCatalog?.data?.parts?.length || 0);
  const [catalogPages, setCatalogPages] = useState(() => cachedCatalog?.data?.pages || 1);
  const [searchMode, setSearchMode] = useState("");
  const [activeSlide, setActiveSlide] = useState(0);
  const [loadingPhase, setLoadingPhase] = useState(() => cachedCatalog?.data?.parts?.length ? "" : "searching");
  const [error, setError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState(() => readSearchQueryFromLocation());
  const [category, setCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [sliderInView, setSliderInView] = useState(true);
  const sliderSectionRef = useRef(null);
  const searchTerm = searchQuery.trim();
  const debouncedSearch = useDebouncedValue(searchTerm, 400);
  const searchPending = searchTerm !== debouncedSearch;
  const loading = Boolean(loadingPhase);

  useEffect(() => {
    const fromUrl = readSearchQueryFromLocation();
    if (fromUrl) setSearchQuery(fromUrl);
  }, []);

  useEffect(() => {
    if (searchPending) return undefined;
    let mounted = true;
    async function load() {
      try {
        setLoadingPhase("searching");
        setLoadMoreError("");
        if (page === 1) setError("");
        const query = new URLSearchParams({
          page: String(page),
          limit: String(CATALOG_BATCH_SIZE),
        });
        if (debouncedSearch) query.set("search", debouncedSearch);
        if (category) query.set("category", category);
        if (subCategory) query.set("subCategory", subCategory);
        const [partsResponse, slidersResponse, taxonomyResponse] = await Promise.all([
          requestCatalogResults("/project-parts/public/parts", query, {
            cacheTtl: CATALOG_CACHE_TTL_MS,
            startAnalysis: () => {
              if (!mounted) return false;
              if (page === 1) setLoadingPhase("analyzing");
              return true;
            },
          }),
          page === 1
            ? apiRequest("/project-parts/public/sliders", { cacheTtl: CATALOG_CACHE_TTL_MS })
            : Promise.resolve(null),
          page === 1
            ? apiRequest("/project-parts/public/taxonomy", { cacheTtl: CATALOG_CACHE_TTL_MS })
            : Promise.resolve(null),
        ]);
        if (!mounted) return;
        const nextParts = partsResponse.data?.items || [];
        setParts((current) => (page === 1 ? nextParts : mergePartItems(current, nextParts)));
        setCatalogTotal(partsResponse.data?.total || 0);
        setCatalogPages(partsResponse.data?.pages || 1);
        setSearchMode(partsResponse.data?.searchMode || "");
        if (slidersResponse) setSliders(slidersResponse.data || []);
        if (taxonomyResponse) {
          setTaxonomy({
            categories: taxonomyResponse.data?.categories || [],
            subCategoriesByCategory: taxonomyResponse.data?.subCategoriesByCategory || {},
          });
        }
        setError("");
      } catch (err) {
        if (!mounted) return;
        if (page === 1) setError(err.message || "Unable to load wiring accessories.");
        else setLoadMoreError(err.message || "Unable to load more products.");
      } finally {
        if (mounted) setLoadingPhase("");
      }
    }
    load();
    return () => {
      mounted = false;
    };
  }, [cachedCatalog, category, debouncedSearch, page, retryKey, searchPending, subCategory]);

  useEffect(() => {
    if (debouncedSearch || category || subCategory || !parts.length) return;
    writeCatalogCache(WIRING_CATALOG_CACHE_KEY, {
      parts,
      sliders,
      taxonomy,
      page,
      total: catalogTotal,
      pages: catalogPages,
    });
  }, [catalogPages, catalogTotal, category, debouncedSearch, page, parts, sliders, subCategory, taxonomy]);

  useEffect(() => {
    const node = sliderSectionRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        setSliderInView(entries.some((entry) => entry.isIntersecting));
      },
      { rootMargin: "80px 0px", threshold: 0.15 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const slides = useMemo(() => (sliders.length ? sliders : fallbackSlides), [sliders]);

  const goWiringSlide = useCallback((dir) => {
    setActiveSlide((current) => {
      const total = slides.length || 1;
      return (current + dir + total) % total;
    });
  }, [slides.length]);

  const wiringSwipe = useSwipeNavigation({
    enabled: slides.length > 1,
    onSwipeLeft: () => goWiringSlide(1),
    onSwipeRight: () => goWiringSlide(-1),
  });

  const categories = useMemo(() => {
    if (taxonomy.categories.length) return taxonomy.categories;
    return [...new Set(parts.map((part) => String(part.category || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }, [parts, taxonomy.categories]);

  const brandOptions = useMemo(() => {
    if (!category) return [];
    const fromTaxonomy = taxonomy.subCategoriesByCategory?.[category];
    if (Array.isArray(fromTaxonomy) && fromTaxonomy.length) return fromTaxonomy;
    return [...new Set(
      parts
        .filter((part) => part.category === category)
        .map((part) => String(part.subCategory || "").trim())
        .filter(Boolean),
    )].sort((a, b) => a.localeCompare(b));
  }, [category, parts, taxonomy.subCategoriesByCategory]);

  useEffect(() => {
    if (subCategory && category && !brandOptions.includes(subCategory)) {
      setSubCategory("");
    }
  }, [brandOptions, category, subCategory]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (category) count += 1;
    if (subCategory) count += 1;
    return count;
  }, [category, subCategory]);

  const closeFilters = useCallback(() => setFilterOpen(false), []);

  const restartCatalog = useCallback(() => {
    setPage(1);
    setError("");
    setLoadMoreError("");
  }, []);

  const resetSheetFilters = useCallback(() => {
    setCategory("");
    setSubCategory("");
    restartCatalog();
  }, [restartCatalog]);

  const selectCategory = useCallback((nextCategory) => {
    setCategory(nextCategory);
    setSubCategory("");
    restartCatalog();
  }, [restartCatalog]);

  const loadMoreParts = useCallback(() => {
    if (loading || searchPending || page >= catalogPages) return;
    setPage((current) => current + 1);
  }, [catalogPages, loading, page, searchPending]);

  useEffect(() => {
    if (!filterOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape") closeFilters();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [closeFilters, filterOpen]);

  const addProjectPartToCart = useCallback((part) => {
    const result = addItem(part, {
      sourceType: "project-part",
      productCategory: SCIENCE_PROJECTS_CATEGORY,
      originalCategory: part.category || "Wiring Products",
    });
    notifyCartResult(result, part.name);
  }, [addItem]);

  const filterSheet = filterOpen
    ? createPortal(
      <div className="shop-filter-sheet-root" role="presentation">
        <button
          type="button"
          className="shop-filter-sheet-backdrop"
          aria-label="Close filters"
          onClick={closeFilters}
        />
        <div
          className="shop-filter-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wiring-filter-sheet-title"
        >
          <div className="shop-filter-sheet-handle" aria-hidden="true" />
          <div className="shop-filter-sheet-header">
            <div>
              <p className="shop-filter-sheet-kicker">Refine results</p>
              <h3 id="wiring-filter-sheet-title">Filters</h3>
            </div>
            <button
              type="button"
              className="shop-filter-sheet-close"
              onClick={closeFilters}
              aria-label="Close filter sheet"
            >
              <X size={18} />
            </button>
          </div>

          <div className="shop-filter-sheet-body">
            <section className="shop-filter-section">
              <div className="shop-filter-section-head">
                <h4>Categories</h4>
                {category ? (
                  <button type="button" className="shop-filter-clear-link" onClick={() => selectCategory("")}>
                    Clear
                  </button>
                ) : null}
              </div>
              <div className="shop-filter-category-list" role="listbox" aria-label="Filter by category">
                <button
                  type="button"
                  role="option"
                  aria-selected={!category}
                  className={`shop-filter-category-chip ${!category ? "selected" : ""}`}
                  onClick={() => selectCategory("")}
                >
                  All Categories
                </button>
                {categories.map((item) => (
                  <button
                    type="button"
                    key={item}
                    role="option"
                    aria-selected={category === item}
                    className={`shop-filter-category-chip ${category === item ? "selected" : ""}`}
                    onClick={() => selectCategory(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </section>

            <section className="shop-filter-section">
              <div className="shop-filter-section-head">
                <h4>Sub-categories (Brands)</h4>
                {subCategory ? (
                  <button type="button" className="shop-filter-clear-link" onClick={() => { setSubCategory(""); restartCatalog(); }}>
                    Clear
                  </button>
                ) : null}
              </div>
              {!category ? (
                <p className="wiring-filter-hint">Select a category first to choose a brand.</p>
              ) : brandOptions.length === 0 ? (
                <p className="wiring-filter-hint">No brands listed for this category yet. All products in this category will show.</p>
              ) : (
                <div className="shop-filter-category-list" role="listbox" aria-label="Filter by brand">
                  <button
                    type="button"
                    role="option"
                    aria-selected={!subCategory}
                    className={`shop-filter-category-chip ${!subCategory ? "selected" : ""}`}
                    onClick={() => { setSubCategory(""); restartCatalog(); }}
                  >
                    All Brands
                  </button>
                  {brandOptions.map((item) => (
                    <button
                      type="button"
                      key={item}
                      role="option"
                      aria-selected={subCategory === item}
                      className={`shop-filter-category-chip ${subCategory === item ? "selected" : ""}`}
                      onClick={() => { setSubCategory(item); restartCatalog(); }}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="shop-filter-sheet-footer">
            <button className="shop-filter-sheet-reset" type="button" onClick={resetSheetFilters}>
              Reset
            </button>
            <button className="shop-filter-sheet-apply" type="button" onClick={closeFilters}>
              Show {catalogTotal} {catalogTotal === 1 ? "product" : "products"}
            </button>
          </div>
        </div>
      </div>,
      document.body,
    )
    : null;

  return (
    <div className="App project-parts-page wiring-accessories-page">
      <Navbar />
      <main>
        <section className="parts-page-intro">
          <div className="parts-page-intro-inner">
            <a className="detail-back-link catalog-page-back" href="/">
              <ArrowLeft size={18} aria-hidden="true" />
              <span>Back to home</span>
            </a>
            <div className="catalog-page-heading">
              <p className="parts-kicker"><Zap size={16} /> Wiring accessories</p>
              <h1>Wiring Accessories</h1>
              <p>Browse switches, sockets, wires, MCBs, and electrical fittings by category and brand from Prakash Electronics.</p>
            </div>
          </div>
        </section>

        <section
          className="parts-slider-section"
          aria-label="Wiring accessories slider"
          ref={sliderSectionRef}
        >
          <div
            className="parts-slider"
            onPointerDown={wiringSwipe.onPointerDown}
            onPointerUp={wiringSwipe.onPointerUp}
            onPointerCancel={wiringSwipe.onPointerCancel}
            style={wiringSwipe.style}
          >
            {slides.map((slide, index) => {
              const isNear = Math.abs(index - activeSlide) <= 1
                || (activeSlide === 0 && index === slides.length - 1)
                || (activeSlide === slides.length - 1 && index === 0);
              return (
                <article
                  className={`parts-slide ${index === activeSlide ? "active" : ""}`}
                  key={`${slide.title}-${index}`}
                >
                  {isNear ? (
                    <OptimizedImage
                      src={slide.imageUrl}
                      alt={slide.title || "Wiring accessories"}
                      loading="eager"
                      fetchPriority={index === activeSlide ? "high" : "low"}
                      width={720}
                      height={440}
                      maxWidth={1600}
                      sizes="min(1180px, calc(100vw - 2rem))"
                    />
                  ) : null}
                </article>
              );
            })}
          </div>
          <ProgressSliderDots
            count={slides.length}
            activeIndex={activeSlide}
            onChange={setActiveSlide}
            intervalMs={4500}
            autoPlay={sliderInView}
            className="parts-progress-dots"
            ariaLabel="Wiring accessories slides"
          />
        </section>

        <section className="parts-products">
          <div className="parts-section-head">
            <p className="parts-kicker"><PackageSearch size={16} /> Product catalog</p>
            
          </div>

          <div className="shop-filter-panel wiring-filter-panel">
            <CatalogSearchField
              id="wiring-search-input"
              label="Search wiring accessories"
              placeholder="Search products or #tags (e.g. #switch)..."
              value={searchQuery}
              onChange={(value) => { setSearchQuery(value); restartCatalog(); }}
            />

            <button
              className={`shop-filter-trigger ${activeFilterCount ? "active" : ""}`}
              type="button"
              onClick={() => setFilterOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={filterOpen}
              aria-label="Open filters"
            >
              <Filter size={18} />
              <span>Filter</span>
              {activeFilterCount > 0 ? <em>{activeFilterCount}</em> : null}
            </button>
          </div>

          {!error && (
            <CatalogSearchStatus phase={searchPending ? "searching" : loadingPhase} total={catalogTotal} mode={searchMode} />
          )}
          {error && <div className="parts-state">{error}</div>}
          {loading && parts.length === 0 && <CatalogGridSkeleton count={8} />}
          {!loading && !searchPending && !error && parts.length === 0 && (
            <EmptyProductsState message={searchQuery || category || subCategory ? "No matching wiring products found." : "No wiring accessories are published yet."} />
          )}
          {!error && parts.length > 0 && (
            <>
              <div className="catalog-product-batches">
                {Array.from({ length: Math.ceil(parts.length / CATALOG_BATCH_SIZE) }, (_, batchIndex) => (
                  <div className="parts-grid catalog-product-batch" key={`wiring-batch-${batchIndex}`}>
                    {parts.slice(batchIndex * CATALOG_BATCH_SIZE, (batchIndex + 1) * CATALOG_BATCH_SIZE).map((part, index) => (
                      <WiringPartCard
                        key={part._id || part.slug}
                        part={part}
                        onAddToCart={addProjectPartToCart}
                        eager={batchIndex === 0 && index < 4}
                      />
                    ))}
                  </div>
                ))}
              </div>
              <CatalogInfiniteLoader
                hasMore={page < catalogPages}
                loadedCount={parts.length}
                total={catalogTotal}
                loading={loading}
                error={loadMoreError}
                onLoadMore={loadMoreParts}
                onRetry={() => setRetryKey((current) => current + 1)}
              />
            </>
          )}
        </section>
      </main>
      {filterSheet}
      <Footer />
    </div>
  );
}

export function ProjectPartDetailPage() {
  const { addItem, getQuantity } = useCart();
  const params = new URLSearchParams(window.location.search);
  const pathParts = window.location.pathname.split("/").filter(Boolean);
  const pathId = pathParts[0] === "product-detail" ? pathParts[1] : "";
  const slug = pathId || params.get("slug") || "";
  const [part, setPart] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    async function loadPart() {
      if (!slug) {
        setError("Product detail link is missing.");
        setLoading(false);
        return;
      }

      try {
        const response = await apiRequest(`/project-parts/public/parts/${encodeURIComponent(slug)}`);
        if (mounted && response.data?.hasVariants) {
          const detail = new URL(getProductSharePath(response.data), window.location.origin);
          const current = new URL(window.location.href);
          detail.search = current.search;
          detail.searchParams.delete("page");
          detail.searchParams.delete("slug");
          window.location.replace(detail);
          return;
        }
        if (mounted) setPart(response.data || null);
      } catch (_err) {
        if (mounted) window.location.replace(CANONICAL_WIRING_PARTS_PATH);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadPart();
    return () => {
      mounted = false;
    };
  }, [slug]);

  useEffect(() => {
    if (part) {
      applyProductPageMeta(part);
      trackProductPageView(part);
    }
  }, [part]);

  const bookNow = () => {
    if (!part) return;
    if (getCartStockLimit(part) < 1) {
      setError("This product is out of stock.");
      return;
    }
    sessionStorage.setItem("selectedProjectPartBooking", JSON.stringify({
      productId: part._id || "",
      sourceId: part._id || "",
      sourceType: "project-part",
      productSlug: part.slug || "",
      productName: part.name || "",
      productCategory: SCIENCE_PROJECTS_CATEGORY,
      originalCategory: part.category || "Wiring Products",
      productImageUrl: part.imageUrl || "",
      productDescription: part.description || part.shortDescription || "",
      bookingSource: "product-detail",
      quantity: 1,
      stockQuantity: getCartStockLimit(part),
      price: part.price ?? null,
    }));
    window.location.href = "/booking?source=product-detail";
  };

  const addCurrentToCart = () => {
    if (!part) return;
    const result = addItem(part, {
      sourceType: "project-part",
      productCategory: SCIENCE_PROJECTS_CATEGORY,
      originalCategory: part.category || "Wiring Products",
    });
    notifyCartResult(result, part.name);
  };

  const detailCartQuantity = part ? getQuantity(part, { sourceType: "project-part" }) : 0;
  const detailStockLimit = part ? getCartStockLimit(part) : 0;

  return (
    <div className="App project-parts-page wiring-accessories-page">
      <Navbar />
      <main className="part-detail-wrap product-detail-page-layout">
        <div className="detail-header-row">
          <a className="detail-back-link catalog-page-back" href={CANONICAL_WIRING_PARTS_PATH}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span>Back to wiring accessories</span>
          </a>
        </div>

        {loading && <ProductDetailSkeleton />}
        {error && !loading && <div className="parts-state">{error}</div>}

        {part && !loading && (
          <section className="part-detail-panel">
            <div className="part-detail-media">
              <ProductShareButton product={part} compact />
              {part.imageUrl ? (
                <OptimizedImage
                  src={part.imageUrl}
                  alt={part.name}
                  className="part-detail-image"
                  width={720}
                  height={540}
                  fetchPriority="high"
                  sizes="(min-width: 1024px) 42vw, 100vw"
                />
              ) : <PackageSearch size={70} />}
              <span className={`part-status ${String(part.availability || "").toLowerCase().replace(/\s+/g, "-")}`}>
                {part.availability || "Available"}
              </span>
            </div>

            <div className="part-detail-content">
              <p className="parts-kicker"><Zap size={16} /> Wiring accessory</p>
              <h1>{part.name}</h1>
              <div className="detail-meta-row">
                <span className="detail-meta-chip">
                  <Tag size={14} aria-hidden="true" />
                  {part.category || "Wiring Products"}
                </span>
                {part.subCategory ? <span className="detail-meta-chip">{part.subCategory}</span> : null}
                {part.stock !== undefined ? (
                  <span className="detail-meta-chip detail-meta-chip--stock">{cartStockMessage(part)}</span>
                ) : null}
              </div>
              {part.shortDescription && <p className="detail-lead">{part.shortDescription}</p>}
              <p>{part.description || "This wiring accessory is available at Prakash Electronics."}</p>

              {Array.isArray(part.tags) && part.tags.length > 0 && (
                <div className="detail-tags">
                  {part.tags.map((tag) => {
                    const label = formatTagQuery(tag) || `#${normalizeTag(tag)}`;
                    return (
                      <a
                        key={tag}
                        href={getTagSearchHref(tag, { catalog: "wiring-parts" })}
                        className="detail-tag-link"
                        aria-label={`Search wiring products with tag ${label}`}
                      >
                        {label}
                      </a>
                    );
                  })}
                </div>
              )}

              <div className="detail-action-bar">
                <ProductPriceDisplay product={part} size="detail" showDiscountBadge />
                <div className="detail-button-group">
                  <button
                    className="book-now-button cart-secondary-button"
                    type="button"
                    onClick={addCurrentToCart}
                    disabled={detailStockLimit < 1 || (detailStockLimit > 0 && detailCartQuantity >= detailStockLimit)}
                  >
                    {detailCartQuantity ? <Check size={18} /> : <ShoppingCart size={18} />}
                    {detailCartQuantity ? `In Cart (${detailCartQuantity})` : "Add to Cart"}
                  </button>
                  <button className="book-now-button" type="button" onClick={bookNow} disabled={detailStockLimit < 1}>
                    <ShoppingBag size={18} /> Book Now
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {part && !loading && (
          <div className="product-detail-sections">
            <ProductReviewsSection key={part._id || part.sourceId} product={part} sourceType="project-part" />
            <RelatedProductsSection product={part} sourceType="project-part" limit={8} />
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
