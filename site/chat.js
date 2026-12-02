const configuredApiBase = String(window.PRISMA_API_BASE_URL || window.ASTRA_API_BASE_URL || "").trim().replace(/\/+$/, "");
const githubPages = location.hostname === "github.io" || location.hostname.endsWith(".github.io");
const apiBase = configuredApiBase || (
  window.PRISMA_API_BASE_URL_REQUIRED ||
  window.ASTRA_API_BASE_URL_REQUIRED ||
  githubPages
    ? ""
    : `${location.origin}/v1`
);
const windowElement = document.getElementById("os-window");
const titleElement = document.getElementById("window-title");
const content = document.getElementById("window-content");

function closeWindow() { windowElement.classList.remove("open"); }
document.getElementById("close-window").addEventListener("click", closeWindow);

function renderAI() {
  titleElement.textContent = "PRISMA AI";
  content.innerHTML = `<div class="ai-chat"><div class="messages" id="messages"><div class="assistant-message">Olá. Sou a PRISMA AI. Como posso ajudar?</div></div><form id="ai-form"><input id="ai-input" autocomplete="off" placeholder="Pergunte ou peça um projeto..." /><button type="submit">Enviar</button></form></div>`;
  const messages = document.getElementById("messages");
  const form = document.getElementById("ai-form");
  const input = document.getElementById("ai-input");
  const history = [];
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    messages.insertAdjacentHTML("beforeend", `<div class="user-message"></div>`);
    messages.lastElementChild.textContent = text;
    history.push({ role: "user", content: text });
    const reply = document.createElement("div");
    reply.className = "assistant-message";
    reply.textContent = "Pensando...";
    messages.append(reply);
    try {
      const response = await fetch(`${apiBase}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history })
      });
      if (!response.ok) throw new Error(`A API respondeu ${response.status}.`);
      const data = await response.json();
      const answer = data.choices?.[0]?.message?.content || "Não recebi uma resposta de texto.";
      reply.textContent = answer;
      history.push({ role: "assistant", content: answer });
    } catch (error) {
      reply.textContent = `Não foi possível conectar à PRISMA AI: ${error.message}`;
    }
  });
}

function renderFiles() {
  titleElement.textContent = "Explorador de arquivos";
  content.innerHTML = `<div class="simple-app"><p>Áreas autorizadas</p><div class="folder-grid"><button>▣<span>Projetos</span></button><button>▣<span>Documentos</span></button><button>▣<span>Imagens</span></button><button>▣<span>Downloads</span></button></div></div>`;
}

function renderStudio() {
  titleElement.textContent = "PRISMA STUDIO";
  content.innerHTML = `<div class="studio-app"><textarea id="studio-code"><main><h1>Meu projeto PRISMA</h1></main></textarea><button id="studio-run">Executar projeto</button><iframe id="studio-preview"></iframe></div>`;
  document.getElementById("studio-run").addEventListener("click", () => {
    document.getElementById("studio-preview").srcdoc = `<!doctype html><html><body style="font-family:Segoe UI;padding:32px">${document.getElementById("studio-code").value}</body></html>`;
  });
}

function renderBrowser() {
  titleElement.textContent = "PRISMA Browser";
  content.innerHTML = `<form class="browser-bar" id="browser-form"><input id="browser-url" value="https://www.google.com" /><button>Ir</button></form><iframe class="browser-frame" id="browser-frame"></iframe>`;
  const form = document.getElementById("browser-form");
  const input = document.getElementById("browser-url");
  const frame = document.getElementById("browser-frame");
  form.addEventListener("submit", (event) => { event.preventDefault(); frame.src = input.value.startsWith("http") ? input.value : `https://www.google.com/search?q=${encodeURIComponent(input.value)}`; });
  frame.src = "https://www.google.com";
}

function openApp(app) {
  windowElement.classList.add("open");
  if (app === "ai") renderAI();
  if (app === "files") renderFiles();
  if (app === "studio") renderStudio();
  if (app === "browser") renderBrowser();
}

document.querySelectorAll("[data-open]").forEach((button) => button.addEventListener("click", () => openApp(button.dataset.open)));

const clock = document.getElementById("os-clock");
function updateClock() { clock.textContent = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); }
setInterval(updateClock, 1000);
updateClock();
openApp("ai");

document.getElementById("voice-button").addEventListener("click", () => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    alert("Reconhecimento de voz não disponível neste navegador. Use o chat por texto.");
    return;
  }
  const recognition = new Recognition();
  recognition.lang = "pt-BR";
  recognition.onresult = (event) => {
    const text = event.results[0][0].transcript;
    const input = document.getElementById("ai-input");
    if (input) { input.value = text; input.form.requestSubmit(); }
  };
  recognition.start();
});
