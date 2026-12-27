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
  settings: { title: "Configurações", symbol: "⚙" },
  "premium-center": { title: "Prisma Center", symbol: "◎", premiumFeature: "center" },
  "premium-manager": { title: "Prisma Manager", symbol: "▤", premiumFeature: "manager" },
  "premium-notifications": { title: "Prisma Notifications", symbol: "♢", premiumFeature: "notifications" },
  "premium-explorer": { title: "Prisma Explorer", symbol: "▦", premiumFeature: "explorer" },
  "premium-workspace": { title: "Prisma Workspace", symbol: "▩", premiumFeature: "workspace" },
  "premium-capture": { title: "Prisma Capture", symbol: "◉", premiumFeature: "capture" },
  "premium-clipboard": { title: "Prisma Clipboard", symbol: "⧉", premiumFeature: "clipboard" },
  "premium-gamemode": { title: "Prisma Game Mode", symbol: "▶", premiumFeature: "gamemode" },
  "premium-security": { title: "Prisma Security", symbol: "⛨", premiumFeature: "security" },
  "premium-widgets": { title: "Prisma Widgets", symbol: "◐", premiumFeature: "widgets" }
};

const premiumState = { premium: false, checked: false, codeLast4: "" };
const PREMIUM_API_DEFAULT = "https://prisma-os-api.serveousercontent.com/v1";

function syncPremiumChrome() {
  const badge = $("#premium-badge");
  if (badge) badge.hidden = !premiumState.premium;
  const widgets = $("#desktop-widgets");
  if (widgets) widgets.hidden = !premiumState.premium;
  document.body.classList.toggle("premium-active", premiumState.premium);
}

async function refreshPremiumState(force = false) {
  try {
    const state = await prisma.getPremiumStatus();
    premiumState.premium = Boolean(state.premium);
    premiumState.codeLast4 = state.codeLast4 || "";
    premiumState.checked = true;
    syncPremiumChrome();
    return state;
  } catch (error) {
    premiumState.premium = false;
    premiumState.checked = true;
    syncPremiumChrome();
    return { premium: false, error: error.message };
  }
}

function premiumRequiredMessage(feature) {
  const label = appDefinitions[feature]?.title || "Este recurso";
  return `Para usar o ${label}, você precisa pagar o Prisma OS Premium (R$ 49,90/mês). Sem assinatura ativa, o PRISMA bloqueia o app automaticamente. Já pagou? Ative sua licença em Configurações.`;
}

async function ensurePremiumAccess(appId) {
  const feature = appDefinitions[appId]?.premiumFeature;
  if (!feature) return true;
  if (!premiumState.premium) await refreshPremiumState(true);
  return premiumState.premium;
}

function renderPremiumLocked(root, appId) {
  const definition = appDefinitions[appId] || { title: "Recurso Premium" };
  root.innerHTML = `
    <div class="app-main premium-locked">
      <p class="start-label">PRISMA OS PREMIUM · EXCLUSIVO PARA ASSINANTES</p>
      <h2>Para usar o ${escapeHtml(definition.title)}, você precisa pagar o Prisma OS Premium.</h2>
      <div class="premium-paywall">
        <strong>🔒 Recurso bloqueado sem assinatura ativa</strong>
        <p class="premium-price">Prisma OS Premium — R$ 49,90/mês</p>
        <small>O PRISMA reconhece automaticamente: sem licença válida, este app não abre. Comprou? A licença chega no seu e-mail — cole em Configurações → Prisma OS Premium para liberar na hora.</small>
      </div>
      <div class="permission-actions" style="margin-top:14px">
        <button class="primary-button" type="button" data-open-kiwify>COMPRAR PREMIUM — R$ 49,90/mês</button>
        <button class="secondary-button" type="button" data-open-premium-settings>Já paguei — ativar com minha licença</button>
      </div>
      <p class="premium-locked-note" role="status" aria-live="polite"></p>
    </div>`;
  $("[data-open-premium-settings]", root)?.addEventListener("click", () => openApp("settings"));
  $("[data-open-kiwify]", root)?.addEventListener("click", () => {
    window.open("https://pay.kiwify.com.br/4trbZsQ", "_blank", "noopener,noreferrer");
  });
  const info = windows.get(appId);
  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onPremiumChanged(async (payload) => {
      if (!payload?.premium) return;
      premiumState.premium = true;
      premiumState.checked = true;
      syncPremiumChrome();
      const target = windows.get(appId)?.content;
      if (target) await renderPremiumApp(appId, target);
    });
    info.cleanup = () => { previousCleanup?.(); unsubscribe(); };
  }
}

async function renderPremiumApp(appId, root) {
  if (appId === "premium-center") return renderPremiumCenter(root);
  if (appId === "premium-manager") return renderPremiumManager(root);
  if (appId === "premium-notifications") return renderPremiumNotifications(root);
  if (appId === "premium-explorer") return renderPremiumExplorer(root);
  if (appId === "premium-workspace") return renderPremiumWorkspace(root);
  if (appId === "premium-capture") return renderPremiumCapture(root);
  if (appId === "premium-clipboard") return renderPremiumClipboard(root);
  if (appId === "premium-gamemode") return renderPremiumGameMode(root);
  if (appId === "premium-security") return renderPremiumSecurity(root);
  if (appId === "premium-widgets") return renderPremiumWidgets(root);
}

function renderPremiumCenter(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA CENTER</p><div id="premium-center-status" role="status">Carregando controles do sistema...</div><div class="premium-grid" id="premium-center-grid"></div></div>`;
  const statusEl = $("#premium-center-status", root);
  const grid = $("#premium-center-grid", root);
  async function load() {
    try {
      const data = await prisma.getCenter();
      grid.replaceChildren();
      const makeCard = (title, body, controls) => {
        const card = document.createElement("div");
        card.className = "permission-card premium-module-card";
        const heading = document.createElement("strong");
        heading.textContent = title;
        const text = document.createElement("small");
        text.textContent = body;
        card.append(heading, text);
        if (controls?.length) {
          const actions = document.createElement("div");
          actions.className = "permission-actions";
          for (const control of controls) actions.append(control);
          card.append(actions);
        }
        return card;
      };
      const wifiBtn = document.createElement("button");
      wifiBtn.type = "button";
      wifiBtn.className = "secondary-button";
      wifiBtn.textContent = data.wifi.connected ? "Desligar Wi-Fi" : "Ligar Wi-Fi";
      wifiBtn.disabled = !data.wifi.available;
      wifiBtn.addEventListener("click", async () => {
        wifiBtn.disabled = true;
        statusEl.textContent = data.wifi.connected ? "Desligando Wi-Fi..." : "Ligando Wi-Fi...";
        try {
          await prisma.centerAction({ action: "wifi-toggle", value: !data.wifi.connected, interfaceName: "Wi-Fi" });
          statusEl.textContent = "Wi-Fi atualizado. Recarregando...";
          await load();
        } catch (error) { statusEl.textContent = error.message; wifiBtn.disabled = false; }
      });
      grid.append(makeCard("Wi-Fi", data.wifi.available ? `${data.wifi.ssid || "Sem SSID"} · ${data.wifi.state || "estado desconhecido"}${data.wifi.signalPercent !== null ? ` · sinal ${data.wifi.signalPercent}%` : ""}` : "Adaptador Wi-Fi não encontrado nesta leitura.", [wifiBtn]));

      const btBtn = document.createElement("button");
      btBtn.type = "button";
      btBtn.className = "secondary-button";
      btBtn.textContent = data.bluetooth.running ? "Desligar Bluetooth" : "Ligar Bluetooth";
      btBtn.disabled = !data.bluetooth.available;
      btBtn.addEventListener("click", async () => {
        btBtn.disabled = true;
        try {
          await prisma.centerAction({ action: "bluetooth-toggle", value: !data.bluetooth.running });
          await load();
        } catch (error) { statusEl.textContent = error.message; btBtn.disabled = false; }
      });
      grid.append(makeCard("Bluetooth", data.bluetooth.available ? (data.bluetooth.running ? "Serviço em execução." : "Serviço parado (Bluetooth desligado).") : "Serviço de Bluetooth não encontrado.", [btBtn]));

      const brightnessBtn = document.createElement("button");
      brightnessBtn.type = "button";
      brightnessBtn.className = "secondary-button";
      brightnessBtn.textContent = "Brilho 50%";
      brightnessBtn.addEventListener("click", async () => {
        brightnessBtn.disabled = true;
        try { await prisma.centerAction({ action: "brightness", value: 50 }); statusEl.textContent = "Brilho ajustado para 50% (se o monitor/driver suportar)."; }
        catch (error) { statusEl.textContent = `Não foi possível ajustar o brilho: ${error.message}`; }
        finally { brightnessBtn.disabled = false; }
      });
      grid.append(makeCard("Brilho", "Ajuste rápido via WMI. Monitores externos e alguns drivers ignoram este comando.", [brightnessBtn]));

      const actions = [];
      for (const [label, direction] of [["Volume -", "down"], ["Volume +", "up"]]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "secondary-button";
        b.textContent = label;
        b.addEventListener("click", async () => {
          b.disabled = true;
          try { await prisma.centerAction({ action: "volume", value: 8, direction }); statusEl.textContent = "Tecla de volume enviada ao Windows."; }
          catch (error) { statusEl.textContent = error.message; }
          finally { b.disabled = false; }
        });
        actions.push(b);
      }
      grid.append(makeCard("Volume", "Envia as teclas de mídia do Windows. O percentual exato depende do driver de áudio.", actions));
      statusEl.textContent = "Controles carregados do sistema.";
    } catch (error) {
      statusEl.textContent = `Não foi possível carregar o Prisma Center: ${error.message}`;
    }
  }
  load();
}

function renderPremiumManager(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA MANAGER</p><div id="premium-manager-status" role="status">Lendo desempenho...</div><div class="premium-grid" id="premium-manager-grid"></div><h3 class="store-section-title">Processos que mais usam CPU (tempo acumulado)</h3><div id="premium-manager-processes"></div></div>`;
  const statusEl = $("#premium-manager-status", root);
  const grid = $("#premium-manager-grid", root);
  const list = $("#premium-manager-processes", root);
  let timer = null;
  async function load() {
    try {
      const data = await prisma.getManager();
      grid.replaceChildren();
      const card = (title, value) => {
        const el = document.createElement("div");
        el.className = "permission-card premium-module-card";
        el.innerHTML = `<strong>${escapeHtml(title)}</strong><small>${escapeHtml(value)}</small>`;
        return el;
      };
      grid.append(
        card("CPU", `${data.cpuPercent}% agora`),
        card("Memória RAM", `${data.memory.usedPercent}% em uso`),
        card("GPU", `${data.gpu.name}${data.gpu.driverVersion ? ` · driver ${data.gpu.driverVersion}` : ""}`),
        card("Tempo ligado", `${Math.round(data.uptimeSeconds / 60)} min`)
      );
      list.replaceChildren();
      for (const process of data.processes) {
        const row = document.createElement("div");
        row.className = "permission-card";
        row.innerHTML = `<strong>${escapeHtml(process.name)}${process.pid ? ` · PID ${process.pid}` : ""}</strong><small>CPU acumulada ${process.cpuSeconds.toFixed(1)}s · ${process.memoryMb} MB</small>`;
        list.append(row);
      }
      statusEl.textContent = "Atualizando a cada 2 s. GPU mostra nome/driver; uso instantâneo da GPU depende do driver do Windows.";
    } catch (error) {
      statusEl.textContent = `Não foi possível carregar o Prisma Manager: ${error.message}`;
    }
  }
  load();
  timer = setInterval(load, 2000);
  const info = windows.get("premium-manager");
  if (info) {
    const previousCleanup = info.cleanup;
    info.cleanup = () => { previousCleanup?.(); if (timer) clearInterval(timer); };
  }
}

