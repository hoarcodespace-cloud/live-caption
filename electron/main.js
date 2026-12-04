const { app, BrowserWindow, Menu, clipboard, desktopCapturer, globalShortcut, ipcMain, session } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const FONT_SIZES = new Set([20, 24, 28, 36, 48]);
const DEFAULT_HOTKEYS = {
  capture: "CommandOrControl+Shift+Q",
  deadCapture: "CommandOrControl+Shift+E",
};

function isAccelerator(value) {
  return typeof value === "string" && /^((CommandOrControl|Ctrl|Alt|Shift)\+)+([A-Z0-9]|F\d{1,2}|Space|Enter|Backspace|Tab)$/.test(value);
}

function hotkeysFrom(value) {
  const hotkeys = { ...DEFAULT_HOTKEYS };
  if (!value || typeof value !== "object") return hotkeys;
  if (isAccelerator(value.capture)) hotkeys.capture = value.capture;
  if (isAccelerator(value.deadCapture)) hotkeys.deadCapture = value.deadCapture;
  if (hotkeys.capture === hotkeys.deadCapture) hotkeys.deadCapture = DEFAULT_HOTKEYS.deadCapture;
  return hotkeys;
}

let mainWindow = null;
let socket = null;
let keepAliveTimer = null;
let sessionId = 0;
let activeSession = 0;

function configFile() {
  return path.join(app.getPath("userData"), "config.json");
}

function defaultConfig() {
  return {
    apiKey: "",
    language: "en-US",
    alwaysOnTop: false,
    opacity: 0,
    fontSize: 28,
    hotkeys: { ...DEFAULT_HOTKEYS },
  };
}

function readConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(), "utf8"));
    const config = defaultConfig();
    if (typeof parsed.apiKey === "string") config.apiKey = parsed.apiKey.trim();
    config.language = "en-US";
    config.alwaysOnTop = Boolean(parsed.alwaysOnTop);
    config.opacity = clampOpacity(parsed.opacity);
    config.fontSize = clampFontSize(parsed.fontSize);
    config.hotkeys = hotkeysFrom(parsed.hotkeys);
    return config;
  } catch {
    return defaultConfig();
  }
}

function writeConfig(config) {
  const file = configFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        apiKey: config.apiKey,
        language: config.language,
        alwaysOnTop: config.alwaysOnTop,
        opacity: config.opacity,
        fontSize: config.fontSize,
        hotkeys: config.hotkeys,
      },
      null,
      2
    ),
    { encoding: "utf8", mode: 0o600 }
  );
}

function clampFontSize(value) {
  const number = Number(value);
  return FONT_SIZES.has(number) ? number : 28;
}

function clampOpacity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, Math.round(number)));
}

function resolvedKey(config) {
  return (config.apiKey || process.env.DEEPGRAM_API_KEY || "").trim();
}

function publicSettings(config) {
  const savedKey = config.apiKey.trim();
  const key = resolvedKey(config);
  return {
    hasApiKey: key.length > 0,
    keyHint: savedKey.length >= 4 ? savedKey.slice(-4) : "",
    keySource: savedKey ? "saved" : process.env.DEEPGRAM_API_KEY ? "env" : "none",
    language: config.language,
    alwaysOnTop: config.alwaysOnTop,
    opacity: config.opacity,
    fontSize: config.fontSize,
    hotkeys: hotkeysFrom(config.hotkeys),
  };
}

function sendEvent(payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("caption:event", payload);
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const { hotkeys } = readConfig();
  const shortcuts = [
    [hotkeys.capture, "capture"],
    [hotkeys.deadCapture, "dead-capture"],
  ];
  const seen = new Set();
  for (const [accelerator, action] of shortcuts) {
    if (!isAccelerator(accelerator) || seen.has(accelerator)) continue;
    seen.add(accelerator);
    try {
      globalShortcut.register(accelerator, () => sendEvent({ type: "hotkey", action }));
    } catch {
      // Keep the window usable if Windows already owns this shortcut.
    }
  }
}

