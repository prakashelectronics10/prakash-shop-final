import { useEffect, useMemo, useState } from "react";
import { useSiteData } from "../../context/SiteDataContext";
import { OptimizedImage } from "./OptimizedImage";
import { CardStack } from "../ui/card-stack";

const CARD_ASPECT_RATIO = 13 / 8;

function firstMediaUrl(...values) {
  return values.find((value) => typeof value === "string" && value.trim()) || "";
}

function getCardStackLayout(width) {
  if (width < 480) {
    return {
      cardWidth: Math.min(300, width - 48),
      maxVisible: 3,
      overlap: 0.58,
      spreadDeg: 28,
      depthPx: 90,
      tiltXDeg: 10,
      activeLiftPx: 14,
    };
  }
  if (width < 768) {
    return {
      cardWidth: Math.min(380, width - 64),
      maxVisible: 5,
      overlap: 0.52,
      spreadDeg: 36,
      depthPx: 110,
      tiltXDeg: 11,
      activeLiftPx: 18,
    };
  }
  if (width < 1024) {
    return {
      cardWidth: 440,
      maxVisible: 5,
      overlap: 0.5,
      spreadDeg: 42,
      depthPx: 120,
      tiltXDeg: 12,
      activeLiftPx: 20,
    };
  }
  return {
    cardWidth: 520,
    maxVisible: 7,
    overlap: 0.48,
    spreadDeg: 48,
    depthPx: 140,
    tiltXDeg: 12,
    activeLiftPx: 22,
  };
}

function useCardStackLayout() {
  const [layout, setLayout] = useState(() => getCardStackLayout(typeof window === "undefined" ? 1024 : window.innerWidth));
  useEffect(() => {
    const update = () => setLayout(getCardStackLayout(window.innerWidth));
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return layout;
}

const CARD_IMAGE_SIZES = "(min-width: 1024px) 536px, (min-width: 768px) 454px, (min-width: 480px) 392px, min(310px, calc(100vw - 42px))";

function AboutReasonCard({ item, active }) {
  return (
    <div className="about-reason-card h-full w-full overflow-hidden bg-white">
      <OptimizedImage
        src={item.imageSrc}
        alt={item.title}
        maxWidth={1600}
        quality="best"
        sizes={CARD_IMAGE_SIZES}
        className="about-reason-image block h-full w-full object-contain"
        loading="eager"
        fetchPriority={active ? "auto" : "low"}
        draggable={false}
      />
    </div>
  );
}

export function About({ sectionId = "about" }) {
  const { content } = useSiteData();
  const about = content.about || {};
  const layout = useCardStackLayout();
  const items = useMemo(
    () => (about.reasons || []).flatMap((reason, index) => {
      const imageSrc = firstMediaUrl(reason.imageUrl, reason.coverImageUrl, reason.image, reason.photoUrl, reason.src);
      if (reason.isActive === false || !imageSrc) return [];
      return [{
        id: reason.id || reason._id || `${reason.title || "reason"}-${index}`,
        title: reason.title || "Prakash Electronics photo",
        imageSrc,
        href: reason.href || reason.link || reason.ctaHref || "",
        ctaLabel: reason.ctaLabel || "",
      }];
    }),
    [about.reasons],
  );

  if (!about.title && !items.length) return null;

  return (
    <section id={sectionId || undefined} className="site-section relative overflow-hidden">
      <div className="relative mx-auto max-w-7xl px-4">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex rounded-full glass px-4 py-1.5 text-xs font-medium text-accent">
            {about.eyebrow}
          </span>
          <h2 className="mt-4 font-display text-3xl font-bold sm:text-4xl md:text-5xl">
            {about.title} <span className="text-gradient">{about.highlight}</span>
          </h2>
          <p className="mt-4 text-muted-foreground">{about.description}</p>
        </div>

        {items.length ? (
          <div className="mt-10 sm:mt-14">
            <CardStack
              items={items}
              initialIndex={0}
              autoAdvance
              intervalMs={4200}
              slideDuration={0.9}
              slideEase={[0.22, 1, 0.36, 1]}
              pauseOnHover
              showDots
              showArrows
              showCardShadows={false}
              className="about-card-stack"
              loop
              cardWidth={layout.cardWidth}
              cardHeight={layout.cardWidth / CARD_ASPECT_RATIO}
              maxVisible={layout.maxVisible}
              overlap={layout.overlap}
              spreadDeg={layout.spreadDeg}
              depthPx={layout.depthPx}
              tiltXDeg={layout.tiltXDeg}
              activeLiftPx={layout.activeLiftPx}
              renderCard={(item, { active }) => (
                <AboutReasonCard item={item} active={active} />
              )}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
