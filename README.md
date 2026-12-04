# PRISMA

PRISMA é um ecossistema tecnológico para Windows composto pelo site público, pelo PRISMA OS, pela PRISMA AI e pela integração com o Ollama ou APIs compatíveis existentes no projeto.

## Executar localmente

```powershell
npm install
npm start
```

O aplicativo desktop usa Electron e abre o ambiente PRISMA OS em uma janela exclusiva para Windows. O navegador integrado usa o Chromium incluído no Electron e abre páginas dentro da janela do PRISMA; não precisa instalar nem abrir o Google Chrome separado.

Sites HTTPS podem ser instalados pelo botão “Instalar no PRISMA” do navegador e ficam disponíveis no Menu Iniciar e na área de trabalho do PRISMA. Isso cria um atalho web dentro do app, não instala um programa Windows. Downloads feitos pelo Navegador são armazenados nos dados privados do app e podem ser pesquisados pela página Downloads, acessível pela seta na barra do Navegador. Instaladores e executáveis Windows baixados pelo navegador continuam bloqueados. O PRISMA não é uma máquina virtual e não executa programas Windows isolados.

A PRISMA STORE pesquisa a fonte oficial do catálogo Microsoft Store (`msstore`) por meio do WinGet e também oferece o catálogo comunitário WinGet. Ela mostra os detalhes disponíveis do publicador e do instalador e solicita confirmação antes de instalar, atualizar ou desinstalar. Os programas são instalados pelo Windows no computador host, não em um ambiente isolado do PRISMA. O App Installer/WinGet precisa estar disponível no Windows; a disponibilidade de cada app pode depender de região, conta, licença e compatibilidade. O WinGet valida o hash do instalador quando fornecido pelo manifesto; a PRISMA STORE não faz uma verificação Authenticode independente. O Windows ainda pode apresentar seus próprios avisos ou solicitações de administrador. A biblioteca local usa SQLite e só oferece “Abrir” quando encontra um destino correspondente e existente no Menu Iniciar do Windows.

O andamento disponível é o que o WinGet reporta; velocidade, tamanho estimado, pausar e retomar não estão disponíveis pela integração CLI e não são simulados. Um fechamento do PRISMA durante uma operação deixa o resultado como não confirmado para verificação manual no Windows. Jogos e programas dependem de requisitos e compatibilidade próprios; não há compatibilidade universal. O suporte Android não está implementado: requer um runtime/ambiente Android separado, que não faz parte deste aplicativo.

O Navegador ainda pode salvar sites HTTPS como atalhos web no Menu Iniciar do PRISMA. Eles são apenas atalhos e ficam separados da PRISMA STORE; não são programas Windows nem contam como instalações nativas.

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

Para pesquisar programas na Microsoft Store ou no catálogo WinGet pela PRISMA STORE, o Windows deve ter o App Installer/WinGet disponível. Instalações reais podem alterar o sistema e dependem da confirmação do usuário no PRISMA e de eventuais autorizações do Windows.
