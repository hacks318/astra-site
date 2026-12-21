const { contextBridge, ipcRenderer } = require("electron");

let nextRequestId = 0;

contextBridge.exposeInMainWorld("prisma", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (settings) => ipcRenderer.invoke("settings:save", settings),
  getOs: () => ipcRenderer.invoke("os:get"),
  onOsSessionChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("os:session-changed", listener);
    return () => ipcRenderer.removeListener("os:session-changed", listener);
  },
  unlockOs: (input) => ipcRenderer.invoke("os:unlock", input),
  lockOs: () => ipcRenderer.invoke("os:lock"),
  saveOsSettings: (input) => ipcRenderer.invoke("os:settings", input),
  relaunchOs: () => ipcRenderer.invoke("os:relaunch"),
  quitOs: () => ipcRenderer.invoke("os:quit"),
  getAccount: () => ipcRenderer.invoke("account:get"),
  authenticateAccount: (credentials) => ipcRenderer.invoke("account:authenticate", credentials),
  logoutAccount: () => ipcRenderer.invoke("account:logout"),
  getPremiumStatus: () => ipcRenderer.invoke("premium:status"),
  activatePremium: (input) => ipcRenderer.invoke("premium:activate", input),
  deactivatePremium: () => ipcRenderer.invoke("premium:deactivate"),
  onPremiumChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("premium:changed", listener);
    return () => ipcRenderer.removeListener("premium:changed", listener);
  },
  getCenter: () => ipcRenderer.invoke("premium:center"),
  centerAction: (input) => ipcRenderer.invoke("premium:center:action", input),
  getManager: () => ipcRenderer.invoke("premium:manager"),
  listNotifications: () => ipcRenderer.invoke("premium:notifications:list"),
  addNotification: (input) => ipcRenderer.invoke("premium:notifications:add", input),
  updateNotification: (input) => ipcRenderer.invoke("premium:notifications:update", input),
  onNotificationChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("premium:notifications:changed", listener);
    return () => ipcRenderer.removeListener("premium:notifications:changed", listener);
  },
  listPremiumFiles: (directory) => ipcRenderer.invoke("premium:explorer:list", { path: directory }),
  getExplorerHome: () => ipcRenderer.invoke("premium:explorer:home"),
  listWorkspaces: () => ipcRenderer.invoke("premium:workspaces:list"),
  createWorkspace: (input) => ipcRenderer.invoke("premium:workspaces:create", input),
  selectWorkspace: (id) => ipcRenderer.invoke("premium:workspaces:select", { id }),
  deleteWorkspace: (id) => ipcRenderer.invoke("premium:workspaces:delete", { id }),
  onWorkspaceChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("premium:workspace:changed", listener);
    return () => ipcRenderer.removeListener("premium:workspace:changed", listener);
  },
  captureScreenshot: (input) => ipcRenderer.invoke("premium:capture:screenshot", input),
  startScreenRecording: () => ipcRenderer.invoke("premium:capture:start"),
  stopScreenRecording: () => ipcRenderer.invoke("premium:capture:stop"),
  onCaptureState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("premium:capture:state", listener);
    return () => ipcRenderer.removeListener("premium:capture:state", listener);
  },
  listClipboard: () => ipcRenderer.invoke("premium:clipboard:list"),
  restoreClipboard: (id) => ipcRenderer.invoke("premium:clipboard:restore", { id }),
  clearClipboard: () => ipcRenderer.invoke("premium:clipboard:clear"),
  onClipboardChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("premium:clipboard:changed", listener);
    return () => ipcRenderer.removeListener("premium:clipboard:changed", listener);
  },
  getGameMode: () => ipcRenderer.invoke("premium:gamemode:status"),
  toggleGameMode: (enabled) => ipcRenderer.invoke("premium:gamemode:toggle", { enabled }),
  scanSecurity: (directory) => ipcRenderer.invoke("premium:security:scan", { path: directory }),
  getWidgets: () => ipcRenderer.invoke("premium:widgets"),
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
