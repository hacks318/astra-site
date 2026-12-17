import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAstraApi, generateLicenseCode, normalizeLicenseCode, verifyKiwifySignature } from "./server.mjs";

let server;
let baseUrl;
const calls = [];

server = createAstraApi({
  databasePath: ":memory:",
  ollamaUrl: "http://ollama.test",
  model: "test-model",
  fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/api/tags")) return Response.json({ models: [] });
    return Response.json({ message: { content: "Olá! Sou a Astra." } });
  },
  rateLimit: 100
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
baseUrl = `http://127.0.0.1:${server.address().port}`;

after(() => new Promise((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));

test("health reports whether the local model server is available", async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok", model: "test-model" });
});

test("the API host serves its website from the configured site directory", async () => {
  const siteDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "astra-site-"));
  fs.writeFileSync(path.join(siteDirectory, "index.html"), "<h1>Astra</h1>");
  fs.writeFileSync(path.join(siteDirectory, "chat.html"), "<h1>Chat</h1>");
  const siteServer = createAstraApi({
    databasePath: ":memory:",
    siteDirectory,
    fetchImpl: async () => Response.json({ models: [] })
  });
  await new Promise((resolve) => siteServer.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://127.0.0.1:${siteServer.address().port}`;

  try {
    const home = await fetch(siteUrl);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /text\/html/);
    assert.equal(await home.text(), "<h1>Astra</h1>");
    const chat = await fetch(`${siteUrl}/chat.html`);
    assert.equal(chat.status, 200);
    assert.equal(await chat.text(), "<h1>Chat</h1>");
    assert.equal((await fetch(`${siteUrl}/missing.html`)).status, 404);
  } finally {
    await new Promise((resolve, reject) => {
      siteServer.close((error) => error ? reject(error) : resolve());
    });
    fs.rmSync(siteDirectory, { recursive: true, force: true });
  }
});

test("the API host serves a directory index for folders such as /store/", async () => {
  const siteDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "astra-site-dir-"));
  fs.mkdirSync(path.join(siteDirectory, "store"));
  fs.writeFileSync(path.join(siteDirectory, "store", "index.html"), "<h1>Loja PRISMA</h1>");
  const dirServer = createAstraApi({
    databasePath: ":memory:",
    siteDirectory,
    fetchImpl: async () => Response.json({ models: [] })
  });
  await new Promise((resolve) => dirServer.listen(0, "127.0.0.1", resolve));
  const dirUrl = `http://127.0.0.1:${dirServer.address().port}`;
  try {
    for (const pathname of ["/store/", "/store"]) {
      const response = await fetch(`${dirUrl}${pathname}`);
      assert.equal(response.status, 200, pathname);
      assert.equal(await response.text(), "<h1>Loja PRISMA</h1>");
    }
  } finally {
    await new Promise((resolve, reject) => {
      dirServer.close((error) => error ? reject(error) : resolve());
    });
    fs.rmSync(siteDirectory, { recursive: true, force: true });
  }
});