function renderPremiumNotifications(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA NOTIFICATIONS</p><form id="premium-notif-form" class="permission-card"><strong>Nova notificação interna</strong><small>Centraliza avisos de apps do PRISMA neste painel.</small><input class="text-input premium-inline-input" id="premium-notif-source" placeholder="Origem (ex.: Loja PRISMA)" maxlength="80" /><input class="text-input premium-inline-input" id="premium-notif-title" placeholder="Título" maxlength="160" required /><textarea class="text-input premium-inline-input" id="premium-notif-body" placeholder="Texto da notificação" maxlength="600" rows="3"></textarea><div class="permission-actions"><button class="primary-button" type="submit">Adicionar</button><button class="secondary-button" type="button" id="premium-notif-clear-read">Limpar lidas</button></div><small id="premium-notif-status" role="status"></small></form><div id="premium-notif-list"></div></div>`;
  const statusEl = $("#premium-notif-status", root);
  const listRoot = $("#premium-notif-list", root);
  async function load() {
    try {
      const items = await prisma.listNotifications();
      listRoot.replaceChildren();
      if (!items.length) { listRoot.textContent = "Nenhuma notificação no Prisma Notifications."; return; }
      for (const item of [...items].reverse()) {
        const card = document.createElement("div");
        card.className = `permission-card${item.read ? "" : " premium-unread"}`;
        card.innerHTML = `<strong>${escapeHtml(item.title || item.source || "Notificação")}</strong><small>${escapeHtml(item.source)} · ${new Date(item.createdAt).toLocaleString("pt-BR")}</small>`;
        if (item.body) {
          const body = document.createElement("p");
          body.className = "premium-notif-body";
          body.textContent = item.body;
          card.append(body);
        }
        const actions = document.createElement("div");
        actions.className = "permission-actions";
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "secondary-button";
        toggle.textContent = item.read ? "Marcar não lida" : "Marcar como lida";
        toggle.addEventListener("click", async () => { await prisma.updateNotification({ action: item.read ? "unread" : "read", id: item.id }); load(); });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "secondary-button";
        remove.textContent = "Excluir";
        remove.addEventListener("click", async () => { await prisma.updateNotification({ action: "delete", id: item.id }); load(); });
        actions.append(toggle, remove);
        card.append(actions);
        listRoot.append(card);
      }
    } catch (error) { statusEl.textContent = error.message; }
  }
  $("#premium-notif-form", root).addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await prisma.addNotification({ source: $("#premium-notif-source", root).value, title: $("#premium-notif-title", root).value, body: $("#premium-notif-body", root).value });
      $("#premium-notif-source", root).value = "";
      $("#premium-notif-title", root).value = "";
      $("#premium-notif-body", root).value = "";
      statusEl.textContent = "Notificação adicionada.";
      load();
    } catch (error) { statusEl.textContent = error.message; }
  });
  $("#premium-notif-clear-read", root).addEventListener("click", async () => { await prisma.updateNotification({ action: "clear-read" }); load(); });
  load();
  const info = windows.get("premium-notifications");
  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onNotificationChanged(() => load());
    info.cleanup = () => { previousCleanup?.(); unsubscribe(); };
  }
}

function renderPremiumExplorer(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA EXPLORER</p><div class="file-toolbar"><input class="text-input" id="premium-explorer-path" /><button class="secondary-button" type="button" id="premium-explorer-go">Ir</button></div><div class="file-grid" id="premium-explorer-grid"></div><p id="premium-explorer-status" role="status"></p></div>`;
  const pathInput = $("#premium-explorer-path", root);
  const grid = $("#premium-explorer-grid", root);
  const statusEl = $("#premium-explorer-status", root);
  let current = "";
  async function load(directory) {
    try {
      if (!current) {
        const home = await prisma.getExplorerHome();
        current = home.documents;
      }
      const target = String(directory || current).trim() || current;
      const entries = await prisma.listPremiumFiles(target);
      current = target;
      pathInput.value = current;
      grid.replaceChildren();
      for (const entry of entries) {
        const item = document.createElement("button");
        item.className = "file-item";
        item.innerHTML = `<small>${entry.isDirectory ? "▣" : "·"}</small><strong>${escapeHtml(entry.name)}</strong>`;
        item.addEventListener("dblclick", () => { if (entry.isDirectory) load(entry.path); });
        grid.append(item);
      }
      statusEl.textContent = "";
    } catch (error) {
      statusEl.textContent = error.message;
    }
  }
  $("#premium-explorer-go", root).addEventListener("click", () => load(pathInput.value));
  pathInput.addEventListener("keydown", (event) => { if (event.key === "Enter") load(pathInput.value); });
  load();
}

function renderPremiumWorkspace(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA WORKSPACE</p><div class="permission-card"><strong>Nova área de trabalho</strong><small>Crie ambientes com cor de destaque própria. A área ativa fica marcada.</small><div class="premium-workspace-form"><input class="text-input" id="premium-ws-name" placeholder="Nome da área (ex.: Jogos)" maxlength="60" /><input class="text-input" id="premium-ws-accent" type="color" value="#8d74ff" aria-label="Cor de destaque" /><button class="primary-button" type="button" id="premium-ws-create">Criar área</button></div><small id="premium-ws-status" role="status"></small></div><div id="premium-ws-list" class="premium-grid"></div></div>`;
  const listRoot = $("#premium-ws-list", root);
  const statusEl = $("#premium-ws-status", root);
  async function load() {
    try {
      const data = await prisma.listWorkspaces();
      listRoot.replaceChildren();
      for (const workspace of data.items) {
        const card = document.createElement("article");
        card.className = `permission-card premium-module-card${workspace.id === data.activeId ? " premium-active-card" : ""}`;
        card.innerHTML = `<strong>${escapeHtml(workspace.name)}${workspace.id === data.activeId ? " · ativa" : ""}</strong><small>Cor ${escapeHtml(workspace.accent)} · criada em ${new Date(workspace.createdAt).toLocaleString("pt-BR")}</small>`;
        const actions = document.createElement("div");
        actions.className = "permission-actions";
        const select = document.createElement("button");
        select.type = "button";
        select.className = "secondary-button";
        select.textContent = workspace.id === data.activeId ? "Ativa" : "Ativar";
        select.disabled = workspace.id === data.activeId;
        select.addEventListener("click", async () => { await prisma.selectWorkspace(workspace.id); load(); });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "secondary-button";
        remove.textContent = "Excluir";
        remove.disabled = data.items.length <= 1;
        remove.addEventListener("click", async () => {
          if (!window.confirm(`Excluir a área de trabalho "${workspace.name}"? Isto não apaga arquivos.`)) return;
          await prisma.deleteWorkspace(workspace.id); load();
        });
        actions.append(select, remove);
        card.append(actions);
        listRoot.append(card);
      }
    } catch (error) { statusEl.textContent = error.message; }
  }
  $("#premium-ws-create", root).addEventListener("click", async () => {
    try {
      await prisma.createWorkspace({ name: $("#premium-ws-name", root).value, accent: $("#premium-ws-accent", root).value });
      $("#premium-ws-name", root).value = "";
      statusEl.textContent = "Área de trabalho criada e ativada.";
      load();
    } catch (error) { statusEl.textContent = error.message; }
  });
  load();
  const info = windows.get("premium-workspace");
  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onWorkspaceChanged(() => {
      applyActiveWorkspaceAccent();
      load();
    });
    info.cleanup = () => { previousCleanup?.(); unsubscribe(); };
  }
}

async function applyActiveWorkspaceAccent() {
  try {
    const data = await prisma.listWorkspaces();
    const active = data.items.find((item) => item.id === data.activeId);
    if (active?.accent) document.documentElement.style.setProperty("--accent", active.accent);
  } catch {}
}

function renderPremiumCapture(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA CAPTURE</p><div class="permission-card"><strong>Captura de tela e gravação</strong><small>Prints e vídeos são salvos somente nos dados do PRISMA (Premium/Captures).</small><div class="permission-actions"><button class="primary-button" type="button" id="premium-capture-shot">Tirar captura</button><button class="secondary-button" type="button" id="premium-capture-start">Gravar tela</button><button class="secondary-button" type="button" id="premium-capture-stop" disabled>Parar gravação</button></div><small id="premium-capture-status" role="status" aria-live="polite"></small></div></div>`;
  const statusEl = $("#premium-capture-status", root);
  const startBtn = $("#premium-capture-start", root);
  const stopBtn = $("#premium-capture-stop", root);
  $("#premium-capture-shot", root).addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await prisma.captureScreenshot({});
      statusEl.textContent = `Captura salva: ${result.fileName} (${result.sourceName})`;
    } catch (error) { statusEl.textContent = error.message; }
    finally { button.disabled = false; }
  });
  startBtn.addEventListener("click", async () => {
    try {
      await prisma.startScreenRecording();
      startBtn.disabled = true;
      stopBtn.disabled = false;
      statusEl.textContent = "Gravando a tela...";
    } catch (error) { statusEl.textContent = error.message; }
  });
  stopBtn.addEventListener("click", async () => {
    try { await prisma.stopScreenRecording(); statusEl.textContent = "Finalizando gravação..."; }
    catch (error) { statusEl.textContent = error.message; }
  });
  const info = windows.get("premium-capture");
  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onCaptureState((state) => {
      if (state.recording) { startBtn.disabled = true; stopBtn.disabled = false; statusEl.textContent = "Gravando a tela..."; }
      else {
        startBtn.disabled = false;
        stopBtn.disabled = true;
        statusEl.textContent = state.filePath ? `Gravação salva: ${state.filePath}` : state.error || "Gravação encerrada.";
      }
    });
    info.cleanup = () => { previousCleanup?.(); unsubscribe(); };
  }
}

