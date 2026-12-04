const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  setAlwaysOnTop: (value) => ipcRenderer.invoke("window:alwaysOnTop", value),
  setOpacity: (value) => ipcRenderer.invoke("window:opacity", value),
  startCaption: (options) => ipcRenderer.invoke("caption:start", options),
  stopCaption: () => ipcRenderer.invoke("caption:stop"),
  sendAudio: (bytes) => ipcRenderer.send("caption:audio", bytes),
  copyText: (text) => ipcRenderer.invoke("caption:copy", text),
  pasteToChatGpt: (text) => ipcRenderer.invoke("caption:paste-chatgpt", text),
  sendComposer: () => ipcRenderer.invoke("caption:send-composer"),
  suspendHotkeys: () => ipcRenderer.invoke("hotkeys:suspend"),
  getBounds: () => ipcRenderer.invoke("window:bounds"),
  setBounds: (bounds) => ipcRenderer.invoke("window:set-bounds", bounds),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("caption:event", listener);
    return () => ipcRenderer.removeListener("caption:event", listener);
  },
});
