const PROMPT = "Start captions, then choose your meeting window.";
const statusEl = document.getElementById("status");
const avatarButton = document.getElementById("avatar");
const settingsForm = document.getElementById("settings");
const apiKeyInput = document.getElementById("api-key");
const saveButton = document.getElementById("save-key");
const alwaysOnTopInput = document.getElementById("always-on-top");
const keyHint = document.getElementById("key-hint");
const toggleButton = document.getElementById("toggle");
const opacityInput = document.getElementById("opacity");
const fontSizeSelect = document.getElementById("font-size");
const FONT_SIZES = new Set(["20", "24", "28", "36", "48"]);
const captionEl = document.getElementById("caption");
const previewLabel = document.getElementById("preview-label");
const previewEl = document.getElementById("selection-preview");
const copyButton = document.getElementById("copy");
const clearButton = document.getElementById("clear");
const captureButton = document.getElementById("capture");
const deadCaptureButton = document.getElementById("dead-capture");
const hotkeyCaptureButton = document.getElementById("hotkey-capture");
const hotkeyDeadButton = document.getElementById("hotkey-dead");
const captureKeys = document.getElementById("capture-keys");
const deadCaptureKeys = document.getElementById("dead-capture-keys");
const DEFAULT_HOTKEYS = {
  capture: "CommandOrControl+Shift+Q",
  deadCapture: "CommandOrControl+Shift+E",
};
let hotkeys = { ...DEFAULT_HOTKEYS };
let recordingHotkey = null;
const lastHotkeyAt = { capture: 0, "dead-capture": 0 };

const state = captionModel.createState();
const FRAME_SAMPLES = 1600;

let phase = "idle";
let media = null;
let leftover = new Int16Array(0);
let liveSession = 0;
let closedSession = 0;
let baseStatus = PROMPT;
let statusMode = "";
let statusTimer = 0;
let flashing = false;
let removeEventListener = () => {};

function applyStatus(message, mode) {
  const quiet = mode !== "error" && mode !== "ok";
  statusEl.classList.toggle("live", mode === "live");
  statusEl.classList.toggle("ok", mode === "ok");
  statusEl.classList.toggle("error", mode === "error");
  if (quiet) {
    statusEl.hidden = true;
    statusEl.textContent = "";
    return;
  }
  statusEl.hidden = false;
  statusEl.textContent = message;
}

function setBaseStatus(message, mode) {
  baseStatus = message;
  statusMode = mode || "";
  window.clearTimeout(statusTimer);
  applyStatus(message, statusMode);
}

function flashStatus(message) {
  flashing = true;
  applyStatus(message, "ok");
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => {
    flashing = false;
    applyStatus(baseStatus, statusMode);
  }, 1600);
}

function syncPrompt() {
  if (flashing) return;
  applyStatus(baseStatus, statusMode);
}

function showKeyHint(settings) {
  if (settings.keySource === "env" && !settings.keyHint) {
    keyHint.textContent = "Using the DEEPGRAM_API_KEY environment variable.";
    return;
  }
  if (settings.hasApiKey && settings.keyHint) {
    keyHint.textContent = `Key saved on this computer, ending in ${settings.keyHint}.`;
    return;
  }
  if (settings.hasApiKey) {
    keyHint.textContent = "Key saved on this computer.";
    return;
  }
  keyHint.textContent = "Paste the API key from your Deepgram account.";
}

function clampTransparency(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, Math.round(number)));
}

function applyFontSize(value) {
  const size = FONT_SIZES.has(String(value)) ? String(value) : "28";
  document.documentElement.style.setProperty("--caption-size", `${size}px`);
  fontSizeSelect.value = size;
}

function applyTransparency(value) {
  const amount = clampTransparency(value);
  const alpha = 1 - amount / 100;
  document.documentElement.style.setProperty("--panel-alpha", alpha.toFixed(3));
  document.documentElement.classList.toggle("is-faint", alpha < 0.72);
  opacityInput.value = String(amount);
  opacityInput.setAttribute("aria-valuetext", `${amount}% transparent`);
}

