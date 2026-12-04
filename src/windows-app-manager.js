const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const PACKAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/;
const OUTPUT_LIMIT = 1024 * 1024;
const PACKAGE_SOURCE = "winget";
const PACKAGE_SOURCES = Object.freeze({
  msstore: {
    name: "msstore",
    argument: "https://storeedgefd.dsx.mp.microsoft.com/v9.0",
    type: "Microsoft.Rest",
    label: "Microsoft Store"
  },
  winget: {
    name: "winget",
    argument: "https://cdn.winget.microsoft.com/cache",
    type: "Microsoft.PreIndexed.Package",
    label: "WinGet"
  }
});

function validatePackageSource(value = PACKAGE_SOURCE) {
  const source = String(value || "").trim().toLocaleLowerCase("en-US");
  if (!Object.hasOwn(PACKAGE_SOURCES, source)) {
    throw new Error("A fonte do pacote não é permitida.");
  }
  return source;
}

function createManagedAppsTable(database) {
  database.exec(`
    CREATE TABLE managed_apps (
      package_id TEXT NOT NULL,
      source TEXT NOT NULL,
      name TEXT NOT NULL,
      publisher TEXT NOT NULL,
      latest_version TEXT NOT NULL DEFAULT '',
      installed_version TEXT NOT NULL DEFAULT '',
      installer_url TEXT NOT NULL DEFAULT '',
      installer_sha256 TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK(state IN ('available', 'installing', 'installed', 'updating', 'uninstalling', 'uninstalled', 'failed')),
      last_error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (source, package_id)
    );
  `);
}

function validatePackageId(value) {
  const packageId = String(value || "").trim();
  if (!PACKAGE_ID_PATTERN.test(packageId)) {
    throw new Error("O identificador do pacote WinGet é inválido.");
  }
  return packageId;
}

