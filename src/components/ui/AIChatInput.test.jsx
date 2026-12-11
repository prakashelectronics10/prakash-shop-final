import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { AIChatInput } from "./AIChatInput";
import { apiRequest } from "../../api/client";
import { audioLevel } from "../../hooks/usePulseVoiceDraft";

jest.mock("../../api/client", () => ({ ...jest.requireActual("../../api/client"), apiRequest: jest.fn() }));
jest.mock("./PulseVoiceWave", () => ({ PulseVoiceWave: () => <canvas className="pulse-voice-wave" /> }));

function ControlledComposer({ initialValue = "", hasAttachments = false, ...props }) {
  const [value, setValue] = useState(initialValue);
  return <AIChatInput value={value} onChange={setValue} hasAttachments={hasAttachments} {...props} />;
}

function changeDraft(textarea, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
  setter.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function mountComposer(Component) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const viewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const viewport = Object.assign(new EventTarget(), { height: 768, width: 390, scale: 1, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  jest.useFakeTimers();
  const resize = (height, width = 390) => act(() => {
    viewport.height = height;
    viewport.width = width;
    viewport.dispatchEvent(new Event("resize"));
    jest.advanceTimersByTime(24);
  });
  return {
    container, root, resize,
    async render(element = Component) { await act(async () => root.render(element)); },
    dispose() {
      act(() => root.unmount());
      jest.useRealTimers();
      if (viewportDescriptor) Object.defineProperty(window, "visualViewport", viewportDescriptor);
      else delete window.visualViewport;
      container.remove();
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
    },
  };
}

test("empty composer is compact, expands on focus, and collapses after Android keyboard dismissal without blur", async () => {
  const fixture = mountComposer(<ControlledComposer />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    const send = composer.querySelector(".pulse-ai-send");
    expect(composer.classList.contains("collapsed")).toBe(true);
    expect(send.getAttribute("aria-hidden")).toBe("true");

    act(() => textarea.focus());
    expect(composer.classList.contains("expanded")).toBe(true);
    expect(textarea.placeholder).toBe("Message Pulse AI");
    fixture.resize(420);
    expect(composer.classList.contains("expanded")).toBe(true);
    expect(document.activeElement).toBe(textarea);

    // Mobile Back can restore the viewport but leave the input focused.
    fixture.resize(768);
    expect(composer.classList.contains("collapsed")).toBe(true);
    expect(document.activeElement).not.toBe(textarea);
    expect(send.disabled).toBe(true);

    act(() => textarea.focus());
    expect(composer.classList.contains("expanded")).toBe(true);
    act(() => textarea.blur());
    expect(composer.classList.contains("collapsed")).toBe(true);
    expect(composer.querySelector("textarea")).toBe(textarea);
  } finally {
    fixture.dispose();
  }
});

test("a typed draft remains expanded when the keyboard closes and send stays functional", async () => {
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    const send = composer.querySelector(".pulse-ai-send");
    act(() => textarea.focus());
    fixture.resize(420);
    act(() => changeDraft(textarea, "Show Bluetooth speakers"));
    expect(composer.classList.contains("has-draft")).toBe(true);
    expect(send.disabled).toBe(false);
    fixture.resize(768);
    expect(composer.classList.contains("expanded")).toBe(true);
    expect(textarea.value).toBe("Show Bluetooth speakers");
    expect(document.activeElement).not.toBe(textarea);
    expect(send.getAttribute("aria-hidden")).toBe("false");
    act(() => send.click());
    expect(onSubmit).toHaveBeenCalledWith("Show Bluetooth speakers");

    act(() => textarea.focus());
    act(() => changeDraft(textarea, ""));
    expect(composer.classList.contains("expanded")).toBe(true);
    act(() => textarea.blur());
    expect(composer.classList.contains("collapsed")).toBe(true);
    expect(send.getAttribute("aria-hidden")).toBe("true");
  } finally {
    fixture.dispose();
  }
});

test("image attachments retain an expanded composer and preserve attachment-only sending", async () => {
  const onSubmit = jest.fn();
  const onAttach = jest.fn();
  const fixture = mountComposer(<ControlledComposer hasAttachments onSubmit={onSubmit} onAttach={onAttach} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    expect(composer.classList.contains("expanded")).toBe(true);
    act(() => textarea.focus());
    fixture.resize(420);
    fixture.resize(768);
    expect(composer.classList.contains("expanded")).toBe(true);
    act(() => composer.querySelector(".pulse-ai-send").click());
    expect(onSubmit).toHaveBeenCalledWith("");
    act(() => composer.querySelector(".pulse-ai-icon-btn.attach").click());
    expect(onAttach).toHaveBeenCalledTimes(1);
  } finally {
    fixture.dispose();
  }
});

test("an ordinary small viewport change does not collapse a focused empty composer", async () => {
  const fixture = mountComposer(<ControlledComposer />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    act(() => textarea.focus());
    fixture.resize(720);
    fixture.resize(768);
    expect(composer.classList.contains("expanded")).toBe(true);
    expect(document.activeElement).toBe(textarea);
  } finally {
    fixture.dispose();
  }
});

test("voice typing still opens the expanded waveform and returns to compact when stopped empty", async () => {
  const oldSpeechRecognition = window.SpeechRecognition;
  const start = jest.fn();
  const stop = jest.fn();
  window.SpeechRecognition = class {
    start() { start(); }
    stop() { stop(); this.onend?.(); }
  };
  const fixture = mountComposer(<ControlledComposer />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const mic = composer.querySelector(".pulse-ai-icon-btn.mic");
    await act(async () => mic.click());
    expect(start).toHaveBeenCalledTimes(1);
    expect(composer.classList.contains("listening")).toBe(true);
    expect(composer.classList.contains("expanded")).toBe(true);
    expect(composer.querySelector(".pulse-voice-wave")).not.toBeNull();
    expect(composer.querySelector("textarea").readOnly).toBe(true);

    await act(async () => mic.click());
    expect(stop).toHaveBeenCalledTimes(1);
    expect(composer.classList.contains("collapsed")).toBe(true);
    expect(composer.querySelector("textarea").readOnly).toBe(false);
  } finally {
    fixture.dispose();
    window.SpeechRecognition = oldSpeechRecognition;
  }
});


test("real audio amplitude responds to silence, quiet speech and louder speech", () => {
  expect(audioLevel(new Uint8Array(32).fill(128))).toBe(0);
  const quiet = audioLevel(Uint8Array.from([123, 133, 124, 132]));
  const loud = audioLevel(Uint8Array.from([80, 176, 72, 184]));
  expect(quiet).toBeGreaterThan(0);
  expect(loud).toBeGreaterThan(quiet);
  expect(loud).toBeLessThanOrEqual(1);
});

function mockRecorder({ pcm = false } = {}) {
  const originals = {
    recorder: window.MediaRecorder,
    reader: window.FileReader,
    context: window.AudioContext,
    media: Object.getOwnPropertyDescriptor(navigator, "mediaDevices"),
  };
  window.FileReader = class {
    readAsDataURL() { this.result = "data:audio/webm;base64,GkXfowE="; queueMicrotask(() => this.onload()); }
  };
  const trackStop = jest.fn();
  const audioClose = jest.fn().mockResolvedValue();
  const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
  let recorder;
  const processor = { connect: jest.fn(), disconnect: jest.fn() };
  window.MediaRecorder = class {
    static isTypeSupported() { return true; }
    constructor(_stream, opts) { recorder = this; this.mimeType = opts.mimeType; this.state = "inactive"; }
    start() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob([new Uint8Array([26, 69, 223, 163, 1])], { type: this.mimeType }) });
      this.onstop?.();
    }
  };
  window.AudioContext = class {
    constructor() {
      if (pcm) {
        this.sampleRate = 48000;
        this.createGain = () => ({ gain: { value: 1 }, connect: jest.fn(), disconnect: jest.fn() });
        this.createScriptProcessor = () => processor;
      }
    }
    createAnalyser() { return { fftSize: 256, getByteTimeDomainData: (data) => data.fill(128) }; }
    createMediaStreamSource() { return { connect: jest.fn() }; }
    close() { return audioClose(); }
    resume() { return Promise.resolve(); }
  };
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  return {
    getUserMedia, trackStop, audioClose, processor,
    get recorder() { return recorder; },
    restore() {
      window.MediaRecorder = originals.recorder;
      window.FileReader = originals.reader;
      window.AudioContext = originals.context;
      if (originals.media) Object.defineProperty(navigator, "mediaDevices", originals.media);
      else delete navigator.mediaDevices;
    },
  };
}

