const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { validatePackageSource } = require("./windows-app-manager");

const OUTPUT_LIMIT = 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;
const PACKAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/;
// Instaladores de sistema alteram o Windows inteiro; nunca entram na VM.
const SYSTEM_INSTALLER_TYPES = new Set(["msi", "msix", "appx", "appxbundle", "msixbundle", "inno", "nullsoft", "wix"]);

function validateVmPackageId(value) {
  const packageId = String(value || "").trim();
  if (!PACKAGE_ID_PATTERN.test(packageId)) {
    throw new Error("O identificador do pacote é inválido.");
  }
  return packageId;
}

function sanitizeAppFolderId(source, packageId) {
  const safeSource = validatePackageSource(source).replace(/[^a-z0-9-]/g, "-");
  const safeId = String(packageId || "")
    .replace(/[^A-Za-z0-9._+-]/g, "_")
    .replace(/^[._+]+/, "")
    .slice(0, 120) || "app";
  return `${safeSource}__${safeId}`;
}

function isPathInside(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`);
}

function validateTarEntries(entries) {
  for (const entry of entries) {
    const name = String(entry || "").trim();
    if (!name) continue;
    const segments = name.split(/[\\/]+/);
    if (
      path.isAbsolute(name) ||
      /^[A-Za-z]:/.test(name) ||
      name.startsWith("/") ||
      name.startsWith("\\") ||
      segments.includes("..")
    ) {
      throw new Error(`A entrada do pacote é insegura: ${name}`);
    }
  }
  return true;
}

function findPortableExecutable(executables, preferredTokens = []) {
  const candidates = (executables || []).filter((entry) => /\.exe$/i.test(String(entry)));
  if (!candidates.length) return "";
  const isJunk = (entry) => /unins|uninstall|setup|install|update|crashpad|eula/i.test(path.basename(entry));
  const usable = candidates.filter((entry) => !isJunk(entry));
  const pool = usable.length ? usable : candidates;
  const tokens = preferredTokens
    .map((token) => String(token || "").toLowerCase().replace(/[^a-z0-9]/g, ""))
    .filter((token) => token.length >= 3);
  const scored = pool.map((entry) => {
    const base = path.basename(entry).toLowerCase().replace(/[^a-z0-9]/g, "");
    let score = 0;
    for (const token of tokens) {
      if (base === token) score += 10;
      else if (base.includes(token)) score += 5;
    }
    return { entry, score };
  }).sort((a, b) => b.score - a.score || a.entry.length - b.entry.length);
  return scored[0]?.entry || "";
}

function vmEnvironmentFor(dataDirectory, baseEnv = process.env) {
  const home = path.join(dataDirectory, "home");
  return {
    ...baseEnv,
    APPDATA: path.join(dataDirectory, "appdata"),
    LOCALAPPDATA: path.join(dataDirectory, "localappdata"),
    TEMP: path.join(dataDirectory, "temp"),
    TMP: path.join(dataDirectory, "temp"),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    PRISMA_VM: "1"
  };
}

function validateInstallerUrl(value) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw new Error("A URL do pacote é inválida."); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Somente pacotes HTTPS podem ser instalados no ambiente virtual do PRISMA.");
  }
  return url;
}

function isPortablePackage(details) {
  const type = String(details?.installerType || "").trim().toLowerCase();
  if (SYSTEM_INSTALLER_TYPES.has(type)) return false;
  if (type === "portable" || type === "zip" || type.startsWith("portable")) return true;
  const urlPath = (() => { try { return new URL(String(details?.installerUrl || "")).pathname.toLowerCase(); } catch { return ""; } })();
  return urlPath.endsWith(".zip");
}

class PrismaVirtualMachine {
  constructor({ userDataPath, spawnProcess = spawn, fetchImpl = fetch }) {
    if (process.platform !== "win32") {
      throw new Error("O ambiente virtual do PRISMA só está disponível no Windows.");
    }
    this.spawnProcess = spawnProcess;
    this.fetchImpl = fetchImpl;
    this.closed = false;
    this.vmRoot = path.join(userDataPath, "Prisma", "VM");
    this.appsDirectory = path.join(this.vmRoot, "apps");
    this.dataDirectory = path.join(this.vmRoot, "data");
    this.stagingDirectory = path.join(this.vmRoot, ".staging");
    for (const directory of [this.vmRoot, this.appsDirectory, this.dataDirectory, this.stagingDirectory]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    this.database = new DatabaseSync(path.join(this.vmRoot, "vm.sqlite"));
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS vm_apps (
        package_id TEXT NOT NULL,
        source TEXT NOT NULL,
        name TEXT NOT NULL,
        publisher TEXT NOT NULL DEFAULT '',
        version TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK(kind IN ('portable', 'store')),
        executable_path TEXT NOT NULL DEFAULT '',
        homepage TEXT NOT NULL DEFAULT '',
        store_url TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'installed',
        installed_at TEXT NOT NULL,
        PRIMARY KEY (source, package_id)
      );
    `);
  }

  close() {
    this.closed = true;
    this.database.close();
  }

  folderFor(source, packageId) {
    return sanitizeAppFolderId(source, packageId);
  }

  appDirectory(source, packageId) {
    return path.join(this.appsDirectory, this.folderFor(source, packageId));
  }

  appDataDirectory(source, packageId) {
    return path.join(this.dataDirectory, this.folderFor(source, packageId));
  }

  ensureAppDirectories(source, packageId) {
    const appDirectory = this.appDirectory(source, packageId);
    const dataDirectory = this.appDataDirectory(source, packageId);
    for (const sub of ["appdata", "localappdata", "temp", "home"]) {
      fs.mkdirSync(path.join(dataDirectory, sub), { recursive: true });
    }
    fs.mkdirSync(appDirectory, { recursive: true });
    return { appDirectory, dataDirectory };
  }

  upsertApp(row) {
    this.database.prepare(`
      INSERT INTO vm_apps (
        package_id, source, name, publisher, version, kind,
        executable_path, homepage, store_url, state, installed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'installed', ?)
      ON CONFLICT(source, package_id) DO UPDATE SET
        name = excluded.name,
        publisher = excluded.publisher,
        version = excluded.version,
        kind = excluded.kind,
        executable_path = excluded.executable_path,
        homepage = excluded.homepage,
        store_url = excluded.store_url,
        state = 'installed',
        installed_at = excluded.installed_at
    `).run(
      row.packageId, row.source, row.name, row.publisher || "", row.version || "",
      row.kind, row.executablePath || "", row.homepage || "", row.storeUrl || "",
      new Date().toISOString()
    );
  }

  getApp(sourceValue, packageIdValue) {
    const source = validatePackageSource(sourceValue);
    const packageId = validateVmPackageId(packageIdValue);
    return this.database.prepare(`
      SELECT package_id AS packageId, source, name, publisher, version, kind,
        executable_path AS executablePath, homepage, store_url AS storeUrl,
        state, installed_at AS installedAt
      FROM vm_apps WHERE source = ? AND package_id = ?
    `).get(source, packageId) || null;
  }

  listApps() {
    return this.database.prepare(`
      SELECT package_id AS packageId, source, name, publisher, version, kind,
        executable_path AS executablePath, homepage, store_url AS storeUrl,
        state, installed_at AS installedAt
      FROM vm_apps ORDER BY name COLLATE NOCASE
    `).all();
  }

  storeUrlFor(details) {
    const packageId = validateVmPackageId(details?.packageId);
    const source = validatePackageSource(details?.source);
    if (source === "msstore") return `https://apps.microsoft.com/detail/${encodeURIComponent(packageId)}`;
    if (details?.homepage && String(details.homepage).startsWith("https://")) return String(details.homepage);
    return "https://apps.microsoft.com/home";
  }

  registerStoreApp(details) {
    const packageId = validateVmPackageId(details?.packageId);
    const source = validatePackageSource(details?.source);
    this.ensureAppDirectories(source, packageId);
    const row = {
      packageId,
      source,
      name: String(details?.name || packageId).slice(0, 200),
      publisher: String(details?.publisher || ""),
      version: String(details?.version || ""),
      kind: "store",
      executablePath: "",
      homepage: String(details?.homepage || ""),
      storeUrl: this.storeUrlFor(details)
    };
    this.upsertApp(row);
    return this.getApp(source, packageId);
  }

  runProcess(executable, args, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" }
      });
      let output = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch {}
        reject(new Error("O comando demorou demais e foi encerrado."));
      }, timeoutMs);
      const append = (chunk) => { output = `${output}${chunk.toString()}`.slice(-OUTPUT_LIMIT); };
      child.stdout?.on("data", append);
      child.stderr?.on("data", append);
      child.once?.("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Não foi possível executar ${path.basename(String(executable))}: ${error.message}`));
      });
      child.once?.("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const cleaned = output.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
        if (code !== 0) {
          reject(new Error(cleaned.split("\n").filter(Boolean).slice(-3).join(" ") || `O comando saiu com código ${code}.`));
          return;
        }
        resolve(cleaned);
      });
    });
  }

  async downloadPackage(details) {
    const url = validateInstallerUrl(details?.installerUrl);
    const expectedSha256 = String(details?.installerSha256 || "").toLowerCase();
    if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
      throw new Error("O WinGet retornou um SHA-256 inválido.");
    }
    let response;
    try {
      response = await this.fetchImpl(url.href, { signal: AbortSignal.timeout(300_000), redirect: "follow" });
    } catch (error) {
      throw new Error(`Não foi possível baixar o pacote para o ambiente virtual: ${error.message}`);
    }
    if (!response.ok) throw new Error(`O download do pacote respondeu ${response.status}.`);

    const extension = path.extname(url.pathname).toLowerCase() === ".zip" ? ".zip" : ".exe";
    const stagedPath = path.join(this.stagingDirectory, `${randomUUID()}${extension}`);
    const hash = createHash("sha256");
    let total = 0;
    let writer = null;
    try {
      const reader = response.body?.getReader();
      if (!reader) {
        const buffer = Buffer.from(await response.arrayBuffer());
        total = buffer.length;
        if (total > MAX_DOWNLOAD_BYTES) throw new Error("O pacote excede o tamanho permitido para o ambiente virtual.");
        hash.update(buffer);
        await fs.promises.writeFile(stagedPath, buffer, { flag: "wx" });
      } else {
        writer = fs.createWriteStream(stagedPath, { flags: "wx" });
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_DOWNLOAD_BYTES) {
            await reader.cancel();
            throw new Error("O pacote excede o tamanho permitido para o ambiente virtual.");
          }
          hash.update(value);
          await new Promise((resolve, reject) => writer.write(Buffer.from(value), (e) => e ? reject(e) : resolve()));
        }
        writer.end();
        await new Promise((resolve, reject) => { writer.once("finish", resolve); writer.once("error", reject); });
        writer = null;
      }
    } catch (error) {
      writer?.destroy();
      await fs.promises.rm(stagedPath, { force: true }).catch(() => {});
      throw error;
    }
    const actualSha256 = hash.digest("hex");
    if (expectedSha256 && actualSha256 !== expectedSha256) {
      await fs.promises.rm(stagedPath, { force: true }).catch(() => {});
      throw new Error("O SHA-256 do pacote baixado não corresponde ao manifesto; nada foi instalado.");
    }
    return { stagedPath, extension };
  }

  async collectExecutables(directory) {
    const found = [];
    const stack = [directory];
    while (stack.length) {
      const current = stack.pop();
      const entries = await fs.promises.readdir(current, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile() && /\.exe$/i.test(entry.name)) found.push(full);
      }
    }
    return found;
  }

  async installPortable(details) {
    const packageId = validateVmPackageId(details?.packageId);
    const source = validatePackageSource(details?.source);
    const installerType = String(details?.installerType || "").trim().toLowerCase();
    if (SYSTEM_INSTALLER_TYPES.has(installerType)) {
      throw new Error("Este pacote é um instalador de sistema (MSI/MSIX/instalador) e não pode entrar no ambiente virtual do PRISMA; o registro como app da loja é a alternativa.");
    }
    if (!isPortablePackage(details)) {
      throw new Error("Somente pacotes portáteis (ZIP ou executável portátil) podem ser instalados no ambiente virtual do PRISMA.");
    }
    const { stagedPath, extension } = await this.downloadPackage(details);
    const { appDirectory } = this.ensureAppDirectories(source, packageId);
    let extractDirectory = "";
    try {
      let executablePath = "";
      if (extension === ".zip") {
        // Extrai primeiro no staging: se o pacote vier sem executável, a
        // instalação anterior na VM é preservada em vez de ser apagada.
        extractDirectory = path.join(this.stagingDirectory, `extract-${randomUUID()}`);
        await fs.promises.mkdir(extractDirectory, { recursive: true });
        const listing = await this.runProcess("tar.exe", ["-tf", stagedPath]);
        validateTarEntries(listing.split("\n"));
        await this.runProcess("tar.exe", ["-xf", stagedPath, "-C", extractDirectory]);
        const executables = await this.collectExecutables(extractDirectory);
        const leaf = packageId.split(/[._+-]/).filter(Boolean).at(-1) || "";
        const stagedExecutable = findPortableExecutable(executables, [leaf, String(details?.name || "").split(/\s+/)[0]]);
        if (!stagedExecutable) throw new Error("O pacote ZIP não contém um executável para executar no ambiente virtual.");
        for (const entry of await fs.promises.readdir(appDirectory).catch(() => [])) {
          await fs.promises.rm(path.join(appDirectory, entry), { recursive: true, force: true });
        }
        await fs.promises.cp(extractDirectory, appDirectory, { recursive: true, force: true });
        executablePath = path.join(appDirectory, path.relative(extractDirectory, stagedExecutable));
      } else {
        for (const entry of await fs.promises.readdir(appDirectory).catch(() => [])) {
          await fs.promises.rm(path.join(appDirectory, entry), { recursive: true, force: true });
        }
        const fileName = `${sanitizeAppFolderId(source, packageId)}.exe`;
        executablePath = path.join(appDirectory, fileName);
        await fs.promises.copyFile(stagedPath, executablePath);
      }
      const row = {
        packageId,
        source,
        name: String(details?.name || packageId).slice(0, 200),
        publisher: String(details?.publisher || ""),
        version: String(details?.version || ""),
        kind: "portable",
        executablePath,
        homepage: String(details?.homepage || ""),
        storeUrl: this.storeUrlFor(details)
      };
      this.upsertApp(row);
      return this.getApp(source, packageId);
    } finally {
      await fs.promises.rm(stagedPath, { force: true }).catch(() => {});
      if (extractDirectory) await fs.promises.rm(extractDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }

  async launchApp(sourceValue, packageIdValue) {
    const source = validatePackageSource(sourceValue);
    const packageId = validateVmPackageId(packageIdValue);
    const row = this.getApp(source, packageId);
    if (!row) throw new Error("Este app não está instalado no ambiente virtual do PRISMA.");
    if (row.kind !== "portable" || !row.executablePath) {
      return { launched: false, openedAs: "page", url: row.storeUrl || row.homepage || "https://apps.microsoft.com/home", packageId, source };
    }
    const executablePath = path.resolve(row.executablePath);
    if (!isPathInside(this.vmRoot, executablePath)) {
      throw new Error("O executável deste app está fora do ambiente virtual do PRISMA.");
    }
    if (!fs.existsSync(executablePath)) {
      throw new Error("O executável deste app não existe mais no ambiente virtual do PRISMA.");
    }
    const { appDirectory, dataDirectory } = this.ensureAppDirectories(source, packageId);
    const child = this.spawnProcess(executablePath, [], {
      shell: false,
      windowsHide: false,
      detached: true,
      stdio: "ignore",
      cwd: appDirectory,
      env: { ...vmEnvironmentFor(dataDirectory), PRISMA_VM_APP: packageId }
    });
    child.once?.("error", (error) => console.error(`PRISMA VM: falha ao abrir ${packageId}:`, error.message));
    child.unref?.();
    return { launched: true, openedAs: "executable", packageId, source };
  }

  async removeApp(sourceValue, packageIdValue) {
    const source = validatePackageSource(sourceValue);
    const packageId = validateVmPackageId(packageIdValue);
    for (const directory of [this.appDirectory(source, packageId), this.appDataDirectory(source, packageId)]) {
      if (!isPathInside(this.vmRoot, directory)) {
        throw new Error("O caminho deste app está fora do ambiente virtual do PRISMA.");
      }
      await fs.promises.rm(directory, { recursive: true, force: true });
    }
    this.database.prepare("DELETE FROM vm_apps WHERE source = ? AND package_id = ?").run(source, packageId);
    return { removed: true, packageId, source };
  }
}

module.exports = {
  PrismaVirtualMachine,
  findPortableExecutable,
  isPathInside,
  isPortablePackage,
  sanitizeAppFolderId,
  validateInstallerUrl,
  validateTarEntries,
  validateVmPackageId,
  vmEnvironmentFor
};