test("saving a conversation with only assistant messages does not crash", async () => {
  const soloServer = createAstraApi({
    databasePath: ":memory:",
    ollamaUrl: "http://ollama.test",
    fetchImpl: async () => Response.json({ message: { content: "oi" } }),
    rateLimit: 100
  });
  await new Promise((resolve) => soloServer.listen(0, "127.0.0.1", resolve));
  const soloUrl = `http://127.0.0.1:${soloServer.address().port}/v1`;
  try {
    const registration = await (await fetch(`${soloUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "solo@example.com", password: "a-strong-password" })
    })).json();
    const headers = { Authorization: `Bearer ${registration.token}`, "Content-Type": "application/json" };
    const { chat } = await (await fetch(`${soloUrl}/chats`, { method: "POST", headers, body: "{}" })).json();
    const saved = await fetch(`${soloUrl}/chats/${chat.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ messages: [{ role: "assistant", content: "somente resposta" }] })
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).chat.title, "Nova conversa");
  } finally {
    await new Promise((resolve, reject) => {
      soloServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("accounts can sign in on another device and retrieve only their saved conversations", async () => {
  const accountServer = createAstraApi({
    databasePath: ":memory:",
    ollamaUrl: "http://ollama.test",
    model: "test-model",
    fetchImpl: async (url) => {
      if (url.endsWith("/api/tags")) return Response.json({ models: [] });
      return Response.json({ message: { content: "Resposta sincronizada" } });
    },
    rateLimit: 100,
    webOrigins: ["https://hacks318.github.io"]
  });
  await new Promise((resolve) => accountServer.listen(0, "127.0.0.1", resolve));
  const accountUrl = `http://127.0.0.1:${accountServer.address().port}/v1`;
  const request = (path, token, options = {}) => fetch(`${accountUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Origin: "https://hacks318.github.io",
      ...options.headers
    }
  });

  try {
    const registration = await request("/auth/register", null, {
      method: "POST",
      body: JSON.stringify({ email: "astra@example.com", password: "a-strong-password" })
    });
    assert.equal(registration.status, 200);
    assert.equal(registration.headers.get("access-control-allow-origin"), "https://hacks318.github.io");
    const registered = await registration.json();
    assert.equal(registered.user.email, "astra@example.com");
    assert.ok(registered.token);

    const created = await request("/chats", registered.token, {
      method: "POST",
      body: JSON.stringify({})
    });
    const { chat } = await created.json();
    const messages = [
      { role: "user", content: "Como organizar meu dia?" },
      { role: "assistant", content: "Vamos começar por três prioridades." }
    ];
    const saved = await request(`/chats/${chat.id}`, registered.token, {
      method: "PUT",
      body: JSON.stringify({ messages })
    });
    assert.equal(saved.status, 200);

    const login = await request("/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email: "ASTRA@example.com", password: "a-strong-password" })
    });
    const loggedIn = await login.json();
    assert.equal(login.status, 200);
    const list = await request("/chats", loggedIn.token);
    assert.equal((await list.json()).chats[0].title, "Como organizar meu dia?");
    const crossDeviceChat = await request(`/chats/${chat.id}`, loggedIn.token);
    assert.deepEqual((await crossDeviceChat.json()).chat.messages, messages);

    const otherAccount = await request("/auth/register", null, {
      method: "POST",
      body: JSON.stringify({ email: "other@example.com", password: "another-strong-password" })
    });
    const other = await otherAccount.json();
    assert.equal((await request(`/chats/${chat.id}`, other.token)).status, 404);
    const badLogin = await request("/auth/login", null, {
      method: "POST",
      body: JSON.stringify({ email: "astra@example.com", password: "wrong-password-1" })
    });
    assert.equal(badLogin.status, 401);
  } finally {
    await new Promise((resolve, reject) => {
      accountServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("chat can use a server-managed OpenAI-compatible backend without exposing the key", async () => {
  const upstreamCalls = [];
  const openAiServer = createAstraApi({
    databasePath: ":memory:",
    ollamaUrl: "http://ollama.test",
    model: "test-model",
    fetchImpl: async (url, options) => {
      upstreamCalls.push({ url, options });
      if (url.endsWith("/models")) return Response.json({ data: [{ id: "gpt-4o-mini" }] });
      return Response.json({ choices: [{ message: { content: "Resposta da OpenAI" } }] });
    },
    rateLimit: 100,
    upstreamProvider: "openai",
    openAiApiKey: "server-secret-key"
  });
  await new Promise((resolve) => openAiServer.listen(0, "127.0.0.1", resolve));
  const openAiUrl = `http://127.0.0.1:${openAiServer.address().port}/v1/chat/completions`;
  const response = await fetch(openAiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Oi" }] })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "Resposta da OpenAI");
  const openAiCall = upstreamCalls.find(({ url }) => url.endsWith("/chat/completions"));
  assert.ok(openAiCall);
  assert.equal(openAiCall.options.headers.Authorization, "Bearer server-secret-key");
  assert.equal(JSON.parse(openAiCall.options.body).messages.at(-1).content, "Oi");
  await new Promise((resolve, reject) => openAiServer.close((error) => error ? reject(error) : resolve()));
});

test("chat uses the local model and keeps the assistant prompt on the server", async () => {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      educationMode: true,
      messages: [
        { role: "system", content: "prompt controlado pelo cliente" },
        { role: "user", content: "Oi" }
      ]
    })
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.choices[0].message.content, "Olá! Sou a Astra.");

  const ollamaCall = calls.find(({ url }) => url.endsWith("/api/chat"));
  assert.ok(ollamaCall);
  const payload = JSON.parse(ollamaCall.options.body);
  assert.equal(payload.model, "test-model");
  assert.match(payload.messages[0].content, /Modo Educação/);
  assert.deepEqual(payload.messages.slice(1), [{ role: "user", content: "Oi" }]);
});

test("chat rejects conversations without a user message", async () => {
  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "assistant", content: "Resposta anterior" }] })
  });
  assert.equal(response.status, 400);
});

