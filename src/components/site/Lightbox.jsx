import { useEffect, useState, useCallback, useRef, useId } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { PencilLine, X } from "lucide-react";
import { PulseImageMarkup } from "./PulseImageMarkup";
import { OptimizedImage } from "./OptimizedImage";

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function pointerDistance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function pointerMidpoint(first, second) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

export function Lightbox({ items, index, onClose, onIndexChange, showCounter = false, onMarkup }) {
  const open = index !== null;
  const [controlsVisible, setControlsVisible] = useState(true);
  const [editing, setEditing] = useState(false);
  const dirtyRef = useRef(false);
  const dialogRef = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const stageRef = useRef(null);
  const closeRef = useRef(null);
  const instructionsId = useId();
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const suppressClickRef = useRef(false);

  const clampPan = useCallback((value, atZoom = zoomRef.current) => {
    const stage = stageRef.current;
    if (!stage || atZoom <= MIN_ZOOM) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    const maxX = (rect.width * (atZoom - 1)) / 2;
    const maxY = (rect.height * (atZoom - 1)) / 2;
    return {
      x: clamp(value.x, -maxX, maxX),
      y: clamp(value.y, -maxY, maxY),
    };
  }, []);

  const setTransform = useCallback((nextZoom, nextPan) => {
    const safeZoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const safePan = clampPan(nextPan, safeZoom);
    zoomRef.current = safeZoom;
    panRef.current = safePan;
    setZoom(safeZoom);
    setPan(safePan);
  }, [clampPan]);

  const reset = useCallback(() => {
    zoomRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    pointersRef.current.clear();
    gestureRef.current = null;
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setSwipeOffset(0);
    setInteracting(false);
    setControlsVisible(true);
  }, []);

  const zoomAtPoint = useCallback((requestedZoom, clientX, clientY) => {
    const stage = stageRef.current;
    if (!stage) return;
    const previousZoom = zoomRef.current;
    const nextZoom = clamp(requestedZoom, MIN_ZOOM, MAX_ZOOM);
    if (nextZoom === MIN_ZOOM) {
      setTransform(MIN_ZOOM, { x: 0, y: 0 });
      return;
    }
    const rect = stage.getBoundingClientRect();
    const focalX = clientX - (rect.left + rect.width / 2);
    const focalY = clientY - (rect.top + rect.height / 2);
    const ratio = nextZoom / previousZoom;
    const currentPan = panRef.current;
    setTransform(nextZoom, {
      x: focalX - (focalX - currentPan.x) * ratio,
      y: focalY - (focalY - currentPan.y) * ratio,
    });
  }, [setTransform]);

  const changeIndex = useCallback((nextIndex) => {
    if (!items.length) return;
    onIndexChange((nextIndex + items.length) % items.length);
    reset();
  }, [items.length, onIndexChange, reset]);

  const next = useCallback(() => {
    if (index === null) return;
    changeIndex(index + 1);
  }, [changeIndex, index]);

  const prev = useCallback(() => {
    if (index === null) return;
    changeIndex(index - 1);
  }, [changeIndex, index]);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Tab") {
        const controls = [...(dialogRef.current?.querySelectorAll("button:not([disabled]), input:not([disabled])") || [])]
          .filter((element) => element.tabIndex >= 0);
        event.preventDefault();
        if (!controls.length) { setControlsVisible(true); stageRef.current?.focus(); return; }
        const position = controls.indexOf(document.activeElement);
        const nextPosition = position < 0 ? (event.shiftKey ? controls.length - 1 : 0)
          : (position + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
        controls[nextPosition]?.focus({ preventScroll: true });
        return;
      }
      if (editing) {
        if (event.key === "Escape" && (!dirtyRef.current || window.confirm("Discard unsaved markup?"))) {
          setEditing(false); dirtyRef.current = false;
        }
        return;
      }
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (items.length > 1) next();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (items.length > 1) prev();
      } else if (event.key === "+" || event.key === "=") {
        const rect = stageRef.current?.getBoundingClientRect();
        if (rect) zoomAtPoint(zoomRef.current + 0.5, rect.left + rect.width / 2, rect.top + rect.height / 2);
      } else if (event.key === "-") {
        const rect = stageRef.current?.getBoundingClientRect();
        if (rect) zoomAtPoint(zoomRef.current - 0.5, rect.left + rect.width / 2, rect.top + rect.height / 2);
      } else if (event.key.toLowerCase() === "r") setRotation((current) => (current + 90) % 360);
      else if (event.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, items.length, next, onClose, open, prev, reset, zoomAtPoint]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !open || editing) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const zoomFactor = Math.exp(-event.deltaY * 0.0025);
      zoomAtPoint(zoomRef.current * zoomFactor, event.clientX, event.clientY);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [open, editing, zoomAtPoint]);

  useEffect(() => {
    reset();
    setEditing(false);
    dirtyRef.current = false;
  }, [index, reset]);

  useEffect(() => {
    if (open && !editing && controlsVisible) closeRef.current?.focus({ preventScroll: true });
  }, [open, editing, controlsVisible]);

  const beginPinch = () => {
    const [first, second] = [...pointersRef.current.values()];
    if (!first || !second) return;
    gestureRef.current = {
      type: "pinch",
      startDistance: Math.max(1, pointerDistance(first, second)),
      startMidpoint: pointerMidpoint(first, second),
      startZoom: zoomRef.current,
      startPan: panRef.current,
    };
    suppressClickRef.current = true;
    setSwipeOffset(0);
    setInteracting(true);
  };

  const onPointerDown = (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    suppressClickRef.current = false;
    if (pointersRef.current.size >= 2) {
      beginPinch();
      return;
    }
    gestureRef.current = {
      type: zoomRef.current > MIN_ZOOM ? "pan" : "swipe",
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startedAt: performance.now(),
    };
    setInteracting(true);
  };

  const onPointerMove = (event) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointersRef.current.size >= 2) {
      if (gestureRef.current?.type !== "pinch") beginPinch();
      const gesture = gestureRef.current;
      const [first, second] = [...pointersRef.current.values()];
      if (!gesture || !first || !second) return;
      const currentMidpoint = pointerMidpoint(first, second);
      const nextZoom = clamp(
        gesture.startZoom * (pointerDistance(first, second) / gesture.startDistance),
        MIN_ZOOM,
        MAX_ZOOM,
      );
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const ratio = nextZoom / gesture.startZoom;
      setTransform(nextZoom, {
        x: currentMidpoint.x - centerX - (gesture.startMidpoint.x - centerX - gesture.startPan.x) * ratio,
        y: currentMidpoint.y - centerY - (gesture.startMidpoint.y - centerY - gesture.startPan.y) * ratio,
      });
      return;
    }

    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesture.type === "pan") {
      if (!suppressClickRef.current && gesture.startX !== undefined
        && Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 5) return;
      const nextPan = {
        x: panRef.current.x + (event.clientX - gesture.lastX),
        y: panRef.current.y + (event.clientY - gesture.lastY),
      };
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      setTransform(zoomRef.current, nextPan);
      suppressClickRef.current = true;
      return;
    }
    if (gesture.type === "swipe") {
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) suppressClickRef.current = true;
      if (items.length > 1 && Math.abs(deltaX) > 5 && Math.abs(deltaX) > Math.abs(deltaY)) {
        setSwipeOffset(deltaX);
      } else {
        setSwipeOffset(0);
      }
    }
  };

  const finishPointer = (event, cancelled = false) => {
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;

    if (gesture?.type === "pinch") {
      if (zoomRef.current <= 1.02) setTransform(1, { x: 0, y: 0 });
      if (pointersRef.current.size === 1 && zoomRef.current > 1) {
        const remaining = [...pointersRef.current.values()][0];
        gestureRef.current = { type: "pan", lastX: remaining.x, lastY: remaining.y };
      } else {
        gestureRef.current = null;
        setInteracting(false);
      }
      return;
    }

    if (!cancelled && gesture?.type === "swipe" && items.length > 1) {
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      const elapsed = Math.max(1, performance.now() - gesture.startedAt);
      const velocity = Math.abs(deltaX) / elapsed;
      const stageWidth = stageRef.current?.clientWidth || 320;
      const threshold = Math.min(80, stageWidth * 0.16);
      if (Math.abs(deltaX) > Math.abs(deltaY) && (Math.abs(deltaX) >= threshold || (Math.abs(deltaX) > 24 && velocity > 0.45))) {
        suppressClickRef.current = true;
        if (deltaX < 0) next();
        else prev();
      }
    }

    gestureRef.current = null;
    setSwipeOffset(0);
    setInteracting(false);
  };

  const onStageClick = (event) => {
    event.stopPropagation();
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setControlsVisible((visible) => !visible);
    stageRef.current?.focus({ preventScroll: true });
  };

  const onStageDoubleClick = (event) => {
    event.stopPropagation();
    if (zoomRef.current > 1) setTransform(1, { x: 0, y: 0 });
    else zoomAtPoint(2, event.clientX, event.clientY);
  };

  const current = index !== null ? items[index] : null;
  const safeIndex = index ?? 0;
  const previousIndex = useRef(safeIndex);
  const skipSlideAnimation = Math.abs(previousIndex.current - safeIndex) > 1;
  useEffect(() => { previousIndex.current = safeIndex; }, [safeIndex]);

  const content = (
    <AnimatePresence>
      {open && current && (
        <motion.div
          key="lightbox"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="lightbox-dialog fixed inset-0 z-[100] flex items-center justify-center"
          onClick={(event) => { if (event.target === event.currentTarget && !editing) onClose(); }}
          role="dialog"
          aria-modal="true"
          aria-label={current.label}
          aria-describedby={instructionsId}
        >
          <div ref={dialogRef} className="lightbox-content">
          <p className="lightbox-instructions sr-only" id={instructionsId}>
            {items.length > 1 ? "Swipe, drag or use the left and right arrow keys to browse images. " : ""}
            Tap to hide or show controls. Double tap or pinch to zoom. Use plus and minus keys to change zoom, and Escape to close.
          </p>
          {editing && onMarkup ? (
            <PulseImageMarkup key={current.id || current.src} item={current}
              onDirtyChange={(dirty) => { dirtyRef.current = dirty; }}
              onBack={() => {
                if (dirtyRef.current && !window.confirm("Discard unsaved markup?")) return;
                dirtyRef.current = false;
                setEditing(false);
              }}
              onSave={(result) => {
                onMarkup(current.id, result);
                dirtyRef.current = false;
                setEditing(false);
                reset();
              }} />
          ) : <>
          <div className={`lightbox-toolbar${controlsVisible ? "" : " is-hidden"}`} aria-hidden={!controlsVisible}>
            {onMarkup && <button type="button" aria-label="Markup" tabIndex={controlsVisible ? 0 : -1}
              onClick={() => { dirtyRef.current = false; setEditing(true); }} className="lightbox-control lightbox-markup">
              <PencilLine size={19} strokeWidth={1.9} aria-hidden="true" /><span>Markup</span>
            </button>}
            <button ref={closeRef} type="button" aria-label="Close" tabIndex={controlsVisible ? 0 : -1} onClick={onClose} className="lightbox-control lightbox-close">
              <X size={21} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>

          <div
            ref={stageRef}
            className={`lightbox-image-stage relative h-full w-full overflow-hidden ${zoom > 1 ? "is-zoomed" : ""}`}
            tabIndex={-1}
            onClick={onStageClick}
            onDoubleClick={onStageDoubleClick}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finishPointer(event)}
            onPointerCancel={(event) => finishPointer(event, true)}
          >
            <div
              className="lightbox-slide-track"
              style={{
                transform: `translate3d(calc(${-safeIndex * 100}% + ${swipeOffset}px), 0, 0)`,
                transition: interacting || skipSlideAnimation ? "none" : "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            >
              {items.map((item, itemIndex) => {
                const selected = itemIndex === safeIndex;
                const distance = Math.abs(itemIndex - safeIndex);
                return (
                  <div className="lightbox-slide" aria-hidden={!selected} key={item.id || `${item.src}-${itemIndex}`}>
                    {(distance <= 1 || distance === items.length - 1) && (
                      <OptimizedImage
                        src={item.src}
                        alt={item.label}
                        maxWidth={2000}
                        sizes="(max-width: 768px) 100vw, 90vw"
                        loading="eager"
                        fetchPriority={selected ? "high" : "low"}
                        style={selected ? {
                          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                          transition: interacting ? "none" : "transform 180ms ease-out",
                        } : undefined}
                        className="lightbox-image select-none"
                        draggable={false}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {showCounter && (
            <div className={`lightbox-counter${controlsVisible ? "" : " is-hidden"}`} role="status" aria-live="polite" aria-atomic="true">
              <span className="sr-only">Image </span>{safeIndex + 1} / {items.length}
            </div>
          )}
          </>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
}
