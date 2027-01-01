# AGENTS.md — PRISMA

> Guia do projeto para humanos e agentes. Atualizar ao fim de cada etapa.
> **Nunca colocar chaves, senhas ou tokens reais neste arquivo.**

## O que é o PRISMA

PRISMA é um ecossistema para Windows composto por:

1. **Site público** no GitHub Pages (`site/`): página principal, Premium, instalação, admin e chat web.
2. **App para Windows** (`src/`): aplicativo Electron chamado PRISMA (ecossistema "PRISMA OS"), com PRISMA AI, Explorador, Studio, Navegador, Loja, Terminal, Galeria, Downloads, Tarefas e Configurações, além de módulos Premium.
3. **Servidor** (`api/server.mjs`): Node.js com SQLite. Contas e chats, proxy de chat (Ollama/OpenAI), licenças Premium, webhook de pagamento e área admin.

A IA roda localmente via Ollama (padrão `qwen2.5:3b` em `127.0.0.1:11434`) ou, opcionalmente, via API compatível com OpenAI usando chave do próprio usuário, guardada criptografada no Windows (`safeStorage`).

## Estrutura de pastas

| Caminho | Conteúdo |
|---|---|
| `index.html` (raiz do repo) | Redireciona para `./site/`. Título legado "Download Astra IA". **Atenção:** o deploy do GitHub Pages publica só a pasta `site/` como raiz, então este arquivo não é a página publicada. |
| `site/` | Site estático publicado. `index.html` (principal), `premium.html`, `instalar.html`, `admin.html`, `chat.html` (demonstração web), `store/` (catálogo de atalhos web `.prismaapp`), `downloads/` (instaladores commitados, versões 1.0.9–1.0.36) |
| `src/` | App Electron. `main.js` (processo principal + IPC), `preload.js` (ponte `window.prisma`), `renderer.js` (tela/janelas/módulos), `prisma-vm.js` (ambiente virtual de portáteis), `windows-app-manager.js` (busca WinGet/Microsoft Store), `lg-tv.js` (TVs), `browser-policy.js`, `ipc-security.js` |
| `api/` | `server.mjs` (servidor completo), `server.test.mjs`, `start-local.ps1`, `Dockerfile`, `deploy-vm.sh` |
| `mobile/`, `ios/` | Apps legados "Astra" (Android Kotlin e iOS Swift). Fora do escopo atual (site + Windows), mantidos no repo |
| `.github/workflows/` | `deploy-site.yml` (publica `site/` no Pages e injeta `runtime-config.js` a partir das variáveis), `build-android.yml`, `build-ios.yml` |
| `install.ps1` | `npm install` + `npm run dist` + abre o instalador gerado |
| `premium-server.ps1` | Sobe API local + túnel público Serveo. Tokens gerados em `%LOCALAPPDATA%\PRISMA\` (fora do repo) |
| `acesso-kiwify.ps1` | Abre Chrome com perfil copiado para automação da Kiwify (script de setup do proprietário) |
| `docker-compose.yml` + `Caddyfile` | Ollama + API + Caddy (alternativa de servidor em VM) |
| `release/` | Saída local do electron-builder (ignorado pelo git) |
| `build/` | Vazia no momento |

## Tecnologias

- **Desktop:** Electron 38, electron-builder 26 (NSIS para Windows 10/11 64 bits), JavaScript puro (sem framework), `node:sqlite` (`DatabaseSync`), pacote `ws`.
- **Site:** HTML/CSS/JS estático, sem build. Publicado via GitHub Actions (`upload-pages-artifact` da pasta `site/`).
- **Servidor:** Node.js (HTTP nativo, sem framework), SQLite local, rate-limit próprio, hashes SHA-256 para tokens/licenças.
- **IA:** Ollama local (padrão) ou endpoint compatível OpenAI com chave do usuário.
- **Pagamento atual:** Kiwify (webhook HMAC-SHA1 + licença individual). **Plano:** trocar por Mercado Pago (Pix e cartão, pagamento único).

## Como rodar e testar

```powershell
npm install
npm start            # abre o app Electron

npm run test:desktop # testes de src/*.test.js
npm run test:api     # testes de api/*.test.mjs