function composerAction(mode) {
  const verb = mode === "send" ? "send" : "paste";
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;using System.Text;using System.Threading;public class ComposerKeys{public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);[DllImport(\"user32.dll\")]public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);[DllImport(\"user32.dll\")]public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);[DllImport(\"user32.dll\")]public static extern bool IsWindowVisible(IntPtr hWnd);[DllImport(\"user32.dll\")]public static extern bool SetForegroundWindow(IntPtr hWnd);[DllImport(\"user32.dll\")]public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);public static IntPtr Found;public static string Needle;public static bool EnumOne(IntPtr hwnd, IntPtr l){if(!IsWindowVisible(hwnd))return true;var sb=new StringBuilder(512);GetWindowText(hwnd,sb,512);if(sb.ToString().IndexOf(Needle,StringComparison.OrdinalIgnoreCase)<0)return true;Found=hwnd;return false;}public static IntPtr Find(){string[] names=new string[]{\"AI Browser\",\"ChatGPT\"};foreach(var name in names){Found=IntPtr.Zero;Needle=name;EnumWindows(EnumOne,IntPtr.Zero);if(Found!=IntPtr.Zero)return Found;}return IntPtr.Zero;}public static bool Run(string mode){var hwnd=Find();if(hwnd==IntPtr.Zero)return false;keybd_event(0x12,0,0,UIntPtr.Zero);keybd_event(0x12,0,2,UIntPtr.Zero);if(!SetForegroundWindow(hwnd))return false;Thread.Sleep(150);if(mode==\"send\"){keybd_event(0x0D,0,0,UIntPtr.Zero);keybd_event(0x0D,0,2,UIntPtr.Zero);return true;}keybd_event(0x11,0,0,UIntPtr.Zero);keybd_event(0x56,0,0,UIntPtr.Zero);keybd_event(0x56,0,2,UIntPtr.Zero);keybd_event(0x11,0,2,UIntPtr.Zero);return true;}}'",
    `if ([ComposerKeys]::Run('${verb}')) { 'ok' } else { 'missing' }`,
  ].join("\n");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
      windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("close", () => resolve(output.includes("ok")));
  });
}

function clearKeepAlive() {
  if (!keepAliveTimer) return;
  clearInterval(keepAliveTimer);
  keepAliveTimer = null;
}

function closeSocket() {
  clearKeepAlive();
  const current = socket;
  socket = null;
  if (!current) return;
  current.removeAllListeners();
  try {
    if (current.readyState === WebSocket.OPEN) {
      current.send(JSON.stringify({ type: "CloseStream" }));
    }
    current.close();
  } catch {
    try {
      current.terminate();
    } catch {
      // The socket is already gone.
    }
  }
}

function asAudioBuffer(payload) {
  if (!payload) return null;
  if (Buffer.isBuffer(payload)) return payload;
  if (payload instanceof ArrayBuffer) return Buffer.from(payload);
  if (ArrayBuffer.isView(payload)) {
    return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  }
  if (payload.type === "Buffer" && Array.isArray(payload.data)) {
    return Buffer.from(payload.data);
  }
  return null;
}

function connectionError(error, statusCode) {
  const message = String((error && error.message) || "");
  if (statusCode === 401 || statusCode === 403 || message.includes("401") || message.includes("403")) {
    return "Deepgram rejected the API key.";
  }
  return "Couldn't reach Deepgram. Check the network and API key.";
}

