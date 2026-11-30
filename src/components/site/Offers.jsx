import { useState } from "react";
import { ArrowRight, BadgePercent, CalendarClock, Sparkles } from "lucide-react";
import { useSiteData } from "../../context/SiteDataContext";
import { OptimizedImage } from "./OptimizedImage";
import { SnapCarousel } from "../ui/SnapCarousel";

// Request extra pixels for fine text printed on the promotional artwork.
const OFFER_IMAGE_SIZES = "(max-width: 480px) min(560px, 172vw), (max-width: 768px) min(600px, 164vw), 656px";

function offerDateLabel(offer = {}) {
  const value = offer.endsAt || offer.startsAt || offer.updatedAt;
  if (!value) return "Latest update";
  try {
    return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(value));
  } catch (_error) {
    return "Latest update";
  }
}

function offerSeoAlt(offer) {
  const title = String(offer.alt || offer.title || "").trim();
  if (title) {
    return /prakash|chitarpur/i.test(title)
      ? title
      : `${title} | Recent update at Prakash Electronics Chitarpur`;
  }
  return "Recent products or repairing update at Prakash Electronics shop in Chitarpur";
}

function OfferCard({ offer, eager, update }) {
  return (
    <article className="offer-card">
      <div className="offer-card-media">
        {offer.imageUrl ? (
          <OptimizedImage
            src={offer.imageUrl}
            alt={offerSeoAlt(offer)}
            className="offer-card-image"
            loading="eager"
            fetchPriority="low"
            width={640}
            height={480}
            maxWidth={1200}
            quality="best"
            sizes={OFFER_IMAGE_SIZES}
          />
        ) : (
          <div className="offer-card-image-fallback">
            <BadgePercent className="h-9 w-9" />
            <span>{offer.title || "Offer"}</span>
          </div>
        )}
        <div className="offer-card-status">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Recent</span>
        </div>
      </div>
      <div className="offer-card-body">
        <div className="offer-card-meta-row">
          <span className="offer-card-date">
            <CalendarClock className="h-3.5 w-3.5" />
            {offerDateLabel(offer)}
          </span>
          {offer.code ? <span className="offer-card-code">{offer.code}</span> : null}
        </div>
        <h3 className="offer-card-title font-display">
          {update ? <a href={update.path} tabIndex={eager ? 0 : -1} className="hover:underline">{offer.title}</a> : offer.title}
        </h3>
        <p className="offer-card-description text-muted-foreground">{offer.description}</p>
        <div className="offer-card-action">
          <a
            href={update ? update.destination || update.path : offer.ctaHref || "/booking"}
            className="offer-card-button"
            tabIndex={eager ? 0 : -1}
            aria-hidden={eager ? undefined : true}
          >
            <span>{update && !update.destination ? "Read update" : offer.ctaLabel || "Book now"}</span>
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </div>
    </article>
  );
}

export function Offers({ sectionId = "offers" }) {
  const { offers, data } = useSiteData();
  const activeOffers = offers.filter((offer) => offer.isActive !== false);
  const updates = new Map((data?.promotions || []).filter((item) => item.kind === "update").map((item) => [item.id, item]));
  const [activeIndex, setActiveIndex] = useState(0);

  if (!activeOffers.length) return null;

  return (
    <section id={sectionId || undefined} className="site-section relative">
      <div className="mx-auto max-w-7xl px-4">
        <div className="mb-8 flex flex-col gap-3 sm:mb-10 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="inline-flex rounded-full glass px-4 py-1.5 text-xs font-medium text-accent">
              Recent updates
            </span>
            <h2 className="mt-4 font-display text-3xl font-bold sm:text-4xl">
              Recent <span className="text-gradient">Offers</span> and <span className="text-gradient">Updates</span>
            </h2>
          </div>
          <a href="/booking" className="inline-flex items-center gap-2 text-sm font-semibold text-accent">
            Book services now <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <SnapCarousel
          className="snap-carousel--offers"
          ariaLabel="Recent products and repairing updates"
          activeIndex={activeIndex}
          onActiveIndexChange={setActiveIndex}
        >
          {activeOffers.map((offer, index) => (
            <OfferCard
              key={offer._id || offer.title || index}
              offer={offer}
              update={updates.get(String(offer._id))}
              eager={index === activeIndex}
            />
          ))}
        </SnapCarousel>
      </div>
    </section>
  );
}