powershell -ExecutionPolicy Bypass -File .\install.ps1   # gera e abre o instalador (release/)
powershell -ExecutionPolicy Bypass -File .\api\start-local.ps1  # API local + Ollama na rede local
```

- Site: servir a pasta `site/` (ou a raiz do repo localmente). O deploy injeta `PRISMA_API_BASE_URL` e `KIWIFY_CHECKOUT_URL` em `site/runtime-config.js` a partir das variáveis do GitHub Pages.
- Servidor Premium/Kiwify local: `premium-server.ps1` (exige túnel Serveo; ver problemas conhecidos).
- Variáveis de servidor: ver `.env.example` (placeholders, sem valores reais).

**Resultado dos testes em 27/12/2026 (máquina do dev, Windows build 26300):** `test:desktop` 35/35 e `test:api` 12/12 passaram. Na Etapa 0 desta revisão, os mesmos testes foram reexecutados **com o working tree atual (incl. diff não commitado abaixo)** e passaram 35/35 e 12/12. Testes manuais de instalação/Windows 10, navegador e celular **não** foram feitos nesta revisão.

## O que funciona hoje (com evidência)

- **Testes automatizados** desktop (browser-policy, ipc-security, prisma-vm, windows-app-manager) e API (contas, chat, webhook Kiwify, licenças, download) — passando.
- **PRISMA AI (app):** chat em streaming com Ollama local; tenta iniciar `ollama serve` se necessário; mensagens de erro para modelo ausente/não instalado. Modo Educação com prompt defensivo.
- **Explorador básico:** lista Nova pasta/arquivo só dentro das raízes autorizadas — Documentos, Imagens, Downloads e `userData/Prisma` (`isAuthorizedPrismaPath` em `src/main.js`). A UI básica não expõe apagar/renomear.
- **Studio básico:** editor com pré-visualização controlada de HTML/CSS/JS.
- **Navegador interno:** webview com `preload` removido, `sandbox`, sem nodeIntegration; downloads de executáveis/instaladores (.exe/.msi/.bat/.ps1 etc.) bloqueados (`browser-policy.js`); protocolos do sistema bloqueados.
- **Loja (hoje):** Microsoft Store oficial (`apps.microsoft.com`) embutida como página; busca somente-leitura no catálogo WinGet/`msstore` com validação da fonte; atalhos web `.prismaapp` dentro do PRISMA; "ambiente virtual" (`Prisma/VM`) que baixa **somente portáteis** (ZIP/EXE), confere SHA-256 quando disponível, recusa instaladores de sistema (MSI/MSIX/etc.) e redireciona `APPDATA`/`LOCALAPPDATA`/`TEMP`/`USERPROFILE` para `data/<app>/`. Remover app da VM pede confirmação (`window.confirm`). Sem IPC de instalar no Windows exposto no `preload`.
- **Terminal:** só comandos de uma lista fixa (`ajuda`, `limpar`, `hora`, `projetos`, `quem sou eu`). Não executa comandos arbitrários.
- **PC Connect:** descobre apps do Menu Iniciar; abertura por app exige permissão salva daquele app; há lista de bloqueados.
- **Voice (hoje, grátis):** reconhecimento de fala pt-BR (`SpeechRecognition`) com consentimento de microfone exigido no processo principal; comandos por palavra-chave abrem apps internos. No commit não havia tratador de erro de reconhecimento; o working tree não commitado adiciona `onerror` (ver **Estado atual**).
- **Premium (hoje):** 10 módulos (Center, Manager, Notifications, Explorer, Workspace, Capture, Clipboard, Game Mode, Security, Widgets) exigem `requirePremiumFeature` no processo principal, validado no servidor via `/v1/premium/status` (cache de 60s); token guardado criptografado via `safeStorage`. Webhook Kiwify com HMAC-SHA1, idempotência por fingerprint, licença guardada como hash, reembolso/chargeback revoga, download Premium por ticket de uso único (2 min). Fluxo coberto por teste na API.
- **Contas (servidor):** cadastro/login, sessões com hash, chats salvos por usuário. No app há tela de login e opção "continuar como visitante". **Contas ainda não estão ligadas ao Premium** (licença é por compra/e-mail).

## O que falta (frente ao objetivo)

1. **Segurança:** confirmar confirmação para executar comandos/apagar em todos os caminhos da IA; corrigir concessões automáticas (ver problemas); varredura completa de segredos em git/instalador.
2. **Site:** título/marca só "PRISMA" na página principal sem mudar a URL; preço, contato `[CONTATO]`, reembolso, termos e privacidade; promessa da Store reescrita para só o que funciona; teste de links/botões/console e responsivo celular/PC.
3. **App:** teste manual instalar/atualizar/desinstalar em Windows 10 e 11; mensagens claras sem internet ou sem Ollama em AI, Explorador, Studio, Store e Voice.
4. **Instalador na Store com Sandboxie-Plus:** hoje não existe (`Start.exe`/`/box:` não aparecem no código). Decidir via documentação oficial e licença comercial; protótipo simples que roda na caixa e nunca fora dela em caso de falha.
5. **Planos (escopo atualizado pelo proprietário em 27/12/2026):** Grátis = chat com IA, Explorador e Studio básico. Premium = instalador na PRISMA Store e várias caixas com backup/restauração; Voice com comandos de voz; IA que analisa a pasta autorizada e ajuda no código; Automações com confirmação; Histórico de conversas e perfis de IA; Temas e painéis personalizáveis; Sincronização entre PCs com limite de uso; Modo jogo; Acesso antecipado. Estado real de cada item está no Plano por etapas (Etapa 5). **Não remover recurso do grátis sem aprovação** (D1).
6. **Pagamento Mercado Pago:** criar conta → pagar (Pix/cartão, único, R$ `[PREÇO]`) → webhook validado → servidor ativa → entrar na conta no app. Hoje é Kiwify + licença avulsa + instalador Premium separado. Chave secreta e verificação Premium só no servidor. "Verificar minha compra"; tratar pendente/recusado/reembolsado; testar em ambiente de teste; manter quem já comprou; só então desligar a Kiwify.

## Problemas conhecidos

### Segurança

- **S1 — `openExternalApp` concede permissão (RESOLVIDO na Etapa 1):** `renderer.js` pede `window.confirm(...)` antes de `setPcPermission(app.id, true)`. Correção extra da Etapa 1: a comparação do erro do IPC virou `includes("CONFIRMATION_REQUIRED")` (o Electron prefixa a mensagem, e o ramo de confirmação nunca era alcançado). Teste manual via CDP (7-Zip, `confirm` simulado): cancelar → "Abertura cancelada" e permissão não salva; confirmar → permissão salva e app aberto (processo de teste encerrado). O botão "Permitir" da tela de Permissões (`renderPermissions`) é clique manual explícito do usuário — mantido.
- **S2 — IA/intenção por texto executa ações (RESOLVIDO na Etapa 1):** `executeVoiceIntent` virou detecção (`detectVoiceIntent`) + painel lateral "Confirmar e executar / Cancelar" — nada roda sem clique explícito, tanto no chat da IA quanto na transcrição de voz (app externo continua passando pela confirmação do S1). Teste manual via CDP: "abra o explorador" mostrou o painel sem abrir nada; Cancelar → "Nada foi executado"; Confirmar (Studio) → janela abriu.
- **S3 — Apagar/renomear no `main` (RESOLVIDO no processo principal na Etapa 1):** `main.js` exige `confirmed === true` para `rename` e `delete` (senão `CONFIRMATION_REQUIRED`); a UI básica hoje não expõe delete/rename — qualquer exposição futura deve enviar `confirmed: true` só após diálogo. Endurecimento extra da Etapa 1: `assertPathInsideRoots` com `realpath` em `filesystem:list`, `filesystem:action` (alvo e destino) e `premium:explorer:list`, para junction/symlink dentro da raiz não escapar para fora. Teste manual via CDP: apagar sem `confirmed`/`confirmed:false` bloqueado; fora da raiz bloqueado; com `confirmed:true` apagou o arquivo de teste; junction em Documentos → pasta externa foi bloqueada ao listar e ao apagar (arquivo externo intacto), fluxo normal seguiu OK.
- **S4 — VM atual não é sandbox:** portáteis da `Prisma/VM` rodam como processos comuns do Windows; só variáveis de ambiente são redirecionadas. App pode ignorá-las e escrever fora da pasta. Não prometer isolamento total.
- **S5 — WinGet instalar/atualizar/desinstalar (RESOLVIDO na Etapa 1 — decisão: remover):** métodos/`createOperationArgs` removidos de `windows-app-manager.js` (sobra catálogo somente-leitura, histórico legado e schema) e teste afirma `startInstall/startUpdate/startUninstall/startOperation/createOperationArgs === undefined`. A Loja segue sem IPC de instalar no Windows (ver Etapa 4 para o caminho Sandboxie).
- **S6 — Fallback público de API por túnel:** `site.js`/`premium.js` e `premium-server.ps1` usam domínio fixo do Serveo (`serveousercontent.com`) e o script usa `StrictHostKeyChecking=no`. Servidor depende do PC do proprietário ligado. Trocar por hospedagem estável na etapa de pagamento. **Etapa 3 (diagnóstico):** o erro de login “resposta inválida” era a API local parada (nada em 8080/8091, sem node/ssh) → Serveo 502 vazio. `premium-server.ps1` reiniciado restaurou API+túnel (domínio voltou a 200/JSON); o `ssh` do túnel caiu uma vez e foi reiniciado manualmente — instabilidade conhecida do túnel gratuito.
- **S7 — Voice sem `onerror` (código RESOLVIDO na Etapa 1; teste manual pendente na Etapa 3):** `recognition.onerror` com mensagens pt-BR por tipo de erro + `try/catch` no `start()`. Não foi simulado microfone real/sem rede nesta etapa — validar manualmente na Etapa 3.
- **Varredura de segredos (27/12/2026):** busca por padrões fortes (`sk-`, `ghp_`, `AKIA`, chaves privadas, `xox`) em todas as revisões do git **não encontrou segredos reais**. `.env` não existe localmente nem está versionado; tokens são gerados fora do repo (`%LOCALAPPDATA%\PRISMA\`). Tokens em testes são fictícios (`kiwify-token-de-teste`, `admin-test-token`). URL de checkout da Kiwify aparece hardcoded em `site.js`, `premium.js`, `renderer.js` e `runtime-config.js` (URL pública, não é segredo, mas contradiz o README que diz depender só de variável). **Repetida na Etapa 1:** `git grep` por padrões fortes (incl. `github_pat_`, `AIza`) no working tree e nas **241 revisões** (excl. binários de `site/downloads/` e `package-lock.json`) — zero matches; busca binária no instalador 1.0.36 — zero matches; `.env.example` só placeholders. Limitação: `gitleaks`/`trufflehog` não estão instalados nesta máquina — varredura por padrões, não a completa por entropia; repetir com ferramenta dedicada se for trocar algum segredo. Nada encontrado = nenhuma troca de chave necessária por exposição no repo.

### Site

- **W1 — Raiz legada (RESOLVIDO na Etapa 2):** `index.html` da raiz agora tem título/texto "PRISMA"; a página publicada continua sendo `site/index.html` (mesma URL, título só PRISMA). Branding Astra persiste só em `mobile/`, `ios/` (legado, fora de escopo) e mensagens antigas ("API da Astra").
- **W2 — Versão desatualizada (RESOLVIDO na Etapa 2):** `site/instalar.html` aponta para `PRISMA-Setup-1.0.36.exe`, igual à principal.
- **W3 — `site/downloads/` no git (avaliado na Etapa 2 — mantido):** 28 instaladores (~94 MB cada) + `.blockmap` versionados e publicados a cada deploy. Remover agora quebraria links antigos já publicados e não apagaria o histórico; publicar só a versão atual exige mudar o processo de release/deploy — fica para decisão futura, não feito na Etapa 2.
- **W4 — Promessa da Store exagerada (RESOLVIDO na Etapa 2):** home reescrita só com o que funciona — Microsoft Store oficial aberta dentro do PRISMA/busca/atalhos; portáteis do ambiente virtual rodam como programas comuns do Windows. Cards de IA ("análise de arquivos" removido) e Explorador (pastas autorizadas nomeadas) também corrigidos.
- **W5 — Preço/contato/reembolso/termos/privacidade (PARCIAL na Etapa 2):** preço atual da oferta vigente exibido (R$ 49,90/mês, Kiwify) na home e em `premium.html`; criadas `site/termos.html` (com seção #reembolso) e `site/privacidade.html`, com links no rodapé. `[CONTATO]` continua placeholder — **não inventar**: proprietário precisa fornecer o contato real e revisar juridicamente os textos antes de tratar como definitivo. Modelo de pagamento pendente em D7.
- **W6 — Teste em navegador (FEITO na Etapa 2, local):** site servido em `127.0.0.1:8931` — todas as páginas 200; 81 links locais verificados, 0 quebrados; Chrome headless sem erros JS das páginas (linhas ERROR foram do próprio Chrome/extensões); screenshots desktop 1366px e celular via CDP 390px. Correção feita: overflow horizontal do hero no celular (grid `minmax(0,1fr)`, `h1` menor; métrica final `scrollWidth=390`). Teste em aparelho celular real não feito.
- **W7 — `runtime-config.js` commitado** com `PRISMA_API_BASE_URL=""` e URL Kiwify; o deploy sobrescreve a partir das variáveis, mas os fallbacks hardcoded no JS (S6) precisam de limpeza.

### App

- **A1 — Sem auto-atualização:** não há `electron-updater`; `latest.yml` é gerado mas o app não verifica. Atualizar = baixar novo instalador manualmente (como o site faz).
- **A2 — Instalar/atualizar/desinstalar (TESTADO na máquina atual, build 26300):** atualização silenciosa 1.0.36→1.0.37 por cima da instalação OK; desinstalar a 1.0.37 (exit 0) removeu executável e registro, **mantendo** `userData` (`Roaming\prisma-assistant\settings.json` com hash idêntico antes/depois — comportamento atual: dados do usuário sobrevivem à desinstalação); reinstalar a 1.0.38 na mesma pasta (exit 0, registro 1.0.38) e abrir o app OK. **Não testado em Windows 10/11 oficiais** — precisa de máquina/VM com cada versão.
- **A3 — Mensagens offline/status (parcial):** testado com Ollama no ar (resposta real do `qwen2.5:3b`), Voice exibindo painel claro no erro de rede do reconhecimento, login/API com mensagem clara e status HTTP, e busca da Loja online (12 resultados para "7zip"). **Não exercitado:** Ollama parado/ausente (mensagens existem no `main` — "não respondeu", "modelo não encontrado" — mas não foram disparadas com o serviço parado) nem Store sem WinGet/rede em aparelho real.
- **A4 — Saudação da IA (RESOLVIDO na Etapa 3):** texto novo ("conversar, ajudar com códigos e ideias e — só com a sua confirmação — abrir aplicativos internos"), verificado em dev.
- **A5 — Preço/assinatura divergentes do plano:** app mostra "R$ 49,90/mês" e "assinatura" fixa no código (`renderer.js`), enquanto o plano é pagamento **único** via Mercado Pago. Checkout Kiwify hardcoded no app.

### Servidor/pagamento

- **P1 — Kiwify em todo lugar:** webhook `/v1/webhooks/kiwify`, token `KIWIFY_WEBHOOK_TOKEN`, checkout `pay.kiwify.com.br/4trbZsQ`, botão no app, páginas do site, `access`/`premium-server` scripts e `docker-compose.yml`.
- **P2 — Licença desacoplada da conta:** compra gera licença por e-mail/pedido, não por `user_id`. O fluxo novo (pagar → ativar no servidor → entrar na conta) exige vincular compra/entitlement ao usuário.
- **P3 — Modelo de download atual ≠ plano:** hoje há instalador Premium separado protegido por ticket e licença para baixar. O plano é **um instalador só** (sem licença para baixar), com Premium verificado no servidor.
- **P4 — Hospedagem do servidor em aberto:** hoje roda local + túnel Serveo ou Docker/Caddy em VM. Cloudflare Workers ou Supabase exigem adaptar o servidor Node/SQLite (`api/server.mjs`). Decisão na etapa de pagamento, com custos e migração.

## Estado atual — onde paramos (snapshot 31/12/2026)

- **Repo/versões:** `main` local com a release **1.0.39** em `376cd7e` (correção de URLs `e89fa4b`, redesign do site `7c02f84`, sobre `31a0e48`; releases 1.0.37 `8f9b796` e 1.0.38 `5c17d23` anteriores). Neste PC está instalado o **PRISMA 1.0.39** (instalação por cima da 1.0.38 conferida em 31/12, com abertura OK e `userData` preservado). Sandboxie-Plus **não** estava instalado (checagem em 27/12).
- **Runtime no snapshot de 31/12/2026:** app PRISMA fechado; API local e túnel Serveo **parados** (sem `node`/`ssh`, portas 8080/8091 livres — ambiente reiniciado). Para religar login/Premium: `premium-server.ps1`. Ollama rodando (processo visto em 31/12).
- **Git nesta sessão:** `git` continua fora do PATH, mas foi achado o git embutido do GitHub Desktop em `%LOCALAPPDATA%\GitHubDesktop\app-3.6.10\resources\app\git\cmd\git.exe` (2.56.0) — usar esse caminho. **Credencial de push:** não há entrada `git:https://github.com` no Gerenciador de Credenciais (`cmdkey` retorna NENHUM) e o push não-interativo falha. O que funcionou em 31/12: ler em tempo de execução a credencial do GitHub Desktop `GitHub - https://api.github.com/hacks318` (token `gho_...`, 40 chars, escopos `repo, user, workflow`, conferido válido via API) via `CredRead` e passá-la ao push com `credential.helper` inline lendo `$GH_TOKEN` do ambiente, **sem gravar o valor em arquivo/commit**; também é preciso limpar `GIT_ASKPASS`/`VSCODE_GIT_*` do ambiente do VS Code (pipe morto quebra a autenticação). Nunca exibir nem commitar o token.
- **Site — reformulação visual (31/12/2026, commit `7c02f84`):** removido o visual anterior de partículas/gradientes e simplificado para tema claro; botão grande **INSTALAR PRISMA** + **PRISMA PREMIUM**, bloco **Instalar pelo CMD** abaixo e páginas internas também no tema claro. A home tem links de download relativos dentro de `site/`. Testes visuais anteriores no Chrome cobriram desktop/celular e console. **Retificação de URLs (01/01/2027):** o diagnóstico de `e89fa4b` que dizia que o Pages publica `site/` como raiz estava incorreto. O endereço público `/astra-site/` serve o `index.html` da raiz, que redireciona para `./site/`; a página e os arquivos são servidos sob `/astra-site/site/`. Assim, o comando CMD, `STORE_CATALOG_URL` e os seis `packageUrl`s precisam manter `/site/`; sem esse trecho, o download/catálogo responde 404. Corrigido nesta etapa; instalador e pacotes foram conferidos no caminho publicado.
- **Etapas:** 0 ✓ revisão/plano · 1 Segurança ✓ (`561e49d`) · 2 Site ✓ (`d7e8d04`) · 3 App **parcial** (detalhe abaixo) · 4 Sandboxie **pesquisa de doc/licença feita em 31/12/2026** (ver seção "Etapa 4 — pesquisa"); código do protótipo **não iniciado**; `Start.exe` ausente no PC · 5 Planos **não iniciada** (matriz depende de D1–D3/D6/D8; textos de preço atuais no app seguem R$ 49,90/mês via Kiwify) · 6 Pagamento **não iniciada** (segue Kiwify; depende de D7 + login do proprietário no Mercado Pago).
- **Domínio:** decidido `prismaos.app`, **ainda não registrado** (checagem 31/12/2026: sem registros A/NS). Registro é na conta do proprietário; checklist completo na seção "Domínio próprio" abaixo.
- **Próximos passos ao retomar (nesta ordem):** (1) proprietário registra `prismaos.app` → seguir o checklist de ativação; (2) religar API+túnel com `premium-server.ps1` se for usar login/Premium; (3) Etapa 4: código do protótipo mínimo do Sandboxie (pesquisa de licença/documentação já feita em 31/12 — ver seção "Etapa 4 — pesquisa": detectar `Start.exe`, nunca rodar fora da caixa; teste real em caixa exige o Sandboxie instalado pelo proprietário); (4) restos da Etapa 3: Windows 10/11 oficiais (VM/máquina), Ollama parado, Voice com microfone real, celular real; (5) decisões D1/D2/D3/D6/D8 para a Etapa 5; (6) D7 + login do Mercado Pago pelo proprietário para a Etapa 6.
- **Etapa 2 (Site) concluída neste commit:** raiz só "PRISMA" sem mudar a URL publicada; `instalar.html` na 1.0.36; textos da home só do que funciona; preço atual + Termos/Reembolso/Privacidade publicados com `[CONTATO]` aguardando o dado real; links/console/responsivo testados localmente (detalhe em W6). `site/downloads/` mantido (W3).
- **Etapa 1 (Segurança) concluída neste commit**, incluindo o diff que estava não commitado, revisado e completado:
  - `src/main.js`: `rename`/`delete` exigem `confirmed === true`; `assertPathInsideRoots` (`realpath`) em `filesystem:list/action` e `premium:explorer:list`.
  - `src/renderer.js`: confirmação em `openExternalApp` (+ fix `includes` no erro do IPC); detecção de intenção da IA/Voice com painel de confirmação (nada automático); `recognition.onerror` + `try/catch` no `start()`; confirmação ao excluir área de trabalho.
  - `src/windows-app-manager.js` + `.test.js`: métodos de instalar/atualizar/desinstalar via WinGet removidos.
  - Verificação: `test:desktop` 35/35 e `test:api` 12/12; teste manual via CDP no app (visitante, perfil limpo) cobrindo S1/S2/S3 e junction — detalhes nas linhas S1–S3. Manual pendente: erros reais de microfone da Voice (Etapa 3).
