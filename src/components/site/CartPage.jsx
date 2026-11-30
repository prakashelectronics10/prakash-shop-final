import { ArrowLeft, ArrowRight, Minus, PackageCheck, PackageSearch, Plus, ShoppingBag, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { cartStockMessage, getCartStockLimit, useCart } from "../../context/CartContext";
import { Footer } from "./Footer";
import { Navbar } from "./Navbar";
import { OptimizedImage } from "./OptimizedImage";
import { CANONICAL_WIRING_PARTS_PATH } from "../../utils/routes";
import { setAppliedCouponCode } from "../../utils/coupons";
import { useOrderQuote } from "../../hooks/useOrderQuote";
import { formatINR } from "../../utils/productPricing";
import { getProductSharePath } from "../../utils/productShare";
import cartEmptyImage from "../../assets/cartimage.webp";
import cartEmptyImage480 from "../../assets/cartimage-480.webp";
import cartEmptyImage800 from "../../assets/cartimage-800.webp";

function QuoteValue({ value, loading, label }) {
  if (value !== undefined && value !== null) return formatINR(value);
  if (!loading) return "Unavailable";
  return <span className="order-quote-value-skeleton" role="status" aria-label={`Calculating ${label}`} />;
}

export function CartPage() {
  const { items, totals, increment, decrement, removeItem } = useCart();
  const { quote, loading: chargesLoading, error: quoteError, refresh, payload } = useOrderQuote(items);
  const additionalCharges = quote?.additionalCharges || [];
  const quotedItems = quote?.items || [];
  const estimatedTotal = quote?.total;

  const showCartNotice = (result) => {
    if (!result?.message) return;
    toast.error(result.message, { id: "cart-quantity-limit" });
  };

  const openCheckout = () => {
    if (items.length) window.location.href = "/checkout";
  };

  return (
    <div className="App project-parts-page cart-page">
      <Navbar />
      <main>
        <section className="cart-hero">
          <div className="cart-hero-inner">
            <div className="cart-hero-topline">
              <a className="detail-back-link" href="/products">
                <ArrowLeft size={18} /> Continue shopping
              </a>
              <p className="parts-kicker"><ShoppingBag size={16} /> Guest session cart</p>
            </div>
            <div className="cart-hero-title-block">
              <h1>Cart</h1>
              <p>Your cart stays available during this browser session and clears automatically when the session ends.</p>
            </div>
          </div>
        </section>

        {!items.length ? (
          <section className="cart-empty-panel">
            <div className="cart-empty-visual" aria-hidden="true">
              <span className="cart-empty-glow" />
              <OptimizedImage
                className="cart-empty-image"
                src={cartEmptyImage480}
                srcSet={`${cartEmptyImage480} 480w, ${cartEmptyImage800} 800w, ${cartEmptyImage} 1280w`}
                alt=""
                width={640}
                height={492}
                sizes="(max-width: 720px) min(88vw, 400px), 400px"
                decoding="async"
                fetchPriority="high"
              />
            </div>
            <h2>Your cart is empty</h2>
            <p>Browse shop products or wiring accessories and add items instantly without login.</p>
            <div className="cart-empty-actions">
              <a href="/products">Shop products</a>
              <a href={CANONICAL_WIRING_PARTS_PATH}>Browse accessories</a>
              <a className="cart-track-order-link" href="/orders">
                <PackageCheck size={18} /> Track Your Order
              </a>
            </div>
          </section>
        ) : (
          <section className="cart-layout">
            <div className="cart-items-stack">
              {items.map((item, index) => {
                const quoteItem = quotedItems[index];
                const itemQuoteReady = Boolean(quoteItem);
                const hasDiscount = Number(quoteItem?.discountAmount || 0) > 0;
                const detailHref = getProductSharePath({
                  slug: item.productSlug,
                  _id: item.productId,
                  sourceId: item.sourceId,
                  variantCombinationId: item.variantCombinationId,
                });
                const hasDetailLink = Boolean(item.productSlug || item.productId || item.sourceId);
                const imageContent = item.productImageUrl ? (
                  <OptimizedImage
                    src={item.productImageUrl}
                    alt={item.productName}
                    width={150}
                    height={150}
                    maxWidth={480}
                    sizes="(max-width: 760px) 96px, (max-width: 980px) 118px, 150px"
                    autoSizes
                    loading={index < 2 ? "eager" : "lazy"}
                  />
                ) : (
                  <PackageSearch size={40} />
                );
                return (
                <article className={`cart-item-card ${hasDiscount ? "has-coupon-discount" : ""}`} key={item.cartId}>
                  {hasDetailLink ? (
                    <a
                      className="cart-item-image product-order-thumbnail"
                      href={detailHref}
                      aria-label={`View details for ${item.productName}`}
                    >
                      {imageContent}
                    </a>
                  ) : (
                    <div className="cart-item-image product-order-thumbnail">{imageContent}</div>
                  )}
                  <div className="cart-item-content">
                    <span>{item.productCategory}</span>
                    <h2>{item.productName}</h2>
                    {item.variantSummary ? <small className="cart-variant-summary">{item.variantSummary}</small> : null}
                    {item.originalCategory && <small>Original category: {item.originalCategory}</small>}
                    <p>{item.productDescription || "Available at Prakash Electronics."}</p>
                    <div className="cart-item-price">
                      {itemQuoteReady ? <>
                        {hasDiscount && <del>{formatINR(quoteItem.unitPrice)}</del>}
                        <strong>{formatINR(quoteItem.discountedUnitPrice)}</strong>
                      </> : <strong><QuoteValue loading={chargesLoading} label={`the price for ${item.productName}`} /></strong>}
                      {hasDiscount && <small>{quoteItem.couponCode} applied</small>}
                    </div>
                    {payload.items[index]?.couponCode && <button className="cart-coupon-remove" type="button" onClick={() => setAppliedCouponCode("", item)}>Remove coupon {payload.items[index].couponCode}</button>}
                    <small className="cart-stock-text">{cartStockMessage(item)}</small>
                  </div>
                  <div className="cart-item-actions">
                    <div className="qty-control" aria-label={`Quantity for ${item.productName}`}>
                      <button
                        type="button"
                        onClick={() => showCartNotice(decrement(item.cartId))}
                        aria-label="Decrease quantity"
                        disabled={Number(item.quantity || 1) <= 1}
                      >
                        <Minus size={16} />
                      </button>
                      <span>{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => showCartNotice(increment(item.cartId))}
                        aria-label="Increase quantity"
                        disabled={Number(item.quantity || 1) >= getCartStockLimit(item)}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                    <div className="cart-line-price">
                      {itemQuoteReady && hasDiscount && <del>{formatINR(quoteItem.lineTotal)}</del>}
                      <strong className="cart-line-total"><QuoteValue value={quoteItem?.discountedLineTotal} loading={chargesLoading} label={`the line total for ${item.productName}`} /></strong>
                    </div>
                    <button className="cart-remove-button" type="button" onClick={() => removeItem(item.cartId)}>
                      <Trash2 size={16} /> Remove
                    </button>
                  </div>
                </article>
                );
              })}
            </div>

            <aside className="cart-summary">
              <p className="parts-kicker">Order Summary</p>
              <div>
                <span>Items</span>
                <strong>{totals.quantity}</strong>
              </div>
              <div>
                <span>Subtotal</span>
                <strong>
                  <QuoteValue value={quote?.discountedSubtotal} loading={chargesLoading} label="the subtotal" />
                </strong>
              </div>
              {quote?.discountTotal > 0 && <small className="cart-discount-included">Coupon savings included in product prices.</small>}
              {chargesLoading ? (
                <>
                  <div className="cart-summary-charge-loading" aria-hidden="true">
                    <span className="order-quote-label-skeleton" />
                    <strong><span className="order-quote-value-skeleton" /></strong>
                  </div>
                  <div className="cart-summary-charge-loading">
                    <span className="order-quote-label-skeleton order-quote-label-skeleton--wide" />
                    <strong>
                      <span className="order-quote-value-skeleton" role="status" aria-label="Calculating additional charges" />
                    </strong>
                  </div>
                </>
              ) : additionalCharges.map((charge) => (
                <div key={charge._id || charge.slug || charge.name}>
                  <span>{charge.name}</span>
                  <strong className={Number(charge.amount || 0) === 0 ? "cart-summary-free" : ""}>{Number(charge.amount || 0) === 0 ? "Free" : formatINR(charge.amount)}</strong>
                </div>
              ))}
              <div className="cart-summary-total">
                <span>Estimated total</span>
                <strong>
                  <QuoteValue value={estimatedTotal} loading={chargesLoading} label="the estimated total" />
                </strong>
              </div>
              {quoteError && <p className="cart-quote-error" role="alert">{quoteError} <button type="button" onClick={refresh}>Retry</button></p>}
              <button type="button" onClick={openCheckout}>
                Checkout <ArrowRight size={18} />
              </button>
              <a className="cart-summary-track" href="/orders">
                <PackageCheck size={17} /> Track Your Order <ArrowRight size={16} />
              </a>
            </aside>
          </section>
        )}
      </main>
      {items.length > 0 && (
        <button className="cart-book-all-float" type="button" onClick={openCheckout}>
          <ShoppingBag size={18} />
          <span>Checkout</span>
          <ArrowRight size={18} />
        </button>
      )}
      <Footer />
    </div>
  );
}
