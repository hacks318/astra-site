const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const {
  PACKAGE_SOURCES,
  WindowsAppManager,
  parseProgress,
  parseWingetDetails,
  parseWingetInstalledPackage,
  parseWingetRows,
  parseWingetSource,
  validatePackageId,
  validatePackageSource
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

test("validates the official Microsoft Store source and rejects unknown sources", () => {
  assert.deepEqual(PACKAGE_SOURCES.msstore, {
    name: "msstore",
    argument: "https://storeedgefd.dsx.mp.microsoft.com/v9.0",
    type: "Microsoft.Rest",
    label: "Microsoft Store"
  });
  assert.equal(validatePackageSource("MSSTORE"), "msstore");
  assert.throws(() => validatePackageSource("https://example.com"));
});

test("parses the Microsoft Store source from WinGet's tabular source-list output", () => {
  const source = parseWingetSource([
    "Nome      Argumento                                              Tipo",
    "-----------------------------------------------------------------------",
    "msstore   https://storeedgefd.dsx.mp.microsoft.com/v9.0          Microsoft.Rest"
  ].join("\n"), "msstore");
  assert.deepEqual(source, {
    name: "msstore",
    argument: "https://storeedgefd.dsx.mp.microsoft.com/v9.0",
    type: "Microsoft.Rest",
    trustLevel: ""
  });
});

test("searches the Microsoft Store source through WinGet after verifying its official endpoint", async (context) => {
  if (process.platform !== "win32") {
    context.skip("The Windows app manager is available only on Windows.");
    return;
  }
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-store-search-"));
  context.after(() => fs.rmSync(userDataPath, { recursive: true, force: true }));
  const commands = [];
  const spawnProcess = (_command, args) => {
    commands.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const output = args[0] === "source"
      ? [
          "Nome                        msstore",
          "Digitar                     Microsoft.Rest",
          "Argumento                   https://storeedgefd.dsx.mp.microsoft.com/v9.0"
        ].join("\n")
      : [
          "Nome                  ID              Versão",
          "-----------------------------------------------",
          "Exemplo Store         9N1234567890    1.0"
        ].join("\n");
    process.nextTick(() => {
      child.stdout.emit("data", Buffer.from(output));
      child.emit("close", 0);
    });
    return child;
  };
  const manager = new WindowsAppManager({ userDataPath, spawnProcess });
  const results = await manager.search("Exemplo", "msstore");
  assert.deepEqual(results, [{
    name: "Exemplo Store",
    packageId: "9N1234567890",
    version: "1.0",
    match: "",
    source: "msstore"
  }]);
  assert.deepEqual(commands.map((args) => args[0]), ["source", "search"]);
  assert.equal(commands[1][commands[1].indexOf("--source") + 1], "msstore");
  manager.close();
});

test("builds exact install, update, and removal commands for the selected source", () => {
  const manager = Object.create(WindowsAppManager.prototype);
  assert.deepEqual(manager.createOperationArgs("install", "9N1234567890", "msstore"), [
    "install",
    "--id",
    "9N1234567890",
    "--exact",
    "--source",
    "msstore",
    "--disable-interactivity",
    "--accept-source-agreements",
    "--accept-package-agreements"
  ]);
  assert.equal(manager.createOperationArgs("update", "9N1234567890", "msstore")[5], "msstore");
  assert.equal(manager.createOperationArgs("uninstall", "9N1234567890", "msstore")[5], "msstore");
  assert.throws(() => manager.createOperationArgs("install", "9N1234567890", "untrusted"));
});

test("parses WinGet search output with CRLF and single-space column gaps", () => {
  const msstoreOutput = [
    "Nome                         ID           Versão",
    "-------------------------------------------------",
    "Spotify - Music and Podcasts 9NCBCSZSJRSB Unknown"
  ].join("\r\n");
  assert.deepEqual(parseWingetRows(msstoreOutput), [
    { name: "Spotify - Music and Podcasts", packageId: "9NCBCSZSJRSB", version: "Unknown", match: "" }
  ]);

  const allSourcesOutput = [
    "Nome     ID              Versão                    Correspondência      Origem",
    "----------------------------------------------------------------------------------",
    "Spotify  Spotify.Spotify 1.3.13.2972.g6a2b09afd11e ProductCode: spotify winget",
    "MiniBar  AceisX.MiniBar  1.1.0                     Tag: spotify         winget"
  ].join("\n");
  assert.deepEqual(parseWingetRows(allSourcesOutput), [
    { name: "Spotify", packageId: "Spotify.Spotify", version: "1.3.13.2972.g6a2b09afd11e", match: "ProductCode: spotify", source: "winget" },
    { name: "MiniBar", packageId: "AceisX.MiniBar", version: "1.1.0", match: "Tag: spotify", source: "winget" }
  ]);
});

test("parses Microsoft Store details including the publisher URL label", () => {
  const details = parseWingetDetails([
    "Encontrado Spotify - Music and Podcasts [9NCBCSZSJRSB]",
    "Versão: Unknown",
    "Fornecedor: Spotify AB",
    "URL do\tFornecedor: https://www.spotify.com",
    "Instaladora:",
    "  Tipo de instalador: msstore",
    "  Id do Produto da Microsoft Store: 9NCBCSZSJRSB"
  ].join("\n"), "9NCBCSZSJRSB");
  assert.equal(details.publisher, "Spotify AB");
  assert.equal(details.homepage, "https://www.spotify.com");
  assert.equal(details.installerType, "msstore");
  assert.equal(details.storeProductId, "9NCBCSZSJRSB");
  assert.equal(details.installerUrl, "");
});

test("searches both official sources when no source is selected", async () => {
  const manager = Object.create(WindowsAppManager.prototype);
  manager.verifyPackageSource = async () => {};
  manager.runWinget = async (args) => {
    const source = args[args.indexOf("--source") + 1];
    if (source === "msstore") {
      return [
        "Nome                         ID           Versão",
        "-------------------------------------------------",
        "Spotify - Music and Podcasts 9NCBCSZSJRSB Unknown"
      ].join("\n");
    }
    return [
      "Nome                               ID                        Versão          Correspondência",
      "--------------------------------------------------------------------------------------------",
      "Spotify                            Spotify.Spotify           1.3.13.2972     Moniker: spotify"
    ].join("\n");
  };
  const all = await manager.search("spotify");
  assert.deepEqual(all.map((entry) => [entry.packageId, entry.source]), [
    ["Spotify.Spotify", "winget"],
    ["9NCBCSZSJRSB", "msstore"]
  ]);
  const onlyStore = await manager.search("spotify", "msstore");
  assert.deepEqual(onlyStore.map((entry) => entry.source), ["msstore"]);
});

test("treats WinGet no-match exit codes as empty results instead of failures", async () => {
  const manager = Object.create(WindowsAppManager.prototype);
  const noMatch = new Error("O WinGet falhou (código 2316632084): Nenhum pacote encontrou os critérios.");
  noMatch.exitCode = 2316632084;
  manager.verifyPackageSource = async () => {};
  manager.runWinget = async () => { throw noMatch; };
  assert.deepEqual(await manager.search("termo-sem-resultado", "msstore"), []);
  assert.equal(await manager.verifyPackageInstalled("9NCBCSZSJRSB", "msstore"), null);

  const other = new Error("falha qualquer");
  other.exitCode = 1;
  manager.runWinget = async () => { throw other; };
  await assert.rejects(() => manager.search("spotify", "msstore"), /falha qualquer/);
  await assert.rejects(() => manager.verifyPackageInstalled("9NCBCSZSJRSB", "msstore"), /falha qualquer/);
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
  fs.mkdirSync(path.join(userDataPath, "Prisma"), { recursive: true });
  const database = new DatabaseSync(path.join(userDataPath, "Prisma", "apps.sqlite"));
  database.exec(`
    CREATE TABLE managed_apps (
      package_id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      name TEXT NOT NULL,
      publisher TEXT NOT NULL,
      latest_version TEXT NOT NULL DEFAULT '',
      installed_version TEXT NOT NULL DEFAULT '',
      installer_url TEXT NOT NULL DEFAULT '',
      installer_sha256 TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL,
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    INSERT INTO managed_apps (
      package_id, source, name, publisher, latest_version,
      installed_version, installer_url, installer_sha256, state, updated_at
    ) VALUES (
      '7zip.7zip', 'winget', '7-Zip', 'Igor Pavlov', '26.06',
      '26.06', '', '', 'installed', '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE app_operations (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL,
      action TEXT NOT NULL,
      state TEXT NOT NULL,
      progress INTEGER,
      message TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
  `);
  database.close();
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
  const storeApp = { ...app, source: "msstore", name: "Store app with same ID" };
  manager.upsertApp(storeApp, "installed");
  manager.setAppState(app.packageId, "winget", "installed", "", app.version);
  manager.setAppState(app.packageId, "msstore", "installed", "", app.version);
  manager.database.prepare(`
    INSERT INTO app_operations (id, package_id, source, action, state, progress, message, started_at)
    VALUES ('interrupted-op', ?, 'msstore', 'install', 'running', 30, 'Baixando', ?)
  `).run(app.packageId, new Date().toISOString());
  manager.close();

  const reopened = new WindowsAppManager({ userDataPath });
  assert.equal(reopened.listManagedApps().length, 2);
  assert.equal(reopened.getManagedApp(app.packageId, "winget").installedVersion, app.version);
  assert.equal(reopened.getManagedApp(app.packageId, "msstore").name, storeApp.name);
  assert.equal(reopened.listOperations()[0].state, "failed");
  assert.equal(reopened.listOperations()[0].source, "msstore");
  assert.match(reopened.listOperations()[0].message, /resultado/);
  reopened.close();
});
