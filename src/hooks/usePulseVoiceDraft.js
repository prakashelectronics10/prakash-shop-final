import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../api/client";

const MAX_RECORDING_MS = 120000;
const MAX_BYTES = 4 * 1024 * 1024;
const FORMATS = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
const joinDraft = (base, speech) => [base, speech].filter(Boolean).join(" ").trim();

function releaseAudio(session) {
  if (!session) return;
  clearTimeout(session.timer);
  clearTimeout(session.restart);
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
  if (session.recorder && session.recorder.state !== "inactive") {
    try { session.recorder.stop(); } catch (_) { /* already stopped */ }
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

export function usePulseVoiceDraft({ value, onChange, onSubmit, hasAttachments, disabled }) {
  const [phase, setPhase] = useState("idle");
  const [speech, setSpeech] = useState("");
  const [error, setError] = useState("");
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

  const complete = (session, transcript, failure = "") => {
    if (!isCurrent(session)) return;
    active.current = null;
    releaseAudio(session);
    setPhase("idle");
    setSpeech("");
    if (failure) {
      setError(failure);
      return; // preserve the existing typed draft, never send on failure
    }
    const next = joinDraft(session.base, String(transcript || "").trim());
    latest.current.onChange?.(next);
    if (session.send && !latest.current.disabled && (next || latest.current.hasAttachments)) {
      latest.current.onSubmit?.(next);
    }
  };

  const stop = (send = false) => {
    const session = active.current;
    if (!session || session.stopping) return;
    session.stopping = true;
    session.send = send;
    clearTimeout(session.timer);
    clearTimeout(session.restart);
    setPhase("transcribing");
    if (session.recorder) {
      try {
        if (session.recorder.state !== "inactive") session.recorder.stop();
      } catch (_) {
        complete(session, "", "Unable to finish recording. Please try again.");
      }
      // Release mic immediately; recorder's final data/onstop still flushes.
      releaseAudio(session);
      if (isCurrent(session)) session.timer = setTimeout(() => complete(session, "", "Recording could not finish. Please try again."), 5000);
    } else if (session.recognition) {
      // Recognition can report a final result after stop(); wait for onend.
      session.timer = setTimeout(() => {
        complete(session, joinDraft(session.final, session.interim));
        try { session.recognition.abort?.(); } catch (_) { /* already stopped */ }
      }, 3000);
      if (!session.recognizing) {
        complete(session, joinDraft(session.final, session.interim));
      } else {
        try { session.recognition.stop(); }
        catch (_) { complete(session, joinDraft(session.final, session.interim)); }
      }
    } else {
      cancel();
    }
  };

  const startNative = (session) => {
    if (!isCurrent(session)) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      complete(session, "", "Voice typing is unavailable. Check microphone permission or try another browser.");
      return;
    }
    const recognition = new Recognition();
    session.recognition = recognition;
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (!isCurrent(session)) return;
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = String(result?.[0]?.transcript || "").trim();
        if (result.isFinal) session.final = joinDraft(session.final, text);
        else interim = joinDraft(interim, text);
      }
      session.interim = interim;
      setSpeech(joinDraft(session.final, interim));
    };
    recognition.onerror = (event) => {
      if (!isCurrent(session)) return;
      if (["no-speech", "aborted", "network"].includes(event.error)) return;
      complete(session, "", "Voice typing could not access your microphone. Please try again.");
      try { recognition.abort?.(); } catch (_) { /* already stopped */ }
    };
    recognition.onend = () => {
      if (!isCurrent(session)) return;
      session.recognizing = false;
      if (session.stopping) {
        complete(session, joinDraft(session.final, session.interim));
        return;
      }
      session.final = joinDraft(session.final, session.interim);
      session.interim = "";
      session.restart = setTimeout(() => {
        if (!isCurrent(session) || session.stopping) return;
        try { recognition.start(); session.recognizing = true; }
        catch (_) { complete(session, joinDraft(session.final, session.interim)); }
      }, 200);
    };
    try {
      recognition.start();
      session.recognizing = true;
      setPhase("recording");
      session.timer = setTimeout(() => stop(), MAX_RECORDING_MS);
    } catch (_) { complete(session, "", "Unable to start voice typing. Please try again."); }
  };

  const start = async () => {
    if (active.current || latest.current.disabled) return;
    const session = { base: String(latest.current.value || "").trim(), final: "", interim: "", chunks: [], bytes: 0 };
    active.current = session;
    setError("");
    setSpeech("");
    setPhase("starting");
    const Recorder = window.MediaRecorder;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!Recorder || !AudioContext || !navigator.mediaDevices?.getUserMedia) {
      startNative(session);
      return;
    }
    try {
      // Resume in the original tap gesture, including Safari's audio activation.
      session.context = new AudioContext();
      session.context.resume?.()?.catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      } });
      if (!isCurrent(session)) { stream.getTracks().forEach((track) => track.stop()); return; }
      session.stream = stream;
      const mimeType = FORMATS.find((format) => Recorder.isTypeSupported?.(format));
      const recorder = new Recorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 48000 });
      session.recorder = recorder;
      const analyser = session.context.createAnalyser();
      analyser.fftSize = 256;
      session.context.createMediaStreamSource(stream).connect(analyser);
      session.analyser = analyser;
      session.samples = new Uint8Array(analyser.fftSize);
      recorder.ondataavailable = (event) => {
        if (!isCurrent(session) || !event.data?.size) return;
        session.bytes += event.data.size;
        if (session.bytes > MAX_BYTES) {
          discard(session);
          active.current = null;
          setPhase("idle");
          setError("Recording is too large. Please record a shorter message.");
          return;
        }
        session.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (!isCurrent(session)) return;
        discard(session);
        active.current = null;
        setPhase("idle");
        setError("Recording stopped unexpectedly. Please try again.");
      };
      recorder.onstop = async () => {
        if (!isCurrent(session)) return;
        releaseAudio(session);
        session.stopping = true;
        setPhase("transcribing");
        try {
          const blob = new Blob(session.chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
          session.chunks = [];
          if (!blob.size) throw new Error("No sound recorded. Please try again.");
          const base64 = await readAudio(blob);
          if (!isCurrent(session)) return;
          const controller = new AbortController();
          session.request = controller;
          session.timer = setTimeout(() => controller.abort(), 42000);
          const result = await apiRequest("/science-ai/transcribe", {
            method: "POST", signal: controller.signal,
            body: JSON.stringify({ base64, mimeType: blob.type }),
          });
          const transcript = String(result.data?.transcript || "").trim();
          if (!transcript) throw new Error("No speech detected. Please try again.");
          complete(session, transcript);
        } catch (err) {
          complete(session, "", err?.status === 429 ? "Too many voice requests. Please try again in a minute." : "Could not transcribe your recording. Please try again.");
        }
      };
      recorder.start(250);
      setPhase("recording");
      session.timer = setTimeout(() => stop(), MAX_RECORDING_MS);
    } catch (err) {
      releaseAudio(session);
      session.recorder = null;
      if (!isCurrent(session)) return;
      if (["NotAllowedError", "SecurityError"].includes(err?.name)) {
        complete(session, "", "Microphone permission is required for voice typing.");
      } else {
        startNative(session);
      }
    }
  };

  const sample = useCallback(() => {
    const session = active.current;
    if (!session?.analyser) return 0; // no fabricated volume on older browsers
    session.analyser.getByteTimeDomainData(session.samples);
    return audioLevel(session.samples);
  }, []);

  return { phase, speech, error, start, stop, cancel, sample };
}
