import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "./usePageScroll";

const SNAP_TOLERANCE = 2;

function readSnapTrack(track) {
  const max = Math.max(0, track.scrollWidth - track.clientWidth);
  const left = track.getBoundingClientRect().left + track.clientLeft;
  const style = window.getComputedStyle(track);
  const padding = (value = "") => Number.parseFloat(value) * (value.endsWith("%") ? track.clientWidth / 100 : 1) || 0;
  const paddingLeft = padding(style.scrollPaddingLeft);
  const paddingRight = padding(style.scrollPaddingRight);
  const center = (track.clientWidth + paddingLeft - paddingRight) / 2;
  const firstSlide = track.firstElementChild;
  const centered = Boolean(firstSlide && (window.getComputedStyle(firstSlide).scrollSnapAlign || "").includes("center"));

  const points = Array.from(track.children, (slide, index) => {
    const box = slide.getBoundingClientRect();
    const start = box.left - left + track.scrollLeft;
    const aligned = centered ? start + box.width / 2 - center : start - paddingLeft;
    return { index, left: Math.min(max, Math.max(0, aligned)) };
  });
  return { centered, max, points };
}

function nearestPoint(points, left) {
  return points.reduce((best, point) => (
    !best || Math.abs(point.left - left) < Math.abs(best.left - left) ? point : best
  ), null);
}

function nextSnapPoint(points, left, direction) {
  if (direction > 0) return points.find((point) => point.left > left + SNAP_TOLERANCE);
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index].left < left - SNAP_TOLERANCE) return points[index];
  }
  return undefined;
}

function logicalIndex(index, count) {
  return ((index % count) + count) % count;
}

export function useSnapTrack({ count, loop = false, activeIndex, onActiveIndexChange }) {
  const trackRef = useRef(null);
  const geometryRef = useRef({ points: [], max: 0 });
  const pendingRef = useRef(null);
  const settleRef = useRef(0);
  const requestedIndexRef = useRef(activeIndex ?? 0);
  const reportedRef = useRef(-1);
  const onChangeRef = useRef(onActiveIndexChange);
  onChangeRef.current = onActiveIndexChange;
  requestedIndexRef.current = activeIndex ?? requestedIndexRef.current;
  const [state, setState] = useState({ index: activeIndex ?? 0, previous: false, next: false });

  const publish = useCallback((point, left = point?.left ?? 0) => {
    if (!point || !count) return;
    const index = logicalIndex(point.index, count);
    const { max } = geometryRef.current;
    const previous = max > SNAP_TOLERANCE && (loop || left > SNAP_TOLERANCE);
    const next = max > SNAP_TOLERANCE && (loop || left < max - SNAP_TOLERANCE);
    setState((current) => (
      current.index === index && current.previous === previous && current.next === next
        ? current : { index, previous, next }
    ));
    if (reportedRef.current !== index) {
      reportedRef.current = index;
      onChangeRef.current?.(index);
    }
  }, [count, loop]);

  const settle = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const { centered, points, max } = geometryRef.current;
    const pending = pendingRef.current;
    const arrived = pending && Math.abs(track.scrollLeft - pending.left) <= SNAP_TOLERANCE;
    pendingRef.current = null;
    let point = arrived ? pending : nearestPoint(points, track.scrollLeft);
    if (pending && centered && !loop && !arrived) {
      point = pending;
      track.scrollTo({ left: point.left, behavior: "instant" });
    }
    if (loop && max > SNAP_TOLERANCE && point && (point.index < count || point.index >= count * 2)) {
      point = points[count + logicalIndex(point.index, count)];
      track.scrollTo({ left: point.left, behavior: "instant" });
    }
    publish(point, track.scrollLeft);
  }, [count, loop, publish]);

  const moveTo = useCallback((point, behavior = prefersReducedMotion() ? "instant" : "smooth") => {
    const track = trackRef.current;
    if (!point || !track) return;
    window.clearTimeout(settleRef.current);
    const wasMoving = Boolean(pendingRef.current);
    const hasDistance = Math.abs(track.scrollLeft - point.left) > SNAP_TOLERANCE;
    const moving = behavior === "smooth" && hasDistance;
    pendingRef.current = moving ? point : null;
    publish(point);
    if (hasDistance || wasMoving || (behavior === "smooth" && geometryRef.current.centered)) {
      track.scrollTo({ left: point.left, behavior: hasDistance ? behavior : "instant" });
    }
    if (moving) settleRef.current = window.setTimeout(settle, 450);
  }, [publish, settle]);

  const go = useCallback((direction) => {
    const track = trackRef.current;
    if (!track || count < 2) return;
    const geometry = readSnapTrack(track);
    geometryRef.current = geometry;
    const { centered, points } = geometry;
    const activePoint = centered && !loop ? points[reportedRef.current] : null;
    const left = pendingRef.current?.left ?? activePoint?.left ?? track.scrollLeft;
    let next = nextSnapPoint(points, left, direction);
    if (!next && loop) {
      const position = nearestPoint(points, left);
      if (!position) return;
      const middle = count + logicalIndex(position.index, count);
      track.scrollTo({ left: points[middle].left, behavior: "instant" });
      next = points[middle + direction];
    }
    moveTo(next);
  }, [count, loop, moveTo]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !count) return undefined;
    let frame = 0;
    const measure = () => {
      geometryRef.current = readSnapTrack(track);
    };
    measure();
    const initial = Math.min(Math.max(requestedIndexRef.current, 0), count - 1);
    moveTo(geometryRef.current.points[(loop ? count : 0) + initial], "instant");

    const resize = () => {
      const previous = geometryRef.current;
      measure();
      const { max, points } = geometryRef.current;
      const unchanged = max === previous.max && points.every((point, index) => Math.abs(point.left - previous.points[index]?.left) < 0.5);
      if (unchanged) return;
      const index = pendingRef.current?.index ?? (loop ? count : 0) + Math.max(0, reportedRef.current);
      moveTo(points[index], "instant");
    };
    const onScroll = () => {
      window.clearTimeout(settleRef.current);
      settleRef.current = window.setTimeout(settle, 160);
      if (!frame) frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (!pendingRef.current) publish(nearestPoint(geometryRef.current.points, track.scrollLeft), track.scrollLeft);
      });
    };
    const onScrollEnd = () => {
      if (pendingRef.current && Math.abs(pendingRef.current.left - track.scrollLeft) > SNAP_TOLERANCE) return;
      window.clearTimeout(settleRef.current);
      settle();
    };
    const startManualScroll = () => { pendingRef.current = null; };
    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("scrollend", onScrollEnd);
    track.addEventListener("pointerdown", startManualScroll, { passive: true });
    track.addEventListener("wheel", startManualScroll, { passive: true });
    window.addEventListener("resize", resize);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(track);
    return () => {
      track.removeEventListener("scroll", onScroll);
      track.removeEventListener("scrollend", onScrollEnd);
      track.removeEventListener("pointerdown", startManualScroll);
      track.removeEventListener("wheel", startManualScroll);
      window.removeEventListener("resize", resize);
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settleRef.current);
    };
  }, [count, loop, moveTo, publish, settle]);

  useEffect(() => {
    if (!count || activeIndex == null || activeIndex === reportedRef.current) return;
    const index = Math.min(Math.max(activeIndex, 0), count - 1);
    moveTo(geometryRef.current.points[(loop ? count : 0) + index]);
  }, [activeIndex, count, loop, moveTo]);

  function onKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || (!state.previous && !state.next)) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      go(event.key === "ArrowRight" ? 1 : -1);
    }
  }

  return { trackRef, go, onKeyDown, ...state };
}
