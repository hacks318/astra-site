const { contextBridge, ipcRenderer } = require("electron");

let nextRequestId = 0;

contextBridge.exposeInMainWorld("prisma", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  getAccount: () => ipcRenderer.invoke("account:get"),
  authenticateAccount: (credentials) => ipcRenderer.invoke("account:authenticate", credentials),
  logoutAccount: () => ipcRenderer.invoke("account:logout"),
  getPremiumStatus: () => ipcRenderer.invoke("premium:status"),
  activatePremium: (input) => ipcRenderer.invoke("premium:activate", input),
  deactivatePremium: () => ipcRenderer.invoke("premium:deactivate"),
  listAccountChats: () => ipcRenderer.invoke("account:list"),
  loadAccountChat: (chatId) => ipcRenderer.invoke("account:load-chat", chatId),
  saveAccountChat: (chat) => ipcRenderer.invoke("account:save-chat", chat),
  allowMicrophone: () => ipcRenderer.invoke("microphone:consent"),
  revokeMicrophone: () => ipcRenderer.invoke("microphone:revoke-consent"),
  testOllama: (settings) => ipcRenderer.invoke("ollama:test", settings),
  getTVs: () => ipcRenderer.invoke("tv:get"),
  discoverTVs: () => ipcRenderer.invoke("tv:discover"),
  connectTV: (host) => ipcRenderer.invoke("tv:connect", { host }),
  getTVApps: (host) => ipcRenderer.invoke("tv:apps", { host }),
  selectTV: (host) => ipcRenderer.invoke("tv:select", { host }),
  tvAction: (action) => ipcRenderer.invoke("tv:action", action),
  onTVStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("tv:status", listener);
    return () => ipcRenderer.removeListener("tv:status", listener);
  },
  getPcCatalog: () => ipcRenderer.invoke("pc:catalog"),
  refreshPcCatalog: () => ipcRenderer.invoke("pc:refresh"),
  setPcPermission: (appId, allowed) => ipcRenderer.invoke("pc:permission", { appId, allowed }),
  openPcApp: (appId) => ipcRenderer.invoke("pc:open", { appId }),
  listBrowserApps: () => ipcRenderer.invoke("browser:apps:list"),
  installBrowserApp: (input) => ipcRenderer.invoke("browser:apps:install", input),
  removeBrowserApp: (appId) => ipcRenderer.invoke("browser:apps:remove", appId),
  listBrowserDownloads: () => ipcRenderer.invoke("browser:downloads:list"),
  searchWindowsApps: (query, source) => ipcRenderer.invoke("windows-apps:search", { query, source }),
  getWindowsAppDetails: (packageId, source) => ipcRenderer.invoke("windows-apps:details", { packageId, source }),
  listWindowsApps: () => ipcRenderer.invoke("windows-apps:library"),
  listWindowsAppOperations: () => ipcRenderer.invoke("windows-apps:operations"),
  openWindowsApp: (packageId, source) => ipcRenderer.invoke("windows-apps:open", { packageId, source }),
  listVirtualApps: () => ipcRenderer.invoke("vm:list"),
  installVirtualStoreApp: (details) => ipcRenderer.invoke("vm:install-store", details),
  installVirtualPortableApp: (details) => ipcRenderer.invoke("vm:install-portable", details),
  openVirtualApp: (packageId, source) => ipcRenderer.invoke("vm:open", { packageId, source }),
  removeVirtualApp: (packageId, source) => ipcRenderer.invoke("vm:remove", { packageId, source }),
  onWindowsAppsEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("windows-apps:event", listener);
    return () => ipcRenderer.removeListener("windows-apps:event", listener);
  },
  onStoreAppInstalled: (callback) => {
    const listener = (_event, app) => callback(app);
    ipcRenderer.on("store:app-installed", listener);
    return () => ipcRenderer.removeListener("store:app-installed", listener);
  },
  onStoreInstallError: (callback) => {
    const listener = (_event, error) => callback(error);
    ipcRenderer.on("store:install-error", listener);
    return () => ipcRenderer.removeListener("store:install-error", listener);
  },
  onBrowserLoadError: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("browser:load-error", listener);
    return () => ipcRenderer.removeListener("browser:load-error", listener);
  },
  onBrowserDownloadBlocked: (callback) => {
    const listener = (_event, filename) => callback(filename);
    ipcRenderer.on("browser:download-blocked", listener);
    return () => ipcRenderer.removeListener("browser:download-blocked", listener);
  },
  onBrowserDownloadComplete: (callback) => {
    const listener = (_event, filename) => callback(filename);
    ipcRenderer.on("browser:download-complete", listener);
    return () => ipcRenderer.removeListener("browser:download-complete", listener);
  },
  onBrowserDownloadError: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on("browser:download-error", listener);
    return () => ipcRenderer.removeListener("browser:download-error", listener);
  },
  getFilesHome: () => ipcRenderer.invoke("filesystem:home"),
  getPicturesHome: () => ipcRenderer.invoke("filesystem:pictures"),
  listFiles: (directory) => ipcRenderer.invoke("filesystem:list", { path: directory }),
  fileAction: (action, input) => ipcRenderer.invoke("filesystem:action", { action, ...input }),
  sendMessage: (messages, onChunk, educationMode = false) => {
    const requestId = `${Date.now()}-${++nextRequestId}`;
    const listener = (_event, payload) => {
      if (payload.requestId === requestId) onChunk(payload.chunk);
    };
    ipcRenderer.on("chat:chunk", listener);
    return ipcRenderer
      .invoke("chat:send", { messages, requestId, educationMode })
      .finally(() => ipcRenderer.removeListener("chat:chunk", listener));
  }
});
