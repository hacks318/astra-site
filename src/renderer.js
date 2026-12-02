const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const appLayer = $("#window-layer");
const taskbarApps = $("#taskbar-apps");
const startMenu = $("#start-menu");
const sidePanel = $("#side-panel");
const windows = new Map();
const installedBrowserApps = new Map();
let topZ = 20;

const appDefinitions = {
  ai: { title: "PRISMA AI", symbol: "P" },
  files: { title: "Explorador de arquivos", symbol: "▦" },
  studio: { title: "PRISMA STUDIO", symbol: "</>" },
  browser: { title: "Navegador", symbol: "C" },
  store: { title: "Loja PRISMA", symbol: "L" },
  terminal: { title: "Terminal", symbol: ">_" },
  gallery: { title: "Galeria", symbol: "◇" },
  downloads: { title: "Central de downloads", symbol: "↓" },
  tasks: { title: "Gerenciador de tarefas", symbol: "▥" },
  settings: { title: "Configurações", symbol: "⚙" }
};

function taskbarButton(appId) {
  let button = $(`[data-task-app="${appId}"]`, taskbarApps);
  if (!button) {
    button = document.createElement("button");
    button.className = "taskbar-app";
    button.dataset.taskApp = appId;
    const symbol = document.createElement("span");
    symbol.textContent = appDefinitions[appId]?.symbol || "•";
    button.append(symbol);
    button.title = appDefinitions[appId]?.title || appId;
    button.addEventListener("click", () => toggleWindow(appId));
    taskbarApps.append(button);
  }
  return button;
}

function registerInstalledBrowserApp(app) {
  const appId = `webapp-${app.id}`;
  const symbol = Array.from(app.name)[0]?.toLocaleUpperCase("pt-BR") || "W";
  installedBrowserApps.set(appId, app);
  appDefinitions[appId] = { title: app.name, symbol };

  const createShortcut = (className, iconClass) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.dataset.app = appId;
    button.dataset.browserAppId = app.id;
    const icon = document.createElement("span");
    icon.className = iconClass;
    icon.textContent = symbol;
    const label = document.createElement("span");
    label.textContent = app.name;
    button.append(icon, label);
    button.title = app.name;
    button.addEventListener("click", () => openApp(appId));
    return button;
  };

  const desktop = $(".desktop-app[data-app='" + appId + "']");
  if (!desktop) $(".desktop-icons").append(createShortcut("desktop-app", "app-icon browser-icon"));
  const start = $("#installed-web-apps button[data-browser-app-id='" + app.id + "']");
  if (!start) $("#installed-web-apps").append(createShortcut("", "mini-icon browser-icon"));
  $("#installed-web-apps-label").hidden = installedBrowserApps.size === 0;
}

function unregisterInstalledBrowserApp(appId) {
  const app = installedBrowserApps.get(appId);
  if (!app) return;
  installedBrowserApps.delete(appId);
  delete appDefinitions[appId];
  for (const shortcut of $$("[data-browser-app-id]")) {
    if (shortcut.dataset.browserAppId === app.id) shortcut.remove();
  }
  $("#installed-web-apps-label").hidden = installedBrowserApps.size === 0;
}

async function loadInstalledBrowserApps() {
  const status = $("#installed-web-apps-status");
  try {
    const apps = await prisma.listBrowserApps();
    for (const app of apps) registerInstalledBrowserApp(app);
    status.hidden = true;
  } catch (error) {
    status.textContent = `Não foi possível carregar os apps web do PRISMA: ${error.message}`;
    status.hidden = false;
    console.error("Could not load installed PRISMA web apps:", error.message);
  }
}

async function loadInstalledWindowsApps() {
  const status = $("#installed-windows-apps-status");
  const container = $("#installed-windows-apps");
  try {
    const apps = await prisma.listWindowsApps();
    const installedApps = apps.filter((app) => app.state === "installed");
    container.replaceChildren();
    for (const app of installedApps) {
      const button = document.createElement("button");
      button.type = "button";
      const icon = document.createElement("span");
      icon.className = "mini-icon settings-icon";
      icon.textContent = Array.from(app.name)[0]?.toLocaleUpperCase("pt-BR") || "W";
      const label = document.createElement("span");
      label.textContent = app.name;
      const details = document.createElement("small");
      details.textContent = app.canOpen
        ? `Windows · versão ${app.installedVersion || "instalada"}`
        : "Instalado · atalho do Menu Iniciar indisponível";
      label.append(details);
      button.append(icon, label);
      button.disabled = !app.canOpen;
      if (app.canOpen) {
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            await prisma.openWindowsApp(app.packageId);
            status.textContent = `${app.name} foi aberto no Windows.`;
            status.hidden = false;
          } catch (error) {
            status.textContent = `Não foi possível abrir ${app.name}: ${error.message}`;
            status.hidden = false;
          } finally {
            button.disabled = false;
          }
        });
      } else {
        button.title = "O PRISMA só abre aplicativos por um destino verificado no Menu Iniciar do Windows.";
      }
      container.append(button);
    }
    $("#installed-windows-apps-label").hidden = installedApps.length === 0;
    status.hidden = true;
  } catch (error) {
    status.textContent = `Biblioteca Windows indisponível: ${error.message}`;
    status.hidden = false;
    console.error("Could not load installed Windows apps:", error.message);
  }
}

prisma.onWindowsAppsEvent((payload) => {
  if (payload.type === "library-changed") {
    loadInstalledWindowsApps();
  }
});

function focusWindow(appId) {
  for (const [id, windowInfo] of windows) {
    windowInfo.element.classList.toggle("focused", id === appId);
  }
  const info = windows.get(appId);
  if (!info) return;
  info.element.classList.remove("minimized");
  info.element.style.zIndex = ++topZ;
  taskbarButton(appId).classList.add("active", "focused");
  for (const button of $$(".taskbar-app", taskbarApps)) {
    if (button.dataset.taskApp !== appId) button.classList.remove("focused");
  }
}

function toggleWindow(appId) {
  const info = windows.get(appId);
  if (!info) return openApp(appId);
  if (info.element.classList.contains("minimized")) return focusWindow(appId);
  if (Number(info.element.style.zIndex) === topZ) info.element.classList.add("minimized");
  else focusWindow(appId);
  if (info.element.classList.contains("minimized")) taskbarButton(appId).classList.remove("focused");
}

