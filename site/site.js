const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

// Fundo tecnológico: rede de partículas conectadas (canvas), leve e sem assets.
(() => {
  const canvas = document.getElementById("tech-bg-canvas");
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colors = ["168,140,255", "110,210,255", "196,160,255", "255,130,225"];
  let particles = [];
  let width = 0;
  let height = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.max(24, Math.min(88, Math.floor((width * height) / 24000)));
    if (particles.length !== count) {
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.32,
        vy: (Math.random() - 0.5) * 0.32,
        r: Math.random() * 1.7 + 0.6,
        color: colors[Math.floor(Math.random() * colors.length)]
      }));
    }
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < 160 * 160) {
          ctx.strokeStyle = `rgba(150,170,255,${(1 - Math.sqrt(distSq) / 160) * 0.16})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    for (const p of particles) {
      ctx.fillStyle = `rgba(${p.color},0.85)`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function step() {
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < -10) p.x = width + 10;
      if (p.x > width + 10) p.x = -10;
      if (p.y < -10) p.y = height + 10;
      if (p.y > height + 10) p.y = -10;
    }
    draw();
    if (!reducedMotion) requestAnimationFrame(step);
  }

  resize();
  step();
  window.addEventListener("resize", () => { resize(); if (reducedMotion) draw(); }, { passive: true });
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