function startDeepgram(apiKey, language) {
  closeSocket();
  const id = ++sessionId;
  activeSession = id;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const params = new URLSearchParams({
      model: "nova-3",
      language,
      smart_format: "true",
      punctuate: "true",
      interim_results: "true",
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      endpointing: "300",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    const ws = new WebSocket(url, {
      headers: { Authorization: `Token ${apiKey}` },
      perMessageDeflate: false,
      handshakeTimeout: 10000,
    });
    socket = ws;

    const timer = setTimeout(() => {
      if (id !== activeSession) return;
      finish({ ok: false, error: "Couldn't reach Deepgram." });
      closeSocket();
    }, 12000);

    ws.on("open", () => {
      clearTimeout(timer);
      if (id !== activeSession) {
        try {
          ws.close();
        } catch {
          // Already closing.
        }
        finish({ ok: false, error: "Stopped." });
        return;
      }
      keepAliveTimer = setInterval(() => {
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "KeepAlive" }));
        }
      }, 4000);
      finish({ ok: true, session: id });
    });

    ws.on("message", (data, isBinary) => {
      if (id !== activeSession || isBinary) return;
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (message.type === "Results") {
        const alternative = message.channel && message.channel.alternatives && message.channel.alternatives[0];
        sendEvent({
          type: "transcript",
          result: {
            type: "Results",
            is_final: Boolean(message.is_final),
            start: message.start,
            duration: message.duration,
            channel: {
              alternatives: [
                {
                  transcript: alternative ? alternative.transcript || "" : "",
                  words: ((alternative && alternative.words) || []).map((word) => ({
                    word: word.word,
                    punctuated_word: word.punctuated_word || "",
                  })),
                },
              ],
            },
          },
        });
        return;
      }
      if (message.type === "Error" || message.err_code) {
        sendEvent({
          type: "error",
          error: message.description || message.err_msg || message.message || "Deepgram returned an error.",
        });
      }
    });

    ws.on("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      const statusCode = response.statusCode;
      response.resume();
      finish({ ok: false, error: connectionError(null, statusCode) });
      if (socket === ws) closeSocket();
    });

    ws.on("error", (error) => {
      clearTimeout(timer);
      finish({ ok: false, error: connectionError(error) });
    });

    ws.on("close", () => {
      clearTimeout(timer);
      if (id !== activeSession) return;
      clearKeepAlive();
      if (socket === ws) socket = null;
      sendEvent({ type: "status", status: "closed", session: id });
    });
  });
}

let captionHideTimer = null;

function hideWindowsCaption(window) {
  if (process.platform !== "win32" || !window || window.isDestroyed()) return;
  clearTimeout(captionHideTimer);
  captionHideTimer = setTimeout(() => {
    if (!window || window.isDestroyed()) return;
    const hwnd = window.getNativeWindowHandle().readBigUInt64LE(0).toString();
    if (!/^\d+$/.test(hwnd)) return;
    const helper = [path.join(process.resourcesPath, "win-frame.exe"), path.join(__dirname, "win-frame.exe")].find((file) =>
      fs.existsSync(file)
    );
    if (helper) {
      spawn(helper, [hwnd], { windowsHide: true, stdio: "ignore" });
      return;
    }
    const script = [
      "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class LiveCaptionFrame{[DllImport(\"user32.dll\")]public static extern int GetWindowLong(IntPtr hWnd,int nIndex);[DllImport(\"user32.dll\")]public static extern int SetWindowLong(IntPtr hWnd,int nIndex,int dwNewLong);[DllImport(\"user32.dll\")]public static extern bool SetWindowPos(IntPtr hWnd,IntPtr hWndInsertAfter,int X,int Y,int cx,int cy,uint uFlags);public static void Hide(long value){IntPtr hwnd=new IntPtr(value);int style=GetWindowLong(hwnd,-16);style&=~0x00C00000;style&=~0x00040000;style&=~0x00080000;SetWindowLong(hwnd,-16,style);SetWindowPos(hwnd,IntPtr.Zero,0,0,0,0,0x0037);}}'",
      `[LiveCaptionFrame]::Hide(${hwnd})`,
    ].join("\n");
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded], {
      windowsHide: true,
      stdio: "ignore",
    });
  }, 30);
}

