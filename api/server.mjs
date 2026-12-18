import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SYSTEM_PROMPT =
  "Você é Astra, uma assistente prestativa e acolhedora. Responda em português brasileiro, com clareza e sem inventar detalhes.";
const EDUCATION_PROMPT =
  "Modo Educação: ensine segurança digital defensiva a alunos e professores com linguagem apropriada e situações fictícias. Priorize identificar phishing e golpes, proteger contas, privacidade e autenticação em duas etapas. Crie planos de aula, atividades seguras e quizzes. Nunca peça senhas, códigos de verificação, dados pessoais ou que alguém abra links suspeitos. Não ensine invasão, exploração de sistemas, malware, roubo de credenciais, evasão ou contorno de proteções. Recuse esses pedidos brevemente e redirecione para prevenção.";
const MAX_BODY_BYTES = 32_000;
const MAX_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 6_000;
const MAX_TOTAL_CHARS = 20_000;
const WINDOW_MS = 60_000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SAVED_MESSAGES = 200;
const MAX_SAVED_CHARS = 200_000;
const STATIC_CONTENT_TYPES = new Map([
  [".apk", "application/vnd.android.package-archive"],
  [".blockmap", "application/json"],
  [".css", "text/css; charset=utf-8"],
  [".exe", "application/octet-stream"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".webmanifest", "application/manifest+json"],
  [".yml", "text/yaml; charset=utf-8"]
]);

function jsonResponse(response, status, payload) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("A solicitação excede o limite permitido.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("O corpo da solicitação não contém JSON válido.");
    error.statusCode = 400;
    throw error;
  }
}

function validateMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) {
    throw new Error(`Envie de 1 a ${MAX_MESSAGES} mensagens.`);
  }

  let totalChars = 0;
  const messages = [];
  for (const message of input) {
    if (
      !message ||
      !["user", "assistant"].includes(message.role) ||
      typeof message.content !== "string"
    ) {
      continue;
    }
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_CHARS) {
      throw new Error("Cada mensagem deve ter entre 1 e 6.000 caracteres.");
    }
    totalChars += content.length;
    messages.push({ role: message.role, content });
  }

  if (messages.length === 0 || totalChars > MAX_TOTAL_CHARS) {
    throw new Error("A conversa está vazia ou excede o limite de contexto.");
  }
  if (messages.at(-1).role !== "user") {
    throw new Error("A última mensagem precisa ser do usuário.");
  }
  return messages;
}

function getClientKey(request) {
  const forwardedFor = request.headers["x-forwarded-for"];
  if (typeof forwardedFor === "string" && forwardedFor.trim()) {
    return forwardedFor.split(",")[0].trim();
  }
  return request.socket.remoteAddress || "unknown";
}

function createRateLimiter({ limit = 8, windowMs = WINDOW_MS, now = Date.now } = {}) {
  const clients = new Map();
  return (key) => {
    const currentTime = now();
    const timestamps = (clients.get(key) || []).filter(
      (timestamp) => currentTime - timestamp < windowMs
    );
    if (clients.size > 10_000) {
      for (const [clientKey, history] of clients) {
        if (history.every((timestamp) => currentTime - timestamp >= windowMs)) {
          clients.delete(clientKey);
        } else if (clients.size > 10_000) {
          clients.delete(clientKey);
        }
      }
    }
    if (timestamps.length >= limit) {
      clients.set(key, timestamps);
      return false;
    }
    timestamps.push(currentTime);
    clients.set(key, timestamps);
    return true;
  };
}