function renderPremiumClipboard(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA CLIPBOARD</p><div class="permission-card"><strong>Histórico copiado</strong><small>Textos ficam criptografados no PRISMA. Imagens são salvas como miniaturas internas.</small><div class="permission-actions"><button class="secondary-button" type="button" id="premium-clip-refresh">Atualizar</button><button class="secondary-button" type="button" id="premium-clip-clear">Limpar histórico</button></div><small id="premium-clip-status" role="status"></small></div><div id="premium-clip-list"></div></div>`;
  const statusEl = $("#premium-clip-status", root);
  const listRoot = $("#premium-clip-list", root);
  async function load() {
    try {
      const items = await prisma.listClipboard();
      listRoot.replaceChildren();
      if (!items.length) { listRoot.textContent = "Nada copiado ainda. Copie um texto ou imagem no Windows e volte aqui."; return; }
      for (const item of items) {
        const card = document.createElement("div");
        card.className = "permission-card";
        const heading = document.createElement("strong");
        heading.textContent = item.kind === "image" ? "Imagem copiada" : "Texto copiado";
        const meta = document.createElement("small");
        meta.textContent = `${item.kind} · ${new Date(item.capturedAt).toLocaleString("pt-BR")}`;
        card.append(heading, meta);
        if (item.kind === "image" && item.imageDataUrl) {
          const img = document.createElement("img");
          img.className = "premium-clip-image";
          img.alt = "Imagem copiada";
          img.src = item.imageDataUrl;
          card.append(img);
        } else if (item.text) {
          const pre = document.createElement("p");
          pre.className = "premium-notif-body";
          pre.textContent = item.text.slice(0, 800);
          card.append(pre);
        }
        const actions = document.createElement("div");
        actions.className = "permission-actions";
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "secondary-button";
        restore.textContent = "Copiar novamente";
        restore.addEventListener("click", async () => {
          try { await prisma.restoreClipboard(item.id); statusEl.textContent = "Item restaurado para a área de transferência."; }
          catch (error) { statusEl.textContent = error.message; }
        });
        actions.append(restore);
        card.append(actions);
        listRoot.append(card);
      }
    } catch (error) { statusEl.textContent = error.message; }
  }
  $("#premium-clip-refresh", root).addEventListener("click", load);
  $("#premium-clip-clear", root).addEventListener("click", async () => { await prisma.clearClipboard(); load(); });
  load();
  const info = windows.get("premium-clipboard");
  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onClipboardChanged(() => load());
    info.cleanup = () => { previousCleanup?.(); unsubscribe(); };
  }
}

function renderPremiumGameMode(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA GAME MODE</p><div class="permission-card"><strong>Modo de jogo</strong><small>Prioridade de desempenho do Windows e monitoramento ao vivo. Não altera jogos instalados.</small><div class="setting-row"><label>Game Mode<small>Plano de energia de desempenho e processos de segundo plano em prioridade baixa.</small></label><input id="premium-game-toggle" type="checkbox" /></div><small id="premium-game-status" role="status"></small></div><div class="premium-grid" id="premium-game-grid"></div></div>`;
  const toggle = $("#premium-game-toggle", root);
  const statusEl = $("#premium-game-status", root);
  const grid = $("#premium-game-grid", root);
  let timer = null;
  async function load() {
    try {
      const data = await prisma.getGameMode();
      toggle.checked = Boolean(data.enabled);
      grid.replaceChildren();
      for (const [title, value] of [["CPU agora", `${data.cpuPercent}%`], ["Memória em uso", `${data.memoryUsedPercent}%`], ["Estado", data.enabled ? "Game Mode ativo" : "Game Mode desligado"]]) {
        const card = document.createElement("div");
        card.className = "permission-card premium-module-card";
        card.innerHTML = `<strong>${escapeHtml(title)}</strong><small>${escapeHtml(value)}</small>`;
        grid.append(card);
      }
    } catch (error) { statusEl.textContent = error.message; }
  }
  toggle.addEventListener("change", async () => {
    toggle.disabled = true;
    try {
      const data = await prisma.toggleGameMode(toggle.checked);
      statusEl.textContent = data.enabled ? "Game Mode ativado." : "Game Mode desativado.";
      load();
    } catch (error) { statusEl.textContent = error.message; toggle.checked = !toggle.checked; }
    finally { toggle.disabled = false; }
  });
  load();
  timer = setInterval(load, 2500);
  const info = windows.get("premium-gamemode");
  if (info) {
    const previousCleanup = info.cleanup;
    info.cleanup = () => { previousCleanup?.(); if (timer) clearInterval(timer); };
  }
}

