import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, ShieldCheck, Sparkles, Star } from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { useSwipeNavigation } from "../../hooks/useSwipeNavigation";
import { getPhoneHref, contactDigits } from "../../utils/contactDefaults";
import { ArrowFillButton } from "../ui/ArrowFillButton";
import { ShinyButton } from "../ui/ShinyButton";
import { OptimizedImage } from "./OptimizedImage";
import { ProgressSliderDots } from "./ProgressSliderDots";

const HERO_IMAGE_SIZES = "(min-width: 1024px) min(512px, calc((100vw - 64px) / 2)), min(512px, calc(100vw - 32px))";

const fallbackHero = {
  eyebrow: "Book Karo, Repair Karo !",
  title: "Repair service, Wiring services, and",
  highlight: "Electronics products",
  titleSuffix: "Sales and Service",
  description:
    "From fan to television, Prakash Electronics delivers expert diagnostics, genuine parts and same-day service. You can also buy electronics products like ceiling fan, rechargeable torch, speaker and daily-use electrical items.",
  primaryCta: { label: "Book Repair", href: "#contact" },
  secondaryCta: { label: "Call Now", href: "tel:+916200267880" },
  image: {
    url: "/seed-assets/optimized/hero-technician-960.webp",
    alt: "Expert electronics repair technician at work",
  },
  trustBadges: [
    { iconName: "ShieldCheck", label: "90-day warranty" },
    { iconName: "Star", label: "4.9/5 (3,200 reviews)" },
  ],
  floatingBadges: [
    { label: "Repairs today", value: "+128" },
    { label: "Satisfaction", value: "99%" },
  ],
};

function normalizeSlideLink(link = "") {
  const value = String(link || "").trim();
  if (!value) return "";
  if (/^(https?:|mailto:|tel:|whatsapp:)/i.test(value)) return value;
  if (value.startsWith("/")) return value;
  if (value.startsWith("#")) return `/${value}`;
  return `/${value.replace(/^\//, "")}`;
}

function getShellHeroSlide() {
  if (typeof document === "undefined") return null;
  const preload = document.head.querySelector('link[rel="preload"][as="image"][data-hero-image="true"]');
  const imageUrl = preload?.getAttribute("data-hero-src") || "";
  if (!imageUrl) return null;
  return {
    id: preload.getAttribute("data-hero-id") || "shell-hero",
    imageUrl,
    alt: preload.getAttribute("data-hero-alt") || "Prakash Electronics product",
    title: preload.getAttribute("data-hero-title") || "",
    link: preload.getAttribute("data-hero-link") || "",
  };
}

