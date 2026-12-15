# Acesso autorizado ao Chrome para automacao da Kiwify (PRISMA OS Premium)
# O Chrome atual ignora --remote-debugging-port na pasta padrao do perfil.
# Este script: pede confirmacao, fecha o Chrome, copia o essencial do seu
# perfil para %LOCALAPPDATA%\PRISMA\ChromeProfile (seus logins continuam
# valendo nessa copia) e reabre com depuracao somente em 127.0.0.1:9222.
# Nada sai da sua maquina. Sem SIM (ou -ConfirmedByOwner), nada acontece.

param(
    [switch]$PreflightOnly,
    [switch]$ConfirmedByOwner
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

function Stop-Chrome {
    $running = Get-Process chrome -ErrorAction SilentlyContinue
    if (-not $running) { return }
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

$chrome = Find-Chrome
if (-not $chrome) { throw "Google Chrome nao encontrado nesta maquina." }
Write-Host "Chrome encontrado: $chrome"

$sourceProfile = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data"
$targetProfile = Join-Path $env:LOCALAPPDATA "PRISMA\ChromeProfile"
if ($PreflightOnly) {
    Write-Host "Perfil padrao: $sourceProfile (existe: $(Test-Path $sourceProfile))"
    Write-Host "Copia do PRISMA: $targetProfile"
    Write-Host "Preflight OK: nada foi alterado."
    return
}

if (-not $ConfirmedByOwner) {
    Write-Host ""
    Write-Host "PERMISSAO NECESSARIA" -ForegroundColor Yellow
    Write-Host "Este comando vai FECHAR o Google Chrome, copiar seu perfil para"
    Write-Host "$targetProfile e reabrir com depuracao local (127.0.0.1:9222),"
    Write-Host "abrindo a Kiwify ja logada na sua conta. A copia fica somente"
    Write-Host "nesta maquina, na pasta do PRISMA."
    Write-Host ""
    $answer = Read-Host "Digite SIM para permitir o acesso do agente ao seu Chrome"
    if ($answer -ne "SIM") {
        Write-Host "Permissao nao concedida. Nada foi alterado."
        return
    }
} else {
    Write-Host "Permissao confirmada pelo proprietario (-ConfirmedByOwner)."
}

Stop-Chrome

Write-Host "Copiando o perfil essencial do Chrome (logins preservados)..."
New-Item -ItemType Directory -Force -Path $targetProfile | Out-Null
$excludeDirs = @("Cache", "Code Cache", "GPUCache", "ShaderCache", "GrShaderCache", "DawnCache", "GraphiteDawnCache", "Media Cache", "optimization_guide_model_store", "CertificateRevocation", "SSLErrorAssistant", "ZxcvbnData", "Crowd Deny", "SafetyTips", "FileTypePolicies", "MEIPreload", "OnDeviceHeadSuggestModel", "OriginTrials", "Subresource Filter", "ThirdPartyModuleList64", "segmentation_platform")
# Copia a pasta raiz (Local State) e o perfil padrao, sem os caches gigantes.
& robocopy $sourceProfile $targetProfile "Local State" /NFL /NDL /NJH /NJS | Out-Null
robocopy $sourceProfile $targetProfile "Preferences" "Secure Preferences" "Bookmarks" "History" /NFL /NDL /NJH /NJS | Out-Null
$defaultSource = Join-Path $sourceProfile "Default"
$defaultTarget = Join-Path $targetProfile "Default"
New-Item -ItemType Directory -Force -Path $defaultTarget | Out-Null
foreach ($item in @("Preferences", "Secure Preferences", "Bookmarks", "History", "Favicons")) {
    $from = Join-Path $defaultSource $item
    if (Test-Path $from) { Copy-Item $from $defaultTarget -Force }
}
& robocopy $defaultSource $defaultTarget /E /XF *.log /NFL /NDL /NJH /NJS | Out-Null
# A copia nao pode herdar diretorios de cache vazios da origem que pesam;
# robocopy ja excluiu por /XD apenas na raiz - limpa residuos conhecidos:
foreach ($dirName in $excludeDirs) {
    $target = Join-Path $defaultTarget $dirName
    if ((Test-Path $target) -and ((Get-ChildItem $target -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum -gt 50MB)) {
        Remove-Item $target -Recurse -Force -ErrorAction SilentlyContinue
    }
}
Write-Host "Perfil copiado para: $targetProfile"

$arguments = @(
    "--user-data-dir=$targetProfile",
    "--remote-debugging-port=9222",
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "https://dashboard.kiwify.com.br"
)
Start-Process -FilePath $chrome -ArgumentList $arguments
Write-Host "Chrome reabrindo com depuracao local em 9222..."

for ($attempt = 1; $attempt -le 30; $attempt++) {
    Start-Sleep -Seconds 1
    try {
        $targets = Invoke-RestMethod -Uri "http://127.0.0.1:9222/json/list" -TimeoutSec 2
        if ($targets) {
            Write-Host ""
            Write-Host "OK: Chrome acessivel em 127.0.0.1:9222 ($($targets.Count) pagina(s))." -ForegroundColor Green
            foreach ($target in $targets) { Write-Host "- $($target.type) $($target.title) $($target.url)" }
            Write-Host "Avise o agente com 'liberado' e nao feche o Chrome."
            return
        }
    } catch {}
}
throw "O Chrome abriu, mas a porta 9222 nao respondeu. Tente rodar o script novamente."
