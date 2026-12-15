# Acesso autorizado ao Chrome para automacao da Kiwify (PRISMA OS Premium)
# O que faz: pede sua confirmacao, fecha o Chrome, reabre com depuracao
# somente em 127.0.0.1:9222 no seu perfil padrao (mesmo login) e abre a Kiwify.
# Nada e enviado para fora da maquina. Sem SIM, nada acontece.

param(
    [switch]$PreflightOnly
)

$ErrorActionPreference = "Stop"

function Find-Chrome {
    $candidates = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    return $null
}

$chrome = Find-Chrome
if (-not $chrome) { throw "Google Chrome nao encontrado nesta maquina." }
Write-Host "Chrome encontrado: $chrome"
$portBusy = Get-NetTCPConnection -LocalPort 9222 -State Listen -ErrorAction SilentlyContinue
if ($portBusy) { Write-Host "A porta 9222 ja esta em uso (provavelmente o Chrome ja esta depuravel)." }
if ($PreflightOnly) { Write-Host "Preflight OK: nada foi alterado."; return }

Write-Host ""
Write-Host "PERMISSAO NECESSARIA" -ForegroundColor Yellow
Write-Host "Este comando vai FECHAR o Google Chrome e reabrir com depuracao local"
Write-Host "(127.0.0.1:9222) no seu perfil padrao, abrindo a Kiwify. Voce continuara"
Write-Host "logado na sua conta. A sessao fica acessivel somente a este computador"
Write-Host "enquanto o Chrome estiver aberto com esse parametro."
Write-Host ""
$answer = Read-Host "Digite SIM para permitir o acesso do agente ao seu Chrome"
if ($answer -ne "SIM") {
    Write-Host "Permissao nao concedida. Nada foi alterado."
    return
}

$running = Get-Process chrome -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "Fechando o Chrome..."
    $running | ForEach-Object { $_.CloseMainWindow() | Out-Null }
    Start-Sleep -Seconds 3
    $still = Get-Process chrome -ErrorAction SilentlyContinue
    if ($still) {
        Write-Host "O Chrome nao fechou sozinho; encerrando o processo..."
        $still | Stop-Process -Force
        Start-Sleep -Seconds 1
    }
}

$arguments = @(
    "--remote-debugging-port=9222",
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "https://dashboard.kiwify.com.br"
)
Start-Process -FilePath $chrome -ArgumentList $arguments
Write-Host "Chrome reabrindo com depuracao local em 9222..."

for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Seconds 1
    try {
        $targets = Invoke-RestMethod -Uri "http://127.0.0.1:9222/json/list" -TimeoutSec 2
        if ($targets) {
            Write-Host ""
            Write-Host "OK: Chrome acessivel em 127.0.0.1:9222 ($($targets.Count) pagina(s))." -ForegroundColor Green
            Write-Host "Avise o agente com 'liberado' e nao feche o Chrome."
            return
        }
    } catch {}
}
throw "O Chrome abriu, mas a porta 9222 nao respondeu. Tente rodar o script novamente."