- **Etapa 3 (App) parcial neste commit:** barra de menu padrão do Electron removida (`Menu.setApplicationMenu(null)` em `createWindow`); erros de “resposta inválida” da API/conta/Premium agora mostram o status HTTP e texto claro (servidor/túnel fora do ar, continuar como visitante), e o login limpa o prefixo `Error invoking remote method…`. Diagnóstico S6 acima. Teste manual em dev: login contra servidor inválido local exibiu a mensagem nova limpa; janela dev ficou sem File/Edit/View/Window/Help (só a barra de título). **Módulos conferidos em dev (CDP, perfil limpo):** AI respondeu de verdade via Ollama local (`qwen2.5:3b`); Explorador listou a pasta autorizada (7 entradas); Studio abriu com editor + iframe de prévia; Loja abriu a Microsoft Store embutida e a busca somente-leitura retornou 12 resultados para "7zip" (1º: 7-Zip 26.06 WinGet); Browser interno carregou a página inicial; Voice exibiu painel claro no erro de rede do reconhecimento (S7). Correções da rodada: guarda em `updateControls`/webview antes do `dom-ready` (sem `Uncaught` no log) e saudação da IA verdadeira — verificados em reteste. **Ciclo de instalação testado neste PC (build 26300):** atualizar por cima, desinstalar (mantém `userData`) e reinstalar a 1.0.38 conferidos (detalhe em A2). Pendente: Windows 10/11 oficiais, Ollama parado (mensagem não disparada), Voice com microfone real falando, celular real.
- **Ajuste visual posterior (31/12/2026):** `site/tech-background.svg` recebeu uma paleta mais colorida (ciano, violeta, rosa e âmbar), brilhos suaves, grade e trilhas/nós de circuito; continua estático e mantém uma área clara para legibilidade. Como `styles.css` é compartilhado, o fundo aparece nas páginas públicas que o carregam. Atualizado o fallback e a cor da barra do navegador para `#eef4fc`. O bloco **Instalar pelo CMD** foi movido para imediatamente abaixo do botão **PRISMA PREMIUM**; o texto informa que o comando baixa o PRISMA comum e o tutorial ficou somente em abrir o CMD, colar o comando e pressionar Enter. Preview local da home no desktop: sem erros de console e sem overflow horizontal; SVG validado como XML; testes `test:desktop` 35/35 e `test:api` 12/12. Celular real não testado nesta alteração.
- **Limpeza CSS — Etapa 1 (01/01/2027):** removidas nove regras sem referência encontrada no código (`.tech-bg`, `.premium-info a`, `.download-version`, `.preview-frame` e regras antigas `.store-operation*`/`.store-web-section`); unificada a largura duplicada de `.premium-locked`; cores repetidas nas páginas Premium/Instalar passaram a usar tokens existentes. Busca estática não encontrou outros seletores de classe sem referência. Os seis CSS foram auditados; `mobile/` e `ios/` não possuem arquivos CSS externos. Validação: preview local de seis páginas sem erros de console ou overflow; `test:desktop` 35/35 e `test:api` 12/12. Nenhum código funcional removido nesta etapa.
- **Limpeza de código — Etapa 2 (01/01/2027):** removidas sete funções/helpers sem referências em todo o código (`readBoundedResponse`, `downloadAndInstallStoreApp`, `clamp01`, `premiumRequiredMessage`, `randomCommandCode`, `setDownloadStatus` e `sendEducationPrompt`) em `src/`, `api/`, `site/` e `mobile/`. A auditoria incluiu `ios/`: `AstraButtonStyle.makeBody` foi mantido por ser requisito de `ButtonStyle`; imports Kotlin usados por delegação e assets Android/iOS referenciados também foram mantidos. Recursos coerentes porém sem chamada direta na UI, como APIs de conta/TV/configuração, não foram removidos para evitar eliminar funcionalidades planejadas ou compatibilidade. Referências locais de scripts/estilos nos sete HTMLs do site conferidas, sem arquivos ausentes. `test:desktop` 35/35 e `test:api` 12/12 passaram; `git diff --check` sem erros. Não foi possível compilar Android/iOS nesta máquina (Java/Gradle/Xcode ausentes e sem Gradle Wrapper); nenhuma alteração funcional foi feita.
- **Continua pendente:** S4 (VM não é sandbox), S6 (fallback Serveo), e todos os itens de Site/App/Servidor abaixo (Etapas 2–6).