function createAccountStore(databasePath) {
  if (databasePath !== ":memory:") {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS conversations_user_updated
      ON conversations(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS messages (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      PRIMARY KEY(conversation_id, position)
    );
    CREATE TABLE IF NOT EXISTS premium_purchases (
      order_id TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      product_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      amount_centavos INTEGER,
      payment_method TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS premium_purchases_subscription
      ON premium_purchases(subscription_id);
    CREATE TABLE IF NOT EXISTS premium_licenses (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      code_last4 TEXT NOT NULL,
      purchase_order_id TEXT REFERENCES premium_purchases(order_id) ON DELETE SET NULL,
      subscription_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      max_activations INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS premium_licenses_subscription
      ON premium_licenses(subscription_id);
    CREATE TABLE IF NOT EXISTS premium_activations (
      id TEXT PRIMARY KEY,
      license_id TEXT NOT NULL REFERENCES premium_licenses(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS premium_download_tickets (
      id TEXT PRIMARY KEY,
      activation_id TEXT NOT NULL DEFAULT '',
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS premium_webhook_events (
      fingerprint TEXT PRIMARY KEY,
      event_type TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      received_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS premium_admin_sessions (
      token_hash TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS premium_admin_download_grants (
      id TEXT PRIMARY KEY,
      command_hash TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      used_ip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS premium_admin_grants_expires
      ON premium_admin_download_grants(expires_at);
  `);
  return database;
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

const ADMIN_DOWNLOAD_COMMAND_TTL_MS = 5 * 60_000;

function normalizeAdminCommand(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function randomCommandCode() {
  return randomBytes(3).toString("hex").toUpperCase();
}

const LICENSE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PREMIUM_ACTIVATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeLicenseCode(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function generateLicenseCode() {
  const groups = [];
  for (let g = 0; g < 4; g++) {
    let group = "";
    while (group.length < 4) {
      for (const byte of randomBytes(8)) {
        if (byte < 248 && group.length < 4) group += LICENSE_CODE_ALPHABET[byte % LICENSE_CODE_ALPHABET.length];
      }
    }
    groups.push(group);
  }
  return `PRISMA-${groups.join("-")}`;
}

function hashLicenseCode(code, pepper = "") {
  const normalized = normalizeLicenseCode(code);
  return createHash("sha256").update(pepper ? `${pepper}:${normalized}` : normalized).digest("hex");
}

// Kiwify: signature = HMAC-SHA1(token do webhook, corpo cru) em hex minúsculo,
// enviado como ?signature= na URL. Vetor oficial:
// token "kiwify-token-de-teste" + corpo de teste -> bf18f352...860
function verifyKiwifySignature(token, rawBody, signature) {
  const received = String(signature || "").trim().toLowerCase();
  if (!received || received.length !== 40 || !/^[a-f0-9]+$/.test(received)) return false;
  const expected = createHmac("sha1", String(token || "")).update(rawBody).digest("hex");
  const receivedBuffer = Buffer.from(received, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
}

async function readRawBody(request, maxBytes = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error("A solicitação excede o limite permitido.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function validEmail(value) {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateSavedMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_SAVED_MESSAGES) {
    throw new Error(`Salve de 1 a ${MAX_SAVED_MESSAGES} mensagens por conversa.`);
  }
  let totalChars = 0;
  const messages = input.map((message) => {
    if (!message || !["user", "assistant"].includes(message.role) || typeof message.content !== "string") {
      throw new Error("A conversa contém uma mensagem inválida.");
    }
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_CHARS) {
      throw new Error("Cada mensagem deve ter entre 1 e 6.000 caracteres.");
    }
    totalChars += content.length;
    return { role: message.role, content };
  });
  if (totalChars > MAX_SAVED_CHARS) {
    throw new Error("A conversa excede o limite de armazenamento.");
  }
  return messages;
}

function serveStaticFile(request, response, siteDirectory) {
  if (!siteDirectory || !["GET", "HEAD"].includes(request.method)) return false;
  const rawPath = request.url.split("?")[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    jsonResponse(response, 400, { error: "Endereço de arquivo inválido." });
    return true;
  }
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.resolve(siteDirectory, relativePath);
  if (filePath !== siteDirectory && !filePath.startsWith(`${siteDirectory}${path.sep}`)) {
    jsonResponse(response, 404, { error: "Arquivo não encontrado." });
    return true;
  }

  let servePath = filePath;
  let fileStat;
  try {
    let resolvedPath = fs.realpathSync(filePath);
    if (resolvedPath !== siteDirectory && !resolvedPath.startsWith(`${siteDirectory}${path.sep}`)) {
      jsonResponse(response, 404, { error: "Arquivo não encontrado." });
      return true;
    }
    fileStat = fs.statSync(resolvedPath);
    if (!fileStat.isFile()) {
      // Diretório (ex.: /store/): servir o index.html dele, se existir.
      const indexPath = path.join(resolvedPath, "index.html");
      const indexStat = fs.statSync(indexPath);
      if (!indexStat.isFile()) return false;
      servePath = indexPath;
      fileStat = indexStat;
    } else {
      servePath = resolvedPath;
    }
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }

  const contentType = STATIC_CONTENT_TYPES.get(path.extname(servePath).toLowerCase()) ||
    "application/octet-stream";
  const headers = {
    "Cache-Control": contentType.startsWith("text/html") ? "no-cache" : "public, max-age=300",
    "Content-Length": fileStat.size,
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };
  if (request.method === "HEAD") {
    response.writeHead(200, headers);
    response.end();
    return true;
  }

  const stream = fs.createReadStream(servePath);
  stream.on("error", (error) => {
    console.error(`Não foi possível servir ${pathname}: ${error.message}`);
    if (!response.headersSent) jsonResponse(response, 500, { error: "Não foi possível abrir o arquivo." });
    else response.destroy(error);
  });
  response.writeHead(200, headers);
  stream.pipe(response);
  return true;
}

export function createAstraApi({
  ollamaUrl = process.env.OLLAMA_URL || "http://ollama:11434",
  model = process.env.ASTRA_MODEL || "qwen2.5:3b",
  fetchImpl = fetch,
  rateLimit = Number.parseInt(process.env.ASTRA_RATE_LIMIT || "8", 10),
  upstreamProvider = (process.env.ASTRA_PROVIDER || process.env.UPSTREAM_PROVIDER || "ollama").toLowerCase(),
  openAiBaseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
  openAiApiKey = process.env.OPENAI_API_KEY || "",
  databasePath = process.env.ASTRA_DATABASE_PATH || path.join(process.env.ASTRA_DATA_DIR || "data", "astra.sqlite"),
  siteDirectory = process.env.ASTRA_SITE_DIR || "",
  webOrigins = (process.env.ASTRA_WEB_ORIGINS || process.env.PRISMA_WEB_ORIGINS || "https://hacks318.github.io,http://localhost:3000,http://127.0.0.1:5500")
    .split(",").map((origin) => origin.trim()).filter(Boolean),
  kiwifyWebhookToken = process.env.KIWIFY_WEBHOOK_TOKEN || "",
  premiumAdminToken = process.env.PRISMA_ADMIN_TOKEN || process.env.ASTRA_ADMIN_TOKEN || "",
  premiumDownloadPath = process.env.PRISMA_PREMIUM_DOWNLOAD_PATH || process.env.ASTRA_PREMIUM_DOWNLOAD_PATH || "",
  premiumDeliveryUrl = process.env.PRISMA_PREMIUM_DELIVERY_URL || "",
  premiumDeliverySecret = process.env.PRISMA_PREMIUM_DELIVERY_SECRET || "",
  premiumPublicBaseUrl = (process.env.PRISMA_PUBLIC_BASE_URL || "").replace(/\/+$/, ""),
  smtpHost = process.env.SMTP_HOST || "",
  smtpPort = Number.parseInt(process.env.SMTP_PORT || (process.env.SMTP_SECURE === "true" ? "465" : "587"), 10) || 587,
  smtpSecure = process.env.SMTP_SECURE === "true",
  smtpUser = process.env.SMTP_USER || "",
  smtpPass = process.env.SMTP_PASS || "",
  smtpFrom = process.env.SMTP_FROM || process.env.SMTP_USER || "",
  adminDownloadCommand = process.env.PRISMA_ADMIN_DOWNLOAD_COMMAND || "",
  licensePepper = process.env.PRISMA_LICENSE_PEPPER || "",
  premiumMaxActivations = Number.parseInt(process.env.PRISMA_PREMIUM_MAX_ACTIVATIONS || "1", 10) || 1
} = {}) {
  const allowRequest = createRateLimiter({ limit: rateLimit });
  const allowAccountRequest = createRateLimiter({ limit: 6, windowMs: 15 * 60_000 });
  const allowPremiumAttempt = createRateLimiter({ limit: 10, windowMs: 15 * 60_000 });
  const allowAdminAttempt = createRateLimiter({ limit: 30, windowMs: 15 * 60_000 });
  const database = createAccountStore(databasePath);
  const resolvedSiteDirectory = siteDirectory ? fs.realpathSync(siteDirectory) : "";
  let activeRequests = 0;

  function setCorsHeaders(request, response) {
    const origin = request.headers.origin;
    if (typeof origin === "string" && webOrigins.includes(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Vary", "Origin");
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Admin-Token");
      response.setHeader("Access-Control-Max-Age", "600");
    }
  }

  function readSession(request) {
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return null;
    const token = authorization.slice(7);
    if (!/^[\w-]{40,100}$/.test(token)) return null;
    const tokenHash = hashToken(token);
    const session = database.prepare(
      `SELECT users.id, users.email, sessions.expires_at
       FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE sessions.token_hash = ?`
    ).get(tokenHash);
    if (!session) return null;
    if (session.expires_at <= Date.now()) {
      database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
      return null;
    }
    return { id: session.id, email: session.email, tokenHash };
  }

  function issueSession(userId) {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + SESSION_TTL_MS;
    database.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(hashToken(token), userId, expiresAt);
    return { token, expiresAt };
  }

  function requireSession(request, response) {
    const user = readSession(request);
    if (!user) {
      jsonResponse(response, 401, { error: "Entre na sua conta para acessar as conversas." });
      return null;
    }
    return user;
  }

  function upsertPurchase({ orderId, subscriptionId = "", email = "", productName = "", status, amountCentavos = null, paymentMethod = "" }) {
    const now = Date.now();
    database.prepare(`
      INSERT INTO premium_purchases (order_id, subscription_id, email, product_name, status, amount_centavos, payment_method, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        subscription_id = CASE WHEN excluded.subscription_id != '' THEN excluded.subscription_id ELSE premium_purchases.subscription_id END,
        email = CASE WHEN excluded.email != '' THEN excluded.email ELSE premium_purchases.email END,
        product_name = excluded.product_name,
        status = excluded.status,
        amount_centavos = COALESCE(excluded.amount_centavos, premium_purchases.amount_centavos),
        payment_method = excluded.payment_method,
        updated_at = excluded.updated_at
    `).run(orderId, subscriptionId, email, productName, status, amountCentavos, paymentMethod, now, now);
  }

  function mintLicenseForPurchase({ orderId, subscriptionId = "" }) {
    const bySubscription = subscriptionId
      ? database.prepare("SELECT * FROM premium_licenses WHERE subscription_id = ?").get(subscriptionId)
      : null;
    if (bySubscription) return { created: false, license: bySubscription };
    const byOrder = database.prepare("SELECT * FROM premium_licenses WHERE purchase_order_id = ?").get(orderId);
    if (byOrder) return { created: false, license: byOrder };
    const purchase = database.prepare("SELECT * FROM premium_purchases WHERE order_id = ?").get(orderId);
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = generateLicenseCode();
      const codeHash = hashLicenseCode(code, licensePepper);
      try {
        const id = randomUUID();
        database.prepare(`
          INSERT INTO premium_licenses (id, code_hash, code_last4, purchase_order_id, subscription_id, email, status, max_activations, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
        `).run(id, codeHash, code.slice(-4), orderId, subscriptionId, purchase?.email || "", premiumMaxActivations, Date.now());
        return { created: true, code, license: database.prepare("SELECT * FROM premium_licenses WHERE id = ?").get(id) };
      } catch (error) {
        if (!String(error.message).includes("UNIQUE constraint failed")) throw error;
      }
    }
    throw new Error("Não foi possível gerar uma licença única.");
  }

  function smtpSendCommand(socket, command) {
    return new Promise((resolve, reject) => {
      let buffer = "";
      const onData = (chunk) => {
        buffer += chunk.toString("utf8");
        if (/\r\n\d{3} /.test(buffer) || /\r\n\d{3}\r\n/.test(buffer) || buffer.includes("\r\n250") || buffer.includes("\r\n220") || buffer.includes("\r\n221") || buffer.includes("\r\n235") || buffer.includes("\r\n334") || buffer.includes("\r\n354")) {
          socket.off("data", onData);
          resolve(buffer);
        }
      };
      const onError = (error) => { cleanup(); reject(error); };
      const cleanup = () => { socket.off("data", onData); socket.off("error", onError); };
      socket.on("data", onData);
      socket.once("error", onError);
      socket.write(command.endsWith("\r\n") ? command : `${command}\r\n`, () => {});
      setTimeout(() => { cleanup(); reject(new Error("Timeout SMTP.")); }, 10_000).unref?.();
    });
  }

  async function sendLicenseEmailSmtp(email, code, orderId) {
    if (!smtpHost || !smtpFrom) throw new Error("SMTP não configurado.");
    const activationUrl = premiumPublicBaseUrl ? `${premiumPublicBaseUrl}/premium.html` : "";
    const subject = "Sua licença Prisma OS Premium";
    const text = [
      "Pagamento aprovado! Obrigado pela compra do Prisma OS Premium.",
      "",
      `Sua licença individual: ${code}`,
      "",
      "Como ativar:",
      "1) Abra a página Premium do site do PRISMA.",
      "2) Veja se o seu e-mail está cadastrado ou cole a licença acima no campo de ativação.",
      "3) Clique em ATIVAR PREMIUM. Se for válida, o download Premium é liberado na mesma hora.",
      activationUrl ? `Ativar agora: ${activationUrl}` : "",
      "",
      `Pedido: ${orderId}`,
      "Guarde esta licença: ela é individual e só deve ser usada por você."
    ].filter(Boolean).join("\r\n");
    const message = [
      `From: ${smtpFrom}`,
      `To: ${email}`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      text,
      "."
    ].join("\r\n");
    const socket = smtpSecure
      ? tls.connect({ host: smtpHost, port: smtpPort, servername: smtpHost })
      : net.connect({ host: smtpHost, port: smtpPort });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timeout ao conectar no SMTP.")), 10_000);
      socket.once(smtpSecure ? "secureConnect" : "connect", () => { clearTimeout(timer); resolve(); });
      socket.once("error", (error) => { clearTimeout(timer); reject(error); });
    });
    try {
      await smtpSendCommand(socket, "EHLO prisma-os");
      if (!smtpSecure && smtpUser && smtpPass) {
        await smtpSendCommand(socket, "STARTTLS");
        throw new Error("STARTTLS exige upgrade de socket não suportado neste servidor compacto; use SMTP_SECURE=true (porta 465) ou um serviço de entrega.");
      }
      if (smtpUser && smtpPass) {
        await smtpSendCommand(socket, "AUTH LOGIN");
        await smtpSendCommand(socket, Buffer.from(smtpUser).toString("base64"));
        await smtpSendCommand(socket, Buffer.from(smtpPass).toString("base64"));
      }
      await smtpSendCommand(socket, `MAIL FROM:<${smtpFrom}>`);
      await smtpSendCommand(socket, `RCPT TO:<${email}>`);
      await smtpSendCommand(socket, "DATA");
      await smtpSendCommand(socket, `${message}\r\n`);
      await smtpSendCommand(socket, "QUIT");
    } finally {
      socket.destroy();
    }
  }

  async function deliverLicense(email, code, orderId) {
    // Robô de entrega: pagamento aprovado -> licença vai para o e-mail do
    // comprador. Prioridade: SMTP próprio (SMTP_HOST/USER/PASS/FROM); depois
    // serviço transacional (PRISMA_PREMIUM_DELIVERY_URL). Sem nenhum dos
    // dois, a licença continua válida no cadastro e pode ser recuperada
    // pela verificação de e-mail no site (check-email + activate).
    if (!email || !code) return;
    if (smtpHost && smtpFrom) {
      try {
        await sendLicenseEmailSmtp(email, code, orderId);
        return;
      } catch (error) {
        console.error(`Falha SMTP ao entregar a licença do pedido ${orderId}: ${error.message}`);
      }
    }
    if (!premiumDeliveryUrl) return;
    try {
      const headers = { "Content-Type": "application/json" };
      if (premiumDeliverySecret) headers.Authorization = `Bearer ${premiumDeliverySecret}`;
      const activationUrl = premiumPublicBaseUrl ? `${premiumPublicBaseUrl}/premium.html` : "";
      await fetchImpl(premiumDeliveryUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          email,
          license: code,
          orderId,
          subject: "Sua licença Prisma OS Premium",
          message: `Pagamento aprovado! Sua licença individual Prisma OS Premium é ${code}. Cole ela na página Premium do site para ativar e baixar o Prisma OS Premium.${activationUrl ? ` Ativar agora: ${activationUrl}` : ""}`
        }),
        signal: AbortSignal.timeout(15_000)
      });
    } catch (error) {
      console.error(`Falha ao entregar a licença do pedido ${orderId}: ${error.message}`);
    }
  }

  function findPurchaseByEmail(normalizedEmail) {
    const purchases = database.prepare(`
      SELECT * FROM premium_purchases
      WHERE lower(email) = ?
      ORDER BY updated_at DESC
    `).all(normalizedEmail);
    const licenses = database.prepare(`
      SELECT l.*, p.status AS purchase_status
      FROM premium_licenses l
      LEFT JOIN premium_purchases p ON p.order_id = l.purchase_order_id
      WHERE lower(l.email) = ?
      ORDER BY l.created_at DESC
    `).all(normalizedEmail);
    const approvedStatuses = ["approved", "paid", "active"];
    const activePurchase = purchases.find((purchase) => approvedStatuses.includes(purchase.status)) || null;
    const activeLicense = licenses.find((license) =>
      license.status === "active" &&
      (!license.purchase_order_id || approvedStatuses.includes(license.purchase_status))
    ) || null;
    const pendingPurchase = purchases.find((purchase) => ["waiting_payment", "late"].includes(purchase.status)) || null;
    return { purchases, licenses, activePurchase, activeLicense, pendingPurchase };
  }

  function revokeLicensesForOrder(orderId, subscriptionId = "") {
    database.exec("BEGIN IMMEDIATE");
    try {
      const licenses = subscriptionId
        ? database.prepare("SELECT id FROM premium_licenses WHERE purchase_order_id = ? OR subscription_id = ?").all(orderId, subscriptionId)
        : database.prepare("SELECT id FROM premium_licenses WHERE purchase_order_id = ?").all(orderId);
      const now = Date.now();
      for (const license of licenses) {
        database.prepare("UPDATE premium_licenses SET status = 'revoked' WHERE id = ?").run(license.id);
        database.prepare("UPDATE premium_activations SET revoked_at = ? WHERE license_id = ? AND revoked_at IS NULL").run(now, license.id);
      }
      database.exec("COMMIT");
    } catch (error) {
      try { database.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  function evaluateLicenseCode(codeValue) {
    const normalized = normalizeLicenseCode(codeValue);
    if (!/^PRISMA[A-Z0-9]{16}$/.test(normalized)) {
      return { ok: false, status: 401, code: "INVALID_LICENSE", message: "Não foi possível validar sua licença." };
    }
    const license = database.prepare(`
      SELECT l.*, p.status AS purchase_status
      FROM premium_licenses l LEFT JOIN premium_purchases p ON p.order_id = l.purchase_order_id
      WHERE l.code_hash = ?
    `).get(hashLicenseCode(normalized, licensePepper));
    if (!license) {
      return { ok: false, status: 401, code: "INVALID_LICENSE", message: "Não foi possível validar sua licença." };
    }
    if (license.status === "revoked" || license.status === "blocked") {
      return { ok: false, status: 403, code: "LICENSE_BLOCKED", message: "Esta licença não está autorizada a acessar o Premium." };
    }
    if (license.purchase_order_id && !["approved", "paid", "active"].includes(license.purchase_status)) {
      return { ok: false, status: 403, code: "PURCHASE_NOT_CONFIRMED", message: "Compra não confirmada. Aguarde a confirmação do pagamento." };
    }
    return { ok: true, license };
  }

  function readActivation(request) {
    const authorization = request.headers.authorization;
    if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) return null;
    const token = authorization.slice(7);
    if (!/^[\w-]{40,100}$/.test(token)) return null;
    const activation = database.prepare(`
      SELECT a.id AS activation_id, a.expires_at, a.revoked_at, a.device_label,
        l.id AS license_id, l.code_last4, l.status AS license_status, l.max_activations,
        p.status AS purchase_status
      FROM premium_activations a
      JOIN premium_licenses l ON l.id = a.license_id
      LEFT JOIN premium_purchases p ON p.order_id = l.purchase_order_id
      WHERE a.token_hash = ?
    `).get(hashToken(token));
    if (!activation || activation.revoked_at || activation.expires_at <= Date.now()) return null;
    if (activation.license_status !== "active") return null;
    if (activation.purchase_status && !["approved", "paid", "active"].includes(activation.purchase_status)) return null;
    return activation;
  }

  function premiumJsonError(response, status, code, message) {
    jsonResponse(response, status, { premium: false, valid: false, code, error: message });
  }

  async function handlePremiumRequest(request, response) {
    const { method, url } = request;
    const pathname = String(url || "").split("?")[0];

    if (method === "POST" && pathname === "/v1/webhooks/kiwify") {
      if (!kiwifyWebhookToken) {
        jsonResponse(response, 503, { error: "Webhook não configurado no servidor." });
        return true;
      }
      if (!String(request.headers["content-type"] || "").includes("application/json")) {
        jsonResponse(response, 415, { error: "Envie os dados como application/json." });
        return true;
      }
      const rawBody = await readRawBody(request);
      const signature = new URL(url, "http://localhost").searchParams.get("signature") || "";
      if (!verifyKiwifySignature(kiwifyWebhookToken, rawBody, signature)) {
        jsonResponse(response, 401, { error: "Assinatura inválida." });
        return true;
      }
      let body;
      try { body = JSON.parse(rawBody.toString("utf8")); } catch {
        jsonResponse(response, 400, { error: "O corpo da solicitação não contém JSON válido." });
        return true;
      }
      const fingerprint = createHash("sha256").update(rawBody).digest("hex");
      const inserted = database.prepare(
        "INSERT INTO premium_webhook_events (fingerprint, event_type, order_id, received_at) VALUES (?, ?, ?, ?) ON CONFLICT(fingerprint) DO NOTHING"
      ).run(fingerprint, String(body.webhook_event_type || ""), String(body.order_id || ""), Date.now());
      if (inserted.changes === 0) {
        jsonResponse(response, 200, { received: true, duplicate: true });
        return true;
      }
      const eventType = String(body.webhook_event_type || "");
      const orderStatus = String(body.order_status || "");
      const orderId = String(body.order_id || "").slice(0, 128);
      const subscriptionId = String(body.subscription_id || body.Subscription?.id || "").slice(0, 128);
      const emailRaw = String(body.Customer?.email || "").trim().toLowerCase();
      const email = validEmail(emailRaw) ? emailRaw : "";
      const productName = String(body.Product?.product_name || "").slice(0, 200);
      const amount = Number.isInteger(body.Commissions?.charge_amount) ? body.Commissions.charge_amount : null;
      const paymentMethod = String(body.payment_method || "").slice(0, 40);
      const approved = eventType === "order_approved" || (eventType === "subscription_renewed" && orderStatus === "paid");
      if (!orderId && (approved || ["order_refunded", "chargeback", "order_rejected"].includes(eventType))) {
        jsonResponse(response, 400, { error: "Evento sem order_id." });
        return true;
      }
      if (approved) {
        upsertPurchase({ orderId, subscriptionId, email, productName, status: "approved", amountCentavos: amount, paymentMethod });
        const minted = mintLicenseForPurchase({ orderId, subscriptionId });
        if (minted.created) {
          console.log(`Licença Premium criada para o pedido ${orderId} (final ${minted.license.code_last4}).`);
          await deliverLicense(email, minted.code, orderId);
        }
      } else if (eventType === "order_refunded" || eventType === "chargeback" || eventType === "subscription_canceled") {
        const purchaseStatus = eventType === "order_refunded" ? "refunded" : eventType === "chargeback" ? "chargedback" : "canceled";
        if (orderId) upsertPurchase({ orderId, subscriptionId, email, productName, status: purchaseStatus, amountCentavos: amount, paymentMethod });
        revokeLicensesForOrder(orderId, subscriptionId);
      } else if (eventType === "order_rejected") {
        upsertPurchase({ orderId, subscriptionId, email, productName, status: "refused", amountCentavos: amount, paymentMethod });
      } else if (eventType === "billet_created" || eventType === "pix_created") {
        upsertPurchase({ orderId, subscriptionId, email, productName, status: "waiting_payment", amountCentavos: amount, paymentMethod });
      } else if (eventType === "subscription_late" && orderId) {
        upsertPurchase({ orderId, subscriptionId, email, productName, status: "late", amountCentavos: amount, paymentMethod });
      }
      jsonResponse(response, 200, { received: true });
      return true;
    }

    if (method === "POST" && pathname === "/v1/admin/login") {
      if (!premiumAdminToken) { jsonResponse(response, 503, { error: "Área administrativa não configurada no servidor." }); return true; }
      if (!allowAdminAttempt(getClientKey(request))) { jsonResponse(response, 429, { error: "Muitas tentativas. Aguarde e tente novamente." }); return true; }
      if (!String(request.headers["content-type"] || "").includes("application/json")) { jsonResponse(response, 415, { error: "Envie os dados como application/json." }); return true; }
      const body = await readJson(request);
      const provided = String(body.token || "");
      const providedHash = Buffer.from(hashToken(provided));
      const expectedHash = Buffer.from(hashToken(premiumAdminToken));
      if (!provided || providedHash.length !== expectedHash.length || !timingSafeEqual(providedHash, expectedHash)) {
        jsonResponse(response, 401, { error: "Token administrativo inválido." });
        return true;
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
      database.prepare("INSERT INTO premium_admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)")
        .run(hashToken(token), Date.now(), expiresAt);
      jsonResponse(response, 200, { admin: true, token, expiresAt });
      return true;
    }

    if (method === "POST" && pathname === "/v1/admin/premium-download-command") {
      if (!premiumAdminToken || !adminDownloadCommand) {
        jsonResponse(response, 503, { error: "Comando de download admin não configurado no servidor." });
        return true;
      }
      if (!allowAdminAttempt(getClientKey(request))) { jsonResponse(response, 429, { error: "Muitas tentativas. Aguarde e tente novamente." }); return true; }
      if (!String(request.headers["content-type"] || "").includes("application/json")) { jsonResponse(response, 415, { error: "Envie os dados como application/json." }); return true; }
      const body = await readJson(request);
      const providedCommand = normalizeAdminCommand(body.command);
      const providedHash = Buffer.from(hashToken(providedCommand));
      const expectedHash = Buffer.from(hashToken(normalizeAdminCommand(adminDownloadCommand)));
      if (!providedCommand || providedHash.length !== expectedHash.length || !timingSafeEqual(providedHash, expectedHash)) {
        jsonResponse(response, 401, { error: "Comando incorreto. O download continua bloqueado." });
        return true;
      }
      const now = Date.now();
      try { database.prepare("DELETE FROM premium_admin_download_grants WHERE expires_at <= ? OR used_at IS NOT NULL").run(now); } catch {}
      const downloadToken = randomBytes(32).toString("base64url");
      const expiresAt = now + ADMIN_DOWNLOAD_COMMAND_TTL_MS;
      database.prepare(`
        INSERT INTO premium_admin_download_grants (id, command_hash, token_hash, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(randomUUID(), hashToken(providedCommand), hashToken(downloadToken), now, expiresAt);
      jsonResponse(response, 200, { granted: true, token: downloadToken, expiresAt, ttlSeconds: Math.round(ADMIN_DOWNLOAD_COMMAND_TTL_MS / 1000) });
      return true;
    }

    if ((method === "GET" || method === "HEAD") && pathname === "/v1/admin/premium-download") {
      if (!premiumAdminToken) { premiumJsonError(response, 503, "PREMIUM_DOWNLOAD_NOT_CONFIGURED", "Área administrativa não configurada no servidor."); return true; }
      const authorization = request.headers.authorization;
      const bearer = typeof authorization === "string" && authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      let allowed = false;
      if (/^[\w-]{40,100}$/.test(bearer)) {
        const session = database.prepare("SELECT expires_at FROM premium_admin_sessions WHERE token_hash = ?").get(hashToken(bearer));
        allowed = Boolean(session && session.expires_at > Date.now());
      }
      if (!allowed && bearer) {
        // Aceita também o token administrativo bruto (mesmo valor do login).
        allowed = timingSafeEqual(Buffer.from(hashToken(bearer)), Buffer.from(hashToken(premiumAdminToken)));
      }
      if (!allowed) {
        const provided = String(request.headers["x-admin-token"] || "");
        allowed = Boolean(provided) && timingSafeEqual(Buffer.from(hashToken(provided)), Buffer.from(hashToken(premiumAdminToken)));
      }
      let commandGrant = null;
      if (!allowed) {
        const grantToken = (bearer && /^[\w-]{40,100}$/.test(bearer) ? bearer : "") || new URL(url, "http://localhost").searchParams.get("grant") || "";
        if (/^[\w-]{40,100}$/.test(grantToken)) {
          const grant = database.prepare("SELECT id, expires_at, used_at FROM premium_admin_download_grants WHERE token_hash = ?").get(hashToken(grantToken));
          if (grant && !grant.used_at && grant.expires_at > Date.now()) {
            if (method === "GET") {
              const consumed = database.prepare(
                "UPDATE premium_admin_download_grants SET used_at = ?, used_ip = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?"
              ).run(Date.now(), String(getClientKey(request)).slice(0, 64), grant.id, Date.now());
              if (!consumed.changes) {
                premiumJsonError(response, 401, "ADMIN_COMMAND_USED", "Este comando já foi usado. Gere um novo comando no painel admin.");
                return true;
              }
            }
            commandGrant = grant;
            allowed = true;
          } else if (grant && grant.used_at) {
            premiumJsonError(response, 401, "ADMIN_COMMAND_USED", "Este comando já foi usado. O download é de uso único: gere um novo comando no painel admin.");
            return true;
          } else if (grant) {
            premiumJsonError(response, 401, "ADMIN_COMMAND_EXPIRED", "Este comando expirou. Gere um novo comando no painel admin.");
            return true;
          }
        }
      }
      if (!allowed) { premiumJsonError(response, 401, "ADMIN_REQUIRED", "Acesso administrativo necessário. Informe um comando válido."); return true; }
      let stat = null;
      try { stat = premiumDownloadPath ? fs.statSync(premiumDownloadPath) : null; } catch {}
      if (!stat?.isFile()) {
        premiumJsonError(response, 503, "PREMIUM_DOWNLOAD_NOT_CONFIGURED", "Download Premium não configurado no servidor.");
        return true;
      }
      const fileName = path.basename(premiumDownloadPath).replace(/[^\w.\- ]/g, "_") || "PRISMA-Premium-Setup.exe";
      response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      if (method === "HEAD") { response.end(); return true; }
      const stream = fs.createReadStream(premiumDownloadPath);
      stream.on("error", (error) => {
        console.error(`Erro no download admin: ${error.message}`);
        if (!response.headersSent) premiumJsonError(response, 500, "DOWNLOAD_ERROR", "Não foi possível entregar o download admin.");
        else response.destroy(error);
      });
      stream.pipe(response);
      return true;
    }

    if (method === "POST" && pathname === "/v1/admin/licenses") {
      if (!premiumAdminToken) { jsonResponse(response, 503, { error: "Área administrativa não configurada no servidor." }); return true; }
      const provided = String(request.headers["x-admin-token"] || "");
      if (!timingSafeEqual(Buffer.from(hashToken(provided)), Buffer.from(hashToken(premiumAdminToken)))) {
        jsonResponse(response, 401, { error: "Token administrativo inválido." });
        return true;
      }
      const body = await readJson(request);
      const emailRaw = String(body.email || "").trim().toLowerCase();
      const email = validEmail(emailRaw) ? emailRaw : "";
      const orderId = String(body.orderId || `manual-${randomUUID()}`).slice(0, 128);
      upsertPurchase({ orderId, email, productName: "Prisma OS Premium", status: "approved" });
      const minted = mintLicenseForPurchase({ orderId });
      jsonResponse(response, 201, {
        license: minted.created ? minted.code : null,
        codeLast4: minted.license.code_last4,
        existing: !minted.created
      });
      return true;
    }

    if (method === "POST" && pathname === "/v1/premium/check-email") {
      if (!allowPremiumAttempt(getClientKey(request))) { premiumJsonError(response, 429, "RATE_LIMITED", "Muitas tentativas. Aguarde e tente novamente."); return true; }
      if (!String(request.headers["content-type"] || "").includes("application/json")) { jsonResponse(response, 415, { error: "Envie os dados como application/json." }); return true; }
      const body = await readJson(request);
      const email = String(body.email || "").trim().toLowerCase();
      if (!validEmail(email)) { premiumJsonError(response, 400, "INVALID_EMAIL", "Informe um e-mail válido."); return true; }
      const found = findPurchaseByEmail(email);
      if (found.activeLicense) {
        jsonResponse(response, 200, {
          premium: true,
          registered: true,
          hasActiveLicense: true,
          codeLast4: found.activeLicense.code_last4,
          status: "approved",
          action: "activate"
        });
        return true;
      }
      if (found.pendingPurchase) {
        jsonResponse(response, 200, {
          premium: false,
          registered: true,
          hasActiveLicense: false,
          status: "waiting_payment",
          action: "wait_payment"
        });
        return true;
      }
      if (found.licenses.some((license) => ["revoked", "blocked"].includes(license.status)) || found.purchases.some((purchase) => ["refunded", "chargedback", "canceled"].includes(purchase.status))) {
        jsonResponse(response, 200, {
          premium: false,
          registered: true,
          hasActiveLicense: false,
          status: "revoked",
          action: "buy"
        });
        return true;
      }
      jsonResponse(response, 200, {
        premium: false,
        registered: false,
        hasActiveLicense: false,
        status: "not_found",
        action: "buy"
      });
      return true;
    }

    if (method === "POST" && pathname === "/v1/premium/validate") {
      if (!allowPremiumAttempt(getClientKey(request))) { premiumJsonError(response, 429, "RATE_LIMITED", "Muitas tentativas. Aguarde e tente novamente."); return true; }
      if (!String(request.headers["content-type"] || "").includes("application/json")) { jsonResponse(response, 415, { error: "Envie os dados como application/json." }); return true; }
      const body = await readJson(request);
      const evaluated = evaluateLicenseCode(body.license);
      if (!evaluated.ok) { premiumJsonError(response, evaluated.status, evaluated.code, evaluated.message); return true; }
      jsonResponse(response, 200, { valid: true, premium: true, codeLast4: evaluated.license.code_last4, maxActivations: evaluated.license.max_activations });
      return true;
    }

    if (method === "POST" && pathname === "/v1/premium/activate") {
      if (!allowPremiumAttempt(getClientKey(request))) { premiumJsonError(response, 429, "RATE_LIMITED", "Muitas tentativas. Aguarde e tente novamente."); return true; }
      if (!String(request.headers["content-type"] || "").includes("application/json")) { jsonResponse(response, 415, { error: "Envie os dados como application/json." }); return true; }
      const body = await readJson(request);
      const evaluated = evaluateLicenseCode(body.license);
      if (!evaluated.ok) { premiumJsonError(response, evaluated.status, evaluated.code, evaluated.message); return true; }
      const license = evaluated.license;
      const deviceLabel = String(body.deviceLabel || "PRISMA OS").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80);
      const now = Date.now();
      const activeCount = database.prepare(
        "SELECT COUNT(*) AS total FROM premium_activations WHERE license_id = ? AND revoked_at IS NULL AND expires_at > ?"
      ).get(license.id, now).total;
      const alreadyOnDevice = database.prepare(
        "SELECT id FROM premium_activations WHERE license_id = ? AND device_label = ? AND revoked_at IS NULL AND expires_at > ?"
      ).get(license.id, deviceLabel, now);
      if (!alreadyOnDevice && activeCount >= license.max_activations) {
        premiumJsonError(response, 409, "LICENSE_USED", "Esta licença já está vinculada a uma ativação.");
        return true;
      }
      const token = randomBytes(32).toString("base64url");
      const expiresAt = now + PREMIUM_ACTIVATION_TTL_MS;
      database.prepare(`
        INSERT INTO premium_activations (id, license_id, token_hash, device_label, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(randomUUID(), license.id, hashToken(token), deviceLabel, now, expiresAt);
      jsonResponse(response, 200, { premium: true, valid: true, token, expiresAt, codeLast4: license.code_last4, maxActivations: license.max_activations });
      return true;
    }

    if (method === "GET" && pathname === "/v1/premium/status") {
      const activation = readActivation(request);
      if (!activation) { premiumJsonError(response, 401, "PREMIUM_REQUIRED", "Premium não ativado neste dispositivo."); return true; }
      jsonResponse(response, 200, { premium: true, valid: true, codeLast4: activation.code_last4, expiresAt: activation.expires_at });
      return true;
    }

    if (method === "POST" && pathname === "/v1/premium/deactivate") {
      const authorization = request.headers.authorization;
      if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) { premiumJsonError(response, 401, "PREMIUM_REQUIRED", "Premium não ativado neste dispositivo."); return true; }
      const result = database.prepare("UPDATE premium_activations SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
        .run(Date.now(), hashToken(authorization.slice(7)));
      if (!result.changes) { premiumJsonError(response, 401, "PREMIUM_REQUIRED", "Premium não ativado neste dispositivo."); return true; }
      jsonResponse(response, 200, { premium: false });
      return true;
    }

    if (method === "POST" && pathname === "/v1/premium/download-token") {
      const activation = readActivation(request);
      if (!activation) { premiumJsonError(response, 401, "PREMIUM_REQUIRED", "Premium não ativado neste dispositivo."); return true; }
      // Ticket de uso único e curta duração: o link de download não pode ser
      // compartilhado — depois do primeiro uso (ou de 2 minutos) ele morre.
      const ticket = randomBytes(32).toString("base64url");
      const expiresAt = Date.now() + 2 * 60_000;
      database.prepare(`
        INSERT INTO premium_download_tickets (id, activation_id, token_hash, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(randomUUID(), activation.activation_id, hashToken(ticket), Date.now(), expiresAt);
      jsonResponse(response, 200, { ticket, expiresAt });
      return true;
    }

    if ((method === "GET" || method === "HEAD") && pathname === "/v1/premium/download") {
      const ticket = new URL(url, "http://localhost").searchParams.get("ticket") || "";
      const ticketRow = /^[\w-]{40,100}$/.test(ticket)
        ? database.prepare(`
            SELECT t.id, t.expires_at, t.used_at
            FROM premium_download_tickets t
            JOIN premium_activations a ON a.id = t.activation_id
            JOIN premium_licenses l ON l.id = a.license_id
            LEFT JOIN premium_purchases p ON p.order_id = l.purchase_order_id
            WHERE t.token_hash = ? AND a.revoked_at IS NULL AND a.expires_at > ? AND l.status = 'active'
              AND (p.order_id IS NULL OR p.status IN ('approved', 'paid', 'active'))
          `).get(hashToken(ticket), Date.now())
        : null;
      if (!ticketRow || ticketRow.used_at || ticketRow.expires_at <= Date.now()) {
        premiumJsonError(response, 401, "DOWNLOAD_TICKET_INVALID", "Link de download expirado ou já utilizado. Gere um novo na página Premium.");
        return true;
      }
      let stat = null;
      try { stat = premiumDownloadPath ? fs.statSync(premiumDownloadPath) : null; } catch {}
      if (!stat?.isFile()) {
        premiumJsonError(response, 503, "PREMIUM_DOWNLOAD_NOT_CONFIGURED", "Download Premium não configurado no servidor.");
        return true;
      }
      if (method === "GET") {
        const consumed = database.prepare(
          "UPDATE premium_download_tickets SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?"
        ).run(Date.now(), ticketRow.id, Date.now());
        if (!consumed.changes) {
          premiumJsonError(response, 401, "DOWNLOAD_TICKET_INVALID", "Link de download expirado ou já utilizado. Gere um novo na página Premium.");
          return true;
        }
      }
      const fileName = path.basename(premiumDownloadPath).replace(/[^\w.\- ]/g, "_") || "PRISMA-Premium.exe";
      response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      if (method === "HEAD") { response.end(); return true; }
      const stream = fs.createReadStream(premiumDownloadPath);
      stream.on("error", (error) => {
        console.error(`Erro ao servir download Premium: ${error.message}`);
        if (!response.headersSent) premiumJsonError(response, 500, "DOWNLOAD_ERROR", "Não foi possível entregar o download Premium.");
        else response.destroy(error);
      });
      stream.pipe(response);
      return true;
    }

    return false;
  }

  async function handleAccountRequest(request, response) {
    const { method, url } = request;
    const pathname = url.split("?")[0];
    if (method === "POST" && ["/v1/auth/register", "/v1/auth/login"].includes(pathname)) {
      if (!allowAccountRequest(getClientKey(request))) {
        jsonResponse(response, 429, { error: "Muitas tentativas. Aguarde 15 minutos e tente novamente." });
        return true;
      }
      if (!String(request.headers["content-type"] || "").includes("application/json")) {
        jsonResponse(response, 415, { error: "Envie os dados como application/json." });
        return true;
      }
      const body = await readJson(request);
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (!validEmail(email)) {
        jsonResponse(response, 400, { error: "Informe um e-mail válido." });
        return true;
      }
      if (password.length < 12 || password.length > 128) {
        jsonResponse(response, 400, { error: "A senha deve ter entre 12 e 128 caracteres." });
        return true;
      }

      let user;
      if (pathname === "/v1/auth/register") {
        const salt = randomBytes(16).toString("hex");
        const passwordHash = scryptSync(password, salt, 64).toString("hex");
        try {
          user = { id: randomUUID(), email };
          database.prepare(
            "INSERT INTO users (id, email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)"
          ).run(user.id, email, salt, passwordHash, Date.now());
        } catch (error) {
          if (String(error.message).includes("UNIQUE constraint failed")) {
            jsonResponse(response, 409, { error: "Este e-mail já possui uma conta." });
            return true;
          }
          throw error;
        }
      } else {
        const stored = database.prepare(
          "SELECT id, email, password_salt, password_hash FROM users WHERE email = ?"
        ).get(email);
        const salt = stored?.password_salt || "00000000000000000000000000000000";
        const expected = stored?.password_hash || "00".repeat(64);
        const actual = scryptSync(password, salt, 64);
        const matches = timingSafeEqual(actual, Buffer.from(expected, "hex"));
        if (!stored || !matches) {
          jsonResponse(response, 401, { error: "E-mail ou senha incorretos." });
          return true;
        }
        user = { id: stored.id, email: stored.email };
      }
      const session = issueSession(user.id);
      jsonResponse(response, 200, { token: session.token, expiresAt: session.expiresAt, user });
      return true;
    }

    if (!pathname.startsWith("/v1/auth/") && !pathname.startsWith("/v1/chats")) return false;
    const user = requireSession(request, response);
    if (!user) return true;

    if (method === "GET" && pathname === "/v1/auth/me") {
      jsonResponse(response, 200, { user: { id: user.id, email: user.email } });
      return true;
    }
    if (method === "POST" && pathname === "/v1/auth/logout") {
      database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(user.tokenHash);
      jsonResponse(response, 200, { status: "ok" });
      return true;
    }
    if (method === "GET" && pathname === "/v1/chats") {
      const chats = database.prepare(
        "SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE user_id = ? ORDER BY updated_at DESC"
      ).all(user.id);
      jsonResponse(response, 200, { chats });
      return true;
    }
    if (method === "POST" && pathname === "/v1/chats") {
      const id = randomUUID();
      const now = Date.now();
      database.prepare(
        "INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
      ).run(id, user.id, "Nova conversa", now, now);
      jsonResponse(response, 201, { chat: { id, title: "Nova conversa", messages: [], createdAt: now, updatedAt: now } });
      return true;
    }

    const chatMatch = pathname.match(/^\/v1\/chats\/([0-9a-f-]{36})$/i);
    if (!chatMatch) return false;
    const chatId = chatMatch[1];
    const chat = database.prepare(
      "SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM conversations WHERE id = ? AND user_id = ?"
    ).get(chatId, user.id);
    if (!chat) {
      jsonResponse(response, 404, { error: "Conversa não encontrada." });
      return true;
    }
    if (method === "GET") {
      const messages = database.prepare(
        "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY position"
      ).all(chatId);
      jsonResponse(response, 200, { chat: { ...chat, messages } });
      return true;
    }
    if (method === "PUT") {
      if (!String(request.headers["content-type"] || "").includes("application/json")) {
        jsonResponse(response, 415, { error: "Envie os dados como application/json." });
        return true;
      }
      const body = await readJson(request);
      const messages = validateSavedMessages(body.messages);
      const firstUserMessage = messages.find((message) => message.role === "user");
      const title = firstUserMessage ? firstUserMessage.content.slice(0, 80) : "Nova conversa";
      const now = Date.now();
      const update = database.prepare(
        "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?"
      );
      const deleteMessages = database.prepare("DELETE FROM messages WHERE conversation_id = ?");
      const insertMessage = database.prepare(
        "INSERT INTO messages (conversation_id, position, role, content) VALUES (?, ?, ?, ?)"
      );
      database.exec("BEGIN");
      try {
        update.run(title, now, chatId, user.id);
        deleteMessages.run(chatId);
        messages.forEach((message, index) => {
          insertMessage.run(chatId, index, message.role, message.content);
        });
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      jsonResponse(response, 200, { chat: { ...chat, title, updatedAt: now, messages } });
      return true;
    }
    if (method === "DELETE") {
      database.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").run(chatId, user.id);
      jsonResponse(response, 200, { status: "ok" });
      return true;
    }
    return false;
  }

  async function requestUpstreamCompletion({ systemPrompt, messages }) {
    if (upstreamProvider === "openai") {
      if (!openAiApiKey) {
        throw Object.assign(new Error("A chave da API OpenAI do servidor não está configurada."), { statusCode: 503 });
      }
      const upstreamModel = process.env.OPENAI_MODEL || model;
      const upstreamResponse = await fetchImpl(`${openAiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + openAiApiKey
        },
        body: JSON.stringify({
          model: upstreamModel,
          messages: [{ role: "system", content: systemPrompt }, ...messages],
          stream: false
        }),
        signal: AbortSignal.timeout(120_000)
      });
      if (!upstreamResponse.ok) {
        const errorText = await upstreamResponse.text().catch(() => "");
        throw Object.assign(new Error(errorText || "O provedor externo não conseguiu responder."), {
          statusCode: upstreamResponse.status || 502
        });
      }
      const result = await upstreamResponse.json();
      const content = result?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw Object.assign(new Error("O provedor externo retornou uma resposta vazia."), {
          statusCode: 502
        });
      }
      return content;
    }

    const ollamaResponse = await fetchImpl(`${ollamaUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        stream: false,
        keep_alive: "10m"
      }),
      signal: AbortSignal.timeout(120_000)
    });

    if (!ollamaResponse.ok) {
      throw Object.assign(new Error("O modelo da Astra não conseguiu responder."), { statusCode: 502 });
    }

    const result = await ollamaResponse.json();
    const content = result?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw Object.assign(new Error("O modelo retornou uma resposta vazia."), { statusCode: 502 });
    }
    return content;
  }

  const server = http.createServer(async (request, response) => {
    setCorsHeaders(request, response);
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }
    try {
      if (await handleAccountRequest(request, response)) return;
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 400;
      jsonResponse(response, status, { error: error.message || "Não foi possível processar a solicitação." });
      return;
    }
    try {
      if (await handlePremiumRequest(request, response)) return;
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 400;
      jsonResponse(response, status, { error: error.message || "Não foi possível processar a solicitação." });
      return;
    }
    try {
      if (serveStaticFile(request, response, resolvedSiteDirectory)) return;
    } catch (error) {
      console.error(`Não foi possível servir o site: ${error.message}`);
      jsonResponse(response, 500, { error: "Não foi possível servir o site." });
      return;
    }
    const requestPath = String(request.url || "").split("?")[0];
    if (request.method === "GET" && requestPath === "/health") {
      try {
        if (upstreamProvider === "openai") {
          if (!openAiApiKey) throw new Error("A chave da API OpenAI do servidor não está configurada.");
          const upstreamResponse = await fetchImpl(`${openAiBaseUrl}/models`, {
            headers: { Authorization: "Bearer " + openAiApiKey },
            signal: AbortSignal.timeout(5_000)
          });
          if (!upstreamResponse.ok) throw new Error("OpenAI não está disponível.");
          jsonResponse(response, 200, { status: "ok", model: process.env.OPENAI_MODEL || model });
          return;
        }
        const ollamaResponse = await fetchImpl(`${ollamaUrl}/api/tags`, {
          signal: AbortSignal.timeout(5_000)
        });
        if (!ollamaResponse.ok) throw new Error("Ollama não está disponível.");
        jsonResponse(response, 200, { status: "ok", model });
      } catch {
        jsonResponse(response, 503, { error: "O serviço de IA está iniciando ou indisponível." });
      }
      return;
    }

    if (request.method !== "POST" || requestPath !== "/v1/chat/completions") {
      jsonResponse(response, 404, { error: "Rota não encontrada." });
      return;
    }

    if (!String(request.headers["content-type"] || "").includes("application/json")) {
      jsonResponse(response, 415, { error: "Envie a conversa como application/json." });
      return;
    }

    if (!allowRequest(getClientKey(request))) {
      jsonResponse(response, 429, { error: "Limite temporário atingido. Tente novamente em um minuto." });
      return;
    }
    if (activeRequests >= 2) {
      jsonResponse(response, 503, { error: "A Astra está ocupada. Tente novamente em instantes." });
      return;
    }

    activeRequests += 1;
    try {
      const body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("O corpo da solicitação precisa ser um objeto JSON.");
      }
      if (body.stream === true) {
        jsonResponse(response, 400, { error: "Respostas em fluxo ainda não estão disponíveis." });
        return;
      }

      const messages = validateMessages(body.messages);
      const systemPrompt = body.educationMode === true
        ? `${SYSTEM_PROMPT}\n\n${EDUCATION_PROMPT}`
        : SYSTEM_PROMPT;

      const content = await requestUpstreamCompletion({ systemPrompt, messages });

      jsonResponse(response, 200, {
        id: `astra-${randomUUID()}`,
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }]
      });
    } catch (error) {
      const status = Number.isInteger(error.statusCode) ? error.statusCode : 400;
      jsonResponse(response, status, { error: error.message || "Não foi possível processar a conversa." });
    } finally {
      activeRequests -= 1;
    }
  });
  server.on("close", () => database.close());
  return server;
}

export const createPrismaApi = createAstraApi;
export { generateLicenseCode, hashLicenseCode, normalizeLicenseCode, verifyKiwifySignature };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env.PORT || "8080", 10);
  const host = process.env.HOST || "127.0.0.1";
  const server = createAstraApi();
  server.listen(port, host, () => {
    console.log(`API Astra ouvindo em ${host}:${port}.`);
  });
}