function renderPremiumSecurity(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA SECURITY</p><div class="permission-card"><strong>Verificação local de arquivos</strong><small>Procura padrões de risco (extensões executáveis e nomes suspeitos) sem executar nada. Não substitui antivírus.</small><div class="premium-workspace-form"><input class="text-input" id="premium-sec-path" placeholder="Pasta autorizada (Documentos, Imagens, Downloads ou dados do PRISMA)" /><button class="primary-button" type="button" id="premium-sec-scan">Verificar</button></div><small id="premium-sec-status" role="status"></small></div><div id="premium-sec-result"></div></div>`;
  const pathInput = $("#premium-sec-path", root);
  const statusEl = $("#premium-sec-status", root);
  const resultRoot = $("#premium-sec-result", root);
  prisma.getExplorerHome().then((home) => { pathInput.value = home.documents; }).catch(() => {});
  $("#premium-sec-scan", root).addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    statusEl.textContent = "Verificando arquivos (sem executar nada)...";
    resultRoot.replaceChildren();
    try {
      const result = await prisma.scanSecurity(pathInput.value.trim());
      const summary = document.createElement("div");
      summary.className = "permission-card premium-module-card";
      summary.innerHTML = `<strong>Pontuação ${result.score} · ${result.level === "ok" ? "sem alertas críticos na verificação" : "revisar itens encontrados"}</strong><small>${result.filesScanned} arquivo(s) verificado(s) · ${new Date(result.scannedAt).toLocaleString("pt-BR")}</small>`;
      resultRoot.append(summary);
      const disclaimer = document.createElement("small");
      disclaimer.textContent = result.disclaimer;
      resultRoot.append(disclaimer);
      for (const finding of result.findings) {
        const item = document.createElement("div");
        item.className = "permission-card";
        item.innerHTML = `<strong>${escapeHtml(finding.level)}</strong><small>${escapeHtml(finding.path)}</small><p class="premium-notif-body">${escapeHtml(finding.message)}</p>`;
        resultRoot.append(item);
      }
      if (!result.findings.length) {
        const empty = document.createElement("div");
        empty.className = "permission-card";
        empty.textContent = "Nenhum padrão de risco encontrado nesta verificação local.";
        resultRoot.append(empty);
      }
      statusEl.textContent = "Verificação concluída.";
    } catch (error) { statusEl.textContent = error.message; }
    finally { button.disabled = false; }
  });
}

function weatherLabel(code) {
  if (code === null || code === undefined) return "sem dados";
  if (code === 0) return "céu limpo";
  if ([1, 2].includes(code)) return "parcialmente nublado";
  if (code === 3) return "nublado";
  if ([45, 48].includes(code)) return "nevoeiro";
  if ([51, 53, 55, 56, 57].includes(code)) return "garoa";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "chuva";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "neve";
  if ([95, 96, 99].includes(code)) return "tempestade";
  return "clima instável";
}

function renderPremiumWidgets(root) {
  root.innerHTML = `<div class="app-main"><p class="start-label">PRISMA WIDGETS</p><div class="premium-widgets-grid" id="premium-widgets-grid"></div><p id="premium-widgets-status" role="status"></p></div>`;
  const grid = $("#premium-widgets-grid", root);
  const statusEl = $("#premium-widgets-status", root);
  let timer = null;
  async function load() {
    try {
      const data = await prisma.getWidgets();
      const date = new Date(data.now);
      grid.replaceChildren();
      const cards = [
        ["Relógio", data.clock],
        ["Calendário", data.date],
        ["Clima agora", data.weather && typeof data.weather.temperature === "number" ? `${Math.round(data.weather.temperature)}° · ${weatherLabel(data.weather.code)}` : "Clima indisponível no momento"]
      ];
      for (const [title, value] of cards) {
        const card = document.createElement("div");
        card.className = "permission-card premium-module-card";
        card.innerHTML = `<strong>${escapeHtml(title)}</strong><small>${escapeHtml(value)}</small>`;
        grid.append(card);
      }
      syncDesktopWidgets(data);
      statusEl.textContent = "Widgets atualizados. Na área de trabalho eles aparecem no canto superior direito.";
    } catch (error) { statusEl.textContent = error.message; }
  }
  load();
  timer = setInterval(load, 30_000);
  const info = windows.get("premium-widgets");
  if (info) {
    const previousCleanup = info.cleanup;
    info.cleanup = () => { previousCleanup?.(); if (timer) clearInterval(timer); };
  }
}

function syncDesktopWidgets(data) {
  const clockEl = $("#widget-clock");
  const dateEl = $("#widget-date");
  const calendarDayEl = $("#widget-calendar-day");
  const calendarTextEl = $("#widget-calendar-text");
  const weatherEl = $("#widget-weather");
  const weatherTextEl = $("#widget-weather-text");
  if (!clockEl || !data) return;
  const date = new Date(data.now);
  clockEl.textContent = data.clock;
  dateEl.textContent = date.toLocaleDateString("pt-BR", { weekday: "long" });
  calendarDayEl.textContent = String(date.getDate()).padStart(2, "0");
  calendarTextEl.textContent = date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  if (data.weather && typeof data.weather.temperature === "number") {
    weatherEl.textContent = `${Math.round(data.weather.temperature)}°`;
    weatherTextEl.textContent = weatherLabel(data.weather.code);
  } else {
    weatherEl.textContent = "--°";
    weatherTextEl.textContent = "Clima indisponível";
  }
}

async function refreshDesktopWidgets() {
  if (!premiumState.premium) return;
  try {
    const data = await prisma.getWidgets();
    syncDesktopWidgets(data);
  } catch {}
}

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
            await prisma.openWindowsApp(app.packageId, app.source);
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
  // A loja precisa de espaço de verdade: abre grande e quase em tela cheia
  // (sem isso o webview da Microsoft Store era cortado pela metade).
  windowElement.style.cssText = appId === "store"
    ? `left:12px;top:12px;width:min(1240px,calc(100% - 24px));height:calc(100% - 24px);z-index:${++topZ}`
    : `left:${140 + offset}px;top:${74 + offset}px;width:min(760px,calc(100% - 230px));height:min(560px,calc(100% - 130px));z-index:${++topZ}`;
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

async function openApp(appId) {
  if (windows.has(appId)) return focusWindow(appId);
  closeStart();
  const content = makeWindow(appId);
  if (appDefinitions[appId]?.premiumFeature) {
    const allowed = await ensurePremiumAccess(appId);
    if (!allowed) {
      renderPremiumLocked(content, appId);
      return;
    }
    await renderPremiumApp(appId, content);
    return;
  }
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
        <div><p class="start-label">MICROSOFT STORE · DENTRO DO PRISMA</p><h2>PRISMA STORE</h2><p>Navegue pela Microsoft Store completa aqui dentro — tela inicial, apps, jogos, busca e páginas de produto. Nada é instalado no Windows pelo PRISMA.</p></div>
      </header>
      <p class="store-notice">A loja abaixo é a Microsoft Store oficial (apps.microsoft.com) aberta dentro do PRISMA. Ao adicionar um app, o PRISMA guarda apenas um atalho para a página dele, que abre no navegador interno do PRISMA — nenhum programa é instalado no Windows e o botão de instalação da própria loja não é usado. Apps que só existem como programa nativo do Windows não são executados dentro do PRISMA (não há máquina virtual).</p>
      <div class="store-tabs" role="tablist" aria-label="Seções da loja">
        <button class="secondary-button active" id="store-tab-store-btn" type="button" role="tab" aria-selected="true">Microsoft Store</button>
        <button class="secondary-button" id="store-tab-catalog-btn" type="button" role="tab" aria-selected="false">Catálogo e ambiente virtual</button>
      </div>
      <section id="store-tab-store" class="store-tab-panel">
      <div class="store-embedded" id="msstore-embedded">
        <div class="store-embedded-toolbar">
          <button class="secondary-button" type="button" data-store-home="https://apps.microsoft.com/home">Início</button>
          <button class="secondary-button" type="button" data-store-home="https://apps.microsoft.com/apps">Apps</button>
          <button class="secondary-button" type="button" data-store-home="https://apps.microsoft.com/games">Jogos</button>
          <button class="secondary-button" type="button" id="msstore-reload">Recarregar</button>
          <span class="store-embedded-status" id="msstore-embedded-status" role="status">Carregando a Microsoft Store dentro do PRISMA...</span>
        </div>
        <div id="msstore-webview-slot"></div>
      </div>
      </section>
      <section id="store-tab-catalog" class="store-tab-panel" hidden>
      <h3 class="store-section-title">Pesquisar no catálogo</h3>
      <p class="store-notice">Busque no catálogo oficial para ver publicador, versão e detalhes — e adicionar o resultado ao PRISMA. A pesquisa é somente leitura: nada é instalado no Windows.</p>
      <form class="store-search" id="windows-store-search"><select class="text-input store-source-select" id="windows-store-source" aria-label="Fonte de aplicativos"><option value="" selected>Todas as fontes</option><option value="msstore">Microsoft Store</option><option value="winget">WinGet</option></select><input class="text-input" id="windows-store-query" type="search" maxlength="100" placeholder="Pesquisar aplicativos" aria-label="Pesquisar aplicativos" required /><button class="primary-button" type="submit">Pesquisar</button></form>
      <p id="windows-store-status" role="status" aria-live="polite">Pronta.</p>
      <div class="store-grid" id="windows-store-results"></div>
      <h3 class="store-section-title">Apps no PRISMA</h3>
      <p class="store-notice">Atalhos salvos somente dentro do PRISMA. Eles abrem no navegador interno; não são programas instalados no Windows.</p>
      <div class="store-grid" id="prisma-store-library"></div>
      <h3 class="store-section-title">Ambiente virtual do PRISMA</h3>
      <p class="store-notice">Como no BlueStacks, o PRISMA tem um ambiente próprio: os apps são instalados na pasta virtual dele (Prisma/VM), com dados isolados por app, e nada é registrado no Windows. Pacotes portáteis (ZIP/EXE) são baixados, conferidos por hash e extraídos só lá dentro; instaladores de sistema (MSI/MSIX) são recusados. Apps da Microsoft Store são registrados na VM e abrem a página deles dentro do PRISMA.</p>
      <div class="store-grid" id="vm-apps"></div>
      </section>
    </div>`;

  const windowsStatus = $("#windows-store-status", root);
  const windowsResults = $("#windows-store-results", root);
  const prismaLibrary = $("#prisma-store-library", root);
  const sourceSelect = $("#windows-store-source", root);
  const embeddedStatus = $("#msstore-embedded-status", root);
  const info = windows.get("store");
  const sourceLabel = (source) => source === "msstore" ? "Microsoft Store" : "WinGet";
  const MICROSOFT_STORE_HOME = "https://apps.microsoft.com/home";

  // Microsoft Store oficial embutida: a guest page usa a mesma sessão do
  // navegador do PRISMA; navegações para fora de http(s) (ex.: o protocolo
  // ms-windows-store: dos botões de instalar da loja) são bloqueadas no
  // processo principal, então nada abre o instalador do Windows daqui.
  const embeddedStore = document.createElement("webview");
  embeddedStore.setAttribute("partition", "persist:prisma-browser");
  embeddedStore.setAttribute("webpreferences", "nodeIntegration=no,contextIsolation=yes,sandbox=yes");
  embeddedStore.setAttribute("src", MICROSOFT_STORE_HOME);
  embeddedStore.addEventListener("did-finish-load", () => {
    embeddedStatus.textContent = "Microsoft Store aberta dentro do PRISMA.";
  });
  embeddedStore.addEventListener("did-fail-load", (event) => {
    if (event.isMainFrame && event.errorCode !== -3) {
      embeddedStatus.textContent = `Não foi possível carregar a Microsoft Store: ${event.errorDescription}`;
    }
  });
  $("#msstore-webview-slot", root).append(embeddedStore);

  function loadEmbeddedStore(url) {
    embeddedStatus.textContent = "Carregando Microsoft Store dentro do PRISMA...";
    try {
      Promise.resolve(embeddedStore.loadURL(url)).catch((error) => {
        embeddedStatus.textContent = `Não foi possível abrir a página da loja: ${error.message}`;
      });
    } catch (error) {
      embeddedStatus.textContent = `Não foi possível abrir a página da loja: ${error.message}`;
    }
  }
  for (const button of $$("[data-store-home]", root)) {
    button.addEventListener("click", () => loadEmbeddedStore(button.dataset.storeHome));
  }
  $("#msstore-reload", root).addEventListener("click", () => embeddedStore.reload());

  const storeTabButton = $("#store-tab-store-btn", root);
  const catalogTabButton = $("#store-tab-catalog-btn", root);
  const storePanel = $("#store-tab-store", root);
  const catalogPanel = $("#store-tab-catalog", root);
  function activateStoreTab() {
    storePanel.hidden = false;
    catalogPanel.hidden = true;
    storeTabButton.classList.add("active");
    catalogTabButton.classList.remove("active");
    storeTabButton.setAttribute("aria-selected", "true");
    catalogTabButton.setAttribute("aria-selected", "false");
  }
  function activateCatalogTab() {
    storePanel.hidden = true;
    catalogPanel.hidden = false;
    catalogTabButton.classList.add("active");
    storeTabButton.classList.remove("active");
    catalogTabButton.setAttribute("aria-selected", "true");
    storeTabButton.setAttribute("aria-selected", "false");
  }
  storeTabButton.addEventListener("click", () => {
    activateStoreTab();
    let currentUrl = "";
    try { currentUrl = embeddedStore.getURL(); } catch {}
    try {
      embeddedStore.loadURL(currentUrl || MICROSOFT_STORE_HOME).catch(() => {});
    } catch {}
  });
  catalogTabButton.addEventListener("click", activateCatalogTab);

  async function refreshPrismaLibrary() {
    const apps = await prisma.listBrowserApps();
    prismaLibrary.replaceChildren();
    if (!apps.length) {
      prismaLibrary.textContent = "Nenhum app adicionado ao PRISMA ainda. Pesquise no catálogo acima ou navegue na Microsoft Store embutida e use “Instalar no ambiente virtual”.";
      return;
    }
    for (const app of apps) {
      const card = document.createElement("article");
      card.className = "store-card";
      const title = document.createElement("h3");
      title.textContent = app.name;
      const metadata = document.createElement("p");
      let hostname = app.url;
      try { hostname = new URL(app.url).hostname; } catch {}
      metadata.textContent = `Dentro do PRISMA · ${hostname}`;
      const actions = document.createElement("div");
      actions.className = "store-actions";
      const openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "secondary-button";
      openButton.textContent = "Abrir no PRISMA";
      openButton.addEventListener("click", () => openApp(`webapp-${app.id}`));
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "secondary-button";
      removeButton.textContent = "Remover do PRISMA";
      removeButton.addEventListener("click", async () => {
        removeButton.disabled = true;
        try {
          await prisma.removeBrowserApp(app.id);
          unregisterInstalledBrowserApp(`webapp-${app.id}`);
          windowsStatus.textContent = `${app.name} foi removido do PRISMA.`;
          await refreshPrismaLibrary();
        } catch (error) {
          removeButton.disabled = false;
          windowsStatus.textContent = `Não foi possível remover ${app.name} do PRISMA: ${error.message}`;
        }
      });
      actions.append(openButton, removeButton);
      card.append(title, metadata, actions);
      prismaLibrary.append(card);
    }
  }

  const vmLibrary = $("#vm-apps", root);

  async function refreshVmApps() {
    let apps;
    try {
      apps = await prisma.listVirtualApps();
    } catch (error) {
      vmLibrary.textContent = `Ambiente virtual indisponível: ${error.message}`;
      return;
    }
    vmLibrary.replaceChildren();
    if (!apps.length) {
      vmLibrary.textContent = "Nenhum app instalado no ambiente virtual ainda. Use “Instalar no ambiente virtual” em um resultado da pesquisa acima.";
      return;
    }
    for (const app of apps) {
      const card = document.createElement("article");
      card.className = "store-card";
      const title = document.createElement("h3");
      title.textContent = app.name;
      const metadata = document.createElement("p");
      metadata.textContent = `${app.kind === "portable" ? "Portátil no ambiente virtual" : "Da loja, registrado na VM"} · ${sourceLabel(app.source)}${app.version ? ` · versão ${app.version}` : ""}${app.publisher ? ` · ${app.publisher}` : ""}`;
      const actions = document.createElement("div");
      actions.className = "store-actions";
      const openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "secondary-button";
      openButton.textContent = app.kind === "portable" ? "Abrir no ambiente virtual" : "Abrir dentro do PRISMA";
      openButton.addEventListener("click", async () => {
        openButton.disabled = true;
        try {
          const result = await prisma.openVirtualApp(app.packageId, app.source);
          if (result?.openedAs === "page") {
            const installedApp = await prisma.installBrowserApp({ name: app.name, url: result.url });
            registerInstalledBrowserApp(installedApp);
            openApp(`webapp-${installedApp.id}`);
          }
          windowsStatus.textContent = `${app.name} aberto a partir do ambiente virtual do PRISMA.`;
        } catch (error) {
          windowsStatus.textContent = `Não foi possível abrir ${app.name}: ${error.message}`;
        } finally {
          openButton.disabled = false;
        }
      });
      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "secondary-button";
      removeButton.textContent = "Remover do ambiente virtual";
      removeButton.addEventListener("click", async () => {
        if (!window.confirm(`Remover ${app.name} e os dados dele do ambiente virtual do PRISMA? Isto apaga somente a pasta do app dentro do PRISMA.`)) return;
        removeButton.disabled = true;
        try {
          await prisma.removeVirtualApp(app.packageId, app.source);
          windowsStatus.textContent = `${app.name} foi removido do ambiente virtual do PRISMA.`;
          await refreshVmApps();
        } catch (error) {
          removeButton.disabled = false;
          windowsStatus.textContent = `Não foi possível remover ${app.name} do ambiente virtual: ${error.message}`;
        }
      });
      actions.append(openButton, removeButton);
      card.append(title, metadata, actions);
      vmLibrary.append(card);
    }
  }

  async function searchWindowsApps(query, source) {
    windowsStatus.textContent = source
      ? `Pesquisando "${query}" na ${sourceLabel(source)}...`
      : `Pesquisando "${query}" no WinGet e na Microsoft Store...`;
    windowsResults.replaceChildren();
    try {
      const results = await prisma.searchWindowsApps(query, source || undefined);
      if (!results.length) {
        windowsStatus.textContent = "Nenhum pacote apareceu na saída do WinGet para esta pesquisa.";
        return;
      }
      windowsStatus.textContent = source
        ? `${results.length} resultado(s) da ${sourceLabel(source)}. Abra os detalhes para revisar o publicador e a versão.`
        : `${results.length} resultado(s). Abra os detalhes para revisar a fonte, o publicador e a versão.`;
      for (const result of results) {
        const card = document.createElement("article");
        card.className = "store-card";
        const title = document.createElement("h3");
        title.textContent = result.name;
        const metadata = document.createElement("p");
        metadata.textContent = `${result.packageId} · versão ${result.version} · ${sourceLabel(result.source)}`;
        const details = document.createElement("div");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary-button";
        button.textContent = "Ver detalhes e instalar na VM";
        button.addEventListener("click", async () => {
          button.disabled = true;
          details.textContent = "Carregando detalhes oficiais...";
          try {
            const app = await prisma.getWindowsAppDetails(result.packageId, result.source);
            details.replaceChildren();
            const detailText = document.createElement("p");
            detailText.textContent = `Fonte: ${sourceLabel(app.source)} · Publicador: ${app.publisher} · Versão: ${app.version} · Tipo: ${app.installerType || "informação indisponível"}`;
            const actions = document.createElement("div");
            actions.className = "store-actions";
            if (app.source === "msstore") {
              const openStoreButton = document.createElement("button");
              openStoreButton.type = "button";
              openStoreButton.className = "secondary-button";
              openStoreButton.textContent = "Abrir na Microsoft Store do PRISMA";
              openStoreButton.addEventListener("click", () => {
                activateStoreTab();
                loadEmbeddedStore(`https://apps.microsoft.com/detail/${encodeURIComponent(app.packageId)}`);
              });
              actions.append(openStoreButton);
            }
            const vmButton = document.createElement("button");
            vmButton.type = "button";
            vmButton.className = "primary-button";
            vmButton.textContent = "Instalar no ambiente virtual do PRISMA";
            vmButton.addEventListener("click", async () => {
              const pageUrl = app.source === "msstore"
                ? `https://apps.microsoft.com/detail/${encodeURIComponent(app.packageId)}`
                : (app.homepage && app.homepage.startsWith("https://") ? app.homepage : MICROSOFT_STORE_HOME);
              vmButton.disabled = true;
              windowsStatus.textContent = `Instalando ${app.name} somente no ambiente virtual do PRISMA...`;
              try {
                const installerType = String(app.installerType || "").toLowerCase();
                const isPortable = installerType.includes("portable") || installerType === "zip" || /\.zip($|\?)/i.test(app.installerUrl || "");
                const installedVmApp = isPortable
                  ? await prisma.installVirtualPortableApp(app)
                  : await prisma.installVirtualStoreApp(app);
                const installedApp = await prisma.installBrowserApp({ name: app.name, url: installedVmApp.storeUrl || pageUrl });
                registerInstalledBrowserApp(installedApp);
                vmButton.textContent = "No ambiente virtual";
                windowsStatus.textContent = installedVmApp.kind === "portable"
                  ? `${app.name} foi instalado somente no ambiente virtual do PRISMA e já pode ser aberto na seção Ambiente virtual.`
                  : `${app.name} foi registrado no ambiente virtual do PRISMA. Nada foi instalado no Windows.`;
                await refreshVmApps();
                await refreshPrismaLibrary();
              } catch (error) {
                vmButton.disabled = false;
                windowsStatus.textContent = `Não foi possível instalar ${app.name} no ambiente virtual do PRISMA: ${error.message}`;
              }
            });
            actions.append(vmButton);
            details.append(detailText, actions);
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
      windowsStatus.textContent = `Pesquisa indisponível: ${error.message}`;
    }
  }

  $("#windows-store-search", root).addEventListener("submit", (event) => {
    event.preventDefault();
    const query = $("#windows-store-query", root).value.trim();
    if (query) searchWindowsApps(query, sourceSelect.value);
  });

  if (info) {
    const previousCleanup = info.cleanup;
    const unsubscribe = prisma.onStoreAppInstalled(() => {
      refreshPrismaLibrary().catch((error) => {
        console.error("Could not refresh PRISMA library:", error.message);
      });
    });
    info.cleanup = () => {
      previousCleanup?.();
      unsubscribe();
    };
  }

  try {
    await refreshPrismaLibrary();
    await refreshVmApps();
    windowsStatus.textContent = "Microsoft Store aberta dentro do PRISMA. Pesquise no catálogo ou navegue na loja embutida acima.";
  } catch (error) {
    windowsStatus.textContent = `Não foi possível carregar os apps do PRISMA: ${error.message}`;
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
    try {
      back.disabled = !view.canGoBack();
      forward.disabled = !view.canGoForward();
    } catch {
      back.disabled = true;
      forward.disabled = true;
    }
  };
  view.addEventListener("dom-ready", updateControls);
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
    try {
      view.loadURL(url.href).catch((error) => {
        loadFailure = error.message;
        status.textContent = `Não foi possível carregar a página: ${error.message}`;
      });
    } catch (error) {
      loadFailure = error.message;
      status.textContent = `Não foi possível carregar a página: ${error.message}`;
    }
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
  append("assistant", "Olá. Sou a PRISMA AI. Posso conversar, ajudar com códigos e ideias e — só com a sua confirmação — abrir aplicativos internos.");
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
      const pictures = await prisma.getPicturesHome();
      grid.innerHTML = "";
      const media = await prisma.listFiles(pictures);
      const images = media.filter((entry) => /\.(png|jpe?g|gif|webp)$/i.test(entry.name));
      if (!images.length) grid.innerHTML = "<p>Nenhuma imagem encontrada na pasta Imagens.</p>";
      for (const file of images) {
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
  root.innerHTML = `<div class="app-layout"><aside class="app-sidebar"><button class="sidebar-button active" id="settings-appearance">Aparência</button><button class="sidebar-button" id="settings-account">Conta</button><button class="sidebar-button" id="settings-system">Sistema</button><button class="sidebar-button" id="settings-premium">Prisma OS Premium</button><button class="sidebar-button" id="settings-permissions">Permissões do computador</button></aside><section class="app-main"><div class="settings-list"><div class="setting-row"><label>Tema claro<small>Alterna a aparência do ambiente e salva neste computador.</small></label><input id="setting-theme" type="checkbox" /></div><div class="setting-row"><label>Cor de destaque<small>Personaliza a identidade visual (também vale por área de trabalho Premium).</small></label><input id="setting-accent" type="color" value="#8d74ff" /></div><div class="setting-row"><label>Animações<small>Ativa transições e efeitos visuais.</small></label><input id="setting-motion" type="checkbox" checked /></div><div class="setting-row os-wallpaper-row"><label>Papel de parede<small>URL HTTPS de imagem (.png/.jpg/.webp). Vazio volta ao fundo padrão do PRISMA.</small></label><input id="setting-wallpaper" class="text-input" type="url" placeholder="https://exemplo.com/fundo.jpg" /></div><div class="setting-row"><label>Bloqueio automático<small>Trava a tela após inatividade (0 = nunca).</small></label><select id="setting-autolock" class="text-input"><option value="0">Nunca</option><option value="1">1 minuto</option><option value="5">5 minutos</option><option value="15">15 minutos</option><option value="30">30 minutos</option></select></div></div><div class="permission-card premium-settings-card"><strong>CONTA PRISMA</strong><small id="account-settings-status">Verificando sua sessão...</small><div class="permission-actions"><button class="secondary-button" type="button" id="settings-account-lock">Bloquear tela</button><button class="secondary-button" type="button" id="settings-account-logout">Sair da conta</button></div><small>Sua sessão fica salva neste computador. Bloquear volta para a tela de login sem fechar os apps.</small></div><div class="permission-card premium-settings-card"><strong>SISTEMA</strong><small>Energia, reinício e atalhos do sistema. Bloquear: Ctrl+Shift+L · Fechar janela ativa: Alt+F4.</small><div class="permission-actions"><button class="secondary-button" type="button" id="settings-system-restart">Reiniciar o PRISMA</button><button class="secondary-button" type="button" id="settings-system-quit">Desligar</button></div></div><div class="permission-card premium-settings-card"><strong>PRISMA OS PREMIUM</strong><small id="premium-status">Verificando o servidor...</small><label class="premium-field">Servidor de ativação<input id="premium-api" class="text-input" type="url" placeholder="https://seu-servidor" autocomplete="off" /></label><label class="premium-field">Licença individual<input id="premium-license" class="text-input" type="text" placeholder="PRISMA-XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" /></label><div class="permission-actions"><button class="primary-button" id="premium-activate" type="button">ATIVAR PREMIUM</button><button class="secondary-button" id="premium-deactivate" type="button" hidden>Desativar neste computador</button></div><small>Para usar Center, Manager, Capture, Clipboard, Game Mode, Security, Widgets e os demais módulos Premium, você precisa pagar (R$ 49,90/mês) e ativar a licença — o PRISMA reconhece sozinho. Sem licença, esses apps abrem com o aviso de pagamento. A versão gratuita continua sem ativação.</small></div></section></div>`;
  let osSaveTimer = null;
  async function persistOsSettings(partial) {
    try {
      const saved = await prisma.saveOsSettings(partial);
      applyOsSettingsToUi(saved);
      return saved;
    } catch (error) {
      const status = $("#account-settings-status", root);
      if (status) status.textContent = error.message;
      return null;
    }
  }
  function scheduleOsSave(partial) {
    clearTimeout(osSaveTimer);
    osSaveTimer = setTimeout(() => persistOsSettings(partial), 350);
  }
  $("#setting-accent", root).addEventListener("input", (event) => {
    document.documentElement.style.setProperty("--accent", event.target.value);
    scheduleOsSave({ accent: event.target.value });
  });
  $("#setting-theme", root).addEventListener("change", async (event) => {
    document.body.dataset.theme = event.target.checked ? "light" : "dark";
    await persistOsSettings({ theme: event.target.checked ? "light" : "dark" });
  });
  $("#setting-motion", root).addEventListener("change", async (event) => {
    document.body.dataset.motion = event.target.checked ? "off" : "on";
    await persistOsSettings({ motion: event.target.checked ? "off" : "on" });
  });
  $("#setting-wallpaper", root)?.addEventListener("change", async (event) => {
    const value = event.target.value.trim();
    const saved = await persistOsSettings({ wallpaper: value });
    if (saved) applyOsSettingsToUi(saved);
  });
  $("#setting-autolock", root)?.addEventListener("change", async (event) => {
    const saved = await persistOsSettings({ autoLockMinutes: Number(event.target.value) });
    if (saved) applyOsSettingsToUi(saved);
  });
  $("#settings-account-lock", root)?.addEventListener("click", () => lockOs());
  $("#settings-account-logout", root)?.addEventListener("click", async () => {
    try { await prisma.logoutAccount(); } catch {}
    syncUserChrome("", premiumState.premium);
    showLoginScreen();
    setLoginStatus("Você saiu da conta. Entre novamente ou continue como visitante.");
  });
  $("#settings-system-restart", root)?.addEventListener("click", () => relaunchOs());
  $("#settings-system-quit", root)?.addEventListener("click", () => quitOs());
  prisma.getOs().then((state) => {
    if (!state?.os) return;
    applyOsSettingsToUi(state.os);
    const themeToggle = $("#setting-theme", root);
    const motionToggle = $("#setting-motion", root);
    const accentInput = $("#setting-accent", root);
    const wallpaperInput = $("#setting-wallpaper", root);
    const autoLockInput = $("#setting-autolock", root);
    if (themeToggle) themeToggle.checked = state.os.theme === "light";
    if (motionToggle) motionToggle.checked = state.os.motion !== "off";
    if (accentInput && state.os.accent) accentInput.value = state.os.accent;
    if (wallpaperInput) wallpaperInput.value = state.os.wallpaper || "";
    if (autoLockInput) autoLockInput.value = String(state.os.autoLockMinutes || 0);
  }).catch(() => {});
  prisma.getAccount().then((account) => {
    const el = $("#account-settings-status", root);
    if (el) el.textContent = account?.email ? `Conta: ${account.email}` : "Visitante — nenhuma conta vinculada neste computador.";
    if (account?.email) syncUserChrome(account.email, premiumState.premium);
  }).catch((error) => {
    const el = $("#account-settings-status", root);
    if (el) el.textContent = `Não foi possível verificar a conta: ${error.message}`;
  });
  $("#settings-permissions", root).addEventListener("click", () => renderPermissions(root));
  $("#settings-appearance", root)?.addEventListener("click", () => { $("#setting-theme", root)?.focus(); });
  $("#settings-account", root)?.addEventListener("click", () => { $("#settings-account-lock", root)?.focus(); });
  $("#settings-system", root)?.addEventListener("click", () => { $("#settings-system-restart", root)?.focus(); });
  $("#settings-premium", root).addEventListener("click", () => {
    $(".app-main", root).scrollIntoView();
    $("#premium-license", root)?.focus();
  });

  const premiumStatus = $("#premium-status", root);
  const premiumApiInput = $("#premium-api", root);
  const premiumLicenseInput = $("#premium-license", root);
  const premiumActivateButton = $("#premium-activate", root);
  const premiumDeactivateButton = $("#premium-deactivate", root);
  function showPremiumState(state) {
    premiumState.premium = Boolean(state.premium);
    premiumState.codeLast4 = state.codeLast4 || "";
    premiumState.checked = true;
    syncPremiumChrome();
    if (state.premium) refreshDesktopWidgets();
    if (state.apiBase) premiumApiInput.value = state.apiBase;
    else if (!premiumApiInput.value) premiumApiInput.value = PREMIUM_API_DEFAULT;
    if (state.premium) {
      premiumStatus.textContent = `Premium ativado com sucesso${state.codeLast4 ? ` (licença final ${state.codeLast4})` : ""}.`;
      premiumDeactivateButton.hidden = false;
    } else {
      premiumStatus.textContent = state.error
        ? `Premium não ativado: ${state.error}`
        : "Premium não ativado neste computador. Insira sua licença para verificar sua compra no servidor.";
      premiumDeactivateButton.hidden = true;
    }
  }
  prisma.getPremiumStatus()
    .then(showPremiumState)
    .catch((error) => { premiumStatus.textContent = `Premium não ativado: ${error.message}`; });
  premiumActivateButton.addEventListener("click", async () => {
    premiumActivateButton.disabled = true;
    premiumStatus.textContent = "Verificando sua licença no servidor...";
    try {
      const state = await prisma.activatePremium({ apiBase: premiumApiInput.value.trim() || PREMIUM_API_DEFAULT, license: premiumLicenseInput.value.trim() });
      premiumLicenseInput.value = "";
      showPremiumState(state);
      // showPremiumState usa o texto de sucesso quando premium=true; garante a mensagem exata:
      premiumStatus.textContent = `Premium ativado com sucesso${state.codeLast4 ? ` (licença final ${state.codeLast4})` : ""}.`;
    } catch (error) {
      premiumStatus.textContent = error.message;
    } finally {
      premiumActivateButton.disabled = false;
    }
  });
  premiumDeactivateButton.addEventListener("click", async () => {
    premiumDeactivateButton.disabled = true;
    try {
      const state = await prisma.deactivatePremium();
      showPremiumState(state);
      premiumStatus.textContent = "Premium desativado neste computador.";
    } catch (error) {
      premiumStatus.textContent = error.message;
    } finally {
      premiumDeactivateButton.disabled = false;
    }
  });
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
      if (!String(error.message || "").includes("CONFIRMATION_REQUIRED")) throw error;
      // A permissão nunca é concedida sozinha: pede confirmação explícita.
      if (!window.confirm(`Abrir "${app.name}" no Windows? O PRISMA vai executar esse aplicativo fora do ambiente dele. Só confirme se você reconhece o app.`)) {
        openSidePanel("PRISMA PC CONNECT", `<div class="permission-card"><strong>Abertura cancelada</strong><small>Nenhuma permissão foi salva e o aplicativo não foi aberto.</small></div>`);
        return;
      }
      await prisma.setPcPermission(app.id, true);
      await prisma.openPcApp(app.id);
    }
    openSidePanel("PRISMA APP ENGINE", `<div class="permission-card"><strong>${escapeHtml(app.name)}</strong><small>Aplicativo aberto no Windows. A permissão foi salva somente para este app.</small></div>`);
  } catch (error) {
    openSidePanel("PRISMA PC CONNECT", `<div class="permission-card"><strong>Não foi possível abrir ${escapeHtml(app.name)}</strong><small>${escapeHtml(error.message)}</small></div>`);
  }
}

let pendingIntentAction = null;

function detectVoiceIntent(text) {
  const normalized = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  if (normalized.includes("explorador") || normalized.includes("arquivos")) return { kind: "app", appId: "files", label: "Abrir o Explorador" };
  if (normalized.includes("studio")) return { kind: "app", appId: "studio", label: "Abrir o Studio" };
  if (normalized.includes("navegador") || normalized.includes("browser")) return { kind: "app", appId: "browser", label: "Abrir o Navegador" };
  if (normalized.includes("configur")) return { kind: "app", appId: "settings", label: "Abrir as Configurações" };
  if (normalized.includes("terminal")) return { kind: "app", appId: "terminal", label: "Abrir o Terminal" };
  if (normalized.includes("galeria")) return { kind: "app", appId: "gallery", label: "Abrir a Galeria" };
  if (normalized.includes("minimize todas") || normalized.includes("minimizar todas") || normalized.includes("area de trabalho")) {
    return { kind: "minimize", label: "Minimizar todas as janelas" };
  }
  if (normalized.includes("abra o ")) {
    const term = normalized.replace("abra o ", "").trim();
    if (term) return { kind: "external", term, label: `Abrir "${term}" no Windows` };
  }
  return null;
}

// A IA nunca executa sozinha: detecta a intenção e pede confirmação explícita.
// Retorna true se encontrou uma intenção (e mostrou o painel de confirmação).
function executeVoiceIntent(text, panelTitle = "Confirmar ação da IA") {
  const intent = detectVoiceIntent(text);
  if (!intent) return false;
  pendingIntentAction = () => {
    if (intent.kind === "app") openApp(intent.appId);
    else if (intent.kind === "minimize") {
      for (const [, info] of windows) info.element.classList.add("minimized");
    } else if (intent.kind === "external") {
      $$(".external-apps button").find((button) => button.textContent.toLocaleLowerCase("pt-BR").includes(intent.term))?.click();
    }
  };
  openSidePanel(panelTitle, `<div class="permission-card"><strong>${escapeHtml(intent.label)}?</strong><small>O PRISMA identificou esta ação no seu texto: "${escapeHtml(String(text).slice(0, 120))}". Nada é executado até você confirmar.</small></div><div class="permission-actions"><button class="primary-button" id="intent-confirm" type="button">Confirmar e executar</button><button class="secondary-button" id="intent-cancel" type="button">Cancelar</button></div>`);
  $("#intent-confirm")?.addEventListener("click", () => {
    const action = pendingIntentAction;
    pendingIntentAction = null;
    sidePanel.classList.remove("open");
    action?.();
  });
  $("#intent-cancel")?.addEventListener("click", () => {
    pendingIntentAction = null;
    openSidePanel(panelTitle, `<div class="permission-card"><strong>Ação cancelada</strong><small>Nada foi executado.</small></div>`);
  });
  return true;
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
  recognition.onerror = (event) => {
    voiceButton.classList.remove("listening");
    const messages = {
      "not-allowed": "O microfone foi bloqueado. Libere o acesso ao microfone e tente de novo.",
      "service-not-allowed": "O reconhecimento de voz não foi permitido neste computador.",
      "audio-capture": "Nenhum microfone foi encontrado. Conecte um microfone e tente de novo.",
      network: "O reconhecimento de voz precisa de internet. Verifique sua conexão ou use o chat por texto.",
      "no-speech": "Não ouvi nada. Fale perto do microfone e tente de novo.",
      aborted: "A escuta de voz foi cancelada."
    };
    const text = messages[event.error] || `Reconhecimento de voz falhou (${event.error || "erro desconhecido"}). Use o chat por texto.`;
    openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Voz indisponível</strong><small>${escapeHtml(text)}</small></div>`);
  };
  recognition.onresult = (event) => {
    const text = [...event.results].map((result) => result[0].transcript).join("");
    if (event.results[event.results.length - 1].isFinal) {
      openApp("ai");
      const intentHandled = executeVoiceIntent(text, "PRISMA VOICE");
      if (!intentHandled) {
        openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Transcrição</strong><small>${escapeHtml(text)}</small></div>`);
      }
      const utterance = new SpeechSynthesisUtterance(`Entendi: ${text}`);
      utterance.lang = "pt-BR";
      speechSynthesis.speak(utterance);
    }
  };
  try {
    recognition.start();
  } catch (error) {
    voiceButton.classList.remove("listening");
    openSidePanel("PRISMA VOICE", `<div class="permission-card"><strong>Não foi possível iniciar a voz</strong><small>${escapeHtml(error.message)}. Use o chat por texto.</small></div>`);
  }
});

