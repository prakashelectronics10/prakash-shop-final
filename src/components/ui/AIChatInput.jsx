import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { LoaderCircle, Mic, Paperclip, Send, Square, X } from "lucide-react";
import { usePulseVoiceDraft } from "../../hooks/usePulseVoiceDraft";
import { PulseVoiceWave } from "./PulseVoiceWave";
import { PulseAttachmentStrip } from "./PulseAttachmentStrip";
import "./AIChatInput.css";

const PLACEHOLDERS = [
  "Ask Pulse AI anything...",
  "Find electronics & electrical products",
  "Need help with wiring accessories?",
  "Compare products before you buy",
  "Troubleshoot electronic devices",
  "Get expert repair guidance",
  "Choose the right wire, MCB or switch",
  "Find the perfect electrical solution",
];

const TEXTAREA_MIN_PX = 44;
const TEXTAREA_MAX_PX = 110;
const KEYBOARD_OPEN_THRESHOLD = 120;
const KEYBOARD_CLOSED_THRESHOLD = 64;

function isLowPowerDevice() {
  if (typeof navigator === "undefined") return false;
  const memory = Number(navigator.deviceMemory || 0);
  const cores = Number(navigator.hardwareConcurrency || 0);
  return (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4);
}

/** Mobile browsers often can't share the mic between getUserMedia + SpeechRecognition. */
function isMobileVoiceEnvironment() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)")?.matches;
  const narrow = window.matchMedia?.("(max-width: 900px)")?.matches;
  const ua = String(navigator.userAgent || "");
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  return Boolean(coarse || mobileUa || (narrow && "ontouchstart" in window));
}

/**
 * Professional expandable Pulse AI composer with live voice-wave UI.
 */