function renderControls() {
  const busy = phase !== "idle";
  toggleButton.disabled = false;
  toggleButton.classList.toggle("is-pending", phase === "connecting");
  setButtonLabel(toggleButton, phase === "listening" ? "Stop" : phase === "connecting" ? "Cancel" : "Start");
  toggleButton.setAttribute("aria-pressed", busy ? "true" : "false");
  saveButton.disabled = busy;
  apiKeyInput.disabled = busy;
}

function updatePreview() {
  const words = captionModel.visibleWords(state);
  const text = captionModel.liveText(state);
  previewEl.textContent = text;
  const empty = words.length === 0;
  copyButton.disabled = !text;
  clearButton.disabled = empty;
  captureButton.disabled = !text;
  deadCaptureButton.disabled = !captionModel.hasSkippableWords(state);
  previewLabel.textContent = text ? "Will paste the live words" : "Will copy";
  setButtonLabel(copyButton, "Copy caption");
}

function setButtonLabel(button, label) {
  const labelEl = button.querySelector(".button-label");
  if (labelEl) labelEl.textContent = label;
  else button.textContent = label;
}

function render() {
  const distance = captionEl.scrollHeight - captionEl.scrollTop - captionEl.clientHeight;
  const followTail = distance < 48;
  const words = captionModel.visibleWords(state);
  captionEl.replaceChildren();
  if (words.length) {
    words.forEach((word, index) => {
      const span = document.createElement("span");
      span.className = "word";
      span.dataset.index = String(index);
      span.textContent = word.text;
      if (word.isTentative) {
        span.classList.add("is-tentative");
        span.tabIndex = -1;
        span.setAttribute("aria-label", `${word.text}, still speaking`);
      } else {
        span.tabIndex = 0;
        span.role = "button";
        span.setAttribute("aria-label", `Keep captions from ${word.text}`);
        span.setAttribute("aria-pressed", word.isSelected ? "true" : "false");
      }
      if (word.isDead) span.classList.add("is-dead");
      if (word.isSelected) span.classList.add("is-selected");
      if (word.isActiveWord) span.classList.add("is-active");
      captionEl.appendChild(span);
    });
  }
  updatePreview();
  syncPrompt();
  if (followTail) captionEl.scrollTop = captionEl.scrollHeight;
}

function chooseWord(index) {
  const word = captionModel.visibleWords(state)[Number(index)];
  if (!word || word.isTentative) return;
  captionModel.selectSentence(state, index);
  render();
  captionEl.focus();
}

function isTypingTarget(element) {
  if (!element) return false;
  const tag = element.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || element.isContentEditable;
}

async function copyCaption() {
  const text = captionModel.liveText(state);
  if (!text) return;
  try {
    const result = await window.desktop.copyText(text);
    if (!result || !result.ok) {
      flashStatus("Could not copy.");
      return;
    }
    flashStatus("Copied the live words.");
  } catch {
    flashStatus("Could not copy.");
  }
}

function runHotkey(action) {
  const now = Date.now();
  if (now - (lastHotkeyAt[action] || 0) < 250) return;
  lastHotkeyAt[action] = now;
  if (action === "capture") captureToChatGpt();
  if (action === "dead-capture") deadCapture();
}

async function captureToChatGpt() {
  const text = captionModel.captureLive(state);
  render();
  if (!text) {
    flashStatus("No live words to capture.");
    return;
  }
  try {
    const result = await window.desktop.pasteToChatGpt(text);
    flashStatus(result && result.ok ? "Pasted live words into the composer." : "Copied the live words. Open the AI Browser, then paste.");
  } catch {
    flashStatus("Copied the live words. Open the AI Browser, then paste.");
  }
}

async function sendComposer() {
  if (!window.desktop || !window.desktop.sendComposer) {
    flashStatus("Open the AI Browser to send.");
    return;
  }
  try {
    const result = await window.desktop.sendComposer();
    flashStatus(result && result.ok ? "Sent." : "Open the AI Browser to send.");
  } catch {
    flashStatus("Open the AI Browser to send.");
  }
}

function deadCapture() {
  if (!captionModel.hasSkippableWords(state)) {
    flashStatus("No live words to skip.");
    return;
  }
  captionModel.markAllDead(state);
  render();
  flashStatus("Marked the caption as dead.");
}