function updateClock() {
  const now = new Date();
  $("#clock").textContent = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  $("#date").textContent = now.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "");
}
setInterval(updateClock, 1000);
updateClock();

$("#notifications-button").addEventListener("click", async () => {
  if (premiumState.premium) {
    openApp("premium-notifications");
    return;
  }
  const allowed = await ensurePremiumAccess("premium-notifications");
  if (allowed) openApp("premium-notifications");
  else openSidePanel("Central de notificações", `<div class="permission-card"><strong>Módulos locais prontos</strong><small>Ative o Prisma OS Premium para abrir o Prisma Notifications e centralizar os avisos dos apps.</small></div>`);
});
$("#clock-button").addEventListener("click", () => openSidePanel("Calendário", `<div class="permission-card"><strong>${new Date().toLocaleDateString("pt-BR", { weekday:"long", day:"numeric", month:"long", year:"numeric" })}</strong><small>Sem compromissos registrados.</small></div>`));
$("#taskbar-tray")?.addEventListener("contextmenu", (event) => event.preventDefault());
$("#premium-badge")?.addEventListener("click", () => openApp("premium-widgets"));

prisma.onPremiumChanged((payload) => {
  premiumState.premium = Boolean(payload?.premium);
  premiumState.checked = true;
  syncPremiumChrome();
  if (premiumState.premium) {
    refreshDesktopWidgets();
    applyActiveWorkspaceAccent();
  }
});