export function AIChatInput({
  value = "",
  onChange,
  onSubmit,
  onAttach,
  attachButtonRef = null,
  hasAttachments = false,
  attachments = [],
  onRemoveAttachment,
  onEditAttachment,
  viewportHeight,
  disabled = false,
  busy = false,
  className = "",
}) {
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [showPlaceholder, setShowPlaceholder] = useState(true);
  const [isActive, setIsActive] = useState(false);
  const [textareaHeight, setTextareaHeight] = useState(TEXTAREA_MIN_PX);
  const wrapperRef = useRef(null);
  const inputRef = useRef(null);
  const lowPower = useRef(isLowPowerDevice());
  const mobileVoice = useRef(isMobileVoiceEnvironment());
  const voice = usePulseVoiceDraft({ value, onChange, onSubmit, hasAttachments, disabled: disabled || busy });
  const voiceActive = voice.phase !== "idle";
  const recording = voice.phase === "recording";
  const transcribing = voice.phase === "transcribing";
  const hasText = Boolean(String(value || "").trim());
  const canSubmit = hasText || hasAttachments || voiceActive;
  const expanded = isActive || hasText || hasAttachments || voiceActive;
  const displayValue = voice.speech ? [String(value || "").trim(), voice.speech].filter(Boolean).join(" ") : value;

  const syncTextareaHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const style = window.getComputedStyle(el);
    const min = Number.parseFloat(style.minHeight) || TEXTAREA_MIN_PX;
    const max = Number.parseFloat(style.maxHeight) || TEXTAREA_MAX_PX;
    const currentHeight = el.style.height;
    const scrollTop = el.scrollTop;
    el.style.height = "0px";
    const next = Math.min(max, Math.max(min, el.scrollHeight));
    el.style.height = currentHeight;
    if (scrollTop > 0) el.scrollTop = scrollTop;
    setTextareaHeight((previous) => previous === next ? previous : next);
  }, []);

  useLayoutEffect(() => {
    syncTextareaHeight();
    const el = inputRef.current;
    if (voiceActive && el) el.scrollTop = el.scrollHeight;
  }, [displayValue, voiceActive, expanded, viewportHeight, syncTextareaHeight]);

  useEffect(() => {
    let lastWidth = wrapperRef.current?.clientWidth;
    const measureWidth = () => {
      const width = wrapperRef.current?.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      syncTextareaHeight();
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureWidth) : null;
    if (wrapperRef.current) observer?.observe(wrapperRef.current);
    window.addEventListener("resize", measureWidth, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measureWidth);
    };
  }, [syncTextareaHeight]);

  // Android's Back button can dismiss the keyboard without a textarea blur.
  // Remember the unobstructed viewport, and only collapse after a real
  // keyboard-sized shrink has been observed and then restored.
  useEffect(() => {
    const viewport = window.visualViewport;
    const viewportHeight = () => viewport?.height || window.innerHeight;
    const viewportWidth = () => viewport?.width || window.innerWidth;
    let restingHeight = viewportHeight();
    let restingWidth = viewportWidth();
    let keyboardWasOpen = false;
    let frame = 0;

    const checkViewport = () => {
      frame = 0;
      if (viewport?.scale && Math.abs(viewport.scale - 1) > 0.05) return;
      const height = viewportHeight();
      const width = viewportWidth();
      if (Math.abs(width - restingWidth) > 64) {
        restingWidth = width;
        restingHeight = height;
        keyboardWasOpen = false;
        return;
      }
      restingHeight = Math.max(restingHeight, height);
      const difference = restingHeight - height;
      const keyboardSizedViewport = mobileVoice.current
        || (viewport && window.innerHeight - viewport.height >= KEYBOARD_OPEN_THRESHOLD);
      if (!keyboardWasOpen && keyboardSizedViewport && document.activeElement === inputRef.current && difference >= KEYBOARD_OPEN_THRESHOLD) {
        keyboardWasOpen = true;
      } else if (keyboardWasOpen && difference <= KEYBOARD_CLOSED_THRESHOLD) {
        keyboardWasOpen = false;
        setIsActive(false);
        // A draft or attachment still keeps the expanded layout after blur.
        if (document.activeElement === inputRef.current) inputRef.current?.blur();
      }
    };
    const scheduleViewportCheck = () => {
      if (!frame) frame = window.requestAnimationFrame(checkViewport);
    };
    viewport?.addEventListener("resize", scheduleViewportCheck, { passive: true });
    window.addEventListener("resize", scheduleViewportCheck, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", scheduleViewportCheck);
      window.removeEventListener("resize", scheduleViewportCheck);
    };
  }, []);

  useEffect(() => {
    if (disabled || busy) setIsActive(false);
  }, [disabled, busy]);

  useEffect(() => {
    if (expanded) return undefined;
    setShowPlaceholder(true);
    let revealTimer = 0;
    const interval = window.setInterval(() => {
      setShowPlaceholder(false);
      revealTimer = window.setTimeout(() => {
        setPlaceholderIndex((prev) => (prev + 1) % PLACEHOLDERS.length);
        setShowPlaceholder(true);
      }, 400);
    }, 3000);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(revealTimer);
    };
  }, [expanded]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setIsActive(false);
        if (document.activeElement === inputRef.current) inputRef.current?.blur();
      }
    };

    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  const handleActivate = () => {
    if (disabled || busy || voiceActive) return;
    setIsActive(true);
    if (document.activeElement !== inputRef.current) inputRef.current?.focus();
  };

  const handleSubmit = (event) => {
    event?.preventDefault?.();
    if (disabled || busy) return;

    if (recording) {
      voice.stop(true);
      return;
    }
    if (voiceActive) return;
    const nextValue = String(value || "").trim();
    if (!nextValue && !hasAttachments) return;
    onSubmit?.(nextValue);
  };

  return (
    <div
      ref={wrapperRef}
      className={`pulse-ai-input ${expanded ? "expanded" : "collapsed"} ${voiceActive ? "listening" : ""} ${transcribing ? "transcribing" : ""} ${canSubmit ? "has-submit" : ""} ${hasText ? "has-draft" : ""} ${className}`}
      style={{ "--pulse-field-height": `${textareaHeight}px` }}
      onClick={handleActivate}
      role="group"
      aria-label="Pulse AI message composer"
    >
      <div className="pulse-ai-input-inner">
        {attachments.length > 0 && (
          <PulseAttachmentStrip attachments={attachments} onRemove={onRemoveAttachment} onEdit={onEditAttachment} disabled={disabled || busy || voiceActive} />
        )}
        <div className="pulse-ai-input-row">
          {voiceActive ? (
            <button className="pulse-ai-icon-btn attach pulse-voice-cancel" type="button"
              aria-label="Cancel voice typing" title="Cancel voice typing"
              onClick={(event) => { event.stopPropagation(); voice.cancel(); setIsActive(document.activeElement === inputRef.current); }}>
              <X size={20} />
            </button>
          ) : <button
            ref={attachButtonRef}
            className="pulse-ai-icon-btn attach"
            title="Attach image"
            type="button"
            tabIndex={0}
            disabled={disabled || busy || voiceActive}
            onClick={(event) => {
              event.stopPropagation();
              onAttach?.();
            }}
          >
            <Paperclip size={20} />
          </button>}

          <div className="pulse-ai-field">
            <textarea
              ref={inputRef}
              value={displayValue}
              disabled={disabled || busy}
              readOnly={voiceActive}
              rows={1}
              onChange={(event) => {
                if (voiceActive) return;
                onChange?.(event.target.value);
              }}
              onFocus={handleActivate}
              onBlur={() => setIsActive(false)}
              placeholder={expanded && !voiceActive ? "Message Pulse AI" : ""}
              onKeyDown={(event) => {
                if (voiceActive) return;
                if (event.key === "Escape") {
                  inputRef.current?.blur();
                  return;
                }
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  handleSubmit(event);
                }
              }}
              aria-label="Message Pulse AI"
              aria-live={voiceActive ? "polite" : undefined}
              autoComplete="off"
              spellCheck
            />

            {!expanded && !voiceActive ? (
              <div className="pulse-ai-placeholder" aria-hidden="true">
                <AnimatePresence mode="wait">
                  {showPlaceholder && !hasText && (
                    <motion.span
                      key={placeholderIndex}
                      className="pulse-ai-placeholder-text"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: lowPower.current ? 0.15 : 0.28 }}
                    >
                      {PLACEHOLDERS[placeholderIndex]}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            ) : null}
          </div>

          {voiceActive && <button
            className={`pulse-voice-rail${voice.checkpointing && recording ? " is-checkpointing" : ""}`}
            type="button"
            title={voice.checkpointing ? "Transcribing while recording" : "Tap to transcribe and keep recording"}
            aria-label="Transcribe recorded audio and continue recording"
            aria-busy={voice.checkpointing && recording}
            disabled={!recording || disabled || busy || voice.checkpointing}
            onClick={(event) => { event.stopPropagation(); voice.checkpoint(); }}
          >
            <PulseVoiceWave recording={recording} sample={voice.sample} />
            {voice.checkpointing && recording && <LoaderCircle className="pulse-voice-checkpoint-spinner pulse-voice-spinner" size={16} aria-hidden="true" />}
          </button>}
          <button
            className={`pulse-ai-icon-btn mic ${voiceActive ? "pulse-voice-stop" : ""}`}
            title={transcribing ? "Transcribing audio" : voiceActive ? "Stop voice typing" : "Start voice typing"}
            type="button"
            aria-label={transcribing ? "Transcribing audio" : voiceActive ? "Stop voice typing" : "Start voice typing"}
            aria-pressed={voiceActive}
            disabled={disabled || busy || transcribing || voice.phase === "starting"}
            onClick={(event) => {
              event.stopPropagation();
              if (recording) { voice.stop(); setIsActive(document.activeElement === inputRef.current); }
              else if (!voiceActive) voice.start();
            }}
          >
            {transcribing || voice.phase === "starting" ? <LoaderCircle className="pulse-voice-spinner" size={20} aria-hidden="true" /> :
              recording ? <Square size={16} fill="currentColor" strokeWidth={1.8} /> : <Mic size={20} />}
          </button>
          {voiceActive && <span className="pulse-voice-status" role="status">
            {transcribing ? "Transcribing audio..." : recording ? (voice.checkpointing ? "Transcribing while recording continues" : "Recording audio. Tap waveform to transcribe.") : "Starting microphone"}
          </span>}

          <button
            className="pulse-ai-send"
            title="Send"
            type="button"
            tabIndex={canSubmit ? 0 : -1}
            aria-hidden={!canSubmit}
            disabled={disabled || busy || !canSubmit || transcribing || voice.phase === "starting"}
            onClick={(event) => {
              event.stopPropagation();
              handleSubmit(event);
            }}
          >
            <Send size={18} />
          </button>
        </div>

        {voice.error ? <div role="alert" className="pulse-ai-voice-error">{voice.error}</div> : null}
      </div>
    </div>
  );
}

export default AIChatInput;