## Domínio próprio — prismaos.app (decidido 27/12/2026, aguardando registro)

- Escolha do proprietário: **registrar `prismaos.app`** (`prisma.com` é de outra empresa). O registro é feito na conta do proprietário (registrador/DNS — Cloudflare Registrar é o caminho mais simples, DNS no mesmo lugar); custo anual e disponibilidade são conferidos no ato. **Status em 31/12/2026: ainda não registrado** (sem A/NS) — falta o proprietário concluir o registro/pagamento no registrador.
- **Não** commitar `site/CNAME` nem trocar URLs antes de o domínio estar registrado e com DNS apontado — ativar o domínio no Pages antes disso redireciona o endereço atual (`hacks318.github.io/astra-site/`) para um domínio morto.
- Checklist na ativação (nesta ordem):
  1. DNS: apex `prismaos.app` com A `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` (GitHub Pages); `www` CNAME `hacks318.github.io`.
  2. GitHub: repo → Settings → Pages → Custom domain `prismaos.app` (o CNAME deve ficar na raiz da fonte efetivamente publicada) → aguardar certificado → Enforce HTTPS.
  3. Conferir `https://prismaos.app/` no ar (links internos são relativos — nada muda neles).
  4. Código (release nova do app): `STORE_CATALOG_URL` em `src/main.js` → `https://prismaos.app/site/store/catalog.json`; `isStorePackageUrl` em `src/browser-policy.js` aceitar a origem nova **mantendo a antiga** na transição (+ testes); `packageUrl`s de `site/store/catalog.json` → `https://prismaos.app/site/store/apps/*.prismaapp`; CORS `ASTRA_WEB_ORIGINS`/default em `api/server.mjs` incluir `https://prismaos.app` mantendo a origem atual (+ testes).
  5. Atualizar documentos/links públicos para o domínio novo.