function closeWindow(appId) {
  const info = windows.get(appId);
  if (!info) return;
  info.cleanup?.();
  info.element.remove();
  windows.delete(appId);
  const button = $(`[data-task-app="${appId}"]`, taskbarApps);
  button?.remove();
}

function makeWindow(appId) {
  const definition = appDefinitions[appId] || { title: "App web", symbol: "W" };
  const windowElement = document.createElement("section");
  windowElement.className = "prisma-window";
  windowElement.dataset.app = appId;
  const offset = (windows.size % 7) * 24;
  windowElement.style.cssText = `left:${140 + offset}px;top:${74 + offset}px;width:min(760px,calc(100% - 230px));height:min(560px,calc(100% - 130px));z-index:${++topZ}`;
  windowElement.innerHTML = `
    <div class="window-titlebar">
      <span class="window-symbol">${escapeHtml(definition.symbol)}</span><strong>${escapeHtml(definition.title)}</strong>
      <div class="window-controls">
        <button type="button" data-control="minimize" title="Minimizar">−</button>
        <button type="button" data-control="maximize" title="Maximizar">□</button>
        <button type="button" data-control="close" class="close" title="Fechar">×</button>
      </div>
    </div>
    <div class="window-content"></div>
    <span class="resize-handle"></span>`;
  appLayer.append(windowElement);
  const content = $(".window-content", windowElement);
  windows.set(appId, { element: windowElement, content });
  setupDrag(windowElement);
  setupResize(windowElement);
  windowElement.addEventListener("mousedown", () => focusWindow(appId));
  $('[data-control="close"]', windowElement).addEventListener("click", () => closeWindow(appId));
  $('[data-control="minimize"]', windowElement).addEventListener("click", () => {
    windowElement.classList.add("minimized");
    taskbarButton(appId).classList.remove("focused");
  });
  $('[data-control="maximize"]', windowElement).addEventListener("click", () => windowElement.classList.toggle("maximized"));
  taskbarButton(appId).classList.add("active", "focused");
  focusWindow(appId);
  return content;
}

function setupDrag(windowElement) {
  const titlebar = $(".window-titlebar", windowElement);
  let startX = 0, startY = 0, left = 0, top = 0, dragging = false;
  titlebar.addEventListener("mousedown", (event) => {
    if (event.target.closest("button") || windowElement.classList.contains("maximized")) return;
    dragging = true;
    const rect = windowElement.getBoundingClientRect();
    startX = event.clientX; startY = event.clientY; left = rect.left; top = rect.top;
  });
  window.addEventListener("mousemove", (event) => {
    if (!dragging) return;
    windowElement.style.left = `${Math.max(0, left + event.clientX - startX)}px`;
    windowElement.style.top = `${Math.max(48, top + event.clientY - startY)}px`;
  });
  window.addEventListener("mouseup", () => { dragging = false; });
}

function setupResize(windowElement) {
  const handle = $(".resize-handle", windowElement);
  let dragging = false, startX = 0, startY = 0, width = 0, height = 0;
  handle.addEventListener("mousedown", (event) => {
    event.stopPropagation();
    dragging = true;
    const rect = windowElement.getBoundingClientRect();
    startX = event.clientX; startY = event.clientY; width = rect.width; height = rect.height;
  });
  window.addEventListener("mousemove", (event) => {
    if (!dragging) return;
    windowElement.style.width = `${Math.max(420, width + event.clientX - startX)}px`;
    windowElement.style.height = `${Math.max(300, height + event.clientY - startY)}px`;
  });
  window.addEventListener("mouseup", () => { dragging = false; });
}

function openApp(appId) {
  if (windows.has(appId)) return focusWindow(appId);
  closeStart();
  const content = makeWindow(appId);
  if (appId === "ai") renderAI(content);
  if (appId === "files") renderFiles(content);
  if (appId === "studio") renderStudio(content);
  if (appId === "browser") renderBrowser(content);
  if (appId === "store") renderStore(content);
  if (installedBrowserApps.has(appId)) {
    const installedApp = installedBrowserApps.get(appId);
    renderBrowser(content, installedApp.url, installedApp, appId);
  }
  if (appId === "terminal") renderTerminal(content);
  if (appId === "gallery") renderGallery(content);
  if (appId === "downloads") renderDownloads(content);
  if (appId === "tasks") renderTasks(content);
  if (appId === "settings") renderSettings(content);
}

