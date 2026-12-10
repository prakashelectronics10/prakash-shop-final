import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Circle, Diamond, Eraser, Heart, Minus, Pencil, Plus, Shapes, Square, Star, Triangle, Undo2, LoaderCircle } from "lucide-react";
import { drawMarkup, exportMarkup } from "../../utils/pulseMarkup";
import "./PulseImageMarkup.css";

const SHAPES = [
  ["line", "Line", Minus], ["arrow", "Arrow", ArrowUpRight],
  ["rectangle", "Rectangle", Square], ["circle", "Circle", Circle],
  ["triangle", "Triangle", Triangle], ["diamond", "Diamond", Diamond],
  ["star", "Star", Star], ["heart", "Heart", Heart],
];
const COLORS = ["#ffffff", "#111827", "#8b95a5", "#ef4444", "#f59e0b", "#16a34a", "#2563eb", "#a855f7"];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function PulseImageMarkup({ item, onBack, onSave, onDirtyChange }) {
  const [tool, setTool] = useState("pen");
  const [shape, setShape] = useState("line");
  const [shapeMenu, setShapeMenu] = useState(false);
  const [color, setColor] = useState("#ef4444");
  const [stroke, setStroke] = useState(5);
  const [count, setCount] = useState(0);
  const [size, setSize] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const stage = useRef(null);
  const canvas = useRef(null);
  const image = useRef(null);
  const operations = useRef([]);
  const active = useRef(null);
  const frame = useRef(0);
  const fingers = useRef(new Map());
  const pinch = useRef(null);
  const mousePan = useRef(null);
  const savingRef = useRef(false);
  const alive = useRef(true);
  const currentTransform = useRef({ zoom: 1, x: 0, y: 0 });
  const backRef = useRef(null);

  const repaint = useCallback(() => {
    const layer = canvas.current;
    if (!layer) return;
    const ctx = layer.getContext("2d");
    if (ctx) drawMarkup(ctx, [...operations.current, ...(active.current ? [active.current] : [])], layer.width, layer.height);
  }, []);
  const requestPaint = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      repaint();
    });
  }, [repaint]);

  const updateCount = () => {
    setCount(operations.current.length);
    onDirtyChange?.(operations.current.length > 0);
  };

  const fit = useCallback(() => {
    const photo = image.current, viewport = stage.current;
    if (!photo?.naturalWidth || !photo.naturalHeight || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(rect.width / photo.naturalWidth, rect.height / photo.naturalHeight);
    setSize({ width: photo.naturalWidth * ratio, height: photo.naturalHeight * ratio });
  }, []);

  useLayoutEffect(() => {
    fit();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (stage.current) observer?.observe(stage.current);
    window.addEventListener("resize", fit);
    backRef.current?.focus({ preventScroll: true });
    return () => { observer?.disconnect(); window.removeEventListener("resize", fit); };
  }, [fit]);

  useLayoutEffect(() => {
    if (size && canvas.current) {
      const scale = Math.min(window.devicePixelRatio || 1, 2, 2048 / Math.max(size.width, size.height));
      canvas.current.width = Math.max(1, Math.round(size.width * scale));
      canvas.current.height = Math.max(1, Math.round(size.height * scale));
      repaint();
    }
  }, [size, repaint]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; cancelAnimationFrame(frame.current); };
  }, []);

  const transform = (newZoom, x, y) => {
    const z = clamp(newZoom, 1, 4);
    const maxX = (size?.width || 0) * (z - 1) / 2;
    const maxY = (size?.height || 0) * (z - 1) / 2;
    const next = { zoom: z, x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
    currentTransform.current = next;
    setZoom(next.zoom);
    setPan({ x: next.x, y: next.y });
  };

  const point = (event) => {
    const rect = canvas.current.getBoundingClientRect();
    return { x: clamp((event.clientX - rect.left) / Math.max(rect.width, 1), 0, 1),
      y: clamp((event.clientY - rect.top) / Math.max(rect.height, 1), 0, 1) };
  };
  const down = (event) => {
    if (!size || savingRef.current || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()];
      active.current = null;
      pinch.current = { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, ...currentTransform.current };
      requestPaint();
      return;
    }
    if (fingers.current.size !== 1 || pinch.current) return;
    if (event.pointerType === "mouse" && event.shiftKey && currentTransform.current.zoom > 1) {
      mousePan.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      return;
    }
    setShapeMenu(false);
    active.current = { tool: tool === "shape" ? shape : tool, color,
      width: (tool === "eraser" ? stroke * 2.5 : stroke) / Math.max(size.width * currentTransform.current.zoom, 1),
      points: [point(event)], pointerId: event.pointerId };
    requestPaint();
  };
  const move = (event) => {
    if (!fingers.current.has(event.pointerId)) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()];
      const p = pinch.current;
      const z = clamp(p.zoom * Math.hypot(a.x - b.x, a.y - b.y) / p.distance, 1, 4);
      const rect = stage.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      transform(z, mx - cx - (p.midX - cx - p.x) * z / p.zoom, my - cy - (p.midY - cy - p.y) * z / p.zoom);
      return;
    }
    if (mousePan.current?.pointerId === event.pointerId) {
      const previous = mousePan.current;
      const t = currentTransform.current;
      transform(t.zoom, t.x + event.clientX - previous.x, t.y + event.clientY - previous.y);
      mousePan.current = { ...previous, x: event.clientX, y: event.clientY };
      return;
    }
    if (active.current?.pointerId !== event.pointerId) return;
    const p = point(event);
    if (["pen", "eraser"].includes(active.current.tool)) {
      const last = active.current.points.at(-1);
      if (Math.hypot(p.x - last.x, p.y - last.y) > .0003) active.current.points.push(p);
    } else active.current.points[1] = p;
    requestPaint();
  };
  const finish = (event, cancel = false) => {
    fingers.current.delete(event.pointerId);
    if (mousePan.current?.pointerId === event.pointerId) { mousePan.current = null; return; }
    if (pinch.current) {
      if (!fingers.current.size) pinch.current = null;
      return;
    }
    const operation = active.current;
    if (operation?.pointerId !== event.pointerId) return;
    if (!cancel) {
      const end = point(event);
      const isFreehand = ["pen", "eraser"].includes(operation.tool);
      if (isFreehand) {
        const last = operation.points.at(-1);
        if (Math.hypot(end.x - last.x, end.y - last.y) > .0003) operation.points.push(end);
      } else operation.points[1] = end;
      const visibleShape = isFreehand || Math.hypot(end.x - operation.points[0].x, end.y - operation.points[0].y) > .002;
      if (visibleShape && (operation.tool !== "eraser" || operations.current.length)) {
        operations.current.push(operation);
        updateCount();
      }
    }
    active.current = null;
    requestPaint();
  };

  const undo = () => {
    if (savingRef.current) return;
    operations.current.pop();
    updateCount();
    requestPaint();
  };
  const save = async () => {
    if (!operations.current.length || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    // Paint the busy state before running the bounded canvas export.
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    if (!alive.current) return;
    try {
      const result = exportMarkup(image.current, operations.current);
      onSave(result);
    } catch (err) {
      setError(err.message || "Couldn't save the markup.");
      savingRef.current = false;
      setSaving(false);
    }
  };
  const ShapeIcon = tool === "shape" ? SHAPES.find(([id]) => id === shape)?.[2] || Shapes : Shapes;

  return <div className="pulse-markup">
    <div className="pulse-markup-toolbar">
      <button ref={backRef} type="button" className="pulse-markup-glass pulse-markup-control" aria-label="Back to preview" onClick={onBack} disabled={saving}><ArrowLeft size={22} /></button>
      <div className="pulse-markup-glass pulse-markup-tools" role="group" aria-label="Markup tools">
        <button type="button" aria-label="Pen" aria-pressed={tool === "pen"} onClick={() => { setTool("pen"); setShapeMenu(false); }} disabled={saving}><Pencil size={22} /></button>
        <button type="button" aria-label="Shapes" aria-expanded={shapeMenu} aria-pressed={tool === "shape"} onClick={() => setShapeMenu((value) => !value)} disabled={saving}><ShapeIcon size={22} /></button>
        <button type="button" aria-label="Eraser" aria-pressed={tool === "eraser"} onClick={() => { setTool("eraser"); setShapeMenu(false); }} disabled={saving}><Eraser size={22} /></button>
      </div>
      <button type="button" className="pulse-markup-glass pulse-markup-save" onClick={save} disabled={!count || saving}>{saving ? <LoaderCircle className="pulse-markup-spinner" size={19} /> : "Save"}</button>
    </div>
    {shapeMenu && <div className="pulse-markup-glass pulse-markup-shapes" role="group" aria-label="Choose shape">
      {SHAPES.map(([id, label, Icon]) => <button type="button" key={id} aria-label={label} title={label} aria-pressed={shape === id && tool === "shape"}
        onClick={() => { setShape(id); setTool("shape"); setShapeMenu(false); }}><Icon size={24} /></button>)}
    </div>}
    <div className="pulse-markup-stage" ref={stage}>
      <div className="pulse-markup-photo" style={{ width: size?.width, height: size?.height, transform: `translate3d(${pan.x}px,${pan.y}px,0) scale(${zoom})` }}>
        <img ref={image} src={item.src} alt={item.label} onLoad={fit} onError={() => setError("Unable to open image for markup.")} draggable={false} />
        <canvas ref={canvas} aria-label="Draw annotations on image. Pinch to zoom or use Shift and drag to pan when zoomed." onPointerDown={down} onPointerMove={move}
          onPointerUp={(event) => finish(event)} onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)} />
      </div>
    </div>
    <div className="pulse-markup-glass pulse-markup-thickness">
      <input type="range" aria-label="Stroke thickness" min="2" max="28" value={stroke} onChange={(event) => setStroke(Number(event.target.value))} disabled={saving} />
    </div>
    <div className="pulse-markup-glass pulse-markup-zoom" role="group" aria-label="Markup zoom">
      <button type="button" aria-label="Zoom out" disabled={zoom <= 1 || saving} onClick={() => transform(zoom - .5, pan.x, pan.y)}><Minus size={18} /></button>
      <button type="button" aria-label="Zoom in" disabled={zoom >= 4 || saving} onClick={() => transform(zoom + .5, pan.x, pan.y)}><Plus size={18} /></button>
    </div>
    <div className="pulse-markup-bottom">
      <div className="pulse-markup-glass pulse-markup-palette" role="group" aria-label="Ink color">
        <label className="pulse-markup-custom" title="Custom color"><input aria-label="Custom color" type="color" value={color} onChange={(event) => setColor(event.target.value)} disabled={saving} /></label>
        {COLORS.map((value) => <button key={value} type="button" aria-label={`Color ${value}`} aria-pressed={value === color} style={{ "--ink": value }} disabled={saving} onClick={() => setColor(value)} />)}
      </div>
      <button className="pulse-markup-glass pulse-markup-control" type="button" aria-label="Undo" onClick={undo} disabled={!count || saving}><Undo2 size={23} /></button>
    </div>
    {error && <div role="alert" className="pulse-markup-error">{error}</div>}
  </div>;
}