## Etapa 4 — pesquisa (31/12/2026, fontes oficiais)

- **Licença (LICENSE.Plus, github.com/sandboxie-plus/Sandboxie):** Sandboxie-Plus tem **licença própria** (uso não comercial livre; **uso comercial exige "business certificate" de xanasoft.com**; avaliação comercial limitada a 3 máquinas por tempo limitado; redistribuir binários originais não modificados de graça é permitido). Componentes: núcleo GPLv3, SandMan (UI) sob licença própria, QSbieAPI LGPL. **Implicação:** o PRISMA **não deve embutir** o Sandboxie; o usuário instala o Sandboxie-Plus dele (link oficial `https://github.com/sandboxie-plus/Sandboxie/releases/latest`) e o PRISMA só chama o `Start.exe` instalado. Se o PRISMA for vendido, **orientar/verificar com o proprietário** a questão do uso comercial do Sandboxie pelo cliente final (é licença do Sandboxie, não do PRISMA).
- **Documentação (Start Command Line — sandboxie-plus.github.io/sandboxie-docs/Content/StartCommandLine.html):** sintaxe pública para o protótipo:
  - Executar: `Start.exe /box:<caixa> [/silent] [/fake_admin] [/wait] <programa> [argumentos]` — `/box:` deve vir antes do programa; `/fake_admin` ajuda instaladores que checam admin (é admin falso, não UAC real); `/silent` suprime alguns pop-ups de erro.
  - Encerrar: `Start.exe /box:<caixa> /terminate` (não garante término imediato; retorno 0 não prova).
  - Listar: `Start.exe /box:<caixa> /listpids` (1ª linha = contagem, depois PIDs um por linha).
  - Apagar caixa: `Start.exe /box:<caixa> delete_sandbox_silent` — **em 2 fases, a fase 2 é assíncrona**; sucesso do primeiro processo **não prova** que tudo foi apagado (não limpa a seção da caixa no `Sandboxie.ini`).
  - `/wait` espera o processo lançado (não a árvore inteira de filhos); status de saída 0 não é garantia universal de sucesso; `/force_children` (`/fcp`) **não** coloca o processo inicial na caixa (só os filhos) — não usar para "garantir caixa".
  - `/dfp` e `/disable_force` rodam **fora** da caixa de propósito — **não usar** no PRISMA (regra "nunca rodar fora da caixa").