prisma.onOsSessionChanged?.((payload) => {
  if (payload?.locked) {
    document.body.classList.add("os-locked");
    showLoginScreen();
    setLoginStatus("Sessão bloqueada. Entre novamente para desbloquear.", "error");
  } else if (payload?.unlocked) {
    document.body.classList.remove("os-locked");
    hideLoginScreen();
    if (payload.email) syncUserChrome(payload.email, premiumState.premium);
  }
});

refreshPremiumState(true).then((state) => {
  if (state.premium) {
    refreshDesktopWidgets();
    applyActiveWorkspaceAccent();
  }
});
setInterval(() => { if (premiumState.premium) refreshDesktopWidgets(); }, 60_000);

// ---------- Tela de login (primeira entrada, estilo PC normal) ----------
const ACCOUNT_API_DEFAULT = "https://prisma-os-api.serveousercontent.com/v1";
const loginState = { mode: "login", busy: false };

function setLoginStatus(message, kind = "") {
  const el = $("#login-status");
  if (!el) return;
  el.textContent = message || "";
  el.className = `login-status${kind ? ` ${kind}` : ""}`;
}

function syncLoginMode() {
  const isRegister = loginState.mode === "register";
  const title = $("#login-title");
  const intro = $("#login-intro");
  const submit = $("#login-submit");
  const toggle = $("#login-toggle-mode");
  if (title) title.textContent = isRegister ? "Criar sua conta" : "Bem-vindo de volta";
  if (intro) intro.textContent = isRegister
    ? "Primeira vez no PRISMA? Crie sua conta grátis — ela fica salva neste computador e sincroniza suas conversas."
    : "Entre com sua conta PRISMA para continuar. Sua sessão fica salva neste computador.";
  if (submit) submit.textContent = isRegister ? "Criar conta e entrar" : "Entrar";
  if (toggle) toggle.textContent = isRegister ? "Já tenho conta — entrar" : "Primeira vez? Criar conta grátis";
}