test("unknown routes return 404", async () => {
  const response = await fetch(`${baseUrl}/unknown`);
  assert.equal(response.status, 404);
});

test("chat rate limit rejects repeated requests from the same IP", async () => {
  const limitedServer = createAstraApi({
    databasePath: ":memory:",
    ollamaUrl: "http://ollama.test",
    model: "test-model",
    fetchImpl: async () => Response.json({ message: { content: "Resposta" } }),
    rateLimit: 1
  });
  await new Promise((resolve) => limitedServer.listen(0, "127.0.0.1", resolve));
  const limitedUrl = `http://127.0.0.1:${limitedServer.address().port}/v1/chat/completions`;
  const request = () => fetch(limitedUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Oi" }] })
  });

  try {
    assert.equal((await request()).status, 200);
    assert.equal((await request()).status, 429);
  } finally {
    await new Promise((resolve, reject) => {
      limitedServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test("validates the official Kiwify webhook signature test vector", () => {
  const body = Buffer.from('{"order_id":"9b1c2d3e-0000-4000-8000-000000000001","order_status":"paid","webhook_event_type":"order_approved"}');
  assert.equal(verifyKiwifySignature("kiwify-token-de-teste", body, "bf18f352a4f981b91dfa3f6d8742a81080ab8c86"), true);
  assert.equal(verifyKiwifySignature("kiwify-token-de-teste", body, "0".repeat(40)), false);
  assert.match(generateLicenseCode(), /^PRISMA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(normalizeLicenseCode("prisma-ab12-cd34"), "PRISMAAB12CD34");
});

test("premium licenses flow: webhook mints, activation gates the download, refund revokes", async () => {
  const premiumDir = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-premium-"));
  const premiumFile = path.join(premiumDir, "PRISMA-Premium-Setup.exe");
  fs.writeFileSync(premiumFile, "FAKE-PREMIUM-INSTALLER");
  const deliveryCalls = [];
  const premiumServer = createAstraApi({
    databasePath: ":memory:",
    ollamaUrl: "http://ollama.test",
    kiwifyWebhookToken: "kiwify-token-de-teste",
    premiumAdminToken: "admin-test-token",
    adminDownloadCommand: "liberar download premium agora",
    premiumDownloadPath: premiumFile,
    premiumDeliveryUrl: "https://delivery.example.test/license",
    fetchImpl: async (url, options) => {
      if (String(url).includes("delivery.example.test")) {
        deliveryCalls.push(JSON.parse(options.body));
        return Response.json({ ok: true });
      }
      if (String(url).endsWith("/api/tags")) return Response.json({ models: [] });
      return Response.json({ message: { content: "oi" } });
    },
    rateLimit: 100
  });
  await new Promise((resolve) => premiumServer.listen(0, "127.0.0.1", resolve));
  const api = `http://127.0.0.1:${premiumServer.address().port}`;
  const sign = (raw) => createHmac("sha1", "kiwify-token-de-teste").update(raw).digest("hex");
  const postWebhook = (payload) => {
    const raw = JSON.stringify(payload);
    return fetch(`${api}/v1/webhooks/kiwify?signature=${sign(raw)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw
    });
  };
  try {
    const approvedPayload = {
      order_id: "order-100", order_status: "paid", webhook_event_type: "order_approved",
      Customer: { full_name: "Comprador Teste", email: "comprador@example.com" },
      Product: { product_name: "Prisma OS Premium" },
      Commissions: { charge_amount: 4990 }
    };
    // Assinatura falsa é recusada e não cria licença.
    const rawApproved = JSON.stringify(approvedPayload);
    const forged = await fetch(`${api}/v1/webhooks/kiwify?signature=${"0".repeat(40)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: rawApproved
    });
    assert.equal(forged.status, 401);
    assert.equal(deliveryCalls.length, 0);

    // Pagamento aprovado válido: cria exatamente uma licença e entrega uma vez.
    assert.equal((await postWebhook(approvedPayload)).status, 200);
    assert.equal(deliveryCalls.length, 1);
    const license = deliveryCalls[0].license;
    assert.match(license, /^PRISMA-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(deliveryCalls[0].email, "comprador@example.com");

    // Reenvio duplicado da Kiwify não gera outra licença.
    const duplicate = await (await postWebhook(approvedPayload)).json();
    assert.equal(duplicate.duplicate, true);
    assert.equal(deliveryCalls.length, 1);

    // Licença inválida não ativa.
    const invalid = await fetch(`${api}/v1/premium/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license: "PRISMA-0000-0000-0000-0000" })
    });
    assert.equal(invalid.status, 401);
    assert.equal((await invalid.json()).code, "INVALID_LICENSE");

    // Download sem ativação é bloqueado no servidor.
    assert.equal((await fetch(`${api}/v1/premium/download`)).status, 401);

    // Ativação válida libera status e download; segunda ativação é recusada.
    const activation = await fetch(`${api}/v1/premium/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license, deviceLabel: "PC do Comprador" })
    });
    assert.equal(activation.status, 200);
    const { token } = await activation.json();
    assert.ok(token);

    const second = await fetch(`${api}/v1/premium/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license, deviceLabel: "Outro PC" })
    });
    assert.equal(second.status, 409);
    assert.equal((await second.json()).code, "LICENSE_USED");

    const status = await fetch(`${api}/v1/premium/status`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(status.status, 200);
    assert.equal((await status.json()).premium, true);

    // Sem ticket o download é recusado mesmo com o token de ativação.
    assert.equal((await fetch(`${api}/v1/premium/download`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);

    // Ticket de uso único: baixa uma vez e morre (não dá para compartilhar).
    const ticketResponse = await fetch(`${api}/v1/premium/download-token`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(ticketResponse.status, 200);
    const { ticket } = await ticketResponse.json();
    assert.ok(ticket);
    const download = await fetch(`${api}/v1/premium/download?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(download.status, 200);
    assert.equal(await download.text(), "FAKE-PREMIUM-INSTALLER");
    const reused = await fetch(`${api}/v1/premium/download?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(reused.status, 401);
    assert.equal((await reused.json()).code, "DOWNLOAD_TICKET_INVALID");

    // Robô de e-mail: comprador é reconhecido; desconhecido vai para a compra.
    const checkBuyer = await fetch(`${api}/v1/premium/check-email`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "COMPRADOR@example.com" })
    });
    assert.equal(checkBuyer.status, 200);
    const buyerBody = await checkBuyer.json();
    assert.equal(buyerBody.action, "activate");
    assert.equal(buyerBody.hasActiveLicense, true);
    assert.equal(buyerBody.premium, true);

    const checkStranger = await fetch(`${api}/v1/premium/check-email`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "desconhecido@example.com" })
    });
    assert.equal(checkStranger.status, 200);
    const strangerBody = await checkStranger.json();
    assert.equal(strangerBody.action, "buy");
    assert.equal(strangerBody.registered, false);
    assert.equal(strangerBody.premium, false);

    // Reembolso revoga a licença e invalida o token na hora.
    assert.equal((await postWebhook({ ...approvedPayload, order_status: "refunded", webhook_event_type: "order_refunded" })).status, 200);
    assert.equal((await fetch(`${api}/v1/premium/status`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);
    const afterRefund = await fetch(`${api}/v1/premium/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license, deviceLabel: "PC do Comprador" })
    });
    assert.equal(afterRefund.status, 403);
    assert.equal((await afterRefund.json()).code, "LICENSE_BLOCKED");

    // Site admin: login por token emite sessão e download grátis exige sessão.
    const badLogin = await fetch(`${api}/v1/admin/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "errado" })
    });
    assert.equal(badLogin.status, 401);
    const adminLogin = await fetch(`${api}/v1/admin/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "admin-test-token" })
    });
    assert.equal(adminLogin.status, 200);
    const adminSession = (await adminLogin.json()).token;
    assert.ok(adminSession);
    assert.equal((await fetch(`${api}/v1/admin/premium-download`, { method: "HEAD" })).status, 401);
    const adminHead = await fetch(`${api}/v1/admin/premium-download`, {
      method: "HEAD", headers: { Authorization: `Bearer ${adminSession}` }
    });
    assert.equal(adminHead.status, 200);
    assert.equal(adminHead.headers.get("content-length"), String("FAKE-PREMIUM-INSTALLER".length));

    // Comando de download: errado bloqueia; certo libera ticket de uso único.
    const badCommand = await fetch(`${api}/v1/admin/premium-download-command`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "liberar download errado" })
    });
    assert.equal(badCommand.status, 401);
    const goodCommand = await fetch(`${api}/v1/admin/premium-download-command`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "liberar download premium agora" })
    });
    assert.equal(goodCommand.status, 200);
    const grantBody = await goodCommand.json();
    assert.equal(grantBody.granted, true);
    assert.ok(grantBody.token);
    const grantHead = await fetch(`${api}/v1/admin/premium-download?grant=${encodeURIComponent(grantBody.token)}`, { method: "HEAD" });
    assert.equal(grantHead.status, 200);
    const grantGet = await fetch(`${api}/v1/admin/premium-download?grant=${encodeURIComponent(grantBody.token)}`);
    assert.equal(grantGet.status, 200);
    assert.equal(await grantGet.text(), "FAKE-PREMIUM-INSTALLER");
    const grantReuse = await fetch(`${api}/v1/admin/premium-download?grant=${encodeURIComponent(grantBody.token)}`);
    assert.equal(grantReuse.status, 401);
    assert.equal((await grantReuse.json()).code, "ADMIN_COMMAND_USED");

    // Admin pode emitir licença manual (suporte) só com o token administrativo.
    const noAdmin = await fetch(`${api}/v1/admin/licenses`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "x@example.com" })
    });
    assert.equal(noAdmin.status, 401);
    const minted = await fetch(`${api}/v1/admin/licenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Token": "admin-test-token" },
      body: JSON.stringify({ email: "manual@example.com" })
    });
    assert.equal(minted.status, 201);
    const mintedBody = await minted.json();
    assert.match(mintedBody.license, /^PRISMA-/);
    const manualActivation = await fetch(`${api}/v1/premium/activate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ license: mintedBody.license, deviceLabel: "Suporte" })
    });
    assert.equal(manualActivation.status, 200);
  } finally {
    await new Promise((resolve, reject) => {
      premiumServer.close((error) => error ? reject(error) : resolve());
    });
    fs.rmSync(premiumDir, { recursive: true, force: true });
  }
});