function cleanCommandOutput(value) {
  return String(value || "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r/g, "\n");
}

function parseWingetRows(output) {
  const rows = [];
  let readingRows = false;
  for (const rawLine of cleanCommandOutput(output).split("\n")) {
    const line = rawLine.trimEnd();
    if (!readingRows) {
      if (/^\s*-{5,}\s*$/.test(line)) readingRows = true;
      continue;
    }
    if (!line.trim()) continue;
    const match = line.match(/^\s*(.*?)\s{2,}([A-Za-z0-9][A-Za-z0-9._+-]{0,199})\s{2,}(\S+)(?:\s{2,}(.*))?\s*$/);
    if (!match || !match[1].trim()) continue;
    rows.push({
      name: match[1].trim(),
      packageId: match[2],
      version: match[3],
      match: (match[4] || "").trim()
    });
  }
  return rows;
}

function parseWingetInstalledPackage(output, expectedPackageId) {
  const escapedPackageId = expectedPackageId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rowPattern = new RegExp(
    `^\\s*(.*?)\\s+(${escapedPackageId})\\s+(\\S+)(?:\\s+.*)?$`,
    "i"
  );
  for (const line of cleanCommandOutput(output).split("\n")) {
    const match = line.match(rowPattern);
    if (match && match[1].trim()) {
      return {
        name: match[1].trim(),
        packageId: match[2],
        version: match[3]
      };
    }
  }
  return null;
}

function readWingetField(output, labels) {
  const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const match = cleanCommandOutput(output).match(
    new RegExp(`^\\s*(?:${escapedLabels.join("|")})\\s*:\\s*(.*?)\\s*$`, "im")
  );
  return match?.[1]?.trim() || "";
}

function readWingetColumn(output, labels) {
  const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const match = cleanCommandOutput(output).match(
    new RegExp(`^\\s*(?:${escapedLabels.join("|")})\\s{2,}(.+?)\\s*$`, "im")
  );
  return match?.[1]?.trim() || "";
}

function parseWingetSource(output, expectedName = "") {
  const parsed = {
    name: readWingetColumn(output, ["Nome", "Name"]),
    type: readWingetColumn(output, ["Digitar", "Type"]),
    argument: readWingetColumn(output, ["Argumento", "Argument"]),
    trustLevel: readWingetColumn(output, ["Nível de Confiança", "Trust Level"])
  };
  if (
    !expectedName ||
    (parsed.name.toLocaleLowerCase("en-US") === expectedName && parsed.argument && parsed.type)
  ) {
    return parsed;
  }

  const escapedName = expectedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rowPattern = new RegExp(
    `^\\s*${escapedName}\\s{2,}(\\S+)\\s{2,}(\\S+)(?:\\s{2,}(.*))?\\s*$`,
    "i"
  );
  for (const line of cleanCommandOutput(output).split("\n")) {
    const match = line.match(rowPattern);
    if (match) {
      return {
        name: expectedName,
        argument: match[1],
        type: match[2],
        trustLevel: match[3] || ""
      };
    }
  }
  return parsed;
}

function parseWingetDetails(output, expectedPackageId) {
  const cleanOutput = cleanCommandOutput(output);
  const heading = cleanOutput.match(/^\s*(?:Encontrado|Found)\s+(.+?)\s+\[([^\]]+)\]/im);
  const packageId = heading?.[2]?.trim() || expectedPackageId;
  if (packageId.toLocaleLowerCase("en-US") !== expectedPackageId.toLocaleLowerCase("en-US")) {
    throw new Error("O pacote retornado pelo WinGet não corresponde ao ID solicitado.");
  }
  const installerUrl = readWingetField(cleanOutput, ["URL do instalador", "Installer URL"]);
  const installerSha256 = readWingetField(cleanOutput, ["Instalador SHA256", "Installer SHA256"]);
  let homepage = readWingetField(cleanOutput, ["Página inicial", "Homepage"]);
  if (!homepage) homepage = readWingetField(cleanOutput, ["URL do Fornecedor", "Publisher URL"]);

  if (installerUrl) {
    let url;
    try {
      url = new URL(installerUrl);
    } catch {
      throw new Error("O WinGet retornou uma URL de instalador inválida.");
    }
    if (url.protocol !== "https:" || url.username || url.password) {
      throw new Error("A fonte do instalador não é uma URL HTTPS segura.");
    }
  }
  if (installerSha256 && !/^[a-f0-9]{64}$/i.test(installerSha256)) {
    throw new Error("O WinGet retornou um SHA-256 inválido.");
  }

  return {
    packageId,
    name: heading?.[1]?.trim() || packageId,
    publisher: readWingetField(cleanOutput, ["Fornecedor", "Publisher", "Autor", "Author"]),
    version: readWingetField(cleanOutput, ["Versão", "Version"]),
    installerType: readWingetField(cleanOutput, ["Tipo de instalador", "Installer Type"]),
    installerUrl,
    installerSha256: installerSha256.toLowerCase(),
    homepage,
    raw: cleanOutput.slice(0, 20_000)
  };
}

function parseProgress(output) {
  const matches = [...cleanCommandOutput(output).matchAll(/(?:^|\s)(\d{1,3})(?:[.,]\d+)?\s*%/g)];
  if (!matches.length) return null;
  return Math.max(0, Math.min(100, Number(matches[matches.length - 1][1])));
}