async function renderStore(root) {
  root.innerHTML = `
    <div class="app-main store-main">
      <header class="store-header">
        <div><p class="start-label">GERENCIADOR WINDOWS</p><h2>PRISMA STORE</h2><p>Pesquise no catálogo WinGet e gerencie aplicativos Windows reais. A instalação afeta este Windows, não um ambiente isolado.</p></div>
      </header>
      <p class="store-notice">WinGet utiliza a fonte oficial configurada no Windows. Confira o publicador e a versão antes de instalar. O instalador pode solicitar a autorização do Windows; o PRISMA não ignora avisos nem concede privilégios administrativos.</p>
      <form class="store-search" id="windows-store-search"><input class="text-input" id="windows-store-query" type="search" maxlength="100" placeholder="Pesquisar aplicativos Windows" aria-label="Pesquisar aplicativos Windows" required /><button class="primary-button" type="submit">Pesquisar</button></form>
      <p id="windows-store-status" role="status" aria-live="polite">Preparando gerenciador Windows...</p>
      <div class="store-grid" id="windows-store-results"></div>
      <h3 class="store-section-title">Biblioteca Windows</h3>
      <div class="store-grid" id="windows-store-library"></div>
      <h3 class="store-section-title">Atividade recente</h3>
      <div class="store-operations" id="windows-store-operations"></div>
      <section class="store-web-section">
        <header class="store-header">
          <div><p class="start-label">ATALHOS WEB</p><h2>Apps web</h2><p>Esses atalhos abrem sites dentro do PRISMA; não são programas Windows.</p></div>
          <button class="secondary-button" id="store-open-site" type="button">Abrir site da Loja</button>
        </header>
        <p id="store-status" role="status" aria-live="polite">Carregando catálogo web...</p>
        <div class="store-grid" id="store-apps"></div>
      </section>
    </div>`;

  const windowsStatus = $("#windows-store-status", root);
  const windowsResults = $("#windows-store-results", root);
  const windowsLibrary = $("#windows-store-library", root);
  const windowsOperations = $("#windows-store-operations", root);
  const webStatus = $("#store-status", root);
  const webGrid = $("#store-apps", root);
  const info = windows.get("store");
  $("#store-open-site", root).addEventListener("click", () => {
    openApp("browser");
    const browserWindow = windows.get("browser");
    const address = $("#browser-address", browserWindow?.content);
    if (address) {
      address.value = "https://hacks318.github.io/astra-site/site/store/";
      $("#browser-form", browserWindow.content).requestSubmit();
    }
  });

  if (info) {
    info.cleanup = prisma.onStoreAppInstalled((app) => {
      registerInstalledBrowserApp(app);
      for (const button of $$("[data-store-url]", webGrid)) {
        if (button.dataset.storeUrl === app.url) {
          button.disabled = true;
          button.textContent = "Instalado";
        }
      }
    });
  }

  function renderOperations(operations) {
    windowsOperations.replaceChildren();
    if (!operations.length) {
      windowsOperations.textContent = "Nenhuma operação de instalação foi executada pelo PRISMA.";
      return;
    }
    for (const operation of operations.slice(0, 10)) {
      const item = document.createElement("div");
      item.className = "store-operation";
      const title = document.createElement("strong");
      title.textContent = `${operation.packageId} · ${operation.action}`;
      const summary = document.createElement("small");
      summary.textContent = `${operation.state}${operation.progress === null ? "" : ` · ${operation.progress}%`} · ${operation.message}`;
      item.append(title, summary);
      windowsOperations.append(item);
    }
  }

  async function refreshWindowsLibrary() {
    const [apps, operations] = await Promise.all([
      prisma.listWindowsApps(),
      prisma.listWindowsAppOperations()
    ]);
    windowsLibrary.replaceChildren();
    if (!apps.length) {
      windowsLibrary.textContent = "A biblioteca Windows ainda está vazia.";
    }
    for (const app of apps) {
      const card = document.createElement("article");
      card.className = "store-card";
      const title = document.createElement("h3");
      title.textContent = app.name;
      const metadata = document.createElement("p");
      metadata.textContent = `${app.publisher} · ${app.state}${app.installedVersion ? ` · versão ${app.installedVersion}` : ""}${app.lastError ? ` · ${app.lastError}` : ""}`;
      const actions = document.createElement("div");
      actions.className = "store-actions";
      const addAction = (label, action, confirmMessage) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary-button";
        button.textContent = label;
        button.disabled = ["installing", "updating", "uninstalling"].includes(app.state);
        button.addEventListener("click", async () => {
          if (confirmMessage && !window.confirm(confirmMessage)) return;
          button.disabled = true;
          windowsStatus.textContent = `${label}: ${app.name}...`;
          try {
            const result = await action();
            windowsStatus.textContent = result?.id
              ? `${label} iniciado para ${app.name} (operação ${result.id}).`
              : `${app.name} foi aberto no Windows.`;
            await refreshWindowsLibrary();
          } catch (error) {
            windowsStatus.textContent = `Não foi possível ${label.toLocaleLowerCase("pt-BR")} ${app.name}: ${error.message}`;
            await refreshWindowsLibrary().catch((refreshError) => {
              console.error("Could not refresh Windows app library:", refreshError.message);
            });
          }
        });
        actions.append(button);
      };
      if (app.state === "installed") {
        if (app.canOpen) addAction("Abrir", () => prisma.openWindowsApp(app.packageId));
        addAction("Atualizar", () => prisma.updateWindowsApp(app.packageId),
          `Solicitar ao WinGet a atualização de ${app.name} (${app.packageId}) no Windows?`);
        addAction("Desinstalar", () => prisma.uninstallWindowsApp(app.packageId),
          `Solicitar ao WinGet a desinstalação de ${app.name} (${app.packageId}) do Windows?`);
      } else {
        const state = document.createElement("small");
        state.textContent = app.state === "failed" ? "A operação anterior falhou. Consulte a atividade." : "A instalação não foi confirmada pelo Windows.";
        actions.append(state);
      }
      card.append(title, metadata, actions);
      windowsLibrary.append(card);
    }
    renderOperations(operations);
  }

  async function searchWindowsApps(query) {
    windowsStatus.textContent = `Pesquisando "${query}" na fonte WinGet...`;
    windowsResults.replaceChildren();
    try {
      const results = await prisma.searchWindowsApps(query);
      if (!results.length) {
        windowsStatus.textContent = "Nenhum pacote apareceu na saída do WinGet para esta pesquisa.";
        return;
      }
      windowsStatus.textContent = `${results.length} resultado(s). Abra os detalhes para revisar o publicador e a versão.`;
      for (const result of results) {
        const card = document.createElement("article");
        card.className = "store-card";
        const title = document.createElement("h3");
        title.textContent = result.name;
        const metadata = document.createElement("p");
        metadata.textContent = `${result.packageId} · versão ${result.version} · fonte ${result.source}`;
        const details = document.createElement("div");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary-button";
        button.textContent = "Ver detalhes e instalar";
        button.addEventListener("click", async () => {
          button.disabled = true;
          details.textContent = "Carregando detalhes oficiais...";
          try {
            const app = await prisma.getWindowsAppDetails(result.packageId);
            details.replaceChildren();
            const detailText = document.createElement("p");
            detailText.textContent = `Publicador: ${app.publisher} · Versão: ${app.version} · Tipo: ${app.installerType || "informação indisponível"} · Origem: ${app.installerUrl || "URL não informada"} · SHA-256: ${app.installerSha256 || "não informado"}`;
            const installButton = document.createElement("button");
            installButton.type = "button";
            installButton.className = "primary-button";
            installButton.textContent = "Instalar no Windows";
            installButton.addEventListener("click", async () => {
              const confirmation = [
                `Instalar ${app.name} no Windows?`,
                `Publicador: ${app.publisher}`,
                `Versão: ${app.version}`,
                `Pacote: ${app.packageId}`,
                `Instalador: ${app.installerUrl || "origem gerenciada pelo WinGet"}`,
                `SHA-256: ${app.installerSha256 || "não informado"}`,
                "",
                "Isso instalará o programa no Windows, fora do ambiente do PRISMA. O Windows ainda pode pedir autorização."
              ].join("\\n");
              if (!window.confirm(confirmation)) return;
              installButton.disabled = true;
              windowsStatus.textContent = `Solicitando instalação de ${app.name} ao WinGet...`;
              try {
                const operation = await prisma.installWindowsApp(app);
                windowsStatus.textContent = `Instalação iniciada (operação ${operation.id}).`;
                await refreshWindowsLibrary();
              } catch (error) {
                installButton.disabled = false;
                windowsStatus.textContent = `Não foi possível iniciar a instalação: ${error.message}`;
              }
            });
            details.append(detailText, installButton);
          } catch (error) {
            details.textContent = `Não foi possível obter detalhes confiáveis: ${error.message}`;
          } finally {
            button.disabled = false;
          }
        });
        card.append(title, metadata, button, details);
        windowsResults.append(card);
      }
    } catch (error) {
      windowsStatus.textContent = `Pesquisa WinGet indisponível: ${error.message}`;
    }
  }

  $("#windows-store-search", root).addEventListener("submit", (event) => {
    event.preventDefault();
    const query = $("#windows-store-query", root).value.trim();
    if (query) searchWindowsApps(query);
  });

  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onWindowsAppsEvent((payload) => {
      if (payload.type === "operation") {
        const operation = payload.operation;
        windowsStatus.textContent = `${operation.packageId}${operation.progress === null ? "" : ` · ${operation.progress}%`}: ${operation.message}`;
        prisma.listWindowsAppOperations().then(renderOperations).catch((error) => {
          console.error("Could not refresh Windows app operations:", error.message);
        });
        if (operation.state !== "running") refreshWindowsLibrary().catch((error) => {
          windowsStatus.textContent = `A operação terminou, mas não foi possível atualizar a biblioteca: ${error.message}`;
        });
      } else if (payload.type === "library-changed") {
        refreshWindowsLibrary().catch((error) => {
          windowsStatus.textContent = `Não foi possível atualizar a biblioteca: ${error.message}`;
        });
      }
    });
    info.cleanup = () => {
      previousCleanup?.();
      unsubscribe();
    };
  }

  try {
    const [appsResult, catalogResult] = await Promise.allSettled([
      refreshWindowsLibrary(),
      Promise.all([prisma.getAppStoreCatalog(), prisma.listBrowserApps()])
    ]);
    if (appsResult.status === "rejected") {
      windowsStatus.textContent = `Gerenciador Windows indisponível: ${appsResult.reason.message}`;
    } else {
      windowsStatus.textContent = "Gerenciador Windows pronto. Instalações só começam após confirmação.";
    }
    if (catalogResult.status === "rejected") throw catalogResult.reason;
    const [catalog, installedApps] = catalogResult.value;
    const installedUrls = new Set(installedApps.map((app) => app.url));
    webGrid.replaceChildren();
    for (const app of catalog) {
      const card = document.createElement("article");
      card.className = "store-card";
      const category = document.createElement("small");
      category.textContent = app.category;
      const title = document.createElement("h3");
      title.textContent = app.name;
      const description = document.createElement("p");
      description.textContent = app.description;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "primary-button";
      button.dataset.storeUrl = app.url;
      button.disabled = installedUrls.has(app.url);
      button.textContent = button.disabled ? "Instalado" : "Baixar e instalar";
      button.addEventListener("click", async () => {
        button.disabled = true;
        button.textContent = "Baixando...";
        webStatus.textContent = `Baixando e instalando ${app.name}...`;
        try {
          const installedApp = await prisma.downloadStoreApp(app.id);
          registerInstalledBrowserApp(installedApp);
          button.textContent = "Instalado";
          webStatus.textContent = `${app.name} instalado. O atalho já está na tela inicial.`;
        } catch (error) {
          button.disabled = false;
          button.textContent = "Tentar novamente";
          webStatus.textContent = `Não foi possível instalar ${app.name}: ${error.message}`;
        }
      });
      card.append(category, title, description, button);
      webGrid.append(card);
    }
    webStatus.textContent = `${catalog.length} atalhos web disponíveis.`;
  } catch (error) {
    webStatus.textContent = `Não foi possível carregar a Loja PRISMA: ${error.message}`;
  }
}

