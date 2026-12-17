# Sobe o servidor Premium local + receptor de entrega + tunel publico (Serveo).
# Uso: powershell -ExecutionPolicy Bypass -File .\premium-server.ps1
# So leitura/status:  powershell -ExecutionPolicy Bypass -File .\premium-server.ps1 -CheckOnly
# Tokens e dominio ficam em %LOCALAPPDATA%\PRISMA\ (nunca no repositorio).
# Receptor de entrega usa a porta 8091 (a 8090 costuma ser ocupada por outros apps).

param([switch]$CheckOnly)

$ErrorActionPreference = "Stop"
$prismaData = Join-Path $env:LOCALAPPDATA "PRISMA"
$domainFile = Join-Path $prismaData "api-domain.txt"
$tokenFile = Join-Path $prismaData "kiwify-webhook-token.txt"
$adminFile = Join-Path $prismaData "prisma-admin-token.txt"
$commandFile = Join-Path $prismaData "admin-download-command.txt"
$databaseFile = Join-Path $prismaData "api-data\prisma.sqlite"

function Test-TcpPort($port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

if ($CheckOnly) {
    Write-Host "API 8080 ouvindo: $(Test-TcpPort 8080)"
    Write-Host "Receptor 8091 ouvindo: $(Test-TcpPort 8091)"
    if (Test-Path $domainFile) {
        $domain = (Get-Content $domainFile -Raw).Trim()
        Write-Host "Dominio salvo: $domain"
        try {
            $code = curl.exe -s --noproxy "*" -o NUL -w "%{http_code}" --max-time 15 "$domain/premium.html"
            Write-Host "Premium pelo dominio: HTTP $code"
        } catch { Write-Host "Dominio nao respondeu (tunel provavelmente parado)." }
    } else {
        Write-Host "Dominio: nenhum arquivo em $domainFile (rode o script sem -CheckOnly)."
    }
    return
}

function New-Token {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    return (($bytes | ForEach-Object { $_.ToString("x2") }) -join "")
}

New-Item -ItemType Directory -Force -Path $prismaData, (Join-Path $prismaData "api-data") | Out-Null
if (-not (Test-Path $tokenFile) -or (Get-Content $tokenFile -Raw).Trim().Length -lt 32) {
    Set-Content -Path $tokenFile -Value (New-Token) -NoNewline
    Write-Host "Token do webhook gerado em $tokenFile (copie o mesmo valor no campo Token do webhook na Kiwify e no .env como KIWIFY_WEBHOOK_TOKEN)."
}
if (-not (Test-Path $adminFile) -or (Get-Content $adminFile -Raw).Trim().Length -lt 32) {
    Set-Content -Path $adminFile -Value (New-Token) -NoNewline
    Write-Host "Token admin gerado em $adminFile."
}
if (-not (Test-Path $commandFile) -or (Get-Content $commandFile -Raw).Trim().Length -lt 8) {
    $adminCommand = "liberar download premium " + (New-Token).Substring(0, 6).ToUpper()
    Set-Content -Path $commandFile -Value $adminCommand -NoNewline
    Write-Host "Comando de download gerado em $commandFile (cole exatamente esse comando no site admin para liberar o download)."
}

foreach ($port in @(8080, 8091)) {
    $owner = (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess
    if ($owner) { Stop-Process -Id $owner -Force -ErrorAction SilentlyContinue; Write-Host "Porta $port liberada (processo $owner encerrado)." }
}
Get-Process ssh -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq "" } | ForEach-Object {
    # Encerra somente tuneis serveo conhecidos pela linha de comando quando possivel.
    try {
        $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine
        if ($cmd -match 'serveo\.net') { Stop-Process -Id $_.Id -Force; Write-Host "Tunel antigo encerrado (pid $($_.Id))." }
    } catch {}
}
Start-Sleep -Seconds 1

$receiver = Join-Path $env:TEMP "premium-receiver.mjs"
if (-not (Test-Path $receiver)) {
    Set-Content -Path $receiver -Encoding UTF8 -Value @'
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const outFile = path.join(os.tmpdir(), "premium-delivery.json");
http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/license") {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      try { fs.writeFileSync(outFile, Buffer.concat(chunks).toString("utf8")); } catch {}
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  res.writeHead(404); res.end();
}).listen(8091, "127.0.0.1");
'@
}

