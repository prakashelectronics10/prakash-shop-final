import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTagQuery, getProductTags, getTagSearchHref } from "../../utils/productSearch";

export function ProductTagStrip({ tags, catalog = "products" }) {
  const scrollRef = useRef(null);
  const [hasMore, setHasMore] = useState(false);
  const labels = useMemo(() => (
    [...new Set(getProductTags({ tags }).map(formatTagQuery).filter(Boolean))]
  ), [tags]);

  const updateOverflow = useCallback(() => {
    const scroll = scrollRef.current;
    if (scroll) setHasMore(scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 1);
  }, []);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return undefined;

    const onWheel = (event) => {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientWidth : 1;
      if (!event.cancelable || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;

      const max = scroll.scrollWidth - scroll.clientWidth;
      const next = Math.max(0, Math.min(max, scroll.scrollLeft + event.deltaY * unit));
      if (next === scroll.scrollLeft) return;

      event.preventDefault();
      scroll.scrollLeft = next;
    };

    updateOverflow();
    scroll.addEventListener("wheel", onWheel, { passive: false });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateOverflow);
    observer?.observe(scroll);
    observer?.observe(scroll.firstElementChild);
    if (!observer) window.addEventListener("resize", updateOverflow);
    return () => {
      scroll.removeEventListener("wheel", onWheel);
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", updateOverflow);
    };
  }, [labels, updateOverflow]);

  if (!labels.length) return null;

  return (
    <div className="product-tag-strip" data-more-tags={hasMore ? "true" : undefined}>
      <div className="product-tag-scroll" role="region" aria-label="Product tags" tabIndex={0} ref={scrollRef} onScroll={updateOverflow}>
        <ul className="product-tag-list">
          {labels.map((label) => (
            <li key={label}>
              <a href={getTagSearchHref(label, { catalog })} aria-label={`Search products with tag ${label}`}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
