# PRISMA

PRISMA é um ecossistema tecnológico para Windows composto pelo site público, pelo PRISMA OS, pela PRISMA AI e pela integração com o Ollama ou APIs compatíveis existentes no projeto.

## Executar localmente

```powershell
npm install
npm start
```

O aplicativo desktop usa Electron e abre o ambiente PRISMA OS em uma janela exclusiva para Windows. O navegador integrado usa o Chromium incluído no Electron e abre páginas dentro da janela do PRISMA; não precisa instalar nem abrir o Google Chrome separado.

Sites HTTPS podem ser instalados pelo botão “Instalar no PRISMA” do navegador e ficam disponíveis no Menu Iniciar e na área de trabalho do PRISMA. Isso cria um atalho web dentro do app, não instala um programa Windows. Downloads feitos pelo Navegador são armazenados nos dados privados do app e podem ser pesquisados pela página Downloads, acessível pela seta na barra do Navegador. Instaladores e executáveis Windows baixados pelo navegador continuam bloqueados. O PRISMA não é uma máquina virtual e não executa programas Windows isolados.

A PRISMA STORE fica somente dentro do PRISMA: ela embute a Microsoft Store oficial para a web (`apps.microsoft.com` — tela inicial, apps, jogos, busca e páginas de produto) em uma visão dentro da janela da loja. O PRISMA não instala, atualiza nem desinstala programas no Windows pela loja: não há IPC de instalação exposta ao renderer e navegações para protocolos do sistema (como `ms-windows-store:`) são bloqueadas no processo principal; downloads de executáveis pelo navegador integrado continuam bloqueados. A pesquisa no catálogo (fontes oficiais `msstore` e `winget`, verificadas antes de cada consulta) é somente leitura e serve para ver publicador/versão/detalhes e para abrir a página do produto na loja embutida. O botão “Adicionar ao PRISMA” salva apenas um atalho HTTPS dentro do PRISMA (Menu Iniciar/área de trabalho do PRISMA, dados na sessão privada do app), que abre no navegador interno — não é um programa Windows instalado. Apps que só existem como programa nativo do Windows não são executados dentro do PRISMA: não há máquina virtual nem compatibilidade universal, e o suporte Android não está implementado (requer runtime Android separado).

O catálogo pode listar pacotes cuja página não tem versão web executável; nesse caso o atalho abre a página do produto dentro do PRISMA, sem instalar o programa nativo. A disponibilidade de cada app pode depender de região, conta e licença da própria loja.

O Navegador também pode salvar sites HTTPS como atalhos web no Menu Iniciar do PRISMA — o mesmo mecanismo usado pelo botão “Adicionar ao PRISMA” da loja. Eles são apenas atalhos dentro do PRISMA; não são programas Windows nem contam como instalações nativas.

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