$env:PORT = "8080"
$env:HOST = "127.0.0.1"
$env:ASTRA_SITE_DIR = Join-Path $PSScriptRoot "site"
$env:ASTRA_DATABASE_PATH = $databaseFile
$env:KIWIFY_WEBHOOK_TOKEN = (Get-Content $tokenFile -Raw).Trim()
$env:PRISMA_ADMIN_TOKEN = (Get-Content $adminFile -Raw).Trim()
$env:PRISMA_ADMIN_DOWNLOAD_COMMAND = (Get-Content $commandFile -Raw).Trim()
$premiumFile = Join-Path $prismaData "premium\PRISMA-Premium-Setup.exe"
if (-not (Test-Path $premiumFile)) {
    $premiumFile = (Get-ChildItem (Join-Path $PSScriptRoot "site\downloads") -Filter "PRISMA-Setup-*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
$env:PRISMA_PREMIUM_DOWNLOAD_PATH = $premiumFile
$env:PRISMA_PREMIUM_DELIVERY_URL = "http://127.0.0.1:8091/license"
$env:PRISMA_PUBLIC_BASE_URL = "https://prisma-os-api.serveousercontent.com"

Start-Process -FilePath "node" -ArgumentList $receiver -WindowStyle Hidden -RedirectStandardOutput (Join-Path $env:TEMP "receiver.log") -RedirectStandardError (Join-Path $env:TEMP "receiver.err") | Out-Null
Start-Process -FilePath "node" -ArgumentList "api/server.mjs" -WindowStyle Hidden -RedirectStandardOutput (Join-Path $env:TEMP "api-premium.log") -RedirectStandardError (Join-Path $env:TEMP "api-premium.err") | Out-Null
Start-Sleep -Seconds 3
if (-not (Test-TcpPort 8080)) { throw "A API nao subiu na porta 8080. Veja %TEMP%\api-premium.err" }

# Dominio fixo via chave SSH registrada no Serveo (subdominio reservado).
$sshKeyDir = Join-Path $prismaData "ssh"
$sshKey = Join-Path $sshKeyDir "id_ed25519"
if (-not (Test-Path $sshKey)) {
    New-Item -ItemType Directory -Force -Path $sshKeyDir | Out-Null
    ssh-keygen -t ed25519 -N '""' -f $sshKey | Out-Null
    Write-Host "Chave SSH gerada em $sshKey - registre em https://console.serveo.net/ssh/keys para o dominio fixo funcionar."
}
Start-Process -FilePath "ssh" -ArgumentList "-i", $sshKey, "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=NUL", "-o", "ExitOnForwardFailure=yes", "-R", "prisma-os-api:80:127.0.0.1:8080", "serveo.net" -RedirectStandardOutput (Join-Path $env:TEMP "serveo.log") -RedirectStandardError (Join-Path $env:TEMP "serveo.err") | Out-Null

$domain = ""
for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Seconds 3
    $content = Get-Content (Join-Path $env:TEMP "serveo.log"), (Join-Path $env:TEMP "serveo.err") -ErrorAction SilentlyContinue | Out-String
    $match = [regex]::Match($content, 'https://[a-z0-9-]+\.serveousercontent\.com')
    if ($match.Success) { $domain = $match.Value; break }
}
if (-not $domain) { throw "O tunel nao retornou um dominio. Veja %TEMP%\serveo.err" }

Set-Content -Path $domainFile -Value $domain -NoNewline
Write-Host ""
Write-Host "TUDO NO AR. Dominio publico atual:" -ForegroundColor Green
Write-Host $domain
Write-Host "Webhook na Kiwify deve ser: $domain/v1/webhooks/kiwify"
Write-Host "Se o dominio mudou em relacao ao cadastrado, atualize em: Kiwify > Apps > Webhooks > Prisma Premium - Licencas (menu ... > Editar)."
Write-Host "Pagina Premium: $domain/premium.html"
