import { lazy, Suspense, useState } from "react";
import whatsappImage from "../../assets/whatsapp.webp";
import "./WhatsAppSuggestionButton.css";

const SuggestionSheet = lazy(() => import("./FirstVisitSuggestions").then((module) => ({ default: module.SuggestionSheet })));

export function WhatsAppSuggestionButton({ href, label = "WhatsApp" }) {
  const [open, setOpen] = useState(false);
  if (!href) return null;

  return (
    <>
      <button
        type="button"
        className="whatsapp-suggestion-trigger"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <img src={whatsappImage} alt="" width={28} height={28} />
        {label}
      </button>
      {open && (
        <Suspense fallback={null}>
          <SuggestionSheet suggestion="whatsapp" whatsappHref={href} onDismiss={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
