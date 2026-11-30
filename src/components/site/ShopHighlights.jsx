import { useEffect, useMemo, useRef } from "react";
import { useSiteData } from "../../context/SiteDataContext";
import { OptimizedImage } from "./OptimizedImage";

const HIGHLIGHT_TILTS = [-1.1, 1.1, -0.85, 0.95];

function safeHighlightLink(value) {
  const link = String(value || "").trim();
  if (!link) return "";
  if ((link.startsWith("/") && !link.startsWith("//")) || link.startsWith("#")) return link;
  try {
    const url = new URL(link);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch (_error) {
    return "";
  }
}

function highlightSeoAlt(item, index) {
  const custom = String(item.alt || item.title || item.label || "").trim();
  if (custom) {
    return /prakash|chitarpur/i.test(custom)
      ? custom
      : `${custom} | Prakash Electronics shop in Chitarpur`;
  }
  return `Shop highlight ${index + 1} at Prakash Electronics electronics shop in Chitarpur`;
}

function HighlightMedia({ item, index }) {
  const source = item.originalUrl || item.imageUrl || item.src || item.url;
  const alt = highlightSeoAlt(item, index);
  const image = (
    <OptimizedImage
      src={source}
      alt={alt}
      width={1920}
      height={800}
      sizes="(min-width: 1024px) 920px, calc(100vw - 32px)"
      loading={index < 4 ? "eager" : "lazy"}
      fetchPriority="low"
      decoding="async"
      className="shop-highlight-image"
      draggable={false}
    />
  );
  const href = safeHighlightLink(item.linkUrl || item.link || item.href);

  if (!href) return <div className="shop-highlight-card">{image}</div>;

  const external = /^https?:\/\//i.test(href);
  return (
    <a
      className="shop-highlight-card"
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      aria-label={`Open ${alt}`}
    >
      {image}
    </a>
  );
}

export function ShopHighlights({ sectionId = "shop-highlights" }) {
  const { content } = useSiteData();
  const section = content.shopHighlights || {};
  const headingRef = useRef(null);
  const lastCardRef = useRef(null);
  const items = useMemo(
    () => (Array.isArray(section.items) ? section.items : [])
      .filter((item) => item?.imageUrl || item?.src || item?.url)
      .slice(0, 20),
    [section.items],
  );

  useEffect(() => {
    const heading = headingRef.current;
    const lastCard = lastCardRef.current;
    if (!heading || !lastCard) return undefined;

    let frame = 0;
    let stickyTop = Number.parseFloat(window.getComputedStyle(lastCard).top);
    let isExiting = false;
    const syncHeadingVisibility = () => {
      frame = 0;
      const next = Number.isFinite(stickyTop) && lastCard.getBoundingClientRect().top < stickyTop - 1;
      if (next === isExiting) return;
      isExiting = next;
      heading.classList.toggle("is-stack-exiting", next);
    };
    const scheduleSync = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(syncHeadingVisibility);
    };
    const resize = () => {
      stickyTop = Number.parseFloat(window.getComputedStyle(lastCard).top);
      scheduleSync();
    };

    syncHeadingVisibility();
    window.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", resize, { passive: true });
    return () => {
      window.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", resize);
      if (frame) window.cancelAnimationFrame(frame);
      heading.classList.remove("is-stack-exiting");
    };
  }, [items]);

  if (!items.length) return null;

  return (
    <section id={sectionId || undefined} className="site-section shop-highlights-section">
      <div className="mx-auto max-w-7xl px-4">
        <header ref={headingRef} className="shop-highlights-heading">
          <span className="inline-flex rounded-full glass px-4 py-1.5 text-xs font-medium text-accent">
            {section.eyebrow || "Discover"}
          </span>
          <h2 className="mt-4 font-display text-3xl font-bold sm:text-4xl md:text-5xl">
            {section.title || "Shop"} <span className="text-gradient">{section.highlight || "highlights"}</span>
          </h2>
        </header>

        <div className="shop-highlights-stack" role="list" aria-label="Shop highlight links">
          {items.map((item, index) => (
            <article
              ref={index === items.length - 1 ? lastCardRef : undefined}
              className="shop-highlight-sticky"
              key={`${item.imageUrl || item.src}-${index}`}
              role="listitem"
              style={{
                zIndex: index + 1,
                "--highlight-tilt": `${HIGHLIGHT_TILTS[index % HIGHLIGHT_TILTS.length]}deg`,
                "--highlight-mobile-tilt": `${HIGHLIGHT_TILTS[index % HIGHLIGHT_TILTS.length]}deg`,
              }}
            >
              <HighlightMedia item={item} index={index} />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