class WindowsAppManager {
  constructor({ userDataPath, onEvent, spawnProcess = spawn }) {
    if (process.platform !== "win32") {
      throw new Error("A instalação de aplicativos Windows só está disponível no Windows.");
    }
    this.spawnProcess = spawnProcess;
    this.onEvent = onEvent || (() => {});
    this.activeOperations = new Map();
    this.closed = false;
    const databaseDirectory = path.join(userDataPath, "Prisma");
    fs.mkdirSync(databaseDirectory, { recursive: true });
    this.database = new DatabaseSync(path.join(databaseDirectory, "apps.sqlite"));
    this.database.exec("PRAGMA journal_mode = WAL;");
    const managedAppColumns = this.database.prepare("PRAGMA table_info(managed_apps)").all();
    if (!managedAppColumns.length) {
      createManagedAppsTable(this.database);
    } else {
      const primaryKeyColumns = managedAppColumns
        .filter((column) => column.pk > 0)
        .sort((left, right) => left.pk - right.pk)
        .map((column) => column.name);
      if (primaryKeyColumns.join(",") !== "source,package_id") {
        this.database.exec("BEGIN IMMEDIATE");
        try {
          this.database.exec("ALTER TABLE managed_apps RENAME TO managed_apps_legacy;");
          createManagedAppsTable(this.database);
          this.database.exec(`
            INSERT INTO managed_apps (
              package_id, source, name, publisher, latest_version,
              installed_version, installer_url, installer_sha256, state,
              last_error, updated_at
            )
            SELECT
              package_id, source, name, publisher, latest_version,
              installed_version, installer_url, installer_sha256, state,
              last_error, updated_at
            FROM managed_apps_legacy;
            DROP TABLE managed_apps_legacy;
          `);
          this.database.exec("COMMIT");
        } catch (error) {
          this.database.exec("ROLLBACK");
          throw error;
        }
      }
    }
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS app_operations (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'winget',
        action TEXT NOT NULL CHECK(action IN ('install', 'update', 'uninstall')),
        state TEXT NOT NULL CHECK(state IN ('running', 'completed', 'failed', 'cancelled')),
        progress INTEGER,
        message TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
    `);
    const operationColumns = this.database.prepare("PRAGMA table_info(app_operations)").all();
    if (!operationColumns.some((column) => column.name === "source")) {
      this.database.exec("ALTER TABLE app_operations ADD COLUMN source TEXT NOT NULL DEFAULT 'winget';");
    }
    this.database.exec(`
      CREATE INDEX IF NOT EXISTS app_operations_started
        ON app_operations(started_at DESC);
    `);
    const interruptedMessage = "O PRISMA foi fechado antes de confirmar o resultado; verifique o estado no Windows.";
    this.database.prepare(`
      UPDATE app_operations
      SET state = 'failed', progress = NULL, message = ?, finished_at = ?
      WHERE state = 'running'
    `).run(interruptedMessage, new Date().toISOString());
    this.database.prepare(`
      UPDATE managed_apps
      SET state = 'failed', last_error = ?, updated_at = ?
      WHERE state IN ('installing', 'updating', 'uninstalling')
    `).run(interruptedMessage, new Date().toISOString());
  }

  close() {
    this.closed = true;
    const interruptedMessage = "O PRISMA foi fechado antes de confirmar o resultado; verifique o estado no Windows.";
    for (const operation of this.activeOperations.values()) {
      operation.child.kill();
      this.database.prepare(`
        UPDATE app_operations
        SET state = 'failed', progress = NULL, message = ?, finished_at = ?
        WHERE id = ?
      `).run(interruptedMessage, new Date().toISOString(), operation.id);
      this.setAppState(operation.packageId, operation.source, "failed", interruptedMessage);
    }
    this.activeOperations.clear();
    this.database.close();
  }

  async search(query, sourceValue = PACKAGE_SOURCE) {
    const normalizedQuery = String(query || "").trim();
    if (!normalizedQuery || normalizedQuery.length > 100 || /^[\-\u0000-\u001f]/.test(normalizedQuery)) {
      throw new Error("Digite uma pesquisa de até 100 caracteres.");
    }
    const source = validatePackageSource(sourceValue);
    await this.verifyPackageSource(source);
    const output = await this.runWinget([
      "search",
      "--query",
      normalizedQuery,
      "--source",
      source,
      "--count",
      "50",
      "--disable-interactivity"
    ]);
    return parseWingetRows(output).map((entry) => ({ ...entry, source }));
  }

  async details(value, sourceValue = PACKAGE_SOURCE) {
    const packageId = validatePackageId(typeof value === "object" ? value?.packageId : value);
    const source = validatePackageSource(
      typeof value === "object" ? value?.source : sourceValue
    );
    await this.verifyPackageSource(source);
    const output = await this.runWinget([
      "show",
      "--id",
      packageId,
      "--exact",
      "--source",
      source,
      "--disable-interactivity"
    ]);
    const details = parseWingetDetails(output, packageId);
    if (!details.publisher) {
      throw new Error("O catálogo não informa o publicador deste pacote.");
    }
    return { ...details, source };
  }

  listManagedApps() {
    return this.database.prepare(`
      SELECT package_id AS packageId, source, name, publisher,
        latest_version AS latestVersion, installed_version AS installedVersion,
        installer_url AS installerUrl, installer_sha256 AS installerSha256,
        state, last_error AS lastError, updated_at AS updatedAt
      FROM managed_apps
      WHERE state != 'uninstalled'
      ORDER BY name COLLATE NOCASE
    `).all();
  }

  listOperations() {
    return this.database.prepare(`
      SELECT id, package_id AS packageId, action, state, progress, message,
        source, started_at AS startedAt, finished_at AS finishedAt
      FROM app_operations
      ORDER BY started_at DESC
      LIMIT 50
    `).all();
  }

  async startInstall(details) {
    const packageId = validatePackageId(details?.packageId);
    const source = validatePackageSource(details?.source);
    const trustedDetails = await this.details({ packageId, source });
    if (trustedDetails.publisher !== String(details.publisher || "")) {
      throw new Error("O publicador do pacote mudou desde a confirmação. Revise os detalhes e tente novamente.");
    }
    this.upsertApp(trustedDetails, "installing");
    return this.startOperation("install", trustedDetails);
  }

  async startUpdate(value) {
    const packageId = validatePackageId(typeof value === "object" ? value?.packageId : value);
    const source = validatePackageSource(typeof value === "object" ? value?.source : PACKAGE_SOURCE);
    const current = this.getManagedApp(packageId, source);
    if (!current || current.state !== "installed") {
      throw new Error("Este pacote não está registrado como instalado pelo PRISMA.");
    }
    const details = await this.details({ packageId, source });
    this.upsertApp(details, "updating");
    return this.startOperation("update", details);
  }

  startUninstall(value) {
    const packageId = validatePackageId(typeof value === "object" ? value?.packageId : value);
    const source = validatePackageSource(typeof value === "object" ? value?.source : PACKAGE_SOURCE);
    const current = this.getManagedApp(packageId, source);
    if (!current || current.state !== "installed") {
      throw new Error("Este pacote não está registrado como instalado pelo PRISMA.");
    }
    this.upsertApp(current, "uninstalling");
    return this.verifyPackageSource(source)
      .then(() => this.startOperation("uninstall", current))
      .catch((error) => {
        this.setAppState(packageId, source, "failed", error.message);
        throw error;
      });
  }

  async verifyPackageSource(sourceValue = PACKAGE_SOURCE) {
    const sourceName = validatePackageSource(sourceValue);
    const expected = PACKAGE_SOURCES[sourceName];
    const output = await this.runWinget([
      "source",
      "list",
      "--name",
      sourceName,
      "--disable-interactivity"
    ]);
    const source = parseWingetSource(output, expected.name);
    if (
      source.name.toLocaleLowerCase("en-US") !== expected.name ||
      source.argument !== expected.argument ||
      source.type !== expected.type
    ) {
      throw new Error(`A fonte ${expected.label} não corresponde ao serviço oficial esperado; nenhuma operação foi executada.`);
    }
    return source;
  }

  cancelOperation(operationId) {
    const operation = this.activeOperations.get(String(operationId || ""));
    if (!operation) throw new Error("A operação não está ativa.");
    operation.cancelRequested = true;
    if (!operation.child.kill()) {
      throw new Error("O WinGet não conseguiu cancelar a operação.");
    }
    return true;
  }

  async runWinget(args) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess("winget.exe", args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" }
      });
      let output = "";
      let settled = false;
      const append = (chunk) => {
        output = `${output}${chunk.toString()}`.slice(-OUTPUT_LIMIT);
      };
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        reject(new Error(`Não foi possível iniciar o WinGet: ${error.message}`));
      });
      child.once("close", (code) => {
        if (settled) return;
        settled = true;
        const cleanedOutput = cleanCommandOutput(output).trim();
        if (code !== 0) {
          const message = cleanedOutput.split("\n").filter(Boolean).slice(-4).join(" ");
          reject(new Error(`O WinGet falhou (código ${code})${message ? `: ${message}` : "."}`));
          return;
        }
        resolve(cleanedOutput);
      });
    });
  }

  startOperation(action, appDetails) {
    const packageId = validatePackageId(appDetails.packageId);
    const source = validatePackageSource(appDetails.source);
    const duplicate = [...this.activeOperations.values()].find(
      (entry) => entry.packageId === packageId && entry.source === source
    );
    if (duplicate) throw new Error("Já existe uma operação ativa para este aplicativo.");

    const operationId = randomUUID();
    const args = this.createOperationArgs(action, packageId, source);
    const startedAt = new Date().toISOString();
    let child;
    try {
      child = this.spawnProcess("winget.exe", args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" }
      });
    } catch (error) {
      this.setAppState(packageId, source, "failed", error.message);
      throw new Error(`Não foi possível iniciar o WinGet: ${error.message}`);
    }

    const operation = {
      id: operationId,
      packageId,
      source,
      action,
      child,
      output: "",
      cancelRequested: false
    };
    this.activeOperations.set(operationId, operation);
    this.database.prepare(`
      INSERT INTO app_operations (id, package_id, source, action, state, progress, message, started_at)
      VALUES (?, ?, ?, ?, 'running', 0, 'Iniciando WinGet...', ?)
    `).run(operationId, packageId, source, action, startedAt);
    this.emitOperation(operation, "running", 0, "Iniciando WinGet...");

    const appendOutput = (chunk) => {
      operation.output = `${operation.output}${chunk.toString()}`.slice(-OUTPUT_LIMIT);
      const progress = parseProgress(operation.output);
      const message = cleanCommandOutput(operation.output).trim().split("\n").filter(Boolean).slice(-1)[0] || "Processando...";
      this.emitOperation(operation, "running", progress, message.slice(0, 500));
    };
    child.stdout.on("data", appendOutput);
    child.stderr.on("data", appendOutput);
    child.once("error", (error) => {
      void this.finishOperation(operation, null, error);
    });
    child.once("close", (code) => {
      void this.finishOperation(operation, code, null);
    });
    return { id: operationId, packageId, source, action, state: "running" };
  }

  createOperationArgs(action, packageId, sourceValue = PACKAGE_SOURCE) {
    const source = validatePackageSource(sourceValue);
    const baseArgs = [
      "--id",
      packageId,
      "--exact",
      "--source",
      source,
      "--disable-interactivity"
    ];
    if (action === "install") {
      return [
        "install",
        ...baseArgs,
        "--accept-source-agreements",
        "--accept-package-agreements"
      ];
    }
    if (action === "update") return ["upgrade", ...baseArgs];
    if (action === "uninstall") return ["uninstall", ...baseArgs];
    throw new Error("Ação do WinGet não permitida.");
  }

  async finishOperation(operation, exitCode, processError) {
    if (this.closed || !this.activeOperations.has(operation.id)) return;
    this.activeOperations.delete(operation.id);
    let state = "failed";
    let message = processError?.message || "";
    let progress = parseProgress(operation.output);
    try {
      if (operation.cancelRequested) {
        state = "cancelled";
        message = "Operação cancelada pelo usuário.";
        this.setAppState(operation.packageId, operation.source, "failed", message);
      } else if (processError) {
        this.setAppState(operation.packageId, operation.source, "failed", message);
      } else if (exitCode !== 0) {
        message = `O WinGet encerrou com código ${exitCode}.`;
        this.setAppState(operation.packageId, operation.source, "failed", message);
      } else {
        const installedApp = await this.verifyPackageInstalled(operation.packageId, operation.source);
        if (this.closed) return;
        const targetState = operation.action === "uninstall" ? "uninstalled" : "installed";
        if (operation.action === "uninstall" ? installedApp : !installedApp) {
          message = operation.action === "uninstall"
            ? "O WinGet terminou, mas o pacote ainda aparece instalado."
            : "O WinGet terminou, mas não foi possível confirmar a instalação no Windows.";
          this.setAppState(operation.packageId, operation.source, "failed", message);
        } else {
          state = "completed";
          progress = 100;
          message = operation.action === "uninstall"
            ? "Desinstalação confirmada pelo WinGet."
            : "Instalação confirmada pelo WinGet.";
          this.setAppState(operation.packageId, operation.source, targetState, "", installedApp?.version || "");
        }
      }
    } catch (error) {
      if (this.closed) return;
      message = `Não foi possível confirmar o estado final: ${error.message}`;
      this.setAppState(operation.packageId, operation.source, "failed", message);
    }

    const finishedAt = new Date().toISOString();
    this.database.prepare(`
      UPDATE app_operations
      SET state = ?, progress = ?, message = ?, finished_at = ?
      WHERE id = ?
    `).run(state, progress, message, finishedAt, operation.id);
    this.emitOperation(operation, state, progress, message);
    this.onEvent({
      type: "library-changed",
      operationId: operation.id,
      packageId: operation.packageId,
      source: operation.source
    });
  }

  async verifyPackageInstalled(packageId, sourceValue = PACKAGE_SOURCE) {
    const source = validatePackageSource(sourceValue);
    const output = await this.runWinget([
      "list",
      "--id",
      packageId,
      "--exact",
      "--source",
      source,
      "--disable-interactivity"
    ]);
    return parseWingetInstalledPackage(output, packageId);
  }

  upsertApp(details, state) {
    const updatedAt = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO managed_apps (
        package_id, source, name, publisher, latest_version, installer_url,
        installer_sha256, state, last_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?)
      ON CONFLICT(source, package_id) DO UPDATE SET
        source = excluded.source,
        name = excluded.name,
        publisher = excluded.publisher,
        latest_version = excluded.latest_version,
        installer_url = excluded.installer_url,
        installer_sha256 = excluded.installer_sha256,
        state = excluded.state,
        last_error = '',
        updated_at = excluded.updated_at
    `).run(
      details.packageId,
      details.source || PACKAGE_SOURCE,
      details.name,
      details.publisher,
      details.version || "",
      details.installerUrl || "",
      details.installerSha256 || "",
      state,
      updatedAt
    );
  }