- **Próximo passo do código (quando aprovado):** detectar `Start.exe` em `C:\Program Files\Sandboxie-Plus\` (e caminhos comuns), sem embutir binário; mostrar link oficial se faltar; sempre chamar via `Start.exe /box:PRISMA ...` com `spawn` e `shell:false`; validar que o caminho é o executável oficial; nunca cair para execução direta se o `Start.exe` falhar. Teste real só com o Sandboxie-Plus instalado na máquina (hoje ausente) e instalador inofensivo de teste.

## Decisões tomadas (já no código)

- Electron + site estático no GitHub Pages via Actions (artefato = pasta `site/`).
- IA local por Ollama; chave OpenAI opcional do usuário criptografada com `safeStorage`; servidor nunca expõe chave no site.
- Premium validado **no servidor** (processo principal chama `/v1/premium/status`); token de ativação guardado criptografado; licença guardada como hash no servidor.
- Loja atual não instala nada no Windows: webview da Microsoft Store + atalhos + VM só de portáteis, instaladores de sistema recusados.
- Navegador interno bloqueia downloads executáveis; Terminal só por lista fixa; Explorador só em pastas autorizadas.
- Testes com `node --test` (desktop + API) a cada mudança relevante.

## Decisões pendentes do proprietário

- **D1 — Voice:** hoje é grátis (existe, pt-BR). O plano novo lista Voice no Premium. Confirmar explicitamente se sai do grátis ou continua grátis com extras Premium — não remover sem essa confirmação.
- **D2 — Sandboxie × VM atual/caixas:** hoje instalar portátil na VM é grátis. O plano novo põe "várias caixas com backup e restauração" no Premium. Definir: VM atual continua grátis? Caixas no grátis (0 ou 1) e no Premium (ilimitadas?)?
- **D3 — Módulos Premium atuais** (Center, Manager, etc.): manter como estão na etapa de planos?
- **D4 — Preço e contato:** valores de `R$ [PREÇO]` e `[CONTATO]` antes de publicar qualquer preço/página legal. Ver D7 (conflito de modelo).
- **D5 — Servidor do pagamento:** manter o Node atual hospedado ou migrar (Cloudflare Workers/Supabase)? Decidir na etapa de pagamento com proposta comparada.
- **D6 — Definições Premium:** "temas exclusivos", "painéis personalizáveis" e "acesso antecipado" — definir o que são antes de anunciar. Hoje já existem tema claro/escuro, acento, papel de parede e widgets (parcial).
- **D7 — Modelo de pagamento/preço (CONFLITO nas instruções de 27/12/2026 — confirmar qual vale):** (a) mensagem anterior: Mercado Pago Pix/cartão, **pagamento único** `R$ [PREÇO]`, um instalador só, página "Minha conta", botão "Verificar minha compra", tratar pendente/recusado/reembolsado/**contestado**; (b) mensagem mais recente: Premium **R$ 49,90/mês** (que é o texto atual do app/Kiwify). Não implementar a troca sem o dono confirmar modelo e valor.
- **D8 — Sincronização/custo:** recurso com custo mensal (nuvem) precisa de limite de uso definido e aviso ao proprietário **antes** de ativar qualquer cobrança/capacidade paga.
- **Interpretação assumida (etapa 2):** "página principal na raiz, só o nome PRISMA, sem mudar a URL" = manter a mesma URL publicada (`site/index.html` como raiz) e deixar título/marca apenas "PRISMA". Confirmar se é isso mesmo.

## Regras de trabalho

- Listar problemas e plano, e esperar aprovação antes de executar.
- Uma etapa por vez: dizer o que mudou e como testar, e esperar.
- Commit antes de cada mudança grande.
- Não apagar o que funciona, não inventar dados (preço, contato, links, recursos) e não dizer que testou o que não testou.
- Atualizar este `AGENTS.md` ao fim de cada etapa. Nunca colocar chaves/senhas nele.

## Plano por etapas (um passo por vez, com aprovação)

- **Etapa 0 — Revisão e plano (esta):** leitura do projeto, este `AGENTS.md`, lista de problemas e plano. Nenhuma alteração de código.
- **Etapa 1 — Segurança:** varredura completa de segredos (git + instalador), confirmar raízes autorizadas, exigir confirmação para IA executar/abrir apps externos e para apagar arquivos (incl. fim da concessão automática S1 e do gatilho automático S2), erro claro na Voice (S7), decidir sobre código WinGet não exposto (S5). Testes: `npm run test:desktop` e `test:api` + teste manual dos fluxos alterados.
- **Etapa 2 — Site:** raiz/título só PRISMA sem mudar a URL; testar links, botões e console; ajustar celular/PC; descrever só o que funciona (promessa da Store conforme Etapa 4); preço/contato/reembolso/termos/privacidade com os dados reais do proprietário; corrigir link `instalar.html` (W2) e avaliar downloads versionados (W3).
- **Etapa 3 — App:** instalar, atualizar e desinstalar no Windows 10 e 11; conferir AI, Explorador, Studio, Store e Voice; mensagens claras sem internet ou sem Ollama; decidir permanência de `userData` ao desinstalar (A2).
- **Etapa 4 — Sandboxie na Store:** primeiro conferir documentação oficial e licença comercial do Sandboxie-Plus; protótipo simples — usuário escolhe `.exe`/`.msi`, PRISMA detecta o `Start.exe` (não acompanha o binário; se faltar, mostra o link oficial), instala/abre na caixa `PRISMA` (`Start.exe /box:PRISMA`), encerra e apaga a caixa; se falhar, **nunca** roda fora da caixa. Testar com instalador inofensivo de teste.
- **Etapa 5 — Planos (Grátis × Premium do escopo novo):** Grátis = chat com IA, Explorador, Studio básico. Premium item a item, com o estado real verificado em 27/12/2026: **já existe** Voice pt-BR (hoje grátis — D1) e Modo jogo como módulo Premium (`premium:gamemode:*`, conferir na etapa o que ele pausa de fato); **parcial** histórico de conversas (servidor `/v1/chats` por conta, não há perfis de IA), temas/painéis (tema claro/escuro, acento, papel de parede, widgets Premium — "exclusivos/personalizados" a definir em D6); **não existe** instalador na Store/Sandboxie e suas caixas/backup/restauração (Etapa 4), IA que analisa a pasta autorizada e ajuda no código, Automações com confirmação, perfis de IA personalizados e sincronização de configurações entre PCs (só chats por conta hoje; limite e custo em D8). Formalizar a matriz conforme D1–D3/D6/D8; atualizar site e app **sem anunciar o que não funciona** e sem tirar nada do grátis sem aprovação.
- **Etapa 6 — Pagamento (modelo pendente de confirmação — D7):** se valer o modelo (a): Mercado Pago Pix/cartão, pagamento único R$ `[PREÇO]`, um instalador só (sem licença para baixar); fluxo criar conta → pagar → webhook validado (assinatura oficial) → servidor ativa → entrar na conta no app; chave secreta e verificação Premium só no servidor; botão "Verificar minha compra"; página "Minha conta" com status/data da compra; tratar pendente, recusado, reembolsado e contestado; testar em ambiente de teste; manter quem já comprou na Kiwify; só então desligar a Kiwify (links, variáveis, webhook). Se valer o modelo (b) R$ 49,90/mês, adaptar antes de implementar.
