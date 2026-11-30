import { Children } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useSnapTrack } from "../../hooks/useSnapTrack";
import "./SnapCarousel.css";

export function SnapCarousel({
  children,
  className = "",
  ariaLabel = "Carousel",
  showArrows = true,
  activeIndex,
  onActiveIndexChange,
  slideClassName = "",
  loop = false,
}) {
  const slides = Children.toArray(children);
  const count = slides.length;
  const canLoop = loop && count > 1;
  const navigation = useSnapTrack({ count, loop: canLoop, activeIndex, onActiveIndexChange });
  const copies = canLoop ? [0, 1, 2] : [0];

  if (!count) return null;

  return (
    <div
      className={`snap-carousel${canLoop ? " snap-carousel--loop" : ""}${className ? ` ${className}` : ""}`}
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={navigation.onKeyDown}
    >
      {showArrows && count > 1 && (
        <button
          type="button"
          className="snap-carousel-nav snap-carousel-nav-prev"
          onClick={() => navigation.go(-1)}
          aria-label="Previous slide"
          aria-disabled={!navigation.previous}
          tabIndex={navigation.previous ? undefined : -1}
        >
          <ChevronLeft className="h-5 w-5" strokeWidth={2.4} />
        </button>
      )}
      <div className="snap-carousel-viewport">
        <div
          ref={navigation.trackRef}
          className="snap-carousel-track"
          onDragStart={(event) => event.preventDefault()}
        >
          {copies.flatMap((copy) => slides.map((child, index) => (
            <div
              key={`${copy}-${child.key}`}
              className={`snap-carousel-slide${index === navigation.index ? " is-active" : ""}${slideClassName ? ` ${slideClassName}` : ""}`}
              aria-hidden={canLoop && copy !== 1 ? true : undefined}
            >
              {child}
            </div>
          )))}
        </div>
      </div>
      {showArrows && count > 1 && (
        <button
          type="button"
          className="snap-carousel-nav snap-carousel-nav-next"
          onClick={() => navigation.go(1)}
          aria-label="Next slide"
          aria-disabled={!navigation.next}
          tabIndex={navigation.next ? undefined : -1}
        >
          <ChevronRight className="h-5 w-5" strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}

export default SnapCarousel;
