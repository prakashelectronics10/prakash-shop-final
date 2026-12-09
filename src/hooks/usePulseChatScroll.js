import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const BOTTOM_THRESHOLD = 32;
const SCROLL_IDLE_MS = 180;
const ARROW_VISIBLE_MS = 2800;

function nearBottom(element) {
  return !element || element.scrollHeight - element.clientHeight - element.scrollTop <= BOTTOM_THRESHOLD;
}

function reducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

// Keep the live reply pinned only while the reader is at the latest message.
// Scroll events never cause a render unless the floating button's visibility changes.
export function usePulseChatScroll({ sessionId, lastMessageId, busy, revealEnd, viewportHeight, attachmentCount }) {
  const scrollRef = useRef(null);
  const following = useRef(true);
  const jumping = useRef(false);
  const idleTimer = useRef(null);
  const hideTimer = useRef(null);
  const visibleRef = useRef(false);
  const [arrowVisible, setArrowVisible] = useState(false);

  const setVisible = useCallback((value) => {
    if (visibleRef.current === value) return;
    visibleRef.current = value;
    setArrowVisible(value);
  }, []);

  const clearTimers = useCallback(() => {
    window.clearTimeout(idleTimer.current);
    window.clearTimeout(hideTimer.current);
    idleTimer.current = null;
    hideTimer.current = null;
  }, []);

  const hideArrow = useCallback(() => {
    clearTimers();
    setVisible(false);
  }, [clearTimers, setVisible]);

  const scheduleDismiss = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setVisible(false), ARROW_VISIBLE_MS);
  }, [setVisible]);

  const scrollInstantly = useCallback(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
  }, []);

  const followLatest = useCallback(() => {
    following.current = true;
    jumping.current = false;
    hideArrow();
    scrollInstantly();
  }, [hideArrow, scrollInstantly]);

  const onScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    hideArrow();

    if (nearBottom(element)) {
      following.current = true;
      jumping.current = false;
      return;
    }

    if (!jumping.current) following.current = false;
    idleTimer.current = window.setTimeout(() => {
      if (nearBottom(scrollRef.current)) {
        following.current = true;
        jumping.current = false;
        return;
      }
      if (jumping.current) {
        // A growing response may extend past a smooth scroll's original target.
        jumping.current = false;
        following.current = true;
        scrollInstantly();
        return;
      }
      following.current = false;
      setVisible(true);
      scheduleDismiss();
    }, SCROLL_IDLE_MS);
  }, [hideArrow, scheduleDismiss, scrollInstantly, setVisible]);

  const onScrollIntent = useCallback((event) => {
    jumping.current = false;
    // Cancel auto-follow before the next reveal frame when the user wheels up.
    if (event.type === "wheel" && event.deltaY < 0) following.current = false;
  }, []);

  const jumpToBottom = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    hideArrow();
    following.current = true;
    if (reducedMotion() || typeof element.scrollTo !== "function" || nearBottom(element)) {
      jumping.current = false;
      scrollInstantly();
      return;
    }
    jumping.current = true;
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }, [hideArrow, scrollInstantly]);

  const keepArrowVisible = useCallback(() => {
    window.clearTimeout(hideTimer.current);
  }, []);

  const releaseArrow = useCallback(() => {
    if (visibleRef.current) scheduleDismiss();
  }, [scheduleDismiss]);

  useLayoutEffect(() => {
    followLatest();
  }, [sessionId, followLatest]);

  const syncLayout = useCallback(() => {
    if (following.current && !jumping.current) scrollInstantly();
    else if (nearBottom(scrollRef.current)) {
      following.current = true;
      hideArrow();
    }
  }, [hideArrow, scrollInstantly]);

  useLayoutEffect(() => {
    syncLayout();
  }, [lastMessageId, busy, revealEnd, viewportHeight, attachmentCount, syncLayout]);

  useEffect(() => clearTimers, [clearTimers]);

  return { scrollRef, arrowVisible, onScroll, onScrollIntent, followLatest, jumpToBottom, keepArrowVisible, releaseArrow, syncLayout };
}