  setAppState(packageId, sourceValue, state, errorMessage, installedVersion) {
    const source = validatePackageSource(sourceValue);
    this.database.prepare(`
      UPDATE managed_apps
      SET state = ?, last_error = ?, installed_version = ?,
        updated_at = ?
      WHERE package_id = ? AND source = ?
    `).run(
      state,
      String(errorMessage || "").slice(0, 1000),
      state === "installed"
        ? String(installedVersion || "")
        : state === "uninstalled"
          ? ""
          : this.getManagedApp(packageId, source)?.installedVersion || "",
      new Date().toISOString(),
      packageId,
      source
    );
  }

  getManagedApp(packageId, sourceValue = PACKAGE_SOURCE) {
    const source = validatePackageSource(sourceValue);
    return this.database.prepare(`
      SELECT package_id AS packageId, source, name, publisher,
        latest_version AS latestVersion, installed_version AS installedVersion,
        installer_url AS installerUrl, installer_sha256 AS installerSha256,
        state, last_error AS lastError, updated_at AS updatedAt
      FROM managed_apps
      WHERE package_id = ? AND source = ?
    `).get(packageId, source);
  }

  emitOperation(operation, state, progress, message) {
    this.database.prepare(`
      UPDATE app_operations
      SET state = ?, progress = ?, message = ?
      WHERE id = ?
    `).run(state, progress, String(message || "").slice(0, 500), operation.id);
    this.onEvent({
      type: "operation",
      operation: {
        id: operation.id,
        packageId: operation.packageId,
        source: operation.source,
        action: operation.action,
        state,
        progress,
        message: String(message || "").slice(0, 500)
      }
    });
  }
}

module.exports = {
  PACKAGE_SOURCES,
  PACKAGE_SOURCE,
  WindowsAppManager,
  parseProgress,
  parseWingetDetails,
  parseWingetInstalledPackage,
  parseWingetRows,
  parseWingetSource,
  validatePackageId,
  validatePackageSource
};