function stopStream(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

async function releaseAudio() {
  const current = media;
  media = null;
  leftover = new Int16Array(0);
  if (!current) return;
  try {
    current.node.port.onmessage = null;
    current.node.disconnect();
    current.mute.disconnect();
    current.source.disconnect();
  } catch {
    // Nodes are already disconnected.
  }
  stopStream(current.stream);
  try {
    await current.context.close();
  } catch {
    // The audio device is already closed.
  }
}

function queueSamples(int16) {
  if (!int16.length || phase !== "listening") return;
  const combined = new Int16Array(leftover.length + int16.length);
  combined.set(leftover, 0);
  combined.set(int16, leftover.length);
  const usable = combined.length - (combined.length % FRAME_SAMPLES);
  if (usable < FRAME_SAMPLES) {
    leftover = combined;
    return;
  }
  const frame = combined.subarray(0, usable);
  leftover = combined.slice(usable);
  const bytes = new Uint8Array(frame.byteLength);
  bytes.set(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength));
  window.desktop.sendAudio(bytes);
}

function handlePcm(samples, sampleRate) {
  const floats = pcm.mixToMono(samples);
  queueSamples(pcm.floatTo16BitPCM(pcm.downsample(floats, sampleRate, 16000)));
}

function captureWindowsAudio() {
  return navigator.mediaDevices
    .getDisplayMedia({
      audio: true,
      video: true,
    })
    .then((stream) => {
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
      if (!stream.getAudioTracks().length) {
        stopStream(stream);
        throw new Error("Windows audio track missing");
      }
      return stream;
    });
}

async function attachAudio(stream) {
  const context = new AudioContext();
  try {
    const source = context.createMediaStreamSource(stream);
    await context.audioWorklet.addModule("audio-processor.js");
    const node = new AudioWorkletNode(context, "pcm-processor", {
      channelCount: 2,
      channelCountMode: "max",
      channelInterpretation: "discrete",
    });
    const mute = context.createGain();
    mute.gain.value = 0;
    node.port.onmessage = (event) => handlePcm(event.data, context.sampleRate);
    source.connect(node);
    node.connect(mute);
    mute.connect(context.destination);
    if (context.state === "suspended") await context.resume();
    return { stream, context, source, node, mute };
  } catch (error) {
    try {
      await context.close();
    } catch {
      // The audio device is already closed.
    }
    throw error;
  }
}

async function failStart(message, stream) {
  if (stream) stopStream(stream);
  await releaseAudio();
  await window.desktop.stopCaption();
  phase = "idle";
  renderControls();
  setBaseStatus(message, "error");
}

async function start() {
  if (phase !== "idle") return;
  phase = "connecting";
  renderControls();
  setBaseStatus(PROMPT);
  const capturePromise = captureWindowsAudio();
  const stopCapture = async () => {
    try {
      stopStream(await capturePromise);
    } catch {
      // Capture never started.
    }
  };

  const typedKey = apiKeyInput.value.trim();
  if (typedKey) {
    const saved = await window.desktop.saveSettings({
      apiKey: typedKey,
      language: "en-US",
    });
    apiKeyInput.value = "";
    showKeyHint(saved);
  }

  if (phase !== "connecting") {
    await stopCapture();
    return;
  }

  const settings = await window.desktop.getSettings();
  if (phase !== "connecting") {
    await stopCapture();
    return;
  }
  if (!settings.hasApiKey) {
    await stopCapture();
    phase = "idle";
    renderControls();
    setBaseStatus(PROMPT);
    flashStatus("Add your Deepgram API key, then start.");
    settingsForm.hidden = false;
    avatarButton.setAttribute("aria-expanded", "true");
    apiKeyInput.focus();
    return;
  }

  let stream;
  try {
    stream = await capturePromise;
  } catch {
    if (phase !== "connecting") return;
    phase = "idle";
    renderControls();
    setBaseStatus("Couldn't capture Windows audio.", "error");
    return;
  }

  if (phase !== "connecting") {
    stopStream(stream);
    return;
  }

  const started = await window.desktop.startCaption({ language: "en-US" });
  if (phase !== "connecting") {
    stopStream(stream);
    await window.desktop.stopCaption();
    return;
  }
  if (!started.ok) {
    stopStream(stream);
    phase = "idle";
    renderControls();
    setBaseStatus(started.error || "Could not connect to Deepgram.", "error");
    return;
  }

  liveSession = started.session;
  try {
    media = await attachAudio(stream);
  } catch {
    await failStart("Couldn't capture Windows audio.", stream);
    return;
  }

  if (phase !== "connecting" || closedSession === liveSession) {
    const cancelled = phase !== "connecting";
    await releaseAudio();
    await window.desktop.stopCaption();
    if (!cancelled) {
      phase = "idle";
      renderControls();
      setBaseStatus("Deepgram closed the connection.", "error");
    }
    return;
  }

  phase = "listening";
  renderControls();
  setBaseStatus(PROMPT);
}