async function flushRecording() {
  await act(async () => { jest.runAllTicks(); await Promise.resolve(); });
}

test("records using only one microphone, shows loader until final transcript, then appends once", async () => {
  const audio = mockRecorder();
  let finish;
  apiRequest.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer initialValue="Existing draft" onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    const mic = composer.querySelector(".mic");
    await act(async () => mic.click());
    expect(audio.getUserMedia).toHaveBeenCalledTimes(1);
    expect(composer.querySelector(".pulse-voice-rail")).not.toBeNull();
    expect(composer.querySelector(".pulse-voice-cancel")).not.toBeNull();
    expect(textarea.readOnly).toBe(true);
    await act(async () => mic.click());
    expect(composer.classList.contains("transcribing")).toBe(true);
    expect(mic.querySelector(".pulse-voice-spinner")).not.toBeNull();
    expect(composer.querySelector(".pulse-ai-send").disabled).toBe(true);
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
    expect(audio.audioClose).toHaveBeenCalledTimes(1);
    await flushRecording();
    expect(apiRequest).toHaveBeenCalledWith("/science-ai/transcribe", expect.objectContaining({
      method: "POST", body: expect.stringContaining("audio/webm"), signal: expect.anything(),
    }));
    expect(textarea.value).toBe("Existing draft");
    await act(async () => finish({ data: { transcript: "Bluetooth speakers" } }));
    expect(textarea.value).toBe("Existing draft Bluetooth speakers");
    expect(textarea.readOnly).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => composer.querySelector(".pulse-ai-send").click());
    expect(onSubmit).toHaveBeenCalledWith("Existing draft Bluetooth speakers");
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("cancel during recording or transcription preserves draft and suppresses late results", async () => {
  const audio = mockRecorder();
  let finish;
  apiRequest.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer initialValue="Keep this" onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-voice-cancel").click());
    expect(apiRequest).not.toHaveBeenCalled();
    expect(textarea.value).toBe("Keep this");
    expect(textarea.readOnly).toBe(false);
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    expect(composer.classList.contains("transcribing")).toBe(true);
    await flushRecording();
    const signal = apiRequest.mock.calls[0][1].signal;
    await act(async () => composer.querySelector(".pulse-voice-cancel").click());
    expect(signal.aborted).toBe(true);
    await act(async () => finish({ data: { transcript: "late response" } }));
    expect(textarea.value).toBe("Keep this");
    expect(onSubmit).not.toHaveBeenCalled();
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("send while recording waits for transcription and sends exact merged draft", async () => {
  const audio = mockRecorder();
  apiRequest.mockResolvedValueOnce({ data: { transcript: "speaker please" } });
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer initialValue="Show a" onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    expect(onSubmit).not.toHaveBeenCalled();
    await flushRecording();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("Show a speaker please");
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("transcription failure restores editable draft without sending", async () => {
  const audio = mockRecorder();
  apiRequest.mockRejectedValueOnce(new Error("offline"));
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer initialValue="Keep me" onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("Keep me");
    expect(composer.querySelector("textarea").readOnly).toBe(false);
    expect(composer.querySelector('[role="alert"]').textContent).toContain("Could not transcribe");
    expect(onSubmit).not.toHaveBeenCalled();
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("each uploaded image is in the composer above the textarea; open correct image and remove independently", async () => {
  const images = [
    { id: "a", name: "fan.png", preview: "data:image/png;base64,YQ==" },
    { id: "b", name: "speaker.png", preview: "data:image/png;base64,Yg==" },
    { id: "c", name: "bulb.png", preview: "data:image/png;base64,Yw==" },
  ];
  function Attachments() {
    const [attachments, setAttachments] = useState(images);
    return <ControlledComposer hasAttachments={attachments.length > 0} attachments={attachments}
      onRemoveAttachment={(id) => setAttachments((previous) => previous.filter((item) => item.id !== id))} />;
  }
  const fixture = mountComposer(<Attachments />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const strip = composer.querySelector(".pulse-attachment-strip");
    expect(strip.querySelectorAll("img")).toHaveLength(3);
    expect(strip.compareDocumentPosition(composer.querySelector("textarea")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => strip.querySelector('[aria-label="Preview speaker.png"]').click());
    const dialog = document.body.querySelector('[role="dialog"][aria-label="speaker.png"]');
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector(".lightbox-counter").textContent).toContain("2 / 3");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })));
    expect(document.body.querySelector('[role="dialog"][aria-label="bulb.png"]')).not.toBeNull();
    await act(async () => document.body.querySelector('[aria-label="Close"]').click());
    await act(async () => strip.querySelector('[aria-label="Remove speaker.png"]').click());
    expect([...strip.querySelectorAll("img")].map((img) => img.alt)).toEqual(["fan.png", "bulb.png"]);
    expect(composer.classList.contains("expanded")).toBe(true);
  } finally { fixture.dispose(); }
});

test("single uploaded image preview hides the image counter", async () => {
  const image = { id: "one", name: "fan.png", preview: "data:image/png;base64,YQ==" };
  const fixture = mountComposer(<ControlledComposer hasAttachments attachments={[image]} />);
  try {
    await fixture.render();
    await act(async () => fixture.container.querySelector('[aria-label="Preview fan.png"]').click());
    const dialog = document.body.querySelector('[role="dialog"][aria-label="fan.png"]');
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector(".lightbox-counter")).toBeNull();
    expect(dialog.querySelectorAll("button")).toHaveLength(1);
  } finally { fixture.dispose(); }
});

test("composer markup has working pen, shapes, eraser, undo and saves the selected image", async () => {
  const original = { id: "edit", name: "part.png", preview: "data:image/png;base64,YQ==", base64: "YQ==", mimeType: "image/png" };
  const editedPreview = "data:image/png;base64,YmFy";
  const onEdit = jest.fn();
  function Editable() {
    const [attachments, setAttachments] = useState([original]);
    return <ControlledComposer hasAttachments attachments={attachments} onEditAttachment={(id, edited) => {
      onEdit(id, edited);
      setAttachments((current) => current.map((item) => item.id === id ? { ...item, ...edited } : item));
    }} />;
  }
  const fixture = mountComposer(<Editable />);
  const ctx = Object.fromEntries(["clearRect", "save", "restore", "beginPath", "arc", "fill", "stroke", "moveTo", "lineTo", "rect", "ellipse", "closePath", "bezierCurveTo", "drawImage"].map((name) => [name, jest.fn()]));
  const contextSpy = jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
  const exportSpy = jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(editedPreview);
  try {
    await fixture.render();
    await act(async () => fixture.container.querySelector('[aria-label="Preview part.png"]').click());
    const viewer = document.body.querySelector(".lightbox-dialog");
    const stage = viewer.querySelector(".lightbox-image-stage");
    expect(viewer.querySelector('[aria-label="Markup"]')).not.toBeNull();
    await act(async () => stage.click());
    expect(viewer.querySelector(".lightbox-toolbar").classList.contains("is-hidden")).toBe(true);
    await act(async () => stage.click());
    await act(async () => viewer.querySelector('[aria-label="Markup"]').click());
    const editor = viewer.querySelector(".pulse-markup");
    const img = editor.querySelector("img");
    const canvas = editor.querySelector("canvas");
    const rect = { x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 240, width: 320, height: 240 };
    editor.querySelector(".pulse-markup-stage").getBoundingClientRect = () => rect;
    canvas.getBoundingClientRect = () => rect;
    Object.defineProperties(img, { naturalWidth: { value: 640 }, naturalHeight: { value: 480 } });
    await act(async () => img.dispatchEvent(new Event("load")));
    const save = [...editor.querySelectorAll("button")].find((button) => button.textContent === "Save");
    expect(save.disabled).toBe(true);
    const gesture = async (from, to) => {
      const dispatch = (type, point) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: point[0], clientY: point[1], button: 0 });
        Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "touch" } });
        canvas.dispatchEvent(event);
      };
      await act(async () => {
        dispatch("pointerdown", from);
        dispatch("pointermove", to);
        dispatch("pointerup", to);
        jest.advanceTimersByTime(20);
      });
    };
    await gesture([80, 70], [200, 160]);
    expect(save.disabled).toBe(false);
    expect(ctx.lineTo).toHaveBeenCalled();
    await act(async () => editor.querySelector('[aria-label="Shapes"]').click());
    expect(editor.querySelectorAll(".pulse-markup-shapes button")).toHaveLength(8);
    await act(async () => editor.querySelector('[aria-label="Rectangle"]').click());
    await gesture([100, 100], [230, 180]);
    expect(ctx.rect).toHaveBeenCalled();
    await act(async () => editor.querySelector('[aria-label="Eraser"]').click());
    await gesture([110, 110], [220, 170]);
    await act(async () => editor.querySelector('[aria-label="Undo"]').click());
    await act(async () => { save.click(); jest.advanceTimersByTime(40); });
    await act(async () => { jest.advanceTimersByTime(40); });
    expect(onEdit).toHaveBeenCalledWith("edit", { preview: editedPreview, base64: "YmFy", mimeType: "image/png" });
    expect(fixture.container.querySelector(".pulse-attachment-open img").src).toBe(editedPreview);
    expect(viewer.querySelector(".pulse-markup")).toBeNull();
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
  } finally { fixture.dispose(); contextSpy.mockRestore(); exportSpy.mockRestore(); }
});

