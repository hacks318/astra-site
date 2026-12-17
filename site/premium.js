// Ativação do Prisma OS Premium: a licença é validada no servidor e o
// download Premium só é entregue com o token de ativação emitido pelo
// servidor. Nenhuma decisão de acesso é tomada apenas pelo navegador.
(() => {
  const configuredApiBase = String(window.PRISMA_API_BASE_URL || window.ASTRA_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const githubPages = location.hostname === "github.io" || location.hostname.endsWith(".github.io");
  // Residência fixa da API Premium (subdomínio reservado no Serveo com a
  // chave SSH do servidor local). Se a variável do GitHub for definida, ela
  // tem prioridade sobre este fallback.
  const FALLBACK_API_BASE = "https://prisma-os-api.serveousercontent.com/v1";
  const apiBase = configuredApiBase || (
    window.PRISMA_API_BASE_URL_REQUIRED || window.ASTRA_API_BASE_URL_REQUIRED || githubPages
      ? FALLBACK_API_BASE
      : `${location.origin}/v1`
  );

  const form = document.getElementById("premium-form");
  const checkForm = document.getElementById("premium-check-form");
  const emailInput = document.getElementById("email-input");
  const checkButton = document.getElementById("premium-check-button");
  const checkStatus = document.getElementById("premium-check-status");
  const licenseInput = document.getElementById("license-input");
  const activateButton = document.getElementById("premium-activate");
  const statusEl = document.getElementById("premium-status");
  const serverNote = document.getElementById("premium-server-note");
  const successPanel = document.getElementById("premium-success");
  const successCode = document.getElementById("premium-code");
  const downloadButton = document.getElementById("premium-download");
  const downloadStatus = document.getElementById("premium-download-status");
  const deactivateButton = document.getElementById("premium-deactivate");
  if (!form || !licenseInput) return;

  const TOKEN_KEY = "prismaPremiumToken";
  const errorMessages = {
    INVALID_LICENSE: "Não foi possível validar sua licença.",
    LICENSE_USED: "Esta licença já está vinculada a uma ativação.",
    LICENSE_BLOCKED: "Esta licença não está autorizada a acessar o Premium.",
    PURCHASE_NOT_CONFIRMED: "Compra não confirmada. Aguarde a confirmação do pagamento.",
    PREMIUM_REQUIRED: "Premium não ativado neste dispositivo.",
    DOWNLOAD_TICKET_INVALID: "Link de download expirado ou já utilizado. Gere um novo aqui na página Premium.",
    PREMIUM_DOWNLOAD_NOT_CONFIGURED: "Download Premium ainda não configurado no servidor.",
    RATE_LIMITED: "Muitas tentativas. Aguarde alguns minutos e tente novamente."
  };

  function setStatus(message, kind = "") {
    statusEl.textContent = message || "";
    statusEl.className = `premium-status${kind ? ` ${kind}` : ""}`;
  }

  function showSuccess(codeLast4) {
    successPanel.hidden = false;
    successCode.textContent = codeLast4 ? ` (licença final ${codeLast4})` : "";
    downloadButton.disabled = false;
  }

  function hideSuccess() {
    successPanel.hidden = true;
    downloadButton.disabled = true;
  }

  async function request(route, options = {}) {
    const response = await fetch(`${apiBase}${route}`, options);
    let payload = {};
    try { payload = await response.json(); } catch {}
    return { ok: response.ok, status: response.status, payload };
  }

  if (!apiBase) {
    serverNote.hidden = false;
    activateButton.disabled = true;
    licenseInput.disabled = true;
    if (checkButton) checkButton.disabled = true;
  }

  const CHECKOUT_URL = "https://pay.kiwify.com.br/4trbZsQ";
  if (checkForm && emailInput) {
    checkForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!apiBase) return;
      const email = emailInput.value.trim();
      if (!email) { checkStatus.textContent = "Informe o e-mail usado na compra."; checkStatus.className = "premium-status error"; emailInput.focus(); return; }
      checkButton.disabled = true;
      checkStatus.textContent = "O robô está conferindo seu e-mail no cadastro de compras...";
      checkStatus.className = "premium-status";
      try {
        const { ok, payload } = await request("/premium/check-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email })
        });
        if (!ok) {
          checkStatus.textContent = payload.error || "Não foi possível verificar agora. Tente novamente.";
          checkStatus.className = "premium-status error";
          return;
        }
        if (payload.action === "activate" && payload.hasActiveLicense) {
          checkStatus.textContent = `Compra encontrada (licença final ${payload.codeLast4 || "****"}). Cole a licença que enviamos no seu e-mail e ative abaixo.`;
          checkStatus.className = "premium-status success";
          licenseInput.focus();
          return;
        }
        if (payload.action === "wait_payment") {
          checkStatus.textContent = "Compra localizada, mas o pagamento ainda não foi confirmado. Aguarde a confirmação da Kiwify e tente novamente em poucos minutos.";
          checkStatus.className = "premium-status error";
          return;
        }
        checkStatus.textContent = payload.status === "revoked"
          ? "Esta compra foi reembolsada/cancelada e a licença foi revogada. Para voltar ao Premium, compre novamente."
          : "Nenhuma compra aprovada para este e-mail. Enviando você ao checkout oficial...";
        checkStatus.className = "premium-status error";
        setTimeout(() => { window.location.href = CHECKOUT_URL; }, 1200);
      } catch (error) {
        checkStatus.textContent = `Não foi possível conectar ao servidor: ${error.message}`;
        checkStatus.className = "premium-status error";
      } finally {
        checkButton.disabled = false;
      }
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!apiBase) return;
    const license = licenseInput.value.trim();
    if (!license) { setStatus("Insira sua licença individual para continuar.", "error"); licenseInput.focus(); return; }
    activateButton.disabled = true;
    setStatus("Verificando sua licença no servidor...");
    try {
      const { ok, payload } = await request("/premium/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ license, deviceLabel: "Navegador" })
      });
      if (!ok || !payload.token) {
        const message = errorMessages[payload.code] || payload.error || "Não foi possível validar sua licença.";
        setStatus(message, "error");
        return;
      }
      try { sessionStorage.setItem(TOKEN_KEY, payload.token); } catch {}
      setStatus("Premium ativado com sucesso.", "success");
      showSuccess(payload.codeLast4);
    } catch (error) {
      setStatus(`Não foi possível conectar ao servidor de ativação: ${error.message}`, "error");
    } finally {
      activateButton.disabled = false;
    }
  });

  downloadButton.addEventListener("click", async () => {
    downloadStatus.textContent = "Preparando seu download Premium...";
    downloadStatus.className = "premium-status";
    downloadButton.disabled = true;
    try {
      const token = sessionStorage.getItem(TOKEN_KEY) || "";
      // Primeiro troca a ativação por um ticket de uso único (2 minutos):
      // o link direto de download não serve para compartilhar com ninguém.
      const ticketResponse = await fetch(`${apiBase}/premium/download-token`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      let ticketPayload = {};
      try { ticketPayload = await ticketResponse.json(); } catch {}
      if (!ticketResponse.ok || !ticketPayload.ticket) {
        const message = errorMessages[ticketPayload.code] || ticketPayload.error || "Download não autorizado. Ative sua licença Premium primeiro.";
        downloadStatus.textContent = message;
        downloadStatus.className = "premium-status error";
        if (ticketResponse.status === 401) { hideSuccess(); try { sessionStorage.removeItem(TOKEN_KEY); } catch {} }
        return;
      }
      const response = await fetch(`${apiBase}/premium/download?ticket=${encodeURIComponent(ticketPayload.ticket)}`);
      if (!response.ok) {
        let payload = {};
        try { payload = await response.json(); } catch {}
        const message = errorMessages[payload.code] || payload.error || "Download não autorizado. Ative sua licença Premium primeiro.";
        downloadStatus.textContent = message;
        downloadStatus.className = "premium-status error";
        if (response.status === 401) { hideSuccess(); try { sessionStorage.removeItem(TOKEN_KEY); } catch {} }
        return;
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") || "";
      const fileName = disposition.match(/filename="([^"]+)"/)?.[1] || "PRISMA-Premium-Setup.exe";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      downloadStatus.textContent = "Download iniciado. Siga as orientações de instalação do instalador Premium.";
      downloadStatus.className = "premium-status success";
    } catch (error) {
      downloadStatus.textContent = `Não foi possível baixar o Premium: ${error.message}`;
      downloadStatus.className = "premium-status error";
    } finally {
      downloadButton.disabled = false;
    }
  });

  deactivateButton.addEventListener("click", async () => {
    const token = sessionStorage.getItem(TOKEN_KEY) || "";
    try {
      if (apiBase && token) {
        await fetch(`${apiBase}/premium/deactivate`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      }
    } catch {}
    try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
    hideSuccess();
    setStatus("Premium desativado neste navegador. Sua licença continua válida para nova ativação conforme o limite de dispositivos.");
  });

  // Restaura a sessão apenas pelo servidor: o token salvo é revalidado em
  // /v1/premium/status antes de liberar qualquer botão de download.
  (async () => {
    const token = (() => { try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } })();
    if (!apiBase || !token) return;
    try {
      const response = await fetch(`${apiBase}/premium/status`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("invalid");
      const payload = await response.json();
      if (payload.premium) {
        setStatus("Premium ativado com sucesso.", "success");
        showSuccess(payload.codeLast4);
      }
    } catch {
      try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
    }
  })();
})();
