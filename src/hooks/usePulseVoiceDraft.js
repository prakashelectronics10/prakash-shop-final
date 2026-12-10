import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../api/client";
import { createPcmCapture } from "./pulsePcmCapture";

const MAX_RECORDING_MS = 120000;
const MAX_BYTES = 4 * 1024 * 1024;
const FORMATS = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
const joinDraft = (base, speech) => [base, speech].filter(Boolean).join(" ").trim();

function releaseAudio(session) {
  if (!session) return;
  clearTimeout(session.timer);
  clearTimeout(session.restart);
  session.capture?.close();
  session.capture = null;
  session.stream?.getTracks().forEach((track) => track.stop());
  session.context?.close()?.catch(() => {});
  session.analyser = null;
  session.context = null;
  session.stream = null;
}

function discard(session) {
  if (!session) return;
  session.cancelled = true;
  session.request?.abort();
  for (const recorder of session.recorders || []) {
    if (recorder.state !== "inactive") {
      try { recorder.stop(); } catch (_) { /* already stopped */ }
    }
  }
  try { session.recognition?.abort?.(); } catch (_) { /* already stopped */ }
  releaseAudio(session);
}

function readAudio(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** True amplitude from one microphone stream; no second competing mic capture. */
export function audioLevel(samples) {
  let sum = 0;
  for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return Math.min(1, Math.pow(Math.max(0, (rms - 0.012) * 5), 0.75));
}

function failureMessage(err) {
  if (err?.status === 429) return "Too many voice requests. Please wait a minute and try again.";
  if (err?.status === 422) return "No clear speech detected. Please speak again.";
  if (err?.status === 413) return "Recording is too large. Please record a shorter message.";
  return "Could not transcribe your recording. Please try again.";
}

export function usePulseVoiceDraft({ value, onChange, onSubmit, hasAttachments, disabled }) {
  const [phase, setPhase] = useState("idle");
  const [speech, setSpeech] = useState("");
  const [error, setError] = useState("");
  const [checkpointing, setCheckpointing] = useState(false);
  const active = useRef(null);
  const latest = useRef(null);
  latest.current = { value, onChange, onSubmit, hasAttachments, disabled };
  const isCurrent = (session) => active.current === session && !session.cancelled;

  const cancel = useCallback(() => {
    const session = active.current;
    active.current = null;
    discard(session);
    setPhase("idle");
    setSpeech("");
    setError("");
    setCheckpointing(false);
  }, []);

  useEffect(() => () => {
    const session = active.current;
    active.current = null;
    discard(session);
  }, []);

  // Busy/disabled chat must never receive a late transcript.
  useEffect(() => {
    if (disabled && active.current) cancel();
  }, [disabled, cancel]);

  const complete = (session, failure = "") => {
    if (!isCurrent(session)) return;
    active.current = null;
    discard(session);
    setPhase("idle");
    setSpeech("");
    setCheckpointing(false);
    if (failure) {
      setError(failure);
      return; // preserve typed text and successful checkpoints; never send on failure
    }
    setError("");
    latest.current.onChange?.(session.draft);
    if (session.send && !latest.current.disabled && (session.draft || latest.current.hasAttachments)) {
      latest.current.onSubmit?.(session.draft);
    }
  };

  // Each segment is independent. Only successful segments are removed from
  // the queue, so retries never resend audio that was already committed.
  const processQueue = async (session) => {
    if (!isCurrent(session) || session.processing) return;
    session.processing = true;
    let failure = "";
    while (session.pending.length && isCurrent(session)) {
      const blob = session.pending[0];
      try {
        if (blob.size > MAX_BYTES) throw Object.assign(new Error("Audio too large"), { status: 413 });
        const base64 = await readAudio(blob);
        if (!isCurrent(session)) return;
        const controller = new AbortController();
        session.request = controller;
        const timer = setTimeout(() => controller.abort(), 42000);
        let result;
        try {
          result = await apiRequest("/science-ai/transcribe", {
            method: "POST", signal: controller.signal,
            body: JSON.stringify({ base64, mimeType: blob.type }),
          });
        } finally {
          clearTimeout(timer);
          session.request = null;
        }
        if (!isCurrent(session)) return;
        const transcript = String(result.data?.transcript || "").trim();
        if (!transcript) throw Object.assign(new Error("No speech"), { status: 422 });
        session.pending.shift();
        session.draft = joinDraft(session.draft, transcript);
        session.hasTranscript = true;
        failure = "";
        latest.current.onChange?.(session.draft);
        setError("");
      } catch (err) {
        if (!isCurrent(session)) return;
        if (err?.status === 422) {
          // A silent/unclear tail must not block a previously committed draft.
          session.pending.shift();
          if (!session.hasTranscript) failure = failureMessage(err);
          continue;
        }
        failure = failureMessage(err);
        break; // retain uncommitted audio for another tap while recording
      }
    }
    if (!isCurrent(session)) return;
    session.processing = false;
    if (session.stopping && session.finalCaptured) {
      complete(session, session.pending.length ? failure || failureMessage() : session.hasTranscript ? "" : failure || "No clear speech detected. Please try again.");
    } else {
      setCheckpointing(Boolean(session.capturing));
      if (failure) setError(failure);
    }
  };

  // Fallback when a browser has MediaRecorder but no usable PCM node.
  // Each recorder produces its own complete container; the mic stream stays
  // open and the next recorder starts immediately at the checkpoint.
  const startRecorder = (session) => {
    const Recorder = window.MediaRecorder;
    const mimeType = FORMATS.find((format) => Recorder.isTypeSupported?.(format));
    const recorder = new Recorder(session.stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
    const chunks = [];
    let bytes = 0;
    let resolveSegment;
    let rejectSegment;
    const segment = new Promise((resolve, reject) => {
      resolveSegment = resolve;
      rejectSegment = reject;
    });
    // Unexpected recorder errors may occur before a checkpoint awaits this.
    segment.catch(() => {});
    session.recorders.add(recorder);
    session.recorder = recorder;
    session.segment = segment;
    recorder.ondataavailable = (event) => {
      if (!isCurrent(session) || !event.data?.size) return;
      bytes += event.data.size;
      if (bytes <= MAX_BYTES) chunks.push(event.data);
    };
    recorder.onerror = () => {
      rejectSegment(new Error("Recording interrupted"));
      if (isCurrent(session)) complete(session, "Recording stopped unexpectedly. Please try again.");
    };
    recorder.onstop = () => {
      session.recorders.delete(recorder);
      if (bytes > MAX_BYTES) rejectSegment(Object.assign(new Error("Audio too large"), { status: 413 }));
      else resolveSegment(chunks.length ? new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }) : null);
      if (isCurrent(session) && !session.stopping && session.recorder === recorder) {
        complete(session, "Recording stopped unexpectedly. Please try again.");
      }
    };
    recorder.start(250);
    return recorder;
  };

  const takeAudio = async (session, final) => {
    if (session.capture) return session.capture.take();
    if (!session.recorder) return null;
    const recorder = session.recorder;
    const segment = session.segment;
    // Detach before stop so even browsers firing onstop synchronously don't
    // mistake a checkpoint for unexpected loss of microphone access.
    session.recorder = null;
    if (recorder.state !== "inactive") recorder.stop();
    if (!final) startRecorder(session);
    let timer;
    try {
      return await Promise.race([segment, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Audio segment could not finish")), 5000);
      })]);
    } finally { clearTimeout(timer); }
  };

  const captureSegment = async (session, final = false) => {
    if (!isCurrent(session)) return;
    if (session.capturing) {
      if (final) {
        // Stop/send during an already running checkpoint: finish that cut,
        // then collect the remaining tail, not the same segment twice.
        session.finalRequested = true;
      }
      return;
    }
    session.capturing = true;
    if (!final) setCheckpointing(true);
    try {
      const blob = await takeAudio(session, final);
      if (!isCurrent(session)) return;
      if (blob?.size) session.pending.push(blob);
    } catch (err) {
      if (!isCurrent(session)) return;
      complete(session, failureMessage(err));
      return;
    }
    if (!isCurrent(session)) return;
    session.capturing = false;
    if (final) {
      session.finalCaptured = true;
      releaseAudio(session);
    }
    if (session.finalRequested && !final) {
      session.finalRequested = false;
      void captureSegment(session, true);
    }
    void processQueue(session);
  };

  // Native speech recognition remains a fallback for browsers without audio
  // capture. Track the current recognition cycle by result index rather than
  // appending repeated interim results.
  const nativeText = (session) => joinDraft(session.nativeFinal, session.nativeResults.join(" "));
  const commitNative = (session) => {
    session.draft = joinDraft(session.base, nativeText(session));
    latest.current.onChange?.(session.draft);
    setSpeech("");
  };

  const checkpoint = () => {
    const session = active.current;
    if (!session || session.stopping || session.capturing || session.processing || latest.current.disabled) return;
    setError("");
    if (session.recognition) {
      session.nativeCheckpoint = true;
      commitNative(session);
      return;
    }
    if (session.capture || session.recorder) void captureSegment(session);
  };

  const stop = (send = false) => {
    const session = active.current;
    if (!session || session.stopping) return;
    session.stopping = true;
    session.send = send;
    clearTimeout(session.timer);
    clearTimeout(session.restart);
    setPhase("transcribing");
    if (session.capture || session.recorder || session.capturing) {
      void captureSegment(session, true);
    } else if (session.recognition) {
      const finishNative = () => {
        commitNative(session);
        complete(session);
      };
      session.timer = setTimeout(finishNative, 3000);
      if (!session.recognizing) finishNative();
      else {
        try { session.recognition.stop(); }
        catch (_) { finishNative(); }
      }
    } else cancel();
  };

  const startNative = (session) => {
    if (!isCurrent(session)) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      complete(session, "Voice typing is unavailable. Check microphone permission or try another browser.");
      return;
    }
    const recognition = new Recognition();
    session.recognition = recognition;
    recognition.lang = navigator.language?.toLowerCase().startsWith("hi") ? "hi-IN" : "en-IN";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (!isCurrent(session)) return;
      session.nativeResults = Array.from(event.results, (result) => String(result?.[0]?.transcript || "").trim());
      if (session.nativeCheckpoint) commitNative(session);
      else setSpeech(nativeText(session));
    };
    recognition.onerror = (event) => {
      if (!isCurrent(session)) return;
      if (["no-speech", "aborted", "network"].includes(event.error)) return;
      complete(session, "Voice typing could not access your microphone. Please try again.");
    };
    recognition.onend = () => {
      if (!isCurrent(session)) return;
      session.recognizing = false;
      if (session.stopping) {
        commitNative(session);
        complete(session);
        return;
      }
      session.nativeFinal = nativeText(session);
      session.nativeResults = [];
      session.restart = setTimeout(() => {
        if (!isCurrent(session) || session.stopping) return;
        try { recognition.start(); session.recognizing = true; }
        catch (_) { commitNative(session); complete(session); }
      }, 200);
    };
    try {
      recognition.start();
      session.recognizing = true;
      setPhase("recording");
      session.timer = setTimeout(() => stop(), MAX_RECORDING_MS);
    } catch (_) { complete(session, "Unable to start voice typing. Please try again."); }
  };

  const start = async () => {
    if (active.current || latest.current.disabled) return;
    const base = String(latest.current.value || "").trim();
    const session = { base, draft: base, nativeFinal: "", nativeResults: [], pending: [], recorders: new Set() };
    active.current = session;
    setError("");
    setSpeech("");
    setCheckpointing(false);
    setPhase("starting");
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || !navigator.mediaDevices?.getUserMedia) {
      startNative(session);
      return;
    }
    try {
      // Resume in the original tap gesture, including Safari's audio activation.
      session.context = new AudioContext();
      session.context.resume?.()?.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1,
      } });
      if (!isCurrent(session)) { stream.getTracks().forEach((track) => track.stop()); return; }
      session.stream = stream;
      const source = session.context.createMediaStreamSource(stream);
      const analyser = session.context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      session.analyser = analyser;
      session.samples = new Uint8Array(analyser.fftSize);
      const capture = await createPcmCapture(session.context, source, () => isCurrent(session));
      if (!isCurrent(session)) { capture?.close(); return; }
      session.capture = capture;
      if (!capture) {
        if (!window.MediaRecorder) throw new Error("No supported audio recorder");
        startRecorder(session);
      }
      setPhase("recording");
      session.timer = setTimeout(() => stop(), MAX_RECORDING_MS);
    } catch (err) {
      releaseAudio(session);
      session.recorder = null;
      if (!isCurrent(session)) return;
      if (["NotAllowedError", "SecurityError"].includes(err?.name)) {
        complete(session, "Microphone permission is required for voice typing.");
      } else startNative(session);
    }
  };

  const sample = useCallback(() => {
    const session = active.current;
    if (!session?.analyser) return 0; // no fabricated volume on older browsers
    session.analyser.getByteTimeDomainData(session.samples);
    return audioLevel(session.samples);
  }, []);

  return { phase, speech, error, checkpointing, start, stop, cancel, checkpoint, sample };
}
