const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");

let copied = "";

ipcMain.handle("settings:get", () => ({
  hasApiKey: false,
  keyHint: "",
  keySource: "none",
  language: "en-US",
  alwaysOnTop: false,
}));

ipcMain.handle("settings:save", () => ({
  hasApiKey: false,
  keyHint: "",
  keySource: "none",
  language: "en-US",
  alwaysOnTop: false,
}));

ipcMain.handle("window:alwaysOnTop", () => ({ ok: true }));
ipcMain.handle("window:opacity", () => ({ ok: true }));
let movedTo = null;
ipcMain.handle("window:bounds", () => ({ x: 0, y: 0, width: 700, height: 420 }));
ipcMain.handle("window:set-bounds", (_event, bounds) => {
  movedTo = bounds;
  return { ok: true };
});
ipcMain.handle("caption:start", () => ({ ok: false, error: "Not used in this check." }));
ipcMain.handle("caption:stop", () => ({ ok: true }));
ipcMain.handle("caption:copy", (_event, text) => {
  copied = String(text);
  return { ok: true };
});
let pasted = "";
ipcMain.handle("caption:paste-chatgpt", (_event, text) => {
  pasted = String(text);
  return { ok: false, copied: true };
});
ipcMain.handle("hotkeys:suspend", () => ({ ok: true }));

function finish(code) {
  setTimeout(() => app.exit(code), 50);
}

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "../electron/preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  window.webContents.on("console-message", (_event, _level, message) => {
    console.log(`renderer: ${message}`);
  });

  try {
    await window.loadFile(path.join(__dirname, "../src/index.html"), { query: { test: "1" } });
    const ready = await window.webContents.executeJavaScript(`new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (window.__test) resolve("ready");
        else if (Date.now() - started > 8000) resolve("timeout");
        else setTimeout(check, 20);
      };
      check();
    })`);
    if (ready !== "ready") throw new Error("The caption window did not finish loading.");

    const result = await window.webContents.executeJavaScript(`(async () => {
      window.__test.apply({
        type: "Results",
        is_final: true,
        start: 0,
        duration: 1.2,
        channel: {
          alternatives: [{
            transcript: "Hello there. Meet friend.",
            words: [
              { word: "hello", punctuated_word: "Hello" },
              { word: "there", punctuated_word: "there." },
              { word: "meet", punctuated_word: "Meet" },
              { word: "friend", punctuated_word: "friend." }
            ]
          }]
        }
      });
      const clickWord = async (index) => {
        const target = document.querySelector('[data-index="' + index + '"]');
        target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 3, screenX: 10, screenY: 10, clientX: 10, clientY: 10 }));
        document.querySelector(".app").dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 3, screenX: 11, screenY: 10, clientX: 11, clientY: 10 }));
        target.click();
      };
      await clickWord("2");
      const status = await window.__test.copy();
      const selected = window.__test.selection();
      const preview = window.__test.preview();
      const deadAfterClick = [...document.querySelectorAll(".word.is-dead")].map((word) => word.textContent);
      const button = document.querySelector("#copy .button-label").textContent;
      await clickWord("0");
      const cleared = window.__test.selection();
      const fullPreview = window.__test.preview();
      const clearedButton = document.querySelector("#copy .button-label").textContent;
      const word = document.querySelector('[data-index="0"]');
      const app = document.querySelector(".app");
      word.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 7, screenX: 100, screenY: 100, clientX: 20, clientY: 20 }));
      await new Promise((resolve) => setTimeout(resolve, 30));
      app.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 0, pointerId: 7, screenX: 140, screenY: 124, clientX: 60, clientY: 44 }));
      await new Promise((resolve) => setTimeout(resolve, 40));
      app.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 7, screenX: 140, screenY: 124, clientX: 60, clientY: 44 }));
      word.click();
      const dragKeptSelection = window.__test.selection();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, shiftKey: true, bubbles: true }));
      const fadedCount = document.querySelectorAll(".word.is-dead").length;
      const skippedLive = window.__test.preview();
      window.__test.apply({
        type: "Results",
        is_final: true,
        start: 2,
        duration: 0.8,
        channel: {
          alternatives: [{
            transcript: "What was your last project?",
            words: [
              { word: "what", punctuated_word: "What" },
              { word: "project", punctuated_word: "project?" }
            ]
          }]
        }
      });
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "q", ctrlKey: true, shiftKey: true, bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 120));
      const liveAfterCapture = window.__test.preview();
      document.getElementById("clear").click();
      const clearedByShortcut = document.querySelectorAll("#caption .word").length === 0;
      document.getElementById("avatar").click();
      const key = document.getElementById("api-key");
      const region = getComputedStyle(app).webkitAppRegion || getComputedStyle(app).getPropertyValue("-webkit-app-region");
      return {
        selected,
        preview,
        status,
        button,
        cleared,
        fullPreview,
        clearedButton,
        dragKeptSelection,
        clearedByShortcut,
        deadAfterClick,
        fadedCount,
        skippedLive,
        liveAfterCapture,
        keyEnabled: !key.disabled && !key.closest("[hidden]"),
        appRegion: region
      };
    })()`);

    const expected = {
      selected: ["Meet", "friend."],
      preview: "Meet friend.",
      status: "Copied the live words.",
      button: "Copy caption",
      cleared: ["Hello", "there."],
      fullPreview: "Hello there. Meet friend.",
      clearedButton: "Copy caption",
      deadAfterClick: ["Hello", "there."],
      dragKeptSelection: ["Hello", "there."],
      fadedCount: 4,
      skippedLive: "",
      liveAfterCapture: "",
    };

    window.show();
    window.focus();
    const rect = await window.webContents.executeJavaScript(`(() => {
      const key = document.getElementById("api-key");
      const box = key.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
        hit: hit && (hit.id === "api-key" || hit === key)
      };
    })()`);
    window.webContents.sendInputEvent({ type: "mouseDown", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    window.webContents.sendInputEvent({ type: "mouseUp", x: rect.x, y: rect.y, button: "left", clickCount: 1 });
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "A" });
    window.webContents.sendInputEvent({ type: "char", keyCode: "a" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "A" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const typed = await window.webContents.executeJavaScript(`({
      value: document.getElementById("api-key").value,
      active: document.activeElement && document.activeElement.id
    })`);

    const failed = Object.keys(expected).filter((key) => JSON.stringify(result[key]) !== JSON.stringify(expected[key]));
    if (!rect.hit) failed.push("key field is not clickable");
    if (typed.value !== "a" || typed.active !== "api-key") failed.push("could not type into the key field");
    if (!result.clearedByShortcut) failed.push("clear shortcut");
    if (pasted !== "What project? ") failed.push("capture paste");
    if (!result.keyEnabled) failed.push("key field disabled");
    if (result.appRegion === "drag") failed.push("window drag region covers the page");
    if (!movedTo || movedTo.x !== 40 || movedTo.y !== 24) failed.push("drag did not move the window");
    console.log(JSON.stringify({ result, copied, pasted, movedTo }));
    if (failed.length || copied !== "Meet friend.") {
      console.error(`UI check failed: ${failed.join(", ") || "copied text"}`);
      finish(1);
      return;
    }
    finish(0);
  } catch (error) {
    console.error(error);
    finish(1);
  }
});
