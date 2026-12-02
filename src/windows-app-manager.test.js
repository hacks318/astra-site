const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  WindowsAppManager,
  parseProgress,
  parseWingetDetails,
  parseWingetInstalledPackage,
  parseWingetRows,
  parseWingetSource,
  validatePackageId
} = require("./windows-app-manager");

test("parses package IDs and versions from WinGet search output", () => {
  const output = [
    "Nome                               ID                        Versão          Correspondência",
    "--------------------------------------------------------------------------------------------",
    "7-Zip                              7zip.7zip                 26.06           Moniker: 7zip",
    "NanaZip Preview                    M2Team.NanaZip.Preview    7.0.1800.0      Tag: 7zip"
  ].join("\n");
  assert.deepEqual(parseWingetRows(output), [
    { name: "7-Zip", packageId: "7zip.7zip", version: "26.06", match: "Moniker: 7zip" },
    { name: "NanaZip Preview", packageId: "M2Team.NanaZip.Preview", version: "7.0.1800.0", match: "Tag: 7zip" }
  ]);
});

test("parses installed packages when WinGet aligns columns with a single space", () => {
  const output = [
    "Nome                      ID        Versão     Origem",
    "------------------------------------------------------",
    "7-Zip 26.06 (x64 edition) 7zip.7zip 26.06.00.0 winget"
  ].join("\n");
  assert.deepEqual(parseWingetInstalledPackage(output, "7zip.7zip"), {
    name: "7-Zip 26.06 (x64 edition)",
    packageId: "7zip.7zip",
    version: "26.06.00.0"
  });
  assert.equal(parseWingetInstalledPackage(output, "not-7zip.7zip"), null);
});

test("parses verified publisher and installer metadata from WinGet details", () => {
  const details = parseWingetDetails([
    "Encontrado 7-Zip [7zip.7zip]",
    "Versão: 26.06",
    "Fornecedor: Igor Pavlov",
    "Página inicial: https://7-zip.org/download.html",
    "Instaladora:",
    "  Tipo de instalador: wix",
    "  URL do instalador: https://example.com/7zip.msi",
    "  Instalador SHA256: 6dc822569e777d9a3ecd5ffcbc22b55600af87e6c5d9810a64e8566cf5a4af9f"
  ].join("\n"), "7zip.7zip");

  assert.equal(details.name, "7-Zip");
  assert.equal(details.publisher, "Igor Pavlov");
  assert.equal(details.version, "26.06");
  assert.equal(details.installerType, "wix");
  assert.equal(details.installerUrl, "https://example.com/7zip.msi");
  assert.equal(details.installerSha256, "6dc822569e777d9a3ecd5ffcbc22b55600af87e6c5d9810a64e8566cf5a4af9f");
});

test("parses the configured WinGet source identity", () => {
  const source = parseWingetSource([
    "Campo                       Valor",
    "----------------------------------------------",
    "Nome                        winget",
    "Digitar                     Microsoft.PreIndexed.Package",
    "Argumento                   https://cdn.winget.microsoft.com/cache",
    "Nível de Confiança          Trusted|StoreOrigin"
  ].join("\n"));
  assert.deepEqual(source, {
    name: "winget",
    type: "Microsoft.PreIndexed.Package",
    argument: "https://cdn.winget.microsoft.com/cache",
    trustLevel: "Trusted|StoreOrigin"
  });
});

test("rejects package IDs that could become arbitrary command arguments", () => {
  assert.equal(validatePackageId("7zip.7zip"), "7zip.7zip");
  assert.throws(() => validatePackageId("7zip.7zip & powershell"));
  assert.throws(() => validatePackageId(""));
});

test("extracts a bounded install progress percentage", () => {
  assert.equal(parseProgress("Baixando 41%"), 41);
  assert.equal(parseProgress("100.0% concluído"), 100);
  assert.equal(parseProgress("Preparando instalador..."), null);
});

test("persists the app library and marks interrupted operations for verification", (context) => {
  if (process.platform !== "win32") {
    context.skip("The Windows app manager is available only on Windows.");
    return;
  }
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-app-manager-"));
  context.after(() => fs.rmSync(userDataPath, { recursive: true, force: true }));
  const app = {
    packageId: "7zip.7zip",
    source: "winget",
    name: "7-Zip",
    publisher: "Igor Pavlov",
    version: "26.06",
    installerUrl: "https://example.com/7zip.msi",
    installerSha256: "6dc822569e777d9a3ecd5ffcbc22b55600af87e6c5d9810a64e8566cf5a4af9f"
  };
  const manager = new WindowsAppManager({ userDataPath });
  manager.upsertApp(app, "installed");
  manager.setAppState(app.packageId, "installed", "", app.version);
  manager.database.prepare(`
    INSERT INTO app_operations (id, package_id, action, state, progress, message, started_at)
    VALUES ('interrupted-op', ?, 'install', 'running', 30, 'Baixando', ?)
  `).run(app.packageId, new Date().toISOString());
  manager.close();

  const reopened = new WindowsAppManager({ userDataPath });
  assert.equal(reopened.listManagedApps()[0].packageId, app.packageId);
  assert.equal(reopened.listManagedApps()[0].installedVersion, app.version);
  assert.equal(reopened.listOperations()[0].state, "failed");
  assert.match(reopened.listOperations()[0].message, /resultado/);
  reopened.close();
});
