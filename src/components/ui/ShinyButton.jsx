import { useEffect, useState } from "react";
import { useViewportVisibility } from "../../hooks/useViewportVisibility";
import "./ShinyButton.css";

export function ShinyButton({ href, children, className = "", type = "button", desktopAnimationOnly = false, ...props }) {
  const [buttonRef, inView] = useViewportVisibility(true, "0px");
  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" || !document.hidden);

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  const Element = href ? "a" : "button";
  return (
    <Element
      {...props}
      ref={buttonRef}
      className={`shiny-button ${className}`.trim()}
      href={href || undefined}
      type={href ? undefined : type}
      data-desktop-animation={desktopAnimationOnly ? "" : undefined}
      data-sweep-running={inView && pageVisible ? "" : undefined}
    >
      <span className="shiny-button__glow" aria-hidden="true" />
      <span className="shiny-button__label">{children}</span>
    </Element>
  );
}