function renderBrowser(root, initialUrl = "https://www.google.com", installedApp = null, appId = "browser") {
  root.innerHTML = `
    <div class="browser-app">
      <form class="browser-toolbar" id="browser-form">
        <button class="secondary-button" id="browser-back" type="button" aria-label="Voltar" title="Voltar">←</button>
        <button class="secondary-button" id="browser-forward" type="button" aria-label="Avançar" title="Avançar">→</button>
        <button class="secondary-button" id="browser-reload" type="button" aria-label="Recarregar" title="Recarregar">↻</button>
        <button class="secondary-button" id="browser-downloads" type="button" aria-label="Downloads" title="Downloads">↓</button>
        <input class="browser-address" id="browser-address" type="text" aria-label="Endereço ou pesquisa" placeholder="Pesquise ou digite um endereço" autocomplete="off" spellcheck="false" />
        <button class="primary-button" type="submit">Ir</button>
        <button class="secondary-button" id="browser-install" type="button">${installedApp ? "Remover app" : "Instalar no PRISMA"}</button>
      </form>
      <div class="browser-status" id="browser-status" role="status" aria-live="polite"></div>
      <div class="browser-view"></div>
    </div>`;

  const form = $("#browser-form", root);
  const address = $("#browser-address", root);
  const view = document.createElement("webview");
  const startUrl = new URL(initialUrl);
  if (!["http:", "https:"].includes(startUrl.protocol)) {
    throw new Error("O app web salvo tem um endereço inválido.");
  }
  view.setAttribute("partition", "persist:prisma-browser");
  view.setAttribute("webpreferences", "nodeIntegration=no,contextIsolation=yes,sandbox=yes");
  view.setAttribute("src", startUrl.href);
  const status = $("#browser-status", root);
  const back = $("#browser-back", root);
  const forward = $("#browser-forward", root);
  const installButton = $("#browser-install", root);
  let loadFailure = "";

  const updateControls = () => {
    back.disabled = !view.canGoBack();
    forward.disabled = !view.canGoForward();
  };
  const navigate = (input) => {
    const value = input.trim();
    if (!value) return;

    let target = value;
    if (!/^[a-z][a-z\d+.-]*:/i.test(value)) {
      const looksLikeAddress = !/\s/.test(value) &&
        (value.includes(".") || /^localhost(?::\d+)?(?:\/|$)/i.test(value));
      target = looksLikeAddress
        ? `https://${value}`
        : `https://www.google.com/search?q=${encodeURIComponent(value)}`;
    }

    let url;
    try {
      url = new URL(target);
    } catch {
      status.textContent = "Digite um endereço válido ou termo de pesquisa.";
      return;
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      status.textContent = "Por segurança, o navegador aceita apenas endereços HTTP ou HTTPS.";
      return;
    }

    address.value = url.href;
    loadFailure = "";
    status.textContent = `Carregando ${url.hostname}...`;
    view.loadURL(url.href).catch((error) => {
      loadFailure = error.message;
      status.textContent = `Não foi possível carregar a página: ${error.message}`;
    });
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    navigate(address.value);
  });
  back.addEventListener("click", () => {
    if (view.canGoBack()) view.goBack();
  });
  forward.addEventListener("click", () => {
    if (view.canGoForward()) view.goForward();
  });
  $("#browser-reload", root).addEventListener("click", () => view.reload());
  $("#browser-downloads", root).addEventListener("click", () => openApp("downloads"));
  installButton.addEventListener("click", async () => {
    installButton.disabled = true;
    try {
      if (installedApp) {
        await prisma.removeBrowserApp(installedApp.id);
        unregisterInstalledBrowserApp(`webapp-${installedApp.id}`);
        status.textContent = `${installedApp.name} foi removido do PRISMA.`;
        if (appId !== "browser") closeWindow(appId);
        else {
          installedApp = null;
          installButton.textContent = "Instalar no PRISMA";
        }
        return;
      }

      const newApp = await prisma.installBrowserApp({
        name: view.getTitle(),
        url: view.getURL()
      });
      installedApp = newApp;
      registerInstalledBrowserApp(newApp);
      installButton.textContent = "Remover app";
      status.textContent = `${newApp.name} foi instalado no PRISMA.`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      if (installButton.isConnected) installButton.disabled = false;
    }
  });
  for (const eventName of ["did-navigate", "did-navigate-in-page"]) {
    view.addEventListener(eventName, (event) => {
      address.value = event.url;
      loadFailure = "";
      status.textContent = "";
      updateControls();
    });
  }
  view.addEventListener("did-start-loading", () => {
    loadFailure = "";
    status.textContent = "Carregando página...";
  });
  view.addEventListener("did-stop-loading", () => {
    if (!loadFailure) status.textContent = "";
    updateControls();
  });
  view.addEventListener("did-fail-load", (event) => {
    if (event.isMainFrame && event.errorCode !== -3) {
      loadFailure = event.errorDescription;
      status.textContent = `Não foi possível carregar a página: ${event.errorDescription}`;
    }
  });

  const unsubscribers = [
    prisma.onBrowserLoadError((message) => {
      loadFailure = message;
      status.textContent = `Não foi possível carregar a página: ${message}`;
    }),
    prisma.onBrowserDownloadBlocked((filename) => {
      status.textContent = `O instalador ${filename} foi bloqueado. O PRISMA só instala apps web HTTPS.`;
    }),
    prisma.onBrowserDownloadComplete((filename) => {
      status.textContent = `Download salvo dentro do PRISMA: ${filename}`;
    }),
    prisma.onBrowserDownloadError((message) => {
      status.textContent = message;
    }),
    prisma.onStoreAppInstalled((app) => {
      registerInstalledBrowserApp(app);
      status.textContent = `${app.name} instalado no PRISMA; o atalho já está na tela inicial.`;
    }),
    prisma.onStoreInstallError(({ filename, message }) => {
      status.textContent = `O pacote ${filename} foi baixado, mas não pôde ser instalado: ${message}`;
    })
  ];
  const info = windows.get(appId);
  if (info) {
    info.cleanup = () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }
  $(".browser-view", root).append(view);
  updateControls();
}