function HeroImageSlider({ slides, fallbackImage }) {
  const fallback = fallbackImage?.url ? [{ id: "fallback", imageUrl: fallbackImage.url, alt: fallbackImage.alt || "Prakash Electronics service" }] : [];
  const items = slides.length ? slides : fallback;
  const [activeIndex, setActiveIndex] = useState(0);
  const [previousIndex, setPreviousIndex] = useState(null);
  const pointerGuardRef = useRef({ x: 0, y: 0, moved: false });

  useEffect(() => {
    setActiveIndex(0);
    setPreviousIndex(null);
  }, [items.length]);

  const goToSlide = useCallback((index) => {
    setActiveIndex((current) => {
      setPreviousIndex(current);
      return index;
    });
  }, []);

  const goRelative = useCallback((dir) => {
    setActiveIndex((current) => {
      setPreviousIndex(current);
      const total = items.length || 1;
      return (current + dir + total) % total;
    });
  }, [items.length]);

  const canSwipe = items.length > 1;
  const swipe = useSwipeNavigation({
    enabled: canSwipe,
    onSwipeLeft: () => goRelative(1),
    onSwipeRight: () => goRelative(-1),
  });

  const activeSlide = items[activeIndex] || null;
  const nextIndex = (activeIndex + 1) % items.length;
  const activeLink = normalizeSlideLink(activeSlide?.link);

  const handlePointerDown = useCallback((event) => {
    pointerGuardRef.current = { x: event.clientX, y: event.clientY, moved: false };
    swipe.onPointerDown?.(event);
  }, [swipe]);

  const handlePointerMove = useCallback((event) => {
    const start = pointerGuardRef.current;
    if (!start || start.moved) return;
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      pointerGuardRef.current = { ...start, moved: true };
    }
  }, []);

  const handlePointerUp = useCallback((event) => {
    swipe.onPointerUp?.(event);
  }, [swipe]);

  const handleLinkClick = useCallback((event) => {
    if (pointerGuardRef.current.moved) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  return (
    <div
      className="hero-media-card relative mx-auto w-full max-w-lg"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={swipe.onPointerCancel}
      style={swipe.style}
    >
      <div className="absolute -inset-6 hidden rounded-[2rem] bg-gradient-primary opacity-35 blur-2xl md:block" />
      <div className="relative aspect-[4/3] overflow-hidden rounded-3xl glass-strong border-glow shadow-elegant">
        {items.map((slide, index) => (index === activeIndex || index === previousIndex || index === nextIndex ? (
          <OptimizedImage
            key={slide.id || `${slide.imageUrl}-${index}`}
            src={slide.imageUrl}
            alt={index === activeIndex ? (slide.alt || slide.title || "Prakash Electronics product") : ""}
            width={960}
            height={720}
            sizes={HERO_IMAGE_SIZES}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${index === activeIndex ? "opacity-100" : "opacity-0"}`}
            loading="eager"
            fetchPriority={index === activeIndex ? (index === 0 ? "high" : "auto") : "low"}
          />
        ) : null))}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/80 via-transparent to-transparent" />
        {activeLink ? (
          <a
            href={activeLink}
            className="absolute inset-0 z-[2]"
            aria-label={activeSlide?.title ? `Open ${activeSlide.title}` : "Open banner link"}
            onClick={handleLinkClick}
          />
        ) : null}
      </div>
      <ProgressSliderDots
        count={items.length}
        activeIndex={activeIndex}
        onChange={goToSlide}
        intervalMs={4500}
        className="hero-progress-dots"
        ariaLabel="Hero image slides"
      />
    </div>
  );
}

export function Hero() {
  const { hero, contact, heroSlider = [] } = useSiteData();
  const heroData = hero || fallbackHero;
  const shellHeroSlide = heroSlider.length ? null : getShellHeroSlide();
  const visibleHeroSlides = heroSlider.length ? heroSlider : (shellHeroSlide ? [shellHeroSlide] : []);

  const primaryCta = heroData.primaryCta || {};
  const secondaryCta = heroData.secondaryCta || {};
  const secondaryHref = String(secondaryCta.href || "").trim();
  const isLegacyPhoneHref = secondaryHref.startsWith("tel:") && ["9006608566", "919006608566"].includes(contactDigits(secondaryHref));
  const callHref = !secondaryHref || secondaryHref === "#contact" || isLegacyPhoneHref
    ? getPhoneHref(contact)
    : secondaryHref;
  const trustBadges = heroData.trustBadges || [];

  return (
    <section id="home" className="relative overflow-hidden pt-32 pb-20 md:pt-40 md:pb-28">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-40" />
      <div className="pointer-events-none absolute -top-32 left-1/3 hidden h-[500px] w-[500px] rounded-full bg-gradient-primary opacity-25 blur-3xl md:block" />
      <div className="pointer-events-none absolute bottom-0 right-0 hidden h-[400px] w-[400px] rounded-full bg-accent/20 blur-3xl md:block" />

      <div className="relative mx-auto grid max-w-7xl gap-12 px-4 lg:grid-cols-2 lg:gap-8 lg:items-center">
        <div className="animate-fade-up">
          <div className="inline-flex items-center gap-2 rounded-full glass px-4 py-1.5 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-accent" />
            Book Karo, Repair Karo !
          </div>

          <h1 className="mt-6 font-display text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl md:text-6xl lg:text-7xl">
            Repair service, Wiring services, and <span className="text-gradient">Electronics products</span>
          </h1>

          <p className="mt-6 max-w-xl text-base text-muted-foreground sm:text-lg">
            We provides Repairing services, home wiring services and also sells electronics products like Ceiling fan, All wiring accessories, Home appliances, etc.
          </p>

          <div className="mt-8 flex flex-wrap gap-4">
            <ArrowFillButton href="/booking">{primaryCta.label || "Book Repair"}</ArrowFillButton>
            <ShinyButton href={callHref} desktopAnimationOnly>
              <Phone size={18} fill="currentColor" strokeWidth={1.25} className="shiny-button__icon text-green-700" aria-hidden="true" />
              {secondaryCta.label || "Call Now"}
            </ShinyButton>
          </div>

          <div className="mt-10 flex flex-wrap items-center gap-6 text-sm text-muted-foreground">
            {trustBadges.map((badge, index) => {
              const Icon = badge.iconName === "Star" || /star/i.test(String(badge.iconName || ""))
                ? Star
                : ShieldCheck;
              const isRating = badge.iconName === "Star" || /star/i.test(String(badge.iconName || ""));
              return (
                <div className="flex items-center gap-2" key={`${badge.label}-${index}`}>
                  {isRating ? (
                    <div className="flex">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className="h-4 w-4 fill-accent text-accent" />
                      ))}
                        
                    </div>
                  ) : (
                    <Icon className="h-5 w-5 text-accent" />
                  )}
                  {isRating ? "Top Rated Products" : badge.label}
             
                </div>
              );
            })}
          </div>
        </div>

        <HeroImageSlider slides={visibleHeroSlides} fallbackImage={heroData.image} />
      </div>
    </section>
  );
}
