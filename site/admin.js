// Área administrativa: login por token, geração de licença e download
// gratuito do Premium. O token bruto fica só em sessionStorage; downloads e
// geração são sempre revalidados no servidor.
(() => {
  const configuredApiBase = String(window.PRISMA_API_BASE_URL || window.ASTRA_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const githubPages = location.hostname === "github.io" || location.hostname.endsWith(".github.io");
  const FALLBACK_API_BASE = "https://prisma-os-api.serveousercontent.com/v1";
  const apiBase = configuredApiBase || (
    window.PRISMA_API_BASE_URL_REQUIRED || window.ASTRA_API_BASE_URL_REQUIRED || githubPages
      ? FALLBACK_API_BASE
      : `${location.origin}/v1`
  );

  const loginForm = document.getElementById("admin-login-form");
  const tokenInput = document.getElementById("admin-token-input");
  const loginButton = document.getElementById("admin-login-button");
  const loginStatus = document.getElementById("admin-login-status");
  const panel = document.getElementById("admin-panel");
  const sessionInfo = document.getElementById("admin-session-info");
  const commandForm = document.getElementById("admin-command-form");
  const commandInput = document.getElementById("admin-command-input");
  const commandButton = document.getElementById("admin-command-button");
  const downloadButton = document.getElementById("admin-download");
  const downloadStatus = document.getElementById("admin-download-status");
  const logoutButton = document.getElementById("admin-logout");
  const licenseForm = document.getElementById("admin-license-form");
  const licenseEmail = document.getElementById("admin-license-email");
  const licenseButton = document.getElementById("admin-license-button");
  const licenseStatus = document.getElementById("admin-license-status");
  const licenseResult = document.getElementById("admin-license-result");
  if (!loginForm || !tokenInput) return;

  const SESSION_KEY = "prismaAdminToken";
  const RAW_KEY = "prismaAdminRawToken";
  const GRANT_KEY = "prismaAdminDownloadGrant";
  let downloadGrant = { token: "", expiresAt: 0 };

  function setDownloadStatus(message, kind = "") {
    downloadStatus.textContent = message || "";
    downloadStatus.className = `premium-status${kind ? ` ${kind}` : ""}`;
  }
  function syncDownloadButton() {
    const valid = Boolean(downloadGrant.token && downloadGrant.expiresAt > Date.now());
    downloadButton.disabled = !valid;
    if (!valid && downloadGrant.token) {
      downloadGrant = { token: "", expiresAt: 0 };
      try { sessionStorage.removeItem(GRANT_KEY); } catch {}
    }
  }
  function sessionToken() {
    try { return sessionStorage.getItem(SESSION_KEY) || ""; } catch { return ""; }
  }
  function rawToken() {
    try { return sessionStorage.getItem(RAW_KEY) || ""; } catch { return ""; }
  }
  function storeSession(token, raw) {
    try {
      sessionStorage.setItem(SESSION_KEY, token);
      if (raw) sessionStorage.setItem(RAW_KEY, raw);
    } catch {}
  }
  function clearSession() {
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(RAW_KEY); sessionStorage.removeItem(GRANT_KEY); } catch {}
    downloadGrant = { token: "", expiresAt: 0 };
  }
  function setStatus(message, kind = "") {
    loginStatus.textContent = message || "";
    loginStatus.className = `premium-status${kind ? ` ${kind}` : ""}`;
  }
  function showPanel(expiresAt) {
    panel.hidden = false;
    licenseForm.hidden = false;
    loginForm.hidden = true;
    syncDownloadButton();
    sessionInfo.textContent = expiresAt
      ? `Sessão ativa até ${new Date(expiresAt).toLocaleString("pt-BR")}. Informe o comando para liberar o download.`
      : "Sessão administrativa ativa. Informe o comando para liberar o download.";
  }
  function hidePanel() {
    panel.hidden = true;
    licenseForm.hidden = true;
    loginForm.hidden = false;
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = tokenInput.value.trim();
    if (!token) { setStatus("Cole o token administrativo do servidor.", "error"); tokenInput.focus(); return; }
    if (!apiBase) { setStatus("Servidor administrativo não configurado neste site.", "error"); return; }
    loginButton.disabled = true;
    setStatus("Validando token no servidor...");
    try {
      const response = await fetch(`${apiBase}/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.token) {
        setStatus(payload.error || "Token administrativo inválido.", "error");
        return;
      }
      storeSession(payload.token, token);
      tokenInput.value = "";
      setStatus("Acesso administrativo liberado.", "success");
      showPanel(payload.expiresAt);
    } catch (error) {
      setStatus(`Não foi possível validar no servidor: ${error.message}`, "error");
    } finally {
      loginButton.disabled = false;
    }
  });

  if (commandForm && commandInput) {
    commandForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const command = commandInput.value.trim();
      if (!command) { setDownloadStatus("Cole o comando para liberar o download.", "error"); commandInput.focus(); return; }
      commandButton.disabled = true;
      setDownloadStatus("Validando o comando no servidor...");
      try {
        const response = await fetch(`${apiBase}/admin/premium-download-command`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ command })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.granted || !payload.token) {
          setDownloadStatus(payload.error || "Comando incorreto. O download continua bloqueado.", "error");
          return;
        }
        downloadGrant = { token: payload.token, expiresAt: Number(payload.expiresAt) || 0 };
        try { sessionStorage.setItem(GRANT_KEY, JSON.stringify(downloadGrant)); } catch {}
        commandInput.value = "";
        syncDownloadButton();
        setDownloadStatus(`Download liberado por ${payload.ttlSeconds || 300}s (uso único). Clique em baixar agora.`, "success");
      } catch (error) {
        setDownloadStatus(`Não foi possível validar o comando: ${error.message}`, "error");
      } finally {
        commandButton.disabled = false;
      }
    });
  }

  downloadButton.addEventListener("click", async () => {
    syncDownloadButton();
    if (downloadButton.disabled) {
      setDownloadStatus("Informe um comando válido primeiro para liberar o download.", "error");
      commandInput?.focus();
      return;
    }
    downloadStatus.textContent = "Preparando o download Premium (grátis para admins)...";
    downloadStatus.className = "premium-status";
    downloadButton.disabled = true;
    try {
      const response = await fetch(`${apiBase}/admin/premium-download?grant=${encodeURIComponent(downloadGrant.token)}`);
      if (!response.ok) {
        let payload = {};
        try { payload = await response.json(); } catch {}
        downloadStatus.textContent = payload.error || "Download admin não autorizado. Faça login novamente.";
        downloadStatus.className = "premium-status error";
        if (response.status === 401) { clearSession(); hidePanel(); }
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
      downloadStatus.textContent = "Download iniciado.";
      downloadStatus.className = "premium-status success";
    } catch (error) {
      downloadStatus.textContent = `Não foi possível baixar: ${error.message}`;
      downloadStatus.className = "premium-status error";
    } finally {
      downloadButton.disabled = false;
    }
  });

  logoutButton.addEventListener("click", () => {
    clearSession();
    downloadGrant = { token: "", expiresAt: 0 };
    try { sessionStorage.removeItem(GRANT_KEY); } catch {}
    syncDownloadButton();
    hidePanel();
    setStatus("Sessão administrativa encerrada neste navegador.");
  });

  licenseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    licenseButton.disabled = true;
    licenseStatus.textContent = "Gerando licença no servidor...";
    licenseResult.hidden = true;
    try {
      const token = rawToken();
      const response = await fetch(`${apiBase}/admin/licenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Token": token },
        body: JSON.stringify({ email: licenseEmail.value.trim() })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        licenseStatus.textContent = payload.error || "Não foi possível gerar a licença.";
        licenseStatus.className = "premium-status error";
        if (response.status === 401) { clearSession(); hidePanel(); }
        return;
      }
      if (payload.license) {
        licenseResult.hidden = false;
        licenseResult.textContent = payload.license;
        licenseStatus.textContent = "Licença gerada. Guarde este código:";
        licenseStatus.className = "premium-status success";
      } else {
        licenseStatus.textContent = `Licença já existente para este pedido (final ${payload.codeLast4 || "****"}).`;
        licenseStatus.className = "premium-status";
      }
    } catch (error) {
      licenseStatus.textContent = `Não foi possível gerar: ${error.message}`;
      licenseStatus.className = "premium-status error";
    } finally {
      licenseButton.disabled = false;
    }
  });

  // Restaura a sessão admin se houver token; baixa um HEAD leve para validar
  // sem baixar o instalador inteiro.
  (async () => {
    const token = sessionToken();
    if (!apiBase || !token) return;
    try {
      const response = await fetch(`${apiBase}/admin/premium-download`, {
        method: "HEAD",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.ok) showPanel(null);
      else { clearSession(); }
    } catch {}
  })();
})();
