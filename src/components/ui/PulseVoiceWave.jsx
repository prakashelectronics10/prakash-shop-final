import { useEffect, useRef } from "react";

/** Rolling time history, drawn outside React at a capped frame rate. */
export function PulseVoiceWave({ recording, sample }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return undefined;
    const spacing = 6;
    const interval = 145; // slower, calm waveform travel; sample real peaks between shifts
    let frame = 0;
    let width = 0;
    let height = 0;
    let history = [];
    let lastSample = 0;
    let lastPaint = 0;
    let peak = 0;
    let color = "#64748b";
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.ceil(width / spacing) + 2;
      history = [...Array(count).fill(0), ...history].slice(-count);
      color = getComputedStyle(canvas).color;
      if (!recording) { cancelAnimationFrame(frame); frame = requestAnimationFrame(paint); }
    };
    const paint = (now) => {
      if (recording) frame = requestAnimationFrame(paint);
      if (document.visibilityState === "hidden" || (recording && now - lastPaint < 32) || !width || !height) return;
      lastPaint = now;
      const level = recording ? sample() : 0;
      peak = Math.max(level, peak);
      if (!lastSample || now - lastSample >= interval) {
        history.shift();
        history.push(peak);
        peak = 0;
        lastSample = now;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      const shift = reduced ? 0 : Math.min(1, (now - lastSample) / interval) * spacing;
      for (let i = 0; i < history.length; i += 1) {
        const x = width - (history.length - 1 - i) * spacing - shift;
        const barHeight = 3 + history[i] * Math.max(0, height - 7);
        const y = (height - barHeight) / 2;
        ctx.globalAlpha = Math.max(0.18, Math.min(0.9, x / 18, (width - x) / 14));
        ctx.beginPath();
        // Rounded ends without depending on newer canvas roundRect implementations.
        ctx.moveTo(x, y + 1.4);
        ctx.lineTo(x, y + barHeight - 1.4);
        ctx.lineWidth = 2.8;
        ctx.lineCap = "round";
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    };
    resize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    if (recording) frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [recording, sample]);
  return <canvas className="pulse-voice-wave" ref={ref} aria-hidden="true" />;
}