function renderAI(root) {
  root.innerHTML = `<div class="app-layout"><aside class="app-sidebar"><button class="sidebar-button active">＋ Nova conversa</button><p class="start-label">HISTÓRICO</p><div id="ai-history"></div></aside><section class="app-main"><div class="chat-log" id="chat-log"></div><form class="chat-composer" id="chat-form"><textarea id="chat-input" placeholder="Pergunte ou dê uma instrução ao PRISMA..."></textarea><button type="submit" title="Enviar">↑</button></form></section></div>`;
  const log = $("#chat-log", root);
  const form = $("#chat-form", root);
  const input = $("#chat-input", root);
  let messages = [];
  function append(role, content) {
    const item = document.createElement("div");
    item.className = `chat-message ${role}`;
    item.textContent = content;
    log.append(item);
    log.scrollTop = log.scrollHeight;
  }
  append("assistant", "Olá. Sou a PRISMA AI. Posso conversar, analisar arquivos e controlar os aplicativos internos autorizados.");
  form.onsubmit = async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    append("user", text);
    const assistant = document.createElement("div");
    assistant.className = "chat-message assistant";
    assistant.textContent = "Pensando...";
    log.append(assistant);
    messages.push({ role: "user", content: text });
    try {
      const reply = await prisma.sendMessage(messages, (chunk) => {
        if (assistant.textContent === "Pensando...") assistant.textContent = "";
        assistant.textContent += chunk;
        log.scrollTop = log.scrollHeight;
      });
      messages.push({ role: "assistant", content: reply });
      executeVoiceIntent(text);
    } catch (error) {
      assistant.textContent = `Não consegui processar: ${error.message}`;
    }
  };
  $(".sidebar-button", root).addEventListener("click", () => { messages = []; log.replaceChildren(); append("assistant", "Nova conversa iniciada."); });
}