async function stop() {
  if (phase === "idle") return;
  phase = "idle";
  liveSession = 0;
  renderControls();
  setBaseStatus(PROMPT);
  await releaseAudio();
  await window.desktop.stopCaption();
}

function handleEvent(event) {
  if (!event) return;
  if (event.type === "hotkey" && (event.action === "capture" || event.action === "dead-capture")) {
    runHotkey(event.action);
    return;
  }
  if (event.type === "transcript") {
    captionModel.applyResult(state, event.result);
    render();
    return;
  }
  if (event.type === "error") {
    phase = "idle";
    releaseAudio();
    window.desktop.stopCaption();
    renderControls();
    setBaseStatus(event.error || "Deepgram returned an error.", "error");
    return;
  }
  if (event.type === "status" && event.status === "closed") {
    closedSession = event.session;
    if (phase === "listening" && event.session === liveSession) {
      phase = "idle";
      liveSession = 0;
      releaseAudio();
      renderControls();
      setBaseStatus("Deepgram closed the connection.", "error");
    }
  }
}

document.addEventListener("copy", (event) => {
  if (isTypingTarget(document.activeElement)) return;
  if (!captionModel.hasSelection(state) && document.activeElement !== captionEl) return;
  const text = captionModel.textToCopy(state);
  if (!text) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", text);
});

avatarButton.addEventListener("click", () => {
  const willOpen = settingsForm.hidden;
  settingsForm.hidden = !willOpen;
  avatarButton.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen) apiKeyInput.focus();
});

document.addEventListener("pointerdown", (event) => {
  if (settingsForm.hidden) return;
  if (settingsForm.contains(event.target) || avatarButton.contains(event.target)) return;
  settingsForm.hidden = true;
  avatarButton.setAttribute("aria-expanded", "false");
});

