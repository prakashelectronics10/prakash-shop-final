import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../api/client";
import { useViewportVisibility } from "../../hooks/useViewportVisibility";
import { OptimizedImage } from "./OptimizedImage";

function buildLoopItems(items, loopCopies) {
  if (!items.length) return [];
  return Array.from({ length: loopCopies }, (_, copy) =>
    items.map((item, index) => ({
      item,
      key: `brand-${copy}-${item._id || item.imageUrl}-${index}`,
    })),
  ).flat();
}

export function BrandsMarquee() {
  const [brands, setBrands] = useState([]);
  const [paused, setPaused] = useState(false);
  const [pageHidden, setPageHidden] = useState(false);
  const [sectionRef, inView] = useViewportVisibility(brands.length > 0);

  useEffect(() => {
    let mounted = true;
    apiRequest("/brand-sliders/public", { cache: "no-cache", cacheTtl: 5 * 60 * 1000 })
      .then((response) => {
        if (!mounted) return;
        setBrands(Array.isArray(response?.data) ? response.data : []);
      })
      .catch(() => {
        if (mounted) setBrands([]);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const update = () => setPageHidden(document.visibilityState !== "visible");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  const loopCopies = brands.length > 0 && brands.length < 6 ? 4 : 2;
  const loopItems = useMemo(() => buildLoopItems(brands, loopCopies), [brands, loopCopies]);
  const durationSec = Math.max(28, brands.length * 4);
  const isPaused = paused || !inView || pageHidden;

  if (!brands.length) return null;

  return (
    <section
      ref={sectionRef}
      className="brands-marquee-section"
      aria-label="Brand partners"
    >
      <div
        className="brands-marquee"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onPointerDown={() => setPaused(true)}
        onPointerUp={() => setPaused(false)}
        onPointerCancel={() => setPaused(false)}
        style={{
          "--brands-marquee-duration": `${durationSec}s`,
          "--brands-loop-span": `-${100 / loopCopies}%`,
        }}
      >
        <div className={`brands-marquee-track${isPaused ? " is-paused" : ""}`}>
          {loopItems.map(({ item, key }, index) => (
            <div className="brands-marquee-item" key={key}>
              <OptimizedImage
                src={item.imageUrl}
                alt={item.name || "Brand"}
                loading={index < brands.length ? "eager" : "lazy"}
                fetchPriority="low"
                decoding="async"
                width={160}
                height={64}
                maxWidth={480}
                sizes="clamp(88px, 22vw, 136px)"
                className="brands-marquee-logo"
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