function showLoginScreen() {
  const screen = $("#login-screen");
  if (!screen) return;
  screen.hidden = false;
  document.body.classList.add("os-locked");
  const apiInput = $("#login-api");
  if (apiInput && !apiInput.value) apiInput.value = ACCOUNT_API_DEFAULT;
  syncLoginMode();
  setTimeout(() => $("#login-email")?.focus(), 60);
}

function hideLoginScreen() {
  const screen = $("#login-screen");
  if (screen) screen.hidden = true;
  document.body.classList.remove("os-locked");
}

function setBootProgress(percent, label) {
  const bar = $("#boot-progress-bar");
  const status = $("#boot-status");
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  if (status && label) status.textContent = label;
}

function hideBootScreen() {
  const screen = $("#boot-screen");
  if (screen) screen.hidden = true;
}

function applyOsSettingsToUi(os) {
  if (!os) return;
  document.body.dataset.theme = os.theme === "light" ? "light" : "dark";
  document.body.dataset.motion = os.motion === "off" ? "off" : "on";
  if (os.accent) document.documentElement.style.setProperty("--accent", os.accent);
  const desktop = $("#desktop");
  if (desktop) {
    if (os.wallpaper) {
      desktop.classList.add("has-custom-wallpaper");
      desktop.style.setProperty("--wallpaper-bg", `url("${os.wallpaper.replace(/"/g, "")}")`);
      desktop.style.backgroundImage = `url("${os.wallpaper.replace(/"/g, "")}")`;
    } else {
      desktop.classList.remove("has-custom-wallpaper");
      desktop.style.removeProperty("--wallpaper-bg");
      desktop.style.backgroundImage = "";
    }
  }
  armAutoLock(os.autoLockMinutes);
}