function createWindow() {
  const config = readConfig();
  const smoke = process.env.CAPTION_SMOKE === "1";
  mainWindow = new BrowserWindow({
    width: 700,
    height: 420,
    minWidth: 520,
    minHeight: 280,
    show: false,
    title: "Live Caption",
    frame: false,
    transparent: true,
    thickFrame: false,
    hasShadow: false,
    titleBarStyle: "hidden",
    titleBarOverlay: false,
    roundedCorners: false,
    backgroundMaterial: "none",
    backgroundColor: "#00000000",
    autoHideMenuBar: true,
    alwaysOnTop: config.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url !== current) event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, "../src/index.html"));
  mainWindow.setMenuBarVisibility(false);
  const removeCaption = () => hideWindowsCaption(mainWindow);
  mainWindow.on("show", removeCaption);
  mainWindow.on("blur", removeCaption);
  mainWindow.on("restore", removeCaption);
  mainWindow.once("ready-to-show", () => {
    removeCaption();
    if (!smoke) mainWindow.show();
    setTimeout(removeCaption, 200);
  });

  if (smoke) {
    mainWindow.webContents.once("did-finish-load", async () => {
      try {
        const title = await mainWindow.webContents.executeJavaScript(
          "document.querySelector('h1').textContent"
        );
        console.log(`SMOKE ${title}`);
        app.exit(title === "Live Caption" ? 0 : 1);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle("settings:get", () => publicSettings(readConfig()));

  ipcMain.handle("settings:save", (_event, patch) => {
    const config = readConfig();
    config.language = "en-US";
    if (patch && typeof patch.apiKey === "string" && patch.apiKey.trim()) {
      config.apiKey = patch.apiKey.trim().slice(0, 300);
    }
    if (patch && FONT_SIZES.has(Number(patch.fontSize))) config.fontSize = Number(patch.fontSize);
    if (patch && patch.hotkeys) config.hotkeys = hotkeysFrom({ ...config.hotkeys, ...patch.hotkeys });
    writeConfig(config);
    registerHotkeys();
    return publicSettings(config);
  });

  ipcMain.handle("hotkeys:suspend", () => {
    globalShortcut.unregisterAll();
    return { ok: true };
  });

  ipcMain.handle("caption:paste-chatgpt", async (_event, text) => {
    if (typeof text !== "string" || !text.trim()) return { ok: false, copied: false };
    clipboard.writeText(text.slice(0, 200000));
    const pasted = await composerAction("paste");
    return { ok: pasted, copied: true };
  });

  ipcMain.handle("caption:send-composer", async () => {
    const sent = await composerAction("send");
    return { ok: sent };
  });

  ipcMain.handle("window:alwaysOnTop", (_event, value) => {
    const config = readConfig();
    config.alwaysOnTop = Boolean(value);
    writeConfig(config);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(config.alwaysOnTop);
    return publicSettings(config);
  });

  ipcMain.handle("window:opacity", (_event, value) => {
    const config = readConfig();
    config.opacity = clampOpacity(value);
    writeConfig(config);
    return publicSettings(config);
  });

  ipcMain.handle("caption:start", async () => {
    const config = readConfig();
    const language = "en-US";
    config.language = language;
    writeConfig(config);
    const apiKey = resolvedKey(config);
    if (!apiKey) return { ok: false, error: "Add your Deepgram API key, then start." };
    return startDeepgram(apiKey, language);
  });

  ipcMain.handle("caption:stop", async () => {
    activeSession = ++sessionId;
    closeSocket();
    return { ok: true };
  });

  ipcMain.on("caption:audio", (_event, payload) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const buffer = asAudioBuffer(payload);
    if (!buffer || buffer.length === 0 || buffer.length > 128000) return;
    socket.send(buffer);
  });

  ipcMain.handle("caption:copy", (_event, text) => {
    if (typeof text !== "string" || !text.trim()) return { ok: false };
    clipboard.writeText(text.slice(0, 200000));
    return { ok: true };
  });

  ipcMain.handle("window:bounds", () => {
    if (!mainWindow) return null;
    return mainWindow.getBounds();
  });

  ipcMain.handle("window:set-bounds", (_event, bounds) => {
    if (!mainWindow || !bounds) return { ok: false };
    const current = mainWindow.getBounds();
    const width = Math.min(4000, Math.max(520, Math.round(Number(bounds.width) || current.width)));
    const height = Math.min(3000, Math.max(280, Math.round(Number(bounds.height) || current.height)));
    const x = Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : current.x;
    const y = Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : current.y;
    mainWindow.setBounds({ x, y, width, height });
    return { ok: true };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    if (process.platform === "win32") app.setAppUserModelId("com.sekai.livecaption");
    Menu.setApplicationMenu(null);
    session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
      desktopCapturer
        .getSources({ types: ["screen"] })
        .then((sources) => {
          if (!sources[0]) {
            callback({});
            return;
          }
          callback({ video: sources[0], audio: "loopback" });
        })
        .catch(() => callback({}));
    });
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(permission === "media" || permission === "display-capture" || permission === "audioCapture");
    });
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      return permission === "media" || permission === "display-capture" || permission === "audioCapture";
    });
    registerIpc();
    createWindow();
    registerHotkeys();
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });

  app.on("before-quit", () => {
    activeSession = ++sessionId;
    closeSocket();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
