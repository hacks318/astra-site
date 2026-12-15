# PRISMA

PRISMA é um ecossistema tecnológico para Windows composto pelo site público, pelo PRISMA OS, pela PRISMA AI e pela integração com o Ollama ou APIs compatíveis existentes no projeto.

## Executar localmente

```powershell
npm install
npm start
```

O aplicativo desktop usa Electron e abre o ambiente PRISMA OS em uma janela exclusiva para Windows. O navegador integrado usa o Chromium incluído no Electron e abre páginas dentro da janela do PRISMA; não precisa instalar nem abrir o Google Chrome separado.

Sites HTTPS podem ser instalados pelo botão “Instalar no PRISMA” do navegador e ficam disponíveis no Menu Iniciar e na área de trabalho do PRISMA. Isso cria um atalho web dentro do app, não instala um programa Windows. Downloads feitos pelo Navegador são armazenados nos dados privados do app e podem ser pesquisados pela página Downloads, acessível pela seta na barra do Navegador. Instaladores e executáveis Windows baixados pelo navegador continuam bloqueados. O PRISMA não é uma máquina virtual e não executa programas Windows isolados.

A PRISMA STORE fica somente dentro do PRISMA e tem dois ambientes: a Microsoft Store oficial para a web embutida (`apps.microsoft.com` — tela inicial, apps, jogos, busca e páginas de produto) e o **ambiente virtual do próprio PRISMA**, no mesmo princípio de um emulador como o BlueStacks: um disco virtual dentro dos dados do app (`Prisma/VM/`, com `apps/` e `data/<app>/` isolados por app) e um gerenciador de pacotes desse ambiente. “Instalar no ambiente virtual” nunca chama o instalador do Windows: pacotes portáteis (ZIP ou EXE portátil) são baixados somente para dentro da VM, conferidos pelo SHA-256 do catálogo quando disponível, extraídos/validados contra path traversal e executados a partir da pasta da VM com `APPDATA`/`LOCALAPPDATA`/`TEMP`/`USERPROFILE` redirecionados para a pasta de dados do app na VM, de modo que arquivos e configurações ficam confinados ao ambiente virtual. Instaladores de sistema (MSI, MSIX, APPX e setups) são recusados pelo gerenciador da VM. Apps da Microsoft Store são registrados na VM (metadados e pastas próprias) e abrem a página deles dentro do PRISMA; nenhum IPC de instalação no Windows é exposto ao renderer e navegações para protocolos do sistema (como `ms-windows-store:`) são bloqueadas no processo principal. A pesquisa no catálogo (fontes oficiais `msstore` e `winget`, verificadas antes de cada consulta) é somente leitura. Ressalva de arquitetura: não é um hipervisor como o do BlueStacks — os executáveis portáteis rodam como processos do Windows, mas a instalação e os dados ficam somente na pasta virtual do PRISMA; apps que ignoram as pastas do usuário ou exigem drivers/serviços do sistema não são suportados, e remover um app do ambiente virtual apaga apenas a pasta dele na VM. O projeto é um sistema operacional próprio (PRISMA OS): não há Android nem suporte a apps Android.

O catálogo pode listar pacotes cuja página não tem versão web executável; nesse caso o atalho abre a página do produto dentro do PRISMA, sem instalar o programa nativo. A disponibilidade de cada app pode depender de região, conta e licença da própria loja.

O Navegador também pode salvar sites HTTPS como atalhos web no Menu Iniciar do PRISMA — o mesmo mecanismo usado pelo botão “Adicionar ao PRISMA” da loja. Eles são apenas atalhos dentro do PRISMA; não são programas Windows nem contam como instalações nativas.

## Prisma OS Premium (vendas e licenças)

O site tem o botão **COMPRAR PREMIUM**, que abre o checkout oficial da Kiwify quando a variável `KIWIFY_CHECKOUT_URL` está configurada no GitHub Pages (Settings → Secrets and variables → Actions → Variables). Sem essa variável, o botão apenas avisa que o checkout ainda está sendo configurado — nenhum link de pagamento é inventado.

Ao concluir uma compra, a Kiwify chama o webhook do servidor (`POST /v1/webhooks/kiwify?signature=...`, HMAC-SHA1 do corpo cru com o token do webhook, conforme a documentação oficial). Somente `order_approved`/`paid` cria uma licença individual (`PRISMA-XXXX-XXXX-XXXX-XXXX`, guardada no servidor somente como hash SHA-256 com pepper opcional); eventos duplicados são ignorados, reembolso/chargeback revoga a licença e os tokens dela na hora, e tentativas falsas de assinatura recebem 401. Se `PRISMA_PREMIUM_DELIVERY_URL` estiver configurada, a licença nova é entregue a esse serviço do proprietário (e-mail transacional); o servidor não envia e-mail por conta própria.

Ativação e entrega:

- `POST /v1/premium/validate` — confere uma licença sem consumir ativação (rate-limitado).
- `POST /v1/premium/activate` — valida no servidor e emite um token de ativação (hash no banco, 30 dias, limite de dispositivos padrão 1).
- `GET /v1/premium/status` e `POST /v1/premium/deactivate` — estado/revogação da ativação atual.
- `GET /v1/premium/download` — só com token de ativação válido; serve o arquivo de `PRISMA_PREMIUM_DOWNLOAD_PATH` como anexo. Sem ativação: 401. Sem arquivo configurado: 503.
- `POST /v1/admin/licenses` — emissão manual de suporte, somente com o header `X-Admin-Token` (`PRISMA_ADMIN_TOKEN`).

Páginas e telas: `site/premium.html` (ativar licença e baixar, com o token revalidado no servidor via `/premium/status`), botão COMPRAR PREMIUM no site e seção Premium em Configurações no aplicativo (token guardado criptografado via `safeStorage`). A versão gratuita e as funcionalidades existentes não mudam.

**Pendências do responsável (não automatizáveis por aqui):**

1. No seu Chrome (sua conta pessoal), entrar na Kiwify e criar o produto **Prisma OS Premium** com preço e condições escolhidos por você.
2. Copiar a URL verdadeira do checkout para a variável `KIWIFY_CHECKOUT_URL` do GitHub Pages.
3. Em Apps → Webhooks da Kiwify, cadastrar `https://SEU_DOMINIO/v1/webhooks/kiwify` nos eventos de compra aprovada, reembolso e chargeback (e renovações, se assinatura), com um token longo e aleatório; colocar o mesmo token em `KIWIFY_WEBHOOK_TOKEN` no servidor.
4. Colocar o instalador Premium no caminho de `PRISMA_PREMIUM_DOWNLOAD_PATH` do servidor e configurar `PRISMA_API_BASE_URL` no GitHub Pages.

## Gerar o instalador

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

## API local

```powershell
powershell -ExecutionPolicy Bypass -File .\api\start-local.ps1
```

A API mantém o Ollama existente e serve o site estático. No Windows, a integração com microfone depende da autorização do usuário e o reconhecimento depende do suporte do Chromium.

## Integração com aplicativos do Windows

O PRISMA PC CONNECT carrega os aplicativos registrados no Menu Iniciar. Ao selecionar ou pedir por voz para abrir um app, o PRISMA salva a permissão apenas para esse app; permissões podem ser bloqueadas em Configurações. Isso não concede acesso geral a arquivos ou comandos.

Para pesquisar no catálogo da PRISMA STORE, o Windows deve ter o App Installer/WinGet disponível (a pesquisa é somente leitura). A loja embutida e os atalhos adicionados funcionam dentro do PRISMA e não alteram os programas instalados no Windows.