async function renderFiles(root) {
  root.innerHTML = `<div class="file-toolbar"><button class="secondary-button" id="files-back" disabled>←</button><input class="text-input" id="files-path" /><button class="secondary-button" id="files-new-folder">Nova pasta</button><button class="secondary-button" id="files-new-file">Novo arquivo</button></div><div class="file-grid" id="file-grid"></div>`;
  const backButton = $("#files-back", root);
  const pathInput = $("#files-path", root);
  const grid = $("#file-grid", root);
  let current;
  try {
    current = await prisma.getFilesHome();
  } catch (error) {
    grid.textContent = error.message;
    return;
  }
  const history = [];

  function updateBackButton() {
    backButton.disabled = history.length === 0;
  }

  async function load(directory, remember = true) {
    const target = String(directory || "").trim() || current;
    try {
      const entries = await prisma.listFiles(target);
      if (remember && target !== current) history.push(current);
      current = target;
      pathInput.value = current;
      grid.replaceChildren();
      for (const entry of entries) {
        const item = document.createElement("button");
        item.className = "file-item";
        item.innerHTML = `<small>${entry.isDirectory ? "▣" : "·"}</small><strong>${escapeHtml(entry.name)}</strong>`;
        item.addEventListener("dblclick", () => entry.isDirectory ? load(entry.path) : null);
        item.addEventListener("contextmenu", (event) => { event.preventDefault(); });
        grid.append(item);
      }
      updateBackButton();
      return true;
    } catch (error) {
      pathInput.value = current;
      grid.replaceChildren();
      const message = document.createElement("p");
      message.textContent = error.message;
      grid.append(message);
      return false;
    }
  }
  backButton.addEventListener("click", async () => {
    const previous = history[history.length - 1];
    if (previous && await load(previous, false)) history.pop();
    updateBackButton();
  });
  $("#files-new-folder", root).addEventListener("click", async () => {
    const name = prompt("Nome da pasta:");
    if (!name) return;
    await prisma.fileAction("create-folder", { path: `${current}\\${name}` }).catch((error) => alert(error.message));
    await load(current, false);
  });
  $("#files-new-file", root).addEventListener("click", async () => {
    const name = prompt("Nome do arquivo:");
    if (!name) return;
    await prisma.fileAction("create-file", { path: `${current}\\${name}` }).catch((error) => alert(error.message));
    await load(current, false);
  });
  pathInput.addEventListener("change", () => { load(pathInput.value); });
  pathInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      load(pathInput.value);
    }
  });
  await load(current, false);
}

function renderTerminal(root) {
  root.innerHTML = `<div class="terminal-output" id="terminal-output">PRISMA Terminal 1.0&#10;Comandos seguros: ajuda, limpar, hora, projetos, quem sou eu&#10;</div><div class="terminal-input"><span>prisma:&gt;&nbsp;</span><input id="terminal-command" autocomplete="off" /></div>`;
  const output = $("#terminal-output", root);
  const input = $("#terminal-command", root);
  const history = [];
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const command = input.value.trim();
    input.value = "";
    if (!command) return;
    history.push(command);
    let result = "";
    if (command === "ajuda") result = "Comandos disponíveis: ajuda, limpar, hora, projetos, quem sou eu";
    else if (command === "limpar") { output.textContent = ""; return; }
    else if (command === "hora") result = new Date().toLocaleString("pt-BR");
    else if (command === "projetos") result = "Use PRISMA STUDIO para criar e executar projetos controlados.";
    else if (command === "quem sou eu") result = "Você está no PRISMA OS.";
    else result = "Comando não permitido. O Terminal PRISMA não executa comandos arbitrários.";
    output.textContent += `prisma> ${command}\n${result}\n`;
    output.scrollTop = output.scrollHeight;
  });
  input.focus();
}