test("repeat waveform taps append new transcript checkpoints without stopping the microphone", async () => {
  const audio = mockRecorder();
  let finishFirst;
  apiRequest.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockResolvedValueOnce({ data: { transcript: "do speakers" } })
    .mockResolvedValueOnce({ data: { transcript: "dikhaiye" } });
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer initialValue="Hi" onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    const textarea = composer.querySelector("textarea");
    await act(async () => composer.querySelector(".mic").click());
    const wave = composer.querySelector(".pulse-voice-rail");
    await act(async () => wave.click());
    await flushRecording();
    expect(wave.disabled).toBe(true);
    expect(composer.classList.contains("listening")).toBe(true);
    expect(composer.classList.contains("transcribing")).toBe(false);
    expect(audio.trackStop).not.toHaveBeenCalled();
    expect(audio.recorder.state).toBe("recording");
    await act(async () => finishFirst({ data: { transcript: "mujhe" } }));
    expect(textarea.value).toBe("Hi mujhe");
    expect(wave.disabled).toBe(false);
    await act(async () => wave.click());
    await flushRecording();
    expect(textarea.value).toBe("Hi mujhe do speakers");
    expect(audio.getUserMedia).toHaveBeenCalledTimes(1);
    expect(audio.trackStop).not.toHaveBeenCalled();
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    await flushRecording();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("Hi mujhe do speakers dikhaiye");
    expect(apiRequest).toHaveBeenCalledTimes(3);
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("send during an outstanding waveform transcript captures the tail and waits in audio order", async () => {
  const audio = mockRecorder();
  let first;
  let second;
  apiRequest.mockImplementationOnce(() => new Promise((resolve) => { first = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { second = resolve; }));
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer onSubmit={onSubmit} />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    await flushRecording();
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    await flushRecording();
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => first({ data: { transcript: "पहला" } }));
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("पहला");
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(onSubmit).not.toHaveBeenCalled();
    await act(async () => second({ data: { transcript: "दूसरा" } }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("पहला दूसरा");
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("checkpoint failure retains uncommitted audio for retry and does not stop recording", async () => {
  const audio = mockRecorder();
  apiRequest.mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ data: { transcript: "first segment" } })
    .mockResolvedValueOnce({ data: { transcript: "next segment" } });
  const fixture = mountComposer(<ControlledComposer initialValue="Draft" />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("Draft");
    expect(composer.querySelector('[role="alert"]').textContent).toContain("Could not transcribe");
    expect(audio.trackStop).not.toHaveBeenCalled();
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    await flushRecording();
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("Draft first segment next segment");
    expect(composer.querySelector('[role="alert"]')).toBeNull();
    expect(apiRequest).toHaveBeenCalledTimes(3);
    expect(audio.trackStop).not.toHaveBeenCalled();
    await act(async () => composer.querySelector(".pulse-voice-cancel").click());
    expect(composer.querySelector("textarea").value).toBe("Draft first segment next segment");
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("native recognition checkpoint never restarts recognition or duplicates revised results", async () => {
  const old = window.SpeechRecognition;
  let recognition;
  const start = jest.fn();
  window.SpeechRecognition = class {
    constructor() { recognition = this; }
    start() { start(); }
    stop() { this.onend?.(); }
    abort() {}
  };
  const fixture = mountComposer(<ControlledComposer initialValue="Hi" />);
  const result = (text, final = false) => Object.assign([{ transcript: text }], { isFinal: final });
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    await act(async () => recognition.onresult({ results: [result("light")] }));
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    await act(async () => recognition.onresult({ results: [result("lights", true), result("please")] }));
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    expect(composer.querySelector("textarea").value).toBe("Hi lights please");
    expect(start).toHaveBeenCalledTimes(1);
    await act(async () => composer.querySelector(".mic").click());
    expect(composer.querySelector("textarea").value).toBe("Hi lights please");
  } finally { fixture.dispose(); window.SpeechRecognition = old; }
});

test("PCM checkpoint and stop use separate WAV payloads without reinitializing or stopping capture", async () => {
  const audio = mockRecorder({ pcm: true });
  apiRequest.mockResolvedValueOnce({ data: { transcript: "पंखा" } })
    .mockResolvedValueOnce({ data: { transcript: "दिखाइए" } });
  const onSubmit = jest.fn();
  const fixture = mountComposer(<ControlledComposer onSubmit={onSubmit} />);
  const speak = () => audio.processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4800).fill(.2) } });
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    expect(audio.recorder).toBeUndefined();
    speak();
    await act(async () => composer.querySelector(".pulse-voice-rail").click());
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("पंखा");
    expect(audio.processor.disconnect).not.toHaveBeenCalled();
    expect(audio.trackStop).not.toHaveBeenCalled();
    speak();
    await act(async () => composer.querySelector(".pulse-ai-send").click());
    await flushRecording();
    expect(apiRequest.mock.calls.map(([, options]) => JSON.parse(options.body).mimeType)).toEqual(["audio/wav", "audio/wav"]);
    expect(onSubmit).toHaveBeenCalledWith("पंखा दिखाइए");
    expect(audio.getUserMedia).toHaveBeenCalledTimes(1);
    expect(audio.processor.disconnect).toHaveBeenCalledTimes(1);
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});

test("Android uses direct microphone recording even if Web Audio PCM exists or the audio context is suspended", async () => {
  const audio = mockRecorder({ pcm: true });
  const ua = Object.getOwnPropertyDescriptor(window.navigator, "userAgent");
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Linux; Android 9) Mobile Chrome" });
  apiRequest.mockResolvedValueOnce({ data: { transcript: "Mujhe pankha chahiye" } });
  const fixture = mountComposer(<ControlledComposer />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    expect(audio.recorder.state).toBe("recording");
    expect(audio.processor.onaudioprocess).toBeUndefined();
    expect(audio.getUserMedia).toHaveBeenCalledTimes(1);
    await act(async () => composer.querySelector(".mic").click());
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("Mujhe pankha chahiye");
    expect(apiRequest).toHaveBeenCalledWith("/science-ai/transcribe", expect.objectContaining({ body: expect.stringContaining("audio/webm") }));
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
  } finally {
    fixture.dispose(); audio.restore(); apiRequest.mockReset();
    if (ua) Object.defineProperty(window.navigator, "userAgent", ua);
    else delete window.navigator.userAgent;
  }
});

test("direct microphone recording still works when AudioContext is unavailable and optional constraints are rejected", async () => {
  const audio = mockRecorder();
  window.AudioContext = undefined;
  audio.getUserMedia.mockRejectedValueOnce(Object.assign(new Error("constraints"), { name: "OverconstrainedError" }));
  apiRequest.mockResolvedValueOnce({ data: { transcript: "cooler repairing" } });
  const fixture = mountComposer(<ControlledComposer />);
  try {
    await fixture.render();
    const composer = fixture.container.querySelector(".pulse-ai-input");
    await act(async () => composer.querySelector(".mic").click());
    expect(audio.getUserMedia).toHaveBeenCalledTimes(2);
    expect(audio.getUserMedia.mock.calls[1][0]).toEqual({ audio: true });
    expect(audio.recorder.state).toBe("recording");
    await act(async () => composer.querySelector(".mic").click());
    await flushRecording();
    expect(composer.querySelector("textarea").value).toBe("cooler repairing");
    expect(audio.trackStop).toHaveBeenCalledTimes(1);
  } finally { fixture.dispose(); audio.restore(); apiRequest.mockReset(); }
});
