import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { AIChatInput } from "./AIChatInput";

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
    stop() { stop(); }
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