let autoLockTimer = null;
let lastActivityAt = Date.now();
function armAutoLock(minutes) {
  if (autoLockTimer) { clearTimeout(autoLockTimer); autoLockTimer = null; }
  const mins = Number(minutes) || 0;
  if (!mins) return;
  autoLockTimer = setInterval(() => {
    if (!document.body.classList.contains("os-locked") && Date.now() - lastActivityAt >= mins * 60_000) {
      lockOs();
    }
  }, 30_000);
  autoLockTimer.unref?.();
}
for (const type of ["mousemove", "mousedown", "keydown", "wheel", "touchstart"]) {
  document.addEventListener(type, () => { lastActivityAt = Date.now(); }, { passive: true });
}

function syncUserChrome(email, premium) {
  const chip = $("#user-chip");
  const nameEl = $("#user-name");
  const planEl = $("#user-plan");
  const avatarEl = $("#user-avatar");
  const menuName = $("#user-menu-name");
  const menuPlan = $("#user-menu-plan");
  const display = email ? email.split("@")[0] : "Visitante";
  if (nameEl) nameEl.textContent = display;
  if (planEl) planEl.textContent = premium ? "Premium" : "Versão gratuita";
  if (avatarEl) avatarEl.textContent = (display.trim()[0] || "•").toUpperCase();
  if (menuName) menuName.textContent = email || "Visitante";
  if (menuPlan) menuPlan.textContent = premium ? "Prisma OS Premium ativo" : "Versão gratuita — recursos Premium exigem assinatura";
  if (chip) chip.title = email ? `Conta: ${email}` : "Conta Prisma (visitante)";
}

async function bootLoginGate() {
  setBootProgress(18, "Verificando sua conta…");
  try {
    const [osState, account] = await Promise.all([
      prisma.getOs().catch(() => null),
      prisma.getAccount().catch(() => null)
    ]);
    if (osState?.os) applyOsSettingsToUi(osState.os);
    setBootProgress(55, osState?.locked ? "Tela bloqueada" : "Preparando a área de trabalho…");
    await new Promise((resolve) => setTimeout(resolve, 450));
    if (account?.email && osState && !osState.locked) {
      hideLoginScreen();
      hideBootScreen();
      syncUserChrome(account.email, premiumState.premium);
      setBootProgress(100, "Pronto");
      return;
    }
    showLoginScreen();
    if (account?.email && osState?.locked) {
      setLoginStatus("Sessão bloqueada. Entre novamente para desbloquear.", "error");
    }
    hideBootScreen();
    syncUserChrome(account?.email || osState?.email || "", premiumState.premium);
  } catch (error) {
    showLoginScreen();
    hideBootScreen();
    setLoginStatus(`Não foi possível verificar sua sessão agora (${error.message}). Você pode continuar como visitante.`, "error");
  }
}

async function lockOs() {
  try {
    await prisma.lockOs();
  } catch {}
  document.body.classList.add("os-locked");
  showLoginScreen();
  setLoginStatus("Sessão bloqueada. Entre novamente para desbloquear.", "error");
  $("#user-menu") && ($("#user-menu").hidden = true);
  $("#power-menu") && ($("#power-menu").hidden = true);
}

async function relaunchOs() {
  try { await prisma.relaunchOs(); } catch {}
}

async function quitOs() {
  try { await prisma.quitOs(); } catch {}
}

function wireLoginScreen() {
  const form = $("#login-form");
  const toggle = $("#login-toggle-mode");
  const guest = $("#login-guest");
  if (!form) return;
  toggle?.addEventListener("click", () => {
    loginState.mode = loginState.mode === "login" ? "register" : "login";
    syncLoginMode();
    setLoginStatus("");
    $("#login-email")?.focus();
  });
  guest?.addEventListener("click", async () => {
    try { await prisma.unlockOs({ email: "" }); } catch {}
    syncUserChrome("", premiumState.premium);
    hideLoginScreen();
    setLoginStatus("");
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (loginState.busy) return;
    const apiBase = ($("#login-api")?.value || ACCOUNT_API_DEFAULT).trim() || ACCOUNT_API_DEFAULT;
    const email = ($("#login-email")?.value || "").trim();
    const password = $("#login-password")?.value || "";
    if (!email) { setLoginStatus("Informe seu e-mail.", "error"); $("#login-email")?.focus(); return; }
    if (password.length < 12) { setLoginStatus("A senha precisa ter pelo menos 12 caracteres.", "error"); $("#login-password")?.focus(); return; }
    loginState.busy = true;
    const submit = $("#login-submit");
    if (submit) submit.disabled = true;
    setLoginStatus(loginState.mode === "register" ? "Criando sua conta..." : "Entrando...");
    try {
      const result = await prisma.authenticateAccount({
        apiBase,
        email,
        password,
        registering: loginState.mode === "register"
      });
      setLoginStatus(`Bem-vindo, ${result.email}. Entrando...`, "success");
      syncUserChrome(result.email, premiumState.premium);
      hideLoginScreen();
    } catch (error) {
      const message = String(error.message || "Não foi possível entrar.").replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "");
      setLoginStatus(message, "error");
    } finally {
      loginState.busy = false;
      if (submit) submit.disabled = false;
    }
  });
}

wireLoginScreen();
bootLoginGate();

function toggleFloatingMenu(menu, anchor) {
  if (!menu) return;
  const opening = menu.hidden;
  $("#user-menu") && ($("#user-menu").hidden = true);
  $("#power-menu") && ($("#power-menu").hidden = true);
  if (!opening) return;
  menu.hidden = false;
  const rect = anchor?.getBoundingClientRect();
  if (rect) {
    menu.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    menu.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 6)}px`;
  }
}

$("#user-chip")?.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleFloatingMenu($("#user-menu"), event.currentTarget);
});
let trayPowerHandlerBound = false;
function bindTrayPowerMenu() {
  const tray = $("#taskbar-tray");
  if (!tray || trayPowerHandlerBound) return;
  trayPowerHandlerBound = true;
  tray.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleFloatingMenu($("#power-menu"), event.currentTarget);
  });
  tray.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    toggleFloatingMenu($("#power-menu"), event.currentTarget);
  });
}
bindTrayPowerMenu();
document.addEventListener("click", (event) => {
  const power = $("#power-menu");
  const user = $("#user-menu");
  if (power && !power.hidden && !power.contains(event.target)) power.hidden = true;
  if (user && !user.hidden && !user.contains(event.target) && !$("#user-chip")?.contains(event.target)) user.hidden = true;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    const power = $("#power-menu");
    const user = $("#user-menu");
    if (power) power.hidden = true;
    if (user) user.hidden = true;
    closeStart();
  }
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "l") {
    event.preventDefault();
    lockOs();
  }
  if (event.altKey && event.key.toLowerCase() === "f4") {
    event.preventDefault();
    const focused = [...windows.values()].filter((info) => info.element.classList.contains("focused")).pop();
    if (focused) closeWindow(focused.element.dataset.app);
  }
});
for (const button of $$("[data-power]")) {
  button.addEventListener("click", async () => {
    const action = button.dataset.power;
    $("#power-menu").hidden = true;
    if (action === "lock") await lockOs();
    else if (action === "restart") await relaunchOs();
    else if (action === "quit") await quitOs();
  });
}
for (const button of $$("[data-user-action]")) {
  button.addEventListener("click", async () => {
    const action = button.dataset.userAction;
    $("#user-menu").hidden = true;
    if (action === "settings") openApp("settings");
    else if (action === "premium") openApp("settings");
    else if (action === "lock") await lockOs();
    else if (action === "logout") {
      try { await prisma.logoutAccount(); } catch {}
      syncUserChrome("", premiumState.premium);
      showLoginScreen();
      setLoginStatus("Você saiu da conta. Entre novamente ou continue como visitante.");
    }
  });
}

loadExternalApps();
