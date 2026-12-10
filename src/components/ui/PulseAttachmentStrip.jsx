import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { Lightbox } from "../site/Lightbox";

export function PulseAttachmentStrip({ attachments, onRemove, onEdit, disabled }) {
  const [selectedId, setSelectedId] = useState(null);
  const returnFocus = useRef(null);
  const items = useMemo(() => attachments.map((image) => ({
    id: image.id, src: image.preview, label: image.name,
  })), [attachments]);
  const selectedIndex = items.findIndex((item) => item.id === selectedId);
  const close = useCallback(() => {
    setSelectedId(null);
    returnFocus.current?.focus({ preventScroll: true });
  }, []);
  const selectIndex = useCallback((index) => setSelectedId(items[index]?.id ?? null), [items]);
  useEffect(() => {
    if (selectedId && selectedIndex < 0) setSelectedId(null);
  }, [selectedId, selectedIndex]);
  return (
    <div className="pulse-attachment-area" onClick={(event) => event.stopPropagation()}>
      <div className="pulse-attachment-strip" role="group" aria-label="Attached images">
        {attachments.map((image) => (
          <div className="pulse-attachment-tile" key={image.id}>
            <button type="button" className="pulse-attachment-open"
              aria-label={`Preview ${image.name}`}
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setSelectedId(image.id);
              }}>
              <img src={image.preview} alt={image.name} draggable={false} />
            </button>
            <button className="pulse-attachment-remove" type="button"
              aria-label={`Remove ${image.name}`} title="Remove image" disabled={disabled}
              onClick={() => onRemove?.(image.id)}><X size={14} strokeWidth={2.4} /></button>
          </div>
        ))}
      </div>
      <Lightbox items={items} showCounter={items.length > 1} index={selectedIndex < 0 ? null : selectedIndex} onClose={close} onIndexChange={selectIndex} onMarkup={disabled ? undefined : onEdit} />
    </div>
  );
}
