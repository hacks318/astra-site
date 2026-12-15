const { app, BrowserWindow, ipcMain, safeStorage, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { discoverLGTVs, isPrivateIPv4, LGTVSession } = require("./lg-tv");
const { isAuthorizedMainAppEvent } = require("./ipc-security");
const {
  isBlockedBrowserDownload,
  isStorePackageUrl,
  normalizeBrowserApp,
  validateStoreAppManifest
} = require("./browser-policy");

const settingsPath = () => path.join(app.getPath("userData"), "settings.json");
const STORE_CATALOG_URL = "https://hacks318.github.io/astra-site/site/store/catalog.json";
const discoveredTVs = new Map();
const tvSessions = new Map();
let ollamaStartError;
let ollamaStartup;
let mainWindow;
let microphoneConsentGranted = false;
let windowsAppManager;
let windowsAppManagerError = "";
let prismaVirtualMachine;
let prismaVirtualMachineError = "";

ipcMain.handle("microphone:consent", (event) => {
  if (!isAuthorizedMainAppEvent(event, mainWindow?.webContents)) {
    throw new Error("Não foi possível validar a solicitação de microfone.");
  }
  microphoneConsentGranted = true;
});

ipcMain.handle("microphone:revoke-consent", (event) => {
  if (!isAuthorizedMainAppEvent(event, mainWindow?.webContents)) {
    throw new Error("Não foi possível validar a solicitação de microfone.");
  }
  microphoneConsentGranted = false;
});

function isMainAppFrame(webContents, details) {
  return (
    webContents === mainWindow?.webContents &&
    details.isMainFrame !== false &&
    details.requestingUrl === webContents.getURL()
  );
}

function requireMainAppEvent(event) {
  if (!isAuthorizedMainAppEvent(event, mainWindow?.webContents)) {
    throw new Error("Solicitação do PRISMA não autorizada.");
  }
}

function getWindowsAppManager() {
  if (!windowsAppManager) {
    throw new Error(windowsAppManagerError || "O gerenciador Windows não está disponível.");
  }
  return windowsAppManager;
}

function getPrismaVirtualMachine() {
  if (!prismaVirtualMachine) {
    throw new Error(prismaVirtualMachineError || "O ambiente virtual do PRISMA não está disponível.");
  }
  return prismaVirtualMachine;
}

function isAllowedBrowserUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function getInstalledBrowserApps(settings = readSettings()) {
  const savedApps = Array.isArray(settings.browserApps) ? settings.browserApps : [];
  return savedApps.flatMap((entry) => {
    if (!entry || typeof entry.id !== "string") return [];
    try {
      return [{ id: entry.id, ...normalizeBrowserApp(entry) }];
    } catch (error) {
      console.warn(`Ignoring invalid PRISMA web app: ${error.message}`);
      return [];
    }
  });
}

function getBrowserDownloadsDirectory() {
  return path.join(app.getPath("userData"), "Prisma", "Downloads");
}

async function loadAppStoreCatalog() {
  let response;
  try {
    response = await fetch(STORE_CATALOG_URL, { signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new Error(`Não foi possível conectar à Loja PRISMA: ${error.message}`);
  }
  if (!response.ok) throw new Error(`A Loja PRISMA respondeu ${response.status}.`);
  if (response.url !== STORE_CATALOG_URL) {
    throw new Error("O catálogo da Loja PRISMA foi redirecionado para um endereço não permitido.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    throw new Error(`O catálogo da Loja PRISMA está inválido: ${error.message}`);
  }
  if (!payload || payload.version !== 1 || !Array.isArray(payload.apps)) {
    throw new Error("O catálogo da Loja PRISMA tem um formato incompatível.");
  }

  const ids = new Set();
  const urls = new Set();
  return payload.apps.map((entry) => {
    if (!entry || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(String(entry.id || ""))) {
      throw new Error("O catálogo da Loja PRISMA contém um identificador inválido.");
    }
    const app = normalizeBrowserApp(entry);
    const packageUrl = String(entry.packageUrl || "");
    if (
      !isStorePackageUrl(packageUrl) ||
      path.basename(new URL(packageUrl).pathname) !== `${entry.id}.prismaapp` ||
      ids.has(entry.id) ||
      urls.has(app.url)
    ) {
      throw new Error(`A entrada "${entry.id}" do catálogo da Loja PRISMA é inválida.`);
    }
    ids.add(entry.id);
    urls.add(app.url);
    return {
      id: entry.id,
      ...app,
      category: String(entry.category || "Web").slice(0, 40),
      description: String(entry.description || "").slice(0, 200),
      packageUrl
    };
  });
}

function getStorePackageEntry(catalog, packageUrl) {
  if (!isStorePackageUrl(packageUrl)) return null;
  return catalog.find((entry) => entry.packageUrl === packageUrl) || null;
}

function saveInstalledBrowserApp(input) {
  const normalized = normalizeBrowserApp(input);
  const settings = readSettings();
  const apps = getInstalledBrowserApps(settings);
  const existing = apps.find((entry) => entry.url === normalized.url);
  const installedApp = existing
    ? { ...existing, name: normalized.name }
    : { id: randomUUID(), ...normalized };
  settings.browserApps = existing
    ? apps.map((entry) => entry.id === existing.id ? installedApp : entry)
    : [...apps, installedApp];
  writeSettings(settings);
  return installedApp;
}

function parseStoreAppManifest(contents, catalogEntry) {
  let manifest;
  try {
    manifest = JSON.parse(contents.toString("utf8"));
  } catch (error) {
    throw new Error(`O pacote do app está inválido: ${error.message}`);
  }
  return validateStoreAppManifest(manifest, catalogEntry);
}

async function readBoundedResponse(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) {
    const contents = Buffer.from(await response.arrayBuffer());
    if (contents.length > maxBytes) throw new Error("O pacote do app excede o tamanho permitido.");
    return contents;
  }

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error("O pacote do app excede o tamanho permitido.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, totalBytes);
}

async function installDownloadedStoreApp(filePath, packageUrl) {
  const catalog = await loadAppStoreCatalog();
  const catalogEntry = getStorePackageEntry(catalog, packageUrl);
  if (!catalogEntry) throw new Error("O pacote baixado não pertence à Loja PRISMA.");
  const stat = await fs.promises.stat(filePath);
  if (stat.size > 32 * 1024) throw new Error("O pacote do app excede o tamanho permitido.");
  const contents = await fs.promises.readFile(filePath);
  const app = parseStoreAppManifest(contents, catalogEntry);
  return saveInstalledBrowserApp(app);
}

async function downloadAndInstallStoreApp(appId) {
  const catalog = await loadAppStoreCatalog();
  const catalogEntry = catalog.find((entry) => entry.id === appId);
  if (!catalogEntry) throw new Error("Este app não está disponível na Loja PRISMA.");

  let response;
  try {
    response = await fetch(catalogEntry.packageUrl, { signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new Error(`Não foi possível baixar ${catalogEntry.name}: ${error.message}`);
  }
  if (!response.ok) throw new Error(`O download de ${catalogEntry.name} respondeu ${response.status}.`);
  if (response.url !== catalogEntry.packageUrl) {
    throw new Error("O servidor da Loja PRISMA redirecionou para um endereço não permitido.");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (declaredLength > 32 * 1024) throw new Error("O pacote do app excede o tamanho permitido.");
  const contents = await readBoundedResponse(response, 32 * 1024);

  const app = parseStoreAppManifest(contents, catalogEntry);
  const downloadsDirectory = getBrowserDownloadsDirectory();
  await fs.promises.mkdir(downloadsDirectory, { recursive: true });
  const packagePath = path.join(downloadsDirectory, `${randomUUID()}-${catalogEntry.id}.prismaapp`);
  await fs.promises.writeFile(packagePath, contents, { flag: "wx" });
  return saveInstalledBrowserApp(app);
}

function configurePrismaDownloads(downloadSession) {
  downloadSession.on("will-download", (_event, item) => {
    const filename = path.basename(item.getFilename()) || "download";
    if (isBlockedBrowserDownload(filename)) {
      item.cancel();
      mainWindow?.webContents.send("browser:download-blocked", filename);
      return;
    }

    const urlChain = item.getURLChain();
    const storePackageUrl = urlChain.length > 0 && urlChain.every(isStorePackageUrl)
      ? urlChain[urlChain.length - 1]
      : null;
    const downloadsDirectory = getBrowserDownloadsDirectory();
    const safeFilename = filename
      .replace(/[<>:"|?*\u0000-\u001f]/g, "_")
      .replace(/[. ]+$/, "") || "download";
    const filePath = path.join(downloadsDirectory, `${randomUUID()}-${safeFilename}`);
    try {
      fs.mkdirSync(downloadsDirectory, { recursive: true });
      item.setSavePath(filePath);
    } catch (error) {
      item.cancel();
      mainWindow?.webContents.send("browser:download-error", error.message);
      console.error(`Could not save browser download "${filename}":`, error.message);
      return;
    }
    item.once("done", (_event, state) => {
      if (state === "completed") {
        mainWindow?.webContents.send("browser:download-complete", filename);
        if (storePackageUrl) {
          installDownloadedStoreApp(filePath, storePackageUrl)
            .then((installedApp) => {
              mainWindow?.webContents.send("store:app-installed", installedApp);
            })
            .catch((error) => {
              mainWindow?.webContents.send("store:install-error", {
                filename,
                message: error.message
              });
              console.error(`Could not install PRISMA store package "${filename}":`, error.message);
            });
        }
      } else if (state === "interrupted") {
        mainWindow?.webContents.send("browser:download-error", `O download "${filename}" foi interrompido.`);
      }
    });
  });
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error(`Não foi possível ler as configurações: ${error.message}`);
  }
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), "utf8");
}

function getPublicTVs(settings = readSettings()) {
  return (settings.tvDevices || []).map(({ host, name }) => ({ host, name }));
}

function saveTVClientKey(host, name, clientKey) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção de credenciais do Windows não está disponível.");
  }
  const settings = readSettings();
  const devices = settings.tvDevices || [];
  const device = {
    host,
    name,
    encryptedClientKey: safeStorage.encryptString(clientKey).toString("base64")
  };
  settings.tvDevices = [...devices.filter((entry) => entry.host !== host), device];
  settings.activeTVHost = host;
  writeSettings(settings);
}

function getPairedTV(host) {
  if (!isPrivateIPv4(host)) throw new Error("O endereço da TV não é válido na rede local.");
  const device = (readSettings().tvDevices || []).find((entry) => entry.host === host);
  if (!device?.encryptedClientKey) {
    throw new Error("Pareie a TV LG antes de enviar comandos.");
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção de credenciais do Windows não está disponível.");
  }
  return {
    ...device,
    clientKey: safeStorage.decryptString(
      Buffer.from(device.encryptedClientKey, "base64")
    )
  };
}

async function getTVSession(host) {
  const pairedTV = getPairedTV(host);
  const existing = tvSessions.get(host);
  if (existing?.connected) return existing;
  if (existing) await existing.disconnect();

  const session = new LGTVSession(
    host,
    pairedTV.clientKey,
    (clientKey) => saveTVClientKey(host, pairedTV.name, clientKey),
    () => {
      mainWindow?.webContents.send("tv:status", {
        host,
        message: "Confirme a solicitação de conexão na tela da TV."
      });
    }
  );
  tvSessions.set(host, session);
  try {
    return await session.connect();
  } catch (error) {
    tvSessions.delete(host);
    throw error;
  }
}

async function getTVApps(session) {
  const result = await session.request(
    "ssap://com.webos.applicationManager/listLaunchPoints"
  );
  const launchPoints = Array.isArray(result)
    ? result
    : Array.isArray(result.launchPoints)
      ? result.launchPoints
      : [];
  return launchPoints
    .filter(
      (appInfo) =>
        typeof appInfo.id === "string" && typeof appInfo.title === "string"
    )
    .map(({ id, title }) => ({ id, title }));
}

ipcMain.handle("tv:get", (event) => {
  requireMainAppEvent(event);
  const settings = readSettings();
  return {
    devices: getPublicTVs(settings),
    activeHost: settings.activeTVHost || ""
  };
});

ipcMain.handle("tv:discover", async (event) => {
  requireMainAppEvent(event);
  const result = await discoverLGTVs();
  discoveredTVs.clear();
  for (const device of result.devices) discoveredTVs.set(device.host, device);
  return result;
});

ipcMain.handle("tv:connect", async (event, input) => {
  requireMainAppEvent(event);
  const host = String(input.host || "").trim();
  if (!isPrivateIPv4(host)) throw new Error("Informe o IPv4 privado da TV na rede local.");
  const discovered = discoveredTVs.get(host) || { host, name: `LG webOS (${host})` };
  const stored = (readSettings().tvDevices || []).find((device) => device.host === host);
  if (stored?.encryptedClientKey && !safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção de credenciais do Windows não está disponível.");
  }
  const clientKey =
    stored?.encryptedClientKey && safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(
          Buffer.from(stored.encryptedClientKey, "base64")
        )
      : "";
  const previous = tvSessions.get(host);
  if (previous) await previous.disconnect();
  const tv = new LGTVSession(
    host,
    clientKey,
    (key) => saveTVClientKey(host, discovered.name, key),
    () => {
      event.sender.send("tv:status", {
        host,
        message: "Pedido enviado. Aprove a conexão na tela da TV LG."
      });
    }
  );
  tvSessions.set(host, tv);
  try {
    await tv.connect();
    if (!tv.clientKey) throw new Error("A TV não concluiu o pareamento.");
    return { host, name: discovered.name };
  } catch (error) {
    tvSessions.delete(host);
    await tv.disconnect();
    throw error;
  }
});

ipcMain.handle("tv:apps", async (event, input) => {
  requireMainAppEvent(event);
  const tv = await getTVSession(String(input.host || ""));
  return getTVApps(tv);
});

ipcMain.handle("tv:select", (event, input) => {
  requireMainAppEvent(event);
  const host = String(input.host || "");
  getPairedTV(host);
  const settings = readSettings();
  settings.activeTVHost = host;
  writeSettings(settings);
});

ipcMain.handle("tv:action", async (event, input) => {
  requireMainAppEvent(event);
  const host = String(input.host || "");
  const tv = await getTVSession(host);
  const action = String(input.action || "");

  if (action === "open-app") {
    const appId = String(input.appId || "");
    const apps = await getTVApps(tv);
    if (!apps.some((entry) => entry.id === appId)) {
      throw new Error("Escolha um aplicativo instalado na TV.");
    }
    await tv.request("ssap://com.webos.applicationManager/launch", { id: appId });
    return { message: "Aplicativo aberto na TV." };
  }

  if (action === "open-app-name") {
    const requestedName = String(input.name || "").trim().toLocaleLowerCase("pt-BR");
    if (!requestedName || requestedName.length > 100) {
      throw new Error("Informe o nome de um aplicativo instalado.");
    }
    const apps = await getTVApps(tv);
    const appInfo = apps.find(
      (entry) =>
        entry.title.toLocaleLowerCase("pt-BR") === requestedName ||
        entry.id.toLocaleLowerCase("pt-BR") === requestedName
    );
    if (!appInfo) {
      throw new Error(`Não encontrei “${requestedName}” entre os apps instalados na TV.`);
    }
    await tv.request("ssap://com.webos.applicationManager/launch", {
      id: appInfo.id
    });
    return { message: `${appInfo.title} aberto na TV.` };
  }

  if (action === "spotify-open") {
    const apps = await getTVApps(tv);
    const spotify = apps.find(
      (entry) =>
        entry.title.toLowerCase().includes("spotify") ||
        entry.id.toLowerCase().includes("spotify")
    );
    if (!spotify) {
      throw new Error("Não encontrei o Spotify entre os aplicativos instalados na TV.");
    }
    await tv.request("ssap://com.webos.applicationManager/launch", {
      id: spotify.id
    });
    return { message: "Spotify aberto na TV." };
  }

  if (action === "spotify-play") {
    const apps = await getTVApps(tv);
    const spotify = apps.find(
      (entry) =>
        entry.title.toLowerCase().includes("spotify") ||
        entry.id.toLowerCase().includes("spotify")
    );
    if (!spotify) {
      throw new Error("Não encontrei o Spotify entre os aplicativos instalados na TV.");
    }
    await tv.request("ssap://com.webos.applicationManager/launch", {
      id: spotify.id
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await tv.request("ssap://media.controls/play");
    return {
      message:
        "Abri o Spotify e enviei play. Para escolher uma música específica, abra a busca do Spotify na TV e envie o nome pelo campo de texto."
    };
  }

  if (action === "play" || action === "pause") {
    await tv.request(`ssap://media.controls/${action}`);
    return { message: action === "play" ? "Reprodução iniciada." : "Reprodução pausada." };
  }

  if (action === "type-text") {
    const text = String(input.text || "").trim();
    if (!text || text.length > 200 || /[\u0000-\u001f\u007f]/.test(text)) {
      throw new Error("Digite um texto de até 200 caracteres.");
    }
    await tv.request("ssap://com.webos.service.ime/insertText", {
      text,
      replace: 0
    });
    return { message: "Texto enviado ao campo selecionado na TV." };
  }

  if (action === "enter") {
    await tv.request("ssap://com.webos.service.ime/sendEnterKey");
    return { message: "Confirmei o texto no campo selecionado da TV." };
  }

  throw new Error("Ação de TV não permitida.");
});

function getApiKey(settings) {
  if (!settings.encryptedApiKey) return "";
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção de credenciais do Windows não está disponível.");
  }
  return safeStorage.decryptString(Buffer.from(settings.encryptedApiKey, "base64"));
}

function getPublicSettings(settings) {
  const provider = settings.provider || "ollama";
  const settingsMatchProvider = settings.provider === provider;
  return {
    provider,
    endpoint:
      (settingsMatchProvider && settings.endpoint) ||
      (provider === "ollama"
        ? "http://127.0.0.1:11434"
        : "https://api.openai.com/v1"),
    model:
      (settingsMatchProvider && settings.model) ||
      (provider === "ollama" ? "qwen2.5:3b" : "gpt-4o-mini"),
    hasApiKey: Boolean(settings.encryptedApiKey)
  };
}

function validateLocalOllama(endpoint) {
  let parsedEndpoint;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new Error("Informe uma URL válida para o Ollama.");
  }
  if (
    !["http:", "https:"].includes(parsedEndpoint.protocol) ||
    !["127.0.0.1", "localhost", "::1"].includes(parsedEndpoint.hostname)
  ) {
    throw new Error("O Ollama precisa estar neste computador.");
  }
  return parsedEndpoint.origin;
}

async function ensureOllamaAvailable(endpoint) {
  if (ollamaStartup) return ollamaStartup;

  ollamaStartup = startOllamaIfNeeded(endpoint);
  try {
    return await ollamaStartup;
  } finally {
    ollamaStartup = undefined;
  }
}

async function startOllamaIfNeeded(endpoint) {
  const tagsUrl = `${endpoint}/api/tags`;
  try {
    const response = await fetch(tagsUrl, { signal: AbortSignal.timeout(2000) });
    if (response.ok) return response;
  } catch {}

  const executable = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe")
    : "";
  const command = executable && fs.existsSync(executable) ? executable : "ollama";
  const child = spawn(command, ["serve"], {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.once("error", (error) => {
    ollamaStartError = error;
  });
  child.unref();

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const response = await fetch(tagsUrl, {
        signal: AbortSignal.timeout(2000)
      });
      if (response.ok) {
        ollamaStartError = undefined;
        return response;
      }
    } catch {}
  }

  if (ollamaStartError) {
    throw new Error(
      "Não consegui iniciar o Ollama. Confira se ele está instalado ou aberto no Windows."
    );
  }
  throw new Error(
    "O Ollama não respondeu. Abra o Ollama no Windows e tente novamente."
  );
}

async function warmLocalModel(config) {
  await ensureOllamaAvailable(validateLocalOllama(config.endpoint));
  const response = await fetch(`${config.endpoint}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: "user", content: "Responda apenas: pronta." }],
      stream: false,
      keep_alive: "10m",
      options: {
        num_ctx: 4096,
        num_predict: 2,
        temperature: 0
      }
    }),
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) {
    const details = (await response.text()).slice(0, 300);
    throw new Error(`Não foi possível preparar o modelo local: ${details}`);
  }
}

ipcMain.handle("ollama:test", async (event, input) => {
  requireMainAppEvent(event);
  const endpoint = validateLocalOllama(String(input.endpoint || "").trim());
  const model = String(input.model || "").trim();
  if (!model) throw new Error("Informe o nome do modelo.");

  const response = await ensureOllamaAvailable(endpoint);

  const result = await response.json();
  const models = Array.isArray(result.models) ? result.models : [];
  if (!models.some((entry) => entry.name === model || entry.model === model)) {
    throw new Error(
      `O modelo "${model}" não está instalado no Ollama. Instale esse modelo no Ollama ou informe um modelo instalado.`
    );
  }
  return { connected: true, model };
});

ipcMain.handle("settings:get", (event) => {
  requireMainAppEvent(event);
  return getPublicSettings(readSettings());
});

function getAccountSettings(settings = readSettings()) {
  if (!settings.account || !settings.account.encryptedToken) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção da conta no Windows não está disponível.");
  }
  return {
    apiBase: settings.account.apiBase,
    email: settings.account.email,
    token: safeStorage.decryptString(Buffer.from(settings.account.encryptedToken, "base64"))
  };
}

function validateAccountApiBase(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    throw new Error("Informe o endereço da API PRISMA.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("O endereço da API precisa usar HTTP ou HTTPS.");
  }
  if (parsed.protocol === "http:" && !["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) {
    throw new Error("Para uma API publicada, use HTTPS.");
  }
  return parsed.href.replace(/\/+$/, "");
}

async function accountRequest(account, route, options = {}) {
  let response;
  try {
    response = await fetch(`${account.apiBase}${route}`, {
      method: options.method || "GET",
      headers: {
        Authorization: `Bearer ${account.token}`,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" })
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(30_000)
    });
  } catch (error) {
    throw new Error(`Não foi possível conectar à API PRISMA: ${error.message}`);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("A API PRISMA retornou uma resposta inválida.");
  }
  if (!response.ok) throw new Error(result.error || `A API PRISMA respondeu ${response.status}.`);
  return result;
}

function getPremiumSettings(settings = readSettings()) {
  if (!settings.premium?.encryptedToken) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção do Premium no Windows não está disponível.");
  }
  return {
    apiBase: settings.premium.apiBase || "",
    codeLast4: settings.premium.codeLast4 || "",
    token: safeStorage.decryptString(Buffer.from(settings.premium.encryptedToken, "base64"))
  };
}

async function premiumRequest(apiBase, route, options = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}${route}`, {
      method: options.method || "GET",
      headers: {
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" })
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(30_000)
    });
  } catch (error) {
    throw new Error(`Não foi possível conectar ao servidor Premium: ${error.message}`);
  }
  let result;
  try { result = await response.json(); } catch {
    throw new Error("O servidor Premium retornou uma resposta inválida.");
  }
  if (!response.ok) {
    const requestError = new Error(result.error || `O servidor Premium respondeu ${response.status}.`);
    requestError.code = result.code || "";
    requestError.status = response.status;
    throw requestError;
  }
  return result;
}

ipcMain.handle("premium:status", async (event) => {
  requireMainAppEvent(event);
  const stored = getPremiumSettings();
  if (!stored) return { premium: false, apiBase: "" };
  try {
    const result = await premiumRequest(stored.apiBase, "/v1/premium/status", { token: stored.token });
    return { premium: Boolean(result.premium), codeLast4: result.codeLast4 || stored.codeLast4, apiBase: stored.apiBase };
  } catch (error) {
    return { premium: false, apiBase: stored.apiBase, codeLast4: stored.codeLast4, error: error.message };
  }
});

ipcMain.handle("premium:activate", async (event, input) => {
  requireMainAppEvent(event);
  const apiBase = validateAccountApiBase(input?.apiBase);
  const license = String(input?.license || "").trim();
  if (!license || license.length > 80) throw new Error("Informe sua licença individual do Premium.");
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção do Premium no Windows não está disponível.");
  }
  const result = await premiumRequest(apiBase, "/v1/premium/activate", {
    method: "POST",
    body: { license, deviceLabel: "PRISMA OS no Windows" }
  });
  const settings = readSettings();
  settings.premium = {
    apiBase,
    codeLast4: result.codeLast4 || "",
    encryptedToken: safeStorage.encryptString(result.token).toString("base64"),
    activatedAt: new Date().toISOString()
  };
  writeSettings(settings);
  return { premium: true, codeLast4: result.codeLast4 || "", apiBase };
});

ipcMain.handle("premium:deactivate", async (event) => {
  requireMainAppEvent(event);
  const stored = getPremiumSettings();
  if (stored) {
    try {
      await premiumRequest(stored.apiBase, "/v1/premium/deactivate", { method: "POST", token: stored.token });
    } catch {}
  }
  const settings = readSettings();
  delete settings.premium;
  writeSettings(settings);
  return { premium: false };
});

ipcMain.handle("account:get", (event) => {
  requireMainAppEvent(event);
  const account = getAccountSettings();
  return account ? { email: account.email } : null;
});

ipcMain.handle("account:authenticate", async (event, input) => {
  requireMainAppEvent(event);
  const apiBase = validateAccountApiBase(input.apiBase);
  const email = String(input.email || "").trim().toLowerCase();
  const password = String(input.password || "");
  const route = input.registering === true ? "/auth/register" : "/auth/login";
  let response;
  try {
    response = await fetch(`${apiBase}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(30_000)
    });
  } catch (error) {
    throw new Error(`Não foi possível conectar à API PRISMA: ${error.message}`);
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("A API PRISMA retornou uma resposta inválida.");
  }
  if (!response.ok) throw new Error(result.error || `A API PRISMA respondeu ${response.status}.`);
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("A proteção da conta no Windows não está disponível.");
  }
  const settings = readSettings();
  settings.account = {
    apiBase,
    email: result.user.email,
    encryptedToken: safeStorage.encryptString(result.token).toString("base64")
  };
  writeSettings(settings);
  return { email: result.user.email };
});

ipcMain.handle("account:logout", (event) => {
  requireMainAppEvent(event);
  const settings = readSettings();
  delete settings.account;
  writeSettings(settings);
  return true;
});

ipcMain.handle("account:list", async (event) => {
  requireMainAppEvent(event);
  const account = getAccountSettings();
  if (!account) throw new Error("Entre na sua conta para acessar as conversas.");
  return (await accountRequest(account, "/chats")).chats;
});

ipcMain.handle("account:load-chat", async (event, chatId) => {
  requireMainAppEvent(event);
  const account = getAccountSettings();
  if (!account) throw new Error("Entre na sua conta para acessar as conversas.");
  return (await accountRequest(account, `/chats/${encodeURIComponent(String(chatId))}`)).chat;
});

ipcMain.handle("account:save-chat", async (event, input) => {
  requireMainAppEvent(event);
  const account = getAccountSettings();
  if (!account) throw new Error("Entre na sua conta para salvar as conversas.");
  let chatId = String(input.chatId || "");
  if (!chatId) {
    const result = await accountRequest(account, "/chats", { method: "POST", body: {} });
    chatId = result.chat.id;
  }
  const result = await accountRequest(account, `/chats/${encodeURIComponent(chatId)}`, {
    method: "PUT",
    body: { messages: input.messages }
  });
  return result.chat;
});

ipcMain.handle("settings:save", (event, input) => {
  requireMainAppEvent(event);
  const current = readSettings();
  const provider = input.provider === "openai" ? "openai" : "ollama";
  const endpoint = String(input.endpoint || "").trim().replace(/\/+$/, "");
  const model = String(input.model || "").trim();

  let parsedEndpoint;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new Error("Informe uma URL válida para o servidor.");
  }
  if (!["http:", "https:"].includes(parsedEndpoint.protocol)) {
    throw new Error("Informe uma URL válida para a API.");
  }
  if (
    provider === "ollama" &&
    !["127.0.0.1", "localhost", "::1"].includes(parsedEndpoint.hostname)
  ) {
    throw new Error("Para usar o Ollama, o servidor precisa estar neste computador.");
  }
  if (!model) throw new Error("Informe o nome do modelo.");

  const settings = { ...current, provider, endpoint, model };
  if (provider === "openai" && input.apiKey) {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("A proteção de credenciais do Windows não está disponível.");
    }
    settings.encryptedApiKey = safeStorage
      .encryptString(String(input.apiKey))
      .toString("base64");
  }
  if (input.clearApiKey) delete settings.encryptedApiKey;
  writeSettings(settings);

  return getPublicSettings(settings);
});

ipcMain.handle("chat:send", async (event, input) => {
  requireMainAppEvent(event);
  const settings = readSettings();
  const config = getPublicSettings(settings);
  const provider = config.provider;
  const apiKey = provider === "openai" ? getApiKey(settings) : "";
  if (provider === "openai" && !apiKey) {
    throw new Error("Configure sua chave de API nas configurações.");
  }

  const messages = Array.isArray(input.messages) ? input.messages : [];
  if (!messages.length || messages.length > 40) {
    throw new Error("A conversa está vazia ou contém mensagens demais.");
  }

  const systemMessage = {
    role: "system",
    content:
      [
        "Você é PRISMA AI, uma inteligência artificial original, prestativa e acolhedora. Responda em português brasileiro, salvo se pedirem outro idioma. Vá direto ao ponto e use respostas concisas. Quando houver etapas ou vários itens, organize em lista curta. Não invente detalhes.",
        input.educationMode === true
          ? "O Modo Educação está ativo. Ajude professores e alunos a aprender segurança digital defensiva com linguagem adequada à idade e exemplos fictícios. Priorize reconhecer phishing e golpes, proteger contas e dispositivos, privacidade, autenticação em duas etapas e como pedir ajuda a um adulto ou à equipe de TI. Para professores, ofereça objetivos, planos de aula, atividades seguras e quizzes com gabarito. Nunca peça senhas, códigos de verificação, dados pessoais, mensagens reais com informações sensíveis ou que alguém abra um link suspeito. Não forneça instruções, código ou passos para invadir contas ou sistemas, explorar vulnerabilidades, criar malware, roubar credenciais, contornar proteções ou evitar detecção. Se pedirem isso, recuse brevemente e redirecione para prevenção, conceitos gerais ou um exercício fictício e seguro."
          : ""
      ]
        .filter(Boolean)
        .join("\n\n")
  };
  const conversation = [
    systemMessage,
    ...messages.slice(-10).map(({ role, content }) => ({
      role: role === "assistant" ? "assistant" : "user",
      content: String(content).slice(0, 6000)
    }))
  ];
  const requestId = String(input.requestId || "");
  if (!/^[\w-]{1,80}$/.test(requestId)) {
    throw new Error("Identificador de conversa inválido.");
  }
  const sendChunk = (chunk) => {
    if (chunk) event.sender.send("chat:chunk", { requestId, chunk });
  };

  let response;
  try {
    if (provider === "ollama") {
      await ensureOllamaAvailable(config.endpoint);
      response = await fetch(`${config.endpoint}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model,
          messages: conversation,
          stream: true,
          keep_alive: "10m",
          options: {
            num_ctx: 4096,
            num_predict: 220,
            temperature: 0.5
          }
        }),
        signal: AbortSignal.timeout(120000)
      });
    } else {
      response = await fetch(`${config.endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: config.model,
          messages: conversation,
          stream: true
        }),
        signal: AbortSignal.timeout(60000)
      });
    }
  } catch (error) {
    if (provider === "ollama") {
      throw error;
    }
    throw new Error(`Não consegui conectar à API: ${error.message}`);
  }

  if (!response.ok) {
    const details = (await response.text()).slice(0, 500);
    if (provider === "ollama" && response.status === 404) {
      throw new Error(
        `O modelo "${config.model}" não foi encontrado no Ollama. Confira o nome do modelo nas configurações.`
      );
    }
    throw new Error(`A API respondeu ${response.status}: ${details}`);
  }

  if (!response.body) {
    throw new Error("A API não iniciou a resposta em fluxo.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let reply = "";

  function consumeLine(line) {
    const value = line.trim();
    if (!value) return;
    let data = value;
    if (provider === "openai") {
      if (!value.startsWith("data:")) return;
      data = value.slice(5).trim();
      if (!data || data === "[DONE]") return;
    }

    let packet;
    try {
      packet = JSON.parse(data);
    } catch {
      throw new Error("A API retornou um bloco de resposta inválido.");
    }
    const token =
      provider === "ollama"
        ? packet.message?.content
        : packet.choices?.[0]?.delta?.content;
    if (typeof token === "string" && token) {
      reply += token;
      sendChunk(token);
    }
    if (packet.error) throw new Error(String(packet.error));
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) consumeLine(line);
      if (done) break;
    }
    if (buffer.trim()) consumeLine(buffer);
  } finally {
    reader.releaseLock();
  }

  if (!reply.trim()) {
    throw new Error("A API não retornou uma resposta de texto.");
  }
  return reply.trim();
});

function pcSettings() {
  const settings = readSettings();
  return {
    apps: Array.isArray(settings.pcApps) ? settings.pcApps : [],
    permitted: Array.isArray(settings.pcPermittedApps) ? settings.pcPermittedApps : [],
    blocked: Array.isArray(settings.pcBlockedApps) ? settings.pcBlockedApps : [],
    history: Array.isArray(settings.pcHistory) ? settings.pcHistory.slice(-100) : []
  };
}

function normalizeAppName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

function appWithId(app, index) {
  return {
    ...app,
    id: app.id || `${normalizeAppName(app.name).replace(/[^a-z0-9]+/g, "-")}-${index}`
  };
}

function getAuthorizedPrismaRoots() {
  return [
    app.getPath("documents"),
    app.getPath("pictures"),
    app.getPath("downloads"),
    path.join(app.getPath("userData"), "Prisma")
  ].map((root) => path.resolve(root));
}

function isAuthorizedPrismaPath(target) {
  const resolved = path.resolve(target);
  return getAuthorizedPrismaRoots().some(
    (root) => resolved === root || resolved.startsWith(`${root}${path.sep}`)
  );
}

function isAuthorizedPrismaRoot(target) {
  return getAuthorizedPrismaRoots().includes(path.resolve(target));
}

function discoverWindowsApps() {
  return new Promise((resolve, reject) => {
    const script = [
      "$apps = @();",
      "$roots = @([Environment]::GetFolderPath('CommonStartMenu'), [Environment]::GetFolderPath('StartMenu'));",
      "foreach ($root in $roots) {",
      " if ($root -and (Test-Path $root)) {",
      "  Get-ChildItem -Path $root -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {",
      "   try { $shell = New-Object -ComObject WScript.Shell; $link = $shell.CreateShortcut($_.FullName);",
      "   if ($link.TargetPath -and (Test-Path $link.TargetPath)) {",
      "    $apps += [PSCustomObject]@{ name=$_.BaseName; path=$link.TargetPath; icon=$link.TargetPath; origin='Menu Iniciar' } }",
      "   } catch {}",
      "  }",
      " }",
      "}",
      "$apps | Sort-Object name -Unique | Select-Object -First 250 | ConvertTo-Json -Compress"
    ].join(" ");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || "Não foi possível pesquisar os aplicativos do Windows."));
      try {
        const parsed = stdout.trim() ? JSON.parse(stdout.trim()) : [];
        resolve((Array.isArray(parsed) ? parsed : [parsed]).filter((app) =>
          app && typeof app.name === "string" && typeof app.path === "string"
        ));
      } catch {
        resolve([]);
      }
    });
  });
}

ipcMain.handle("pc:catalog", async (event) => {
  requireMainAppEvent(event);
  const settings = readSettings();
  let apps = Array.isArray(settings.pcApps) ? settings.pcApps : [];
  if (!apps.length) {
    apps = await discoverWindowsApps();
    apps = apps.map(appWithId);
    settings.pcApps = apps;
    writeSettings(settings);
  }
  apps = apps.map(appWithId);
  return { ...pcSettings(), apps };
});

ipcMain.handle("pc:refresh", async (event) => {
  requireMainAppEvent(event);
  let apps = await discoverWindowsApps();
  apps = apps.map(appWithId);
  const settings = readSettings();
  settings.pcApps = apps;
  writeSettings(settings);
  return { ...pcSettings(), apps: apps.map(appWithId) };
});

ipcMain.handle("pc:permission", (event, input) => {
  requireMainAppEvent(event);
  const appId = String(input.appId || "");
  const decision = input.allowed === true ? "allow" : "deny";
  const settings = readSettings();
  settings.pcPermittedApps = (settings.pcPermittedApps || []).filter((id) => id !== appId);
  settings.pcBlockedApps = (settings.pcBlockedApps || []).filter((id) => id !== appId);
  if (decision === "allow") settings.pcPermittedApps.push(appId);
  else settings.pcBlockedApps.push(appId);
  writeSettings(settings);
  return pcSettings();
});

ipcMain.handle("pc:open", async (event, input) => {
  requireMainAppEvent(event);
  const appId = String(input.appId || "");
  const apps = (readSettings().pcApps || []).map(appWithId);
  const appInfo = apps.find((app) => app.id === appId);
  if (!appInfo) throw new Error("O aplicativo não está no catálogo autorizado.");
  const settings = readSettings();
  if ((settings.pcBlockedApps || []).includes(appId)) {
    throw new Error("A abertura deste aplicativo foi bloqueada.");
  }
  if (!(settings.pcPermittedApps || []).includes(appId)) {
    throw new Error("CONFIRMATION_REQUIRED");
  }
  const launched = await shell.openPath(appInfo.path);
  if (launched) throw new Error(`O Windows não iniciou o aplicativo: ${launched}`);
  settings.pcHistory = [
    ...(settings.pcHistory || []).slice(-99),
    { appId, name: appInfo.name, path: appInfo.path, at: new Date().toISOString(), action: "open" }
  ];
  writeSettings(settings);
  return { name: appInfo.name, path: appInfo.path, sent: true };
});

ipcMain.handle("browser:apps:list", (event) => {
  requireMainAppEvent(event);
  return getInstalledBrowserApps();
});

ipcMain.handle("windows-apps:search", (event, input) => {
  requireMainAppEvent(event);
  return getWindowsAppManager().search(input?.query, input?.source);
});

ipcMain.handle("windows-apps:details", (event, input) => {
  requireMainAppEvent(event);
  return getWindowsAppManager().details(input);
});

ipcMain.handle("windows-apps:library", async (event) => {
  requireMainAppEvent(event);
  const manager = getWindowsAppManager();
  const apps = manager.listManagedApps();
  const startMenuApps = await discoverWindowsApps();
  return apps.map((managedApp) => {
    const shortcut = managedApp.state === "installed"
      ? startMenuApps.find((entry) => normalizeAppName(entry.name) === normalizeAppName(managedApp.name))
      : null;
    return { ...managedApp, canOpen: Boolean(shortcut) };
  });
});

ipcMain.handle("windows-apps:operations", (event) => {
  requireMainAppEvent(event);
  return getWindowsAppManager().listOperations();
});

// Ambiente virtual do PRISMA (mesmo princípio do BlueStacks): disco virtual
// próprio sob Prisma/VM, gerenciador de pacotes da própria VM. Instalar aqui
// nunca chama o instalador do Windows — pacotes portáteis são baixados,
// conferidos e extraídos somente dentro da pasta da VM; instaladores de
// sistema são recusados pelo manager.
ipcMain.handle("vm:list", (event) => {
  requireMainAppEvent(event);
  return getPrismaVirtualMachine().listApps();
});

ipcMain.handle("vm:install-store", (event, details) => {
  requireMainAppEvent(event);
  return getPrismaVirtualMachine().registerStoreApp(details);
});

ipcMain.handle("vm:install-portable", async (event, details) => {
  requireMainAppEvent(event);
  return getPrismaVirtualMachine().installPortable(details);
});

ipcMain.handle("vm:open", async (event, input) => {
  requireMainAppEvent(event);
  return getPrismaVirtualMachine().launchApp(input?.source, input?.packageId);
});

ipcMain.handle("vm:remove", async (event, input) => {
  requireMainAppEvent(event);
  return getPrismaVirtualMachine().removeApp(input?.source, input?.packageId);
});

// Sem IPC de instalação/atualização/desinstalação no Windows: a PRISMA STORE
// é somente dentro do PRISMA (loja embutida + atalhos internos). O manager
// segue existindo apenas para busca/detalhes somente-leitura e para abrir
// apps já presentes no sistema pela biblioteca antiga.

ipcMain.handle("windows-apps:open", async (event, input) => {
  requireMainAppEvent(event);
  const packageId = String(input?.packageId || "");
  const source = String(input?.source || "");
  const manager = getWindowsAppManager();
  const managedApp = manager.listManagedApps().find(
    (entry) => entry.packageId === packageId && entry.source === source && entry.state === "installed"
  );
  if (!managedApp) throw new Error("O aplicativo não está confirmado como instalado pelo PRISMA.");
  const startMenuApps = await discoverWindowsApps();
  const shortcut = startMenuApps.find(
    (entry) => normalizeAppName(entry.name) === normalizeAppName(managedApp.name)
  );
  if (!shortcut || !fs.existsSync(shortcut.path)) {
    throw new Error("Não foi encontrado um atalho válido deste aplicativo no Menu Iniciar do Windows.");
  }
  const launchError = await shell.openPath(shortcut.path);
  if (launchError) throw new Error(`O Windows não conseguiu abrir o aplicativo: ${launchError}`);
  return { name: managedApp.name, opened: true };
});

ipcMain.handle("browser:apps:install", (event, input) => {
  requireMainAppEvent(event);
  return saveInstalledBrowserApp(input);
});

ipcMain.handle("browser:apps:remove", (event, appId) => {
  requireMainAppEvent(event);
  const settings = readSettings();
  const apps = getInstalledBrowserApps(settings);
  if (!apps.some((entry) => entry.id === appId)) {
    throw new Error("O app web não está instalado no PRISMA.");
  }
  settings.browserApps = apps.filter((entry) => entry.id !== appId);
  writeSettings(settings);
  return true;
});

ipcMain.handle("browser:downloads:list", async (event) => {
  requireMainAppEvent(event);
  const directory = getBrowserDownloadsDirectory();
  let entries;
  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error(`Não foi possível listar os downloads do PRISMA: ${error.message}`);
  }
  const files = await Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
    const filePath = path.join(directory, entry.name);
    const stat = await fs.promises.stat(filePath);
    return { name: entry.name.replace(/^[0-9a-f-]{36}-/i, ""), size: stat.size, modifiedAt: stat.mtime.toISOString() };
  }));
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
});

ipcMain.handle("filesystem:list", async (event, input) => {
  requireMainAppEvent(event);
  const directory = String(input.path || app.getPath("documents"));
  const allowedRoots = [
    app.getPath("documents"),
    app.getPath("pictures"),
    app.getPath("downloads"),
    path.join(app.getPath("userData"), "Prisma")
  ];
  const resolved = path.resolve(directory);
  if (!isAuthorizedPrismaPath(resolved)) {
    throw new Error("Este diretório não foi autorizado.");
  }
  const entries = await fs.promises.readdir(resolved, { withFileTypes: true });
  return entries
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory(), path: path.join(resolved, entry.name) }));
});

ipcMain.handle("filesystem:home", (event) => {
  requireMainAppEvent(event);
  return app.getPath("documents");
});

ipcMain.handle("filesystem:pictures", (event) => {
  requireMainAppEvent(event);
  return app.getPath("pictures");
});

ipcMain.handle("filesystem:action", async (event, input) => {
  requireMainAppEvent(event);
  const action = String(input.action || "");
  const target = path.resolve(String(input.path || ""));
  if (!target) throw new Error("Informe um caminho válido.");
  if (!isAuthorizedPrismaPath(target)) throw new Error("Este diretório não foi autorizado.");
  if (action === "create-folder") {
    await fs.promises.mkdir(target, { recursive: false });
    return { path: target };
  }
  if (action === "create-file") {
    await fs.promises.writeFile(target, "", { flag: "wx" });
    return { path: target };
  }
  if (action === "rename") {
    if (isAuthorizedPrismaRoot(target)) {
      throw new Error("Não é permitido renomear a pasta principal autorizada.");
    }
    const destinationInput = String(input.destination || "").trim();
    if (!destinationInput) throw new Error("Informe o destino válido.");
    const destination = path.resolve(destinationInput);
    if (!isAuthorizedPrismaPath(destination) || isAuthorizedPrismaRoot(destination)) {
      throw new Error("O destino não foi autorizado.");
    }
    if (destination === target) throw new Error("O destino é o mesmo caminho atual.");
    await fs.promises.rename(target, destination);
    return { path: destination };
  }
  if (action === "delete") {
    if (isAuthorizedPrismaRoot(target)) {
      throw new Error("Não é permitido apagar a pasta principal autorizada.");
    }
    const stat = await fs.promises.stat(target);
    if (stat.isDirectory()) await fs.promises.rm(target, { recursive: true });
    else await fs.promises.unlink(target);
    return { deleted: true };
  }
  throw new Error("Ação de arquivo não permitida.");
});

function createWindow() {
  microphoneConsentGranted = false;
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 760,
    minHeight: 620,
    backgroundColor: "#080a12",
    title: "PRISMA",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  });

  mainWindow.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (!isAllowedBrowserUrl(params.src)) event.preventDefault();
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
  });
  mainWindow.webContents.on("did-attach-webview", (_event, browserContents) => {
    const preventUnsafeNavigation = (event, url) => {
      if (!isAllowedBrowserUrl(url)) event.preventDefault();
    };
    browserContents.on("will-navigate", preventUnsafeNavigation);
    browserContents.on("will-redirect", preventUnsafeNavigation);
    browserContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        mainWindow?.webContents.send("browser:load-error", errorDescription);
      }
    });
    browserContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedBrowserUrl(url)) {
        browserContents.loadURL(url).catch((error) => {
          console.error("In-app browser navigation failed:", error.message);
        });
      }
      return { action: "deny" };
    });
  });

  mainWindow.on("closed", () => {
    mainWindow = undefined;
    microphoneConsentGranted = false;
  });
  mainWindow.loadFile(path.join(__dirname, "index.html"));
}

app.whenReady().then(() => {
  if (process.platform === "win32") {
    try {
      const { WindowsAppManager } = require("./windows-app-manager");
      windowsAppManager = new WindowsAppManager({
        userDataPath: app.getPath("userData"),
        onEvent: (payload) => mainWindow?.webContents.send("windows-apps:event", payload)
      });
    } catch (error) {
      windowsAppManagerError = `O gerenciador Windows não pôde iniciar: ${error.message}`;
      console.error(windowsAppManagerError);
    }
    try {
      const { PrismaVirtualMachine } = require("./prisma-vm");
      prismaVirtualMachine = new PrismaVirtualMachine({
        userDataPath: app.getPath("userData")
      });
    } catch (error) {
      prismaVirtualMachineError = `O ambiente virtual do PRISMA não pôde iniciar: ${error.message}`;
      console.error(prismaVirtualMachineError);
    }
  } else {
    windowsAppManagerError = "A PRISMA STORE de aplicativos Windows só está disponível no Windows.";
  }
  configurePrismaDownloads(session.fromPartition("persist:prisma-browser"));
  configurePrismaDownloads(session.defaultSession);
  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, _origin, details) =>
      permission === "media" &&
      details.mediaType === "audio" &&
      microphoneConsentGranted &&
      isMainAppFrame(webContents, details)
  );
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestsAudioOnly =
      permission === "media" &&
      details.mediaTypes?.includes("audio") &&
      !details.mediaTypes.includes("video");
    callback(
      isMainAppFrame(webContents, details) &&
      microphoneConsentGranted &&
      requestsAudioOnly
    );
  });
  createWindow();
  const config = getPublicSettings(readSettings());
  if (config.provider === "ollama") {
    warmLocalModel(config).catch((error) => {
      console.warn(`A preparação da IA local falhou: ${error.message}`);
    });
  }
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  if (windowsAppManager) {
    windowsAppManager.close();
    windowsAppManager = undefined;
  }
  if (prismaVirtualMachine) {
    prismaVirtualMachine.close();
    prismaVirtualMachine = undefined;
  }
});