function renderStudio(root) {
  root.innerHTML = `<div class="studio-layout"><aside class="studio-tree"><p class="start-label">PROJETOS</p><button class="sidebar-button active" id="studio-new">＋ Novo projeto</button><div id="studio-files"></div></aside><section class="studio-editor"><div class="studio-actions"><button class="secondary-button" id="studio-run">Executar projeto</button><button class="secondary-button" id="studio-save">Salvar</button></div><textarea id="studio-code" spellcheck="false">&lt;main&gt;\n  &lt;h1&gt;Meu projeto PRISMA&lt;/h1&gt;\n&lt;/main&gt;</textarea></div></section></div>`;
  const code = $("#studio-code", root);
  const preview = document.createElement("iframe");
  preview.className = "studio-preview";
  preview.title = "Pré-visualização do projeto";
  preview.setAttribute("sandbox", "allow-scripts");
  const workspace = document.createElement("div");
  workspace.className = "studio-workspace";
  code.replaceWith(workspace);
  workspace.append(code, preview);
  const run = $("#studio-run", root);
  run.addEventListener("click", () => {
    preview.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Segoe UI,sans-serif;padding:32px;background:#eef1f8;color:#171a24}</style></head><body>${code.value}</body></html>`;
    root.classList.add("studio-preview-open");
  });
  $("#studio-save", root).addEventListener("click", () => {
    const blob = new Blob([code.value], { type: "text/html" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "projeto-prisma.html";
    link.click();
  });
  $("#studio-new", root).addEventListener("click", () => {
    code.value = "<main>\n  <h1>Novo projeto PRISMA</h1>\n</main>";
    preview.removeAttribute("srcdoc");
    root.classList.remove("studio-preview-open");
  });
}

function renderGallery(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">BIBLIOTECA DE IMAGENS</p><p style="color:var(--muted);font-size:12px">A Galeria mostra arquivos de mídia somente em diretórios autorizados.</p><button class="primary-button" id="gallery-open">Escolher pasta de imagens</button><div class="file-grid" id="gallery-grid"></div></div>`;
  $("#gallery-open", root).addEventListener("click", async () => {
    const grid = $("#gallery-grid", root);
    try {
      const entries = await prisma.listFiles("");
      const pictures = await Promise.resolve(entries.find((entry) => /imagens|pictures/i.test(entry.name))?.path);
      grid.innerHTML = "";
      if (!pictures) {
        grid.innerHTML = "<p>Nenhum diretório autorizado encontrado.</p>";
        return;
      }
      const media = await prisma.listFiles(pictures);
      for (const file of media.filter((entry) => /\.(png|jpe?g|gif|webp)$/i.test(entry.name))) {
        const item = document.createElement("div");
        item.className = "file-item";
        item.innerHTML = `<small>◇</small><strong>${escapeHtml(file.name)}</strong>`;
        grid.append(item);
      }
    } catch (error) {
      $("#gallery-grid", root).textContent = error.message;
    }
  });
}

async function renderDownloads(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">HISTÓRICO DO NAVEGADOR</p><div class="permission-card"><strong>Downloads do PRISMA</strong><small>Arquivos ficam nos dados do PRISMA, não na pasta Downloads do Windows. Instaladores Windows são bloqueados; apps web HTTPS podem ser instalados pela Loja ou pelo Navegador integrado.</small></div><div class="file-toolbar"><input class="text-input" id="downloads-search" type="search" placeholder="Pesquisar downloads" aria-label="Pesquisar downloads" /><button class="secondary-button" id="downloads-refresh">Atualizar</button></div><p id="downloads-status" role="status" aria-live="polite"></p><div id="downloads-list"></div></div>`;
  const status = $("#downloads-status", root);
  const list = $("#downloads-list", root);
  const search = $("#downloads-search", root);
  let files = [];

  function renderFiles() {
    const query = search.value.trim().toLocaleLowerCase("pt-BR");
    const visibleFiles = files.filter((file) => file.name.toLocaleLowerCase("pt-BR").includes(query));
    list.replaceChildren();
    if (!files.length) {
      status.textContent = "Ainda não há downloads dentro do PRISMA.";
      return;
    }
    if (!visibleFiles.length) {
      status.textContent = "Nenhum download corresponde à pesquisa.";
      return;
    }
    status.textContent = `${visibleFiles.length} de ${files.length} arquivo(s) baixado(s).`;

    for (const file of visibleFiles) {
      const row = document.createElement("div");
      row.className = "permission-card download-entry";
      const name = document.createElement("strong");
      name.textContent = file.name;
      const details = document.createElement("small");
      details.textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB · ${new Date(file.modifiedAt).toLocaleString("pt-BR")}`;
      const state = document.createElement("span");
      state.className = "download-state";
      state.textContent = "Baixado";
      row.append(name, details, state);
      list.append(row);
    }
  }

  async function refresh() {
    status.textContent = "Carregando downloads...";
    try {
      files = await prisma.listBrowserDownloads();
      renderFiles();
    } catch (error) {
      status.textContent = `Não foi possível carregar os downloads: ${error.message}`;
    }
  }

  search.addEventListener("input", renderFiles);
  $("#downloads-refresh", root).addEventListener("click", refresh);
  const info = windows.get("downloads");
  if (info) info.cleanup = prisma.onBrowserDownloadComplete(refresh);
  await refresh();
}

function renderTasks(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">APLICATIVOS ABERTOS</p><div id="task-list"></div><p class="start-label">SERVIÇOS</p><div class="permission-card"><strong>PRISMA AI</strong><small id="task-ai-status">Configurado pelo Ollama ou API compatível localmente.</small></div></div>`;
  const list = $("#task-list", root);
  list.replaceChildren();
  for (const [appId, info] of windows) {
    const row = document.createElement("div");
    row.className = "permission-card";
    row.innerHTML = `<strong>${escapeHtml(appDefinitions[appId]?.title || appId)}</strong><small>${info.element.classList.contains("minimized") ? "Minimizado" : "Em execução"}</small>`;
    list.append(row);
  }
}

function renderSettings(root) {
  root.innerHTML = `<div class="app-layout"><aside class="app-sidebar"><button class="sidebar-button active">Aparência</button><button class="sidebar-button" id="settings-permissions">Permissões do computador</button></aside><section class="app-main"><div class="settings-list"><div class="setting-row"><label>Tema claro<small>Alterna a aparência do ambiente.</small></label><input id="setting-theme" type="checkbox" /></div><div class="setting-row"><label>Cor de destaque<small>Personaliza a identidade visual.</small></label><input id="setting-accent" type="color" value="#8d74ff" /></div><div class="setting-row"><label>Animações<small>Ativa transições e efeitos visuais.</small></label><input id="setting-motion" type="checkbox" checked /></div></div></section></div>`;
  $("#setting-accent", root).addEventListener("input", (event) => document.documentElement.style.setProperty("--accent", event.target.value));
  $("#setting-theme", root).addEventListener("change", (event) => document.body.dataset.theme = event.target.checked ? "light" : "dark");
  $("#setting-motion", root).addEventListener("change", (event) => document.body.dataset.motion = event.target.checked ? "on" : "off");
  $("#settings-permissions", root).addEventListener("click", () => renderPermissions(root));
}

async function renderPermissions(root) {
  const main = $(".app-main", root);
  main.innerHTML = `<p class="start-label">PRISMA PC CONNECT</p><div id="permission-status"></div><div id="permission-list"></div>`;
  const status = $("#permission-status", main);
  const list = $("#permission-list", main);
  try {
    const state = await prisma.refreshPcCatalog();
    status.innerHTML = `<div class="permission-card"><strong>Conectado ao Windows</strong><small>${state.apps.length} aplicativos encontrados. Somente a ação explicitamente autorizada será executada.</small></div>`;
    list.replaceChildren();
    for (const app of state.apps.slice(0, 30)) {
      const allowed = state.permitted.includes(app.id);
      const card = document.createElement("div");
      card.className = "permission-card";
      card.innerHTML = `<strong>${escapeHtml(app.name)}</strong><small>${escapeHtml(app.path)}</small>`;
      const actions = document.createElement("div");
      actions.className = "permission-actions";
      const allow = document.createElement("button");
      allow.className = "primary-button";
      allow.textContent = allowed ? "Permitir novamente" : "Permitir";
      allow.addEventListener("click", async () => {
        await prisma.setPcPermission(app.id, true);
        status.querySelector("small").textContent = `Permissão concedida para ${app.name}.`;
      });
      const deny = document.createElement("button");
      deny.className = "secondary-button";
      deny.textContent = "Bloquear";
      deny.addEventListener("click", () => prisma.setPcPermission(app.id, false));
      actions.append(allow, deny);
      card.append(actions);
      list.append(card);
    }
  } catch (error) {
    status.innerHTML = `<div class="permission-card"><strong>Componente indisponível</strong><small>${escapeHtml(error.message)}</small></div>`;
  }
}

function escapeHtml(value) {
  const element = document.createElement("div");
  element.textContent = String(value);
  return element.innerHTML;
}

function closeStart() {
  startMenu.classList.remove("open");
}

function openSidePanel(title, content) {
  $("#side-panel-title").textContent = title;
  $("#side-panel-content").innerHTML = content;
  sidePanel.classList.add("open");
}

$("#start-button").addEventListener("click", () => startMenu.classList.toggle("open"));
$("#taskbar-start").addEventListener("click", () => startMenu.classList.toggle("open"));
$("#close-side-panel").addEventListener("click", () => sidePanel.classList.remove("open"));

for (const element of $$(".desktop-app, .start-grid button")) {
  element.addEventListener("click", () => openApp(element.dataset.app));
}

loadInstalledBrowserApps();
loadInstalledWindowsApps();

$("#app-search").addEventListener("input", (event) => {
  const term = event.target.value.toLocaleLowerCase("pt-BR");
  for (const button of $$(".start-grid button")) {
    button.hidden = term && !button.textContent.toLocaleLowerCase("pt-BR").includes(term);
  }
  for (const button of $$(".external-apps button")) {
    button.hidden = term && !button.textContent.toLocaleLowerCase("pt-BR").includes(term);
  }
});

async function loadExternalApps() {
  const container = $("#external-apps");
  async function loadCatalog(refresh = false) {
    container.innerHTML = `<button type="button" disabled><span class="mini-icon settings-icon">⌘</span><span>Carregando aplicativos...<small>Menu Iniciar do Windows</small></span></button>`;
    try {
      const state = refresh ? await prisma.refreshPcCatalog() : await prisma.getPcCatalog();
      container.replaceChildren();
      const refreshButton = document.createElement("button");
      refreshButton.type = "button";
      refreshButton.innerHTML = `<span class="mini-icon settings-icon">↻</span><span>Atualizar aplicativos<small>${state.apps.length} encontrados</small></span>`;
      refreshButton.addEventListener("click", () => loadCatalog(true));
      container.append(refreshButton);
      for (const app of state.apps.slice(0, 40)) {
        const button = document.createElement("button");
        button.type = "button";
        button.innerHTML = `<span class="mini-icon settings-icon">▦</span><span>${escapeHtml(app.name)}<small>${escapeHtml(app.origin || "Windows")}</small></span>`;
        button.addEventListener("click", () => openExternalApp(app));
        container.append(button);
      }
    } catch (error) {
      container.innerHTML = `<button type="button" id="pc-retry"><span class="mini-icon settings-icon">!</span><span>Falha ao carregar apps<small>${escapeHtml(error.message)}</small></span></button>`;
      $("#pc-retry", container).addEventListener("click", () => loadCatalog(true));
    }
  }
  await loadCatalog();
}

async function openExternalApp(app) {
  try {
    try {
      await prisma.openPcApp(app.id);
    } catch (error) {
      if (error.message !== "CONFIRMATION_REQUIRED") throw error;
      await prisma.setPcPermission(app.id, true);
      await prisma.openPcApp(app.id);
    }
    openSidePanel("PRISMA APP ENGINE", `<div class="permission-card"><strong>${escapeHtml(app.name)}</strong><small>Aplicativo aberto no Windows. A permissão foi salva somente para este app.</small></div>`);
  } catch (error) {
    openSidePanel("PRISMA PC CONNECT", `<div class="permission-card"><strong>Não foi possível abrir ${escapeHtml(app.name)}</strong><small>${escapeHtml(error.message)}</small></div>`);
  }
}

function executeVoiceIntent(text) {
  const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  if (normalized.includes("explorador") || normalized.includes("arquivos")) openApp("files");
  else if (normalized.includes("studio")) openApp("studio");
  else if (normalized.includes("navegador") || normalized.includes("browser")) openApp("browser");
  else if (normalized.includes("configur")) openApp("settings");
  else if (normalized.includes("terminal")) openApp("terminal");
  else if (normalized.includes("galeria")) openApp("gallery");
  else if (normalized.includes("minimize todas") || normalized.includes("minimizar todas")) {
    for (const [, info] of windows) info.element.classList.add("minimized");
  } else if (normalized.includes("area de trabalho") || normalized.includes("área de trabalho")) {
    for (const [, info] of windows) info.element.classList.add("minimized");
  } else if (normalized.includes("abra o ")) {
    const term = normalized.replace("abra o ", "").trim();
    $$(".external-apps button").find((button) => button.textContent.toLocaleLowerCase("pt-BR").includes(term))?.click();
  }
}

let recognition;
const voiceButton = $("#voice-button");
voiceButton.addEventListener("click", async () => {
  if (!("SpeechRecognition" in window) && !("webkitSpeechRecognition" in window)) {
    openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Reconhecimento indisponível</strong><small>Use o chat por texto. Este navegador não oferece reconhecimento de fala compatível.</small></div>`);
    return;
  }
  try {
    await prisma.allowMicrophone();
  } catch (error) {
    openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Permissão necessária</strong><small>${escapeHtml(error.message)}</small></div>`);
    return;
  }
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new Recognition();
  recognition.lang = "pt-BR";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.onstart = () => voiceButton.classList.add("listening");
  recognition.onend = () => voiceButton.classList.remove("listening");
  recognition.onresult = (event) => {
    const text = [...event.results].map((result) => result[0].transcript).join("");
    if (event.results[event.results.length - 1].isFinal) {
      openApp("ai");
      executeVoiceIntent(text);
      openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Transcrição</strong><small>${escapeHtml(text)}</small></div>`);
      const utterance = new SpeechSynthesisUtterance(`Entendi: ${text}`);
      utterance.lang = "pt-BR";
      speechSynthesis.speak(utterance);
    }
  };
  recognition.start();
});

function updateClock() {
  const now = new Date();
  $("#clock").textContent = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  $("#date").textContent = now.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
}
setInterval(updateClock, 1000);
updateClock();

$("#notifications-button").addEventListener("click", () => openSidePanel("Central de notificações", `<div class="permission-card"><strong>PRISMA OS iniciado</strong><small>Todos os módulos locais estão prontos.</small></div>`));
$("#clock-button").addEventListener("click", () => openSidePanel("Calendário", `<div class="permission-card"><strong>${new Date().toLocaleDateString("pt-BR", { weekday:"long", day:"numeric", month:"long", year:"numeric" })}</strong><small>Sem compromissos registrados.</small></div>`));
$("#taskbar-tray").addEventListener("click", () => openSidePanel("Status do PRISMA", `<div class="permission-card"><strong>PRISMA OS</strong><small>Desktop ativo · aplicativos internos prontos · conexões locais protegidas.</small></div>`));

loadExternalApps();