function acceleratorFromEvent(event) {
  if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return "";
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("CommandOrControl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (!parts.length) return "";
  let name = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (name === " ") name = "Space";
  parts.push(name);
  return parts.join("+");
}

function matchesHotkey(event, accelerator) {
  const parts = String(accelerator || "").split("+");
  const keyName = parts[parts.length - 1];
  const needCtrl = parts.includes("CommandOrControl") || parts.includes("Ctrl");
  const needAlt = parts.includes("Alt");
  const needShift = parts.includes("Shift");
  if (needCtrl !== (event.ctrlKey || event.metaKey)) return false;
  if (needAlt !== event.altKey) return false;
  if (needShift !== event.shiftKey) return false;
  const eventKey = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return eventKey === keyName;
}

function formatHotkey(accelerator) {
  return String(accelerator || "")
    .replace("CommandOrControl", "Ctrl")
    .replaceAll("+", "+");
}

function showHotkeys() {
  const captureLabel = formatHotkey(hotkeys.capture);
  const deadLabel = formatHotkey(hotkeys.deadCapture);
  captureKeys.textContent = captureLabel;
  deadCaptureKeys.textContent = deadLabel;
  captureButton.title = captureLabel;
  deadCaptureButton.title = deadLabel;
  captureButton.setAttribute("aria-keyshortcuts", hotkeys.capture);
  deadCaptureButton.setAttribute("aria-keyshortcuts", hotkeys.deadCapture);
  hotkeyCaptureButton.textContent = captureLabel;
  hotkeyDeadButton.textContent = deadLabel;
  hotkeyCaptureButton.classList.remove("is-recording");
  hotkeyDeadButton.classList.remove("is-recording");
}

async function rememberHotkeys() {
  recordingHotkey = null;
  showHotkeys();
  if (!window.desktop || !window.desktop.saveSettings) return;
  const saved = await window.desktop.saveSettings({ hotkeys });
  if (saved && saved.hotkeys) hotkeys = { ...DEFAULT_HOTKEYS, ...saved.hotkeys };
  showHotkeys();
}

document.addEventListener("keydown", (event) => {
  if (recordingHotkey) {
    event.preventDefault();
    if (event.key === "Escape") {
      rememberHotkeys();
      return;
    }
    const accelerator = acceleratorFromEvent(event);
    if (!accelerator) return;
    const next = { ...hotkeys, [recordingHotkey]: accelerator };
    if (next.capture === next.deadCapture) {
      flashStatus("Choose a different shortcut.");
      return;
    }
    hotkeys = next;
    rememberHotkeys();
    return;
  }
  if (event.key === "Escape" && !settingsForm.hidden) {
    settingsForm.hidden = true;
    avatarButton.setAttribute("aria-expanded", "false");
    return;
  }
  if (isTypingTarget(document.activeElement)) return;
  if (event.key === "Escape" && captionModel.hasSelection(state)) {
    captionModel.clearSelection(state);
    render();
    return;
  }
  if (matchesHotkey(event, hotkeys.capture)) {
    event.preventDefault();
    runHotkey("capture");
    return;
  }
  if (matchesHotkey(event, hotkeys.deadCapture)) {
    event.preventDefault();
    runHotkey("dead-capture");
    return;
  }
  const key = event.key.toLowerCase();
  if (event.ctrlKey && !event.altKey && !event.shiftKey && key === "c") {
    event.preventDefault();
    copyCaption();
    return;
  }
});

captionEl.addEventListener("click", (event) => {
  if (suppressWordClick) {
    suppressWordClick = false;
    return;
  }
  const word = event.target.closest(".word");
  if (!word) return;
  chooseWord(word.dataset.index);
});

captionEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    if (recordingHotkey) return;
    event.preventDefault();
    sendComposer();
    return;
  }
  const word = event.target.closest(".word");
  if (!word || event.key !== " " || word.classList.contains("is-tentative")) return;
  event.preventDefault();
  const index = word.dataset.index;
  chooseWord(index);
  captionEl.querySelector(`[data-index="${index}"]`)?.focus();
});

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const typed = apiKeyInput.value.trim();
  const current = await window.desktop.getSettings();
  if (!typed && !current.hasApiKey) {
    flashStatus("Enter a Deepgram API key to save it.");
    apiKeyInput.focus();
    return;
  }
  if (!typed) {
    flashStatus("API key saved on this computer.");
    return;
  }
  const saved = await window.desktop.saveSettings({
    apiKey: typed,
    language: "en-US",
  });
  apiKeyInput.value = "";
  showKeyHint(saved);
  flashStatus("API key saved on this computer.");
});

fontSizeSelect.addEventListener("change", () => {
  applyFontSize(fontSizeSelect.value);
  window.desktop.saveSettings({ fontSize: Number(fontSizeSelect.value) });
});

alwaysOnTopInput.addEventListener("change", () => {
  window.desktop.setAlwaysOnTop(alwaysOnTopInput.checked);
});

let opacitySaveTimer = 0;
opacityInput.addEventListener("input", () => {
  applyTransparency(opacityInput.value);
  if (!window.desktop) return;
  window.clearTimeout(opacitySaveTimer);
  opacitySaveTimer = window.setTimeout(() => {
    window.desktop.setOpacity(Number(opacityInput.value));
  }, 120);
});

const appEl = document.querySelector(".app");
let suppressWordClick = false;

