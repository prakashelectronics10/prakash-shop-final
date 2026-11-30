import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import pulseIcon from "../../assets/quick-route-pulse.webp";
import wiringIcon from "../../assets/quick-route-wiring.webp";
import shopIcon from "../../assets/quick-route-shop.webp";
import bookingIcon from "../../assets/quick-route-booking.webp";
import { CANONICAL_WIRING_PARTS_PATH } from "../../utils/routes";
import { prefersReducedMotion } from "../../hooks/usePageScroll";
import { useViewportVisibility } from "../../hooks/useViewportVisibility";

const cards = [
  {
    title: "Pulse AI",
    href: "/pulse-ai",
    description: "Ask about products, repairs, wiring accessories, and service recommendations with guided assistance.",
    icon: pulseIcon,
  },
  {
    title: "Wiring Accessories",
    href: CANONICAL_WIRING_PARTS_PATH,
    description: "Find switches, sockets, wires, MCBs, and electrical fittings by category and brand.",
    icon: wiringIcon,
  },
  {
    title: "Shop Products",
    href: "/products",
    description: "Browse all public shop products with category, price, availability, and fast filters.",
    icon: shopIcon,
  },
  {
    title: "Booking",
    href: "/booking",
    description: "Book repairs or product requests with your details, image uploads, and product prefill.",
    icon: bookingIcon,
  },
];

export function QuickRouteCards() {
  const [active, setActive] = useState(0);
  const [sectionRef, inView] = useViewportVisibility();

  useEffect(() => {
    if (!inView || prefersReducedMotion()) return undefined;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      setActive((current) => (current + 1) % cards.length);
    };
    const timer = window.setInterval(tick, 4200);
    return () => window.clearInterval(timer);
  }, [inView]);

  return (
    <section ref={sectionRef} className="quick-routes-section">
      <div className="quick-routes-inner">
        <div className="quick-routes-head">
          <span>Explore faster</span>
          <h2>Quick access for wiring accessories, products, AI and booking</h2>
        </div>

        <div className="quick-routes-layout">
          <div className="quick-routes-feature">
            <AnimatePresence mode="wait">
              <motion.a
                key={cards[active].title}
                href={cards[active].href}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                transition={{ duration: 0.28, ease: "easeOut" }}
              >
                <RouteIcon src={cards[active].icon} />
                <h3>{cards[active].title}</h3>
                <p>{cards[active].description}</p>
                <strong>Open</strong>
              </motion.a>
            </AnimatePresence>
          </div>

          <div className="quick-routes-grid">
            {cards.map((card, index) => (
              <a
                href={card.href}
                className={`quick-route-card ${index === active ? "active" : ""}`}
                key={card.title}
                onMouseEnter={() => setActive(index)}
                onFocus={() => setActive(index)}
              >
                <RouteIcon src={card.icon} />
                <div>
                  <h3>{card.title}</h3>
                  <p>{card.description}</p>
                </div>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function RouteIcon({ src }) {
  return <img className="quick-route-icon" src={src} alt="" width={288} height={288} loading="lazy" decoding="async" />;
}
