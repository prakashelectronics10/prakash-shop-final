import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Mic, Paperclip, Send, X } from "lucide-react";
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

const WAVE_BAR_COUNT_DESKTOP = 48;
const WAVE_BAR_COUNT_MOBILE = 24;
const WAVE_MIN = 0.08;
const TEXTAREA_MIN_PX = 44;
/** ~4 lines at 1rem / 1.45 line-height + vertical padding */
const TEXTAREA_MAX_PX = 110;
const KEYBOARD_OPEN_THRESHOLD = 120;
const KEYBOARD_CLOSED_THRESHOLD = 64;

function getWaveBarCount() {
  if (typeof window === "undefined") return WAVE_BAR_COUNT_DESKTOP;
  return window.innerWidth <= 640 ? WAVE_BAR_COUNT_MOBILE : WAVE_BAR_COUNT_DESKTOP;
}

function createIdleWave(count = getWaveBarCount()) {
  return Array.from({ length: count }, () => WAVE_MIN);
}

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
  disabled = false,
  busy = false,
  className = "",
}) {
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [showPlaceholder, setShowPlaceholder] = useState(true);
  const [isActive, setIsActive] = useState(false);
  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [textareaHeight, setTextareaHeight] = useState(TEXTAREA_MIN_PX);
  const [waveBarCount, setWaveBarCount] = useState(getWaveBarCount);

  const wrapperRef = useRef(null);
  const inputRef = useRef(null);
  const waveBarsRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const rafRef = useRef(0);
  const baseValueRef = useRef("");
  const waveHistoryRef = useRef(createIdleWave());
  const wavePhaseRef = useRef(0);
  const scrollCarryRef = useRef(0);
  const wantListeningRef = useRef(false);
  const restartTimerRef = useRef(0);
  const interimTextRef = useRef("");
  const lowPower = useRef(isLowPowerDevice());
  const mobileVoice = useRef(isMobileVoiceEnvironment());

  const hasText = Boolean(String(value || "").trim());
  const hasSpokenDraft = Boolean(String(interimText || "").trim()) || hasText;
  const canSubmit = hasText || hasAttachments || (listening && hasSpokenDraft);
  const expanded = isActive || hasText || hasAttachments || listening;

  const stopAudioMeters = () => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
  };

  const paintWaveBars = () => {
    const barsRoot = waveBarsRef.current;
    if (!barsRoot) return;
    const history = waveHistoryRef.current;
    const children = barsRoot.children;
    const count = history.length;
    for (let index = 0; index < count; index += 1) {
      const bar = children[index];
      if (!bar) continue;
      const level = history[index] ?? WAVE_MIN;
      const edge = Math.min(index, count - 1 - index);
      const fade = edge < 5 ? 0.35 + (edge / 5) * 0.65 : 1;
      const nextHeight = `${Math.max(8, level * 100)}%`;
      const nextOpacity = String(fade);
      if (bar.style.height !== nextHeight) bar.style.height = nextHeight;
      if (bar.style.opacity !== nextOpacity) bar.style.opacity = nextOpacity;
    }
  };

  const stopVoice = ({ userInitiated = false } = {}) => {
    if (userInitiated) wantListeningRef.current = false;
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = 0;
    }
    // Commit any leftover interim speech before tearing down.
    const leftover = String(interimTextRef.current || "").trim();
    if (leftover) {
      const nextBase = baseValueRef.current
        ? `${baseValueRef.current} ${leftover}`.trim()
        : leftover;
      baseValueRef.current = nextBase;
      onChange?.(nextBase);
    }
    interimTextRef.current = "";
    try {
      recognitionRef.current?.stop?.();
    } catch (_error) {
      // Recognition may already be stopped.
    }
    recognitionRef.current = null;
    stopAudioMeters();
    setListening(false);
    setIsActive(document.activeElement === inputRef.current);
    setInterimText("");
    waveHistoryRef.current = createIdleWave(waveBarCount);
    paintWaveBars();
  };

  const pushWaveSample = (level) => {
    const history = waveHistoryRef.current;
    history.shift();
    history.push(level);
    paintWaveBars();
  };

  const startAudioMeters = async () => {
    // Skip live AudioContext meter on low-power devices — static/fallback wave is enough.
    if (lowPower.current || !navigator.mediaDevices?.getUserMedia) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      const context = new AudioContextClass();
      const analyser = context.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.55;
      const source = context.createMediaStreamSource(stream);
      source.connect(analyser);

      audioContextRef.current = context;
      analyserRef.current = analyser;

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let lastPush = 0;

      const tick = (now) => {
        if (!analyserRef.current || !wantListeningRef.current) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          rafRef.current = 0;
          return;
        }

        analyserRef.current.getByteTimeDomainData(timeData);
        analyserRef.current.getByteFrequencyData(freqData);

        let sum = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const normalized = (timeData[i] - 128) / 128;
          sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / timeData.length);

        let bass = 0;
        const bassBins = Math.min(12, freqData.length);
        for (let i = 0; i < bassBins; i += 1) bass += freqData[i];
        bass = bass / (bassBins * 255);

        const loudness = Math.min(1, Math.max(0, rms * 4.6 + bass * 0.55));
        const shaped = loudness < 0.04
          ? WAVE_MIN
          : Math.min(1, WAVE_MIN + loudness ** 0.78 * 0.92);

        const scrollSpeed = 0.55 + shaped * 1.65;
        scrollCarryRef.current += scrollSpeed;

        while (scrollCarryRef.current >= 1) {
          scrollCarryRef.current -= 1;
          wavePhaseRef.current += 0.37;
          const texture = 0.04 * Math.sin(wavePhaseRef.current * 2.1);
          const sample = Math.max(WAVE_MIN, Math.min(1, shaped + texture));
          pushWaveSample(sample);
          lastPush = now;
        }

        if (now - lastPush > 110 && shaped <= WAVE_MIN + 0.02) {
          pushWaveSample(WAVE_MIN + Math.random() * 0.03);
          lastPush = now;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    } catch (_error) {
      waveHistoryRef.current = createIdleWave(waveBarCount);
      paintWaveBars();
    }
  };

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
    if (listening && el) el.scrollTop = el.scrollHeight;
  }, [value, interimText, listening, expanded, syncTextareaHeight]);

  useEffect(() => {
    const onResize = () => {
      const next = getWaveBarCount();
      setWaveBarCount((prev) => (prev === next ? prev : next));
    };
    let lastWidth = wrapperRef.current?.clientWidth;
    const measureWidth = () => {
      const width = wrapperRef.current?.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      syncTextareaHeight();
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureWidth) : null;
    if (wrapperRef.current) observer?.observe(wrapperRef.current);
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("resize", measureWidth, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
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
    if (!listening) return undefined;
    waveHistoryRef.current = createIdleWave(waveBarCount);
    const frame = window.requestAnimationFrame(() => paintWaveBars());
    return () => window.cancelAnimationFrame(frame);
  }, [listening, waveBarCount]);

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

  useEffect(() => () => {
    wantListeningRef.current = false;
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = 0;
    }
    try {
      recognitionRef.current?.stop?.();
    } catch (_error) {
      // ignore
    }
    recognitionRef.current = null;
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
  }, []);

  useEffect(() => {
    if (!listening) return undefined;
    const fallback = window.setInterval(() => {
      if (analyserRef.current || !wantListeningRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      wavePhaseRef.current += 0.42;
      const t = wavePhaseRef.current;
      const envelope = 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.15));
      const sample = Math.max(
        WAVE_MIN,
        Math.min(1, envelope * (0.55 + 0.45 * Math.sin(t * 2.4 + Math.random()))),
      );
      const history = waveHistoryRef.current;
      history.shift();
      history.push(sample);
      paintWaveBars();
    }, lowPower.current || mobileVoice.current ? 100 : 70);
    return () => window.clearInterval(fallback);
  }, [listening]);

  useEffect(() => {
    if (!listening) return undefined;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (rafRef.current) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = 0;
        }
        return;
      }
      if (!wantListeningRef.current || !analyserRef.current || rafRef.current) return;
      const tick = () => {
        if (!analyserRef.current || !wantListeningRef.current) return;
        if (document.visibilityState === "hidden") {
          rafRef.current = 0;
          return;
        }
        // Push a quiet sample so the loop stays alive until startAudioMeters tick resumes
        // via existing analyser — re-enter by scheduling paint-only idle frames.
        paintWaveBars();
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [listening]);

  const handleActivate = () => {
    if (disabled || busy || listening) return;
    setIsActive(true);
    if (document.activeElement !== inputRef.current) inputRef.current?.focus();
  };

  const handleSubmit = (event) => {
    event?.preventDefault?.();
    if (disabled || busy) return;

    let nextValue = String(value || "").trim();
    if (listening) {
      const leftover = String(interimTextRef.current || "").trim();
      nextValue = [baseValueRef.current, leftover].filter(Boolean).join(" ").trim() || nextValue;
      interimTextRef.current = "";
      baseValueRef.current = nextValue;
      if (nextValue) onChange?.(nextValue);
      stopVoice({ userInitiated: true });
    }

    if (!nextValue && !hasAttachments) return;
    onSubmit?.(nextValue);
  };

  const bindRecognitionHandlers = (recognition) => {
    recognition.onresult = (event) => {
      if (!wantListeningRef.current) return;

      let finalChunk = "";
      let interimChunk = "";

      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = String(result?.[0]?.transcript || "").trim();
        if (!transcript) continue;
        if (result.isFinal) finalChunk = `${finalChunk} ${transcript}`.trim();
        else interimChunk = `${interimChunk} ${transcript}`.trim();
      }

      if (finalChunk) {
        const nextBase = baseValueRef.current
          ? `${baseValueRef.current} ${finalChunk}`.trim()
          : finalChunk;
        baseValueRef.current = nextBase;
        interimTextRef.current = "";
        onChange?.(nextBase);
        setInterimText("");
      } else if (interimChunk) {
        interimTextRef.current = interimChunk;
        setInterimText(interimChunk);
      }
    };

    recognition.onerror = (event) => {
      const errorType = String(event?.error || "");
      // Keep listening through silence / network blips until the user turns mic off.
      if (errorType === "no-speech" || errorType === "aborted" || errorType === "network") {
        return;
      }
      if (errorType === "not-allowed" || errorType === "service-not-allowed") {
        setVoiceError("Microphone permission denied. Allow mic access and try again.");
        stopVoice({ userInitiated: true });
        return;
      }
      if (errorType === "audio-capture") {
        setVoiceError("Microphone unavailable. Close other apps using the mic and try again.");
        stopVoice({ userInitiated: true });
        return;
      }
      if (errorType) {
        setVoiceError("Voice typing paused. Tap the mic to continue.");
        stopVoice({ userInitiated: true });
      }
    };

    recognition.onend = () => {
      // Flush interim text when a mobile (non-continuous) session ends.
      const leftover = String(interimTextRef.current || "").trim();
      if (leftover) {
        const nextBase = baseValueRef.current
          ? `${baseValueRef.current} ${leftover}`.trim()
          : leftover;
        baseValueRef.current = nextBase;
        interimTextRef.current = "";
        onChange?.(nextBase);
        setInterimText("");
      }

      // Browsers often end recognition after a pause — restart until user stops.
      if (!wantListeningRef.current) {
        stopAudioMeters();
        setListening(false);
        setInterimText("");
        waveHistoryRef.current = createIdleWave(waveBarCount);
        return;
      }

      const restartDelay = mobileVoice.current ? 280 : 120;
      if (restartTimerRef.current) window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = window.setTimeout(() => {
        if (!wantListeningRef.current || !recognitionRef.current) return;
        try {
          recognitionRef.current.start();
        } catch (_error) {
          if (!wantListeningRef.current) return;
          restartTimerRef.current = window.setTimeout(() => {
            try {
              recognitionRef.current?.start?.();
            } catch (_retryError) {
              setVoiceError("Voice typing paused. Tap the mic to continue.");
              stopVoice({ userInitiated: true });
            }
          }, 400);
        }
      }, restartDelay);
    };
  };

  const toggleVoice = async () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceError("Voice typing is not supported in this browser. Try Chrome on Android, or Edge.");
      return;
    }

    if (listening || wantListeningRef.current) {
      stopVoice({ userInitiated: true });
      return;
    }

    setVoiceError("");
    setIsActive(true);
    baseValueRef.current = String(value || "").trim();
    interimTextRef.current = "";
    setInterimText("");
    waveHistoryRef.current = createIdleWave(waveBarCount);
    scrollCarryRef.current = 0;
    wantListeningRef.current = true;
    window.requestAnimationFrame(() => paintWaveBars());

    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    // continuous:true often breaks transcription on mobile Chrome / Safari.
    recognition.continuous = !mobileVoice.current;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;
    bindRecognitionHandlers(recognition);

    try {
      // Desktop: live wave via getUserMedia. Mobile: skip — exclusive mic lock
      // blocks SpeechRecognition from hearing the user.
      if (!mobileVoice.current) {
        await startAudioMeters();
      }
      setListening(true);
      recognition.start();
    } catch (_error) {
      setVoiceError("Unable to start voice typing right now. Check mic permission and try again.");
      stopVoice({ userInitiated: true });
    }
  };

  const displayValue = listening && interimText
    ? `${baseValueRef.current ? `${baseValueRef.current} ` : ""}${interimText}`
    : value;

  return (
    <div
      ref={wrapperRef}
      className={`pulse-ai-input ${expanded ? "expanded" : "collapsed"} ${listening ? "listening" : ""} ${canSubmit ? "has-submit" : ""} ${hasText ? "has-draft" : ""} ${className}`}
      style={{ "--pulse-field-height": `${textareaHeight}px` }}
      onClick={handleActivate}
      role="group"
      aria-label="Pulse AI message composer"
    >
      <div className="pulse-ai-input-inner">
        <div className="pulse-ai-input-row">
          <button
            ref={attachButtonRef}
            className="pulse-ai-icon-btn attach"
            title="Attach image"
            type="button"
            tabIndex={0}
            disabled={disabled || busy || listening}
            onClick={(event) => {
              event.stopPropagation();
              onAttach?.();
            }}
          >
            <Paperclip size={20} />
          </button>

          <div className={`pulse-ai-field ${listening ? "is-listening" : ""}`}>
            {listening ? (
              <div className="pulse-voice-wave" aria-hidden="true">
                <div className="pulse-voice-wave-track">
                  <div className="pulse-voice-wave-bars" ref={waveBarsRef}>
                    {Array.from({ length: waveBarCount }, (_, index) => (
                      <span
                        key={`wave-${index}`}
                        className="pulse-voice-bar"
                        style={{ height: "8%" }}
                      />
                    ))}
                  </div>
                </div>
                <button
                  className="pulse-voice-cancel"
                  type="button"
                  title="Stop voice typing"
                  aria-label="Stop voice typing"
                  onClick={(event) => {
                    event.stopPropagation();
                    stopVoice({ userInitiated: true });
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            ) : null}

            <textarea
              ref={inputRef}
              value={displayValue}
              disabled={disabled || busy}
              readOnly={listening}
              rows={1}
              onChange={(event) => {
                if (listening) return;
                onChange?.(event.target.value);
              }}
              onFocus={handleActivate}
              onBlur={() => setIsActive(false)}
              placeholder={expanded && !listening ? "Message Pulse AI" : ""}
              onKeyDown={(event) => {
                if (listening) return;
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
              aria-live={listening ? "polite" : undefined}
              autoComplete="off"
              spellCheck
            />

            {!expanded && !listening ? (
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

          <button
            className={`pulse-ai-icon-btn mic ${listening ? "active" : ""}`}
            title={listening ? "Stop voice typing" : "Start voice typing"}
            type="button"
            tabIndex={0}
            aria-pressed={listening}
            disabled={disabled || busy}
            onClick={(event) => {
              event.stopPropagation();
              toggleVoice();
            }}
          >
            <Mic size={20} />
          </button>

          <button
            className="pulse-ai-send"
            title="Send"
            type="button"
            tabIndex={canSubmit ? 0 : -1}
            aria-hidden={!canSubmit}
            disabled={disabled || busy || !canSubmit}
            onClick={(event) => {
              event.stopPropagation();
              handleSubmit(event);
            }}
          >
            <Send size={18} />
          </button>
        </div>

        {voiceError ? <div className="pulse-ai-voice-error">{voiceError}</div> : null}
      </div>
    </div>
  );
}

export default AIChatInput;