appEl.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || !window.desktop || !window.desktop.getBounds) return;
  if (event.target.closest("button, input, select, textarea, a, label, .grip, .settings")) return;
  const word = event.target.closest(".word");
  const pointerId = event.pointerId;
  const originX = event.screenX;
  const originY = event.screenY;
  let start = null;
  let moved = false;
  let lastX = originX;
  let lastY = originY;
  let pending = 0;

  const applyMove = () => {
    pending = 0;
    if (!start || !moved) return;
    window.desktop.setBounds({
      x: start.x + (lastX - originX),
      y: start.y + (lastY - originY),
      width: start.width,
      height: start.height,
    });
  };

  const move = (moveEvent) => {
    if (moveEvent.pointerId !== pointerId) return;
    lastX = moveEvent.screenX;
    lastY = moveEvent.screenY;
    if (!moved && Math.hypot(lastX - originX, lastY - originY) < 5) return;
    if (!moved) {
      moved = true;
      suppressWordClick = true;
      appEl.classList.add("is-moving");
      try {
        appEl.setPointerCapture(pointerId);
      } catch {
        // Synthetic events have no active pointer.
      }
    }
    if (!pending) pending = requestAnimationFrame(applyMove);
  };

  const end = (endEvent) => {
    if (endEvent.pointerId !== pointerId) return;
    appEl.removeEventListener("pointermove", move);
    appEl.removeEventListener("pointerup", end);
    appEl.removeEventListener("pointercancel", end);
    if (pending) cancelAnimationFrame(pending);
    if (moved) applyMove();
    if (!moved && word && endEvent.type !== "pointercancel") {
      suppressWordClick = true;
      chooseWord(word.dataset.index);
    } else if (!moved || endEvent.type === "pointercancel") {
      suppressWordClick = false;
    }
    if (appEl.hasPointerCapture(pointerId)) appEl.releasePointerCapture(pointerId);
    appEl.classList.remove("is-moving");
  };

  window.desktop.getBounds().then((bounds) => {
    start = bounds;
    if (moved) applyMove();
  });
  appEl.addEventListener("pointermove", move);
  appEl.addEventListener("pointerup", end);
  appEl.addEventListener("pointercancel", end);
});

const grip = document.querySelector(".grip");

grip.addEventListener("pointerdown", (event) => {
  if (!window.desktop || !window.desktop.getBounds || event.button !== 0) return;
  event.preventDefault();
  grip.setPointerCapture(event.pointerId);
  const originX = event.screenX;
  const originY = event.screenY;
  window.desktop.getBounds().then((start) => {
    if (!start) return;
    const move = (moveEvent) => {
      window.desktop.setBounds({
        x: start.x,
        y: start.y,
        width: start.width + (moveEvent.screenX - originX),
        height: start.height + (moveEvent.screenY - originY),
      });
    };
    const stop = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", stop);
      grip.removeEventListener("pointercancel", stop);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", stop);
    grip.addEventListener("pointercancel", stop);
  });
});

toggleButton.addEventListener("click", () => {
  if (phase === "idle") start();
  else stop();
});

copyButton.addEventListener("click", () => {
  copyCaption();
});

captureButton.addEventListener("click", () => {
  runHotkey("capture");
});

deadCaptureButton.addEventListener("click", () => {
  runHotkey("dead-capture");
});

async function recordHotkey(name, button) {
  recordingHotkey = name;
  button.textContent = "Press keys";
  button.classList.add("is-recording");
  if (window.desktop && window.desktop.suspendHotkeys) await window.desktop.suspendHotkeys();
}

hotkeyCaptureButton.addEventListener("click", () => {
  recordHotkey("capture", hotkeyCaptureButton);
});

hotkeyDeadButton.addEventListener("click", () => {
  recordHotkey("deadCapture", hotkeyDeadButton);
});

clearButton.addEventListener("click", () => {
  captionModel.clearCaption(state);
  render();
});

async function init() {
  if (!window.desktop) {
    setBaseStatus("Open Live Caption from the desktop window.", "error");
    return;
  }
  removeEventListener = window.desktop.onEvent(handleEvent);
  const settings = await window.desktop.getSettings();
  if (settings.hotkeys) hotkeys = { ...DEFAULT_HOTKEYS, ...settings.hotkeys };
  showHotkeys();
  alwaysOnTopInput.checked = Boolean(settings.alwaysOnTop);
  applyTransparency(settings.opacity);
  applyFontSize(settings.fontSize);
  showKeyHint(settings);
  renderControls();
  render();
  window.addEventListener("beforeunload", () => {
    removeEventListener();
    if (media) stopStream(media.stream);
  });

  if (new URLSearchParams(window.location.search).get("test") === "1") {
    window.__test = {
      apply(result) {
        captionModel.applyResult(state, result);
        render();
      },
      selection() {
        return [...captionEl.querySelectorAll(".word.is-selected")].map((word) => word.textContent);
      },
      preview() {
        return previewEl.textContent;
      },
      async copy() {
        await copyCaption();
        return statusEl.textContent;
      },
    };
  }
}

init();
