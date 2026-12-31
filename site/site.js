const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

// CMD: copiar o comando de instalação.
(() => {
  const button = document.getElementById("copy-cmd");
  const command = document.getElementById("cmd-command");
  if (!button || !command) return;
  button.addEventListener("click", async () => {
    const text = command.textContent.trim();
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {}
    if (!copied) {
      const range = document.createRange();
      range.selectNodeContents(command);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      try { copied = document.execCommand("copy"); } catch {}
    }
    button.textContent = copied ? "Copiado" : "Selecione e copie";
    setTimeout(() => { button.textContent = "Copiar"; }, 2000);
  });
})();

// COMPRAR PREMIUM: abre o checkout oficial da Kiwify configurado no servidor
// (window.PRISMA_KIWIFY_CHECKOUT_URL, injetado no deploy a partir da variável
// KIWIFY_CHECKOUT_URL). Sem checkout configurado, nenhum link é inventado.
document.querySelectorAll("[data-buy-premium]").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.preventDefault();
    const configured = String(window.PRISMA_KIWIFY_CHECKOUT_URL || "https://pay.kiwify.com.br/4trbZsQ").trim();
    let checkoutUrl = null;
    try {
      const parsed = new URL(configured);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol === "https:" && (host === "kiwify.com.br" || host.endsWith(".kiwify.com.br") || host === "kiwify.app" || host.endsWith(".kiwify.app"))) {
        checkoutUrl = parsed.href;
      }
    } catch {}
    if (checkoutUrl) {
      // Redirect automático ao checkout oficial da Kiwify (mesma aba).
      window.location.href = checkoutUrl;
      return;
    }
    const note = document.getElementById("premium-note");
    const message = "O checkout do Prisma OS Premium ainda está sendo configurado. Já comprou? Ative sua licença na página Premium.";
    if (note) {
      note.hidden = false;
      note.innerHTML = "";
      note.append(message + " ");
      const link = document.createElement("a");
      link.href = "./premium.html";
      link.textContent = "Ativar com minha licença";
      note.append(link);
    } else {
      window.location.href = "./premium.html";
    }
  });
});
