const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const {
  PrismaVirtualMachine,
  findPortableExecutable,
  isPathInside,
  isPortablePackage,
  sanitizeAppFolderId,
  validateTarEntries,
  vmEnvironmentFor
} = require("./prisma-vm");

test("sanitizes folder ids and checks paths stay inside the virtual machine", () => {
  assert.equal(sanitizeAppFolderId("msstore", "9NCBCSZSJRSB"), "msstore__9NCBCSZSJRSB");
  assert.equal(sanitizeAppFolderId("winget", "7zip.7zip"), "winget__7zip.7zip");
  assert.equal(sanitizeAppFolderId("winget", "../../evil"), "winget__evil");
  const root = path.join(os.tmpdir(), "vm-root");
  assert.equal(isPathInside(root, path.join(root, "apps", "x")), true);
  assert.equal(isPathInside(root, path.join(root, "..", "outside")), false);
  assert.throws(() => sanitizeAppFolderId("evil-source", "com.example"), /não é permitida/);
});

test("validates archive entries against path traversal", () => {
  assert.equal(validateTarEntries(["app/app.exe", "app/readme.txt"]), true);
  assert.throws(() => validateTarEntries(["../evil.exe"]), /insegura/);
  assert.throws(() => validateTarEntries(["app/../../evil.exe"]), /insegura/);
  assert.throws(() => validateTarEntries(["C:\\Windows\\evil.exe"]), /insegura/);
  assert.throws(() => validateTarEntries(["/etc/passwd"]), /insegura/);
});

test("prefers the app executable and skips uninstallers and installers", () => {
  const found = findPortableExecutable([
    "C:\\vm\\apps\\x\\unins000.exe",
    "C:\\vm\\apps\\x\\setup.exe",
    "C:\\vm\\apps\\x\\MyApp\\myapp.exe",
    "C:\\vm\\apps\\x\\helper.exe"
  ], ["myapp"]);
  assert.equal(found, "C:\\vm\\apps\\x\\MyApp\\myapp.exe");
  assert.equal(findPortableExecutable(["readme.txt"]), "");
});

test("redirects app environment folders into the per-app virtual data directory", () => {
  const env = vmEnvironmentFor(path.join("vm", "data", "app1"), { SystemRoot: "C:\\Windows" });
  assert.equal(env.SystemRoot, "C:\\Windows");
  assert.match(env.APPDATA, /data[\\/]app1[\\/]appdata$/);
  assert.match(env.LOCALAPPDATA, /localappdata$/);
  assert.match(env.TEMP, /data[\\/]app1[\\/]temp$/);
  assert.match(env.USERPROFILE, /data[\\/]app1[\\/]home$/);
  assert.equal(env.PRISMA_VM, "1");
});

test("classifies only portable packages as installable in the virtual machine", () => {
  assert.equal(isPortablePackage({ installerType: "portable", installerUrl: "https://example.com/app.exe" }), true);
  assert.equal(isPortablePackage({ installerType: "portable (zip)", installerUrl: "https://example.com/app.zip" }), true);
  assert.equal(isPortablePackage({ installerType: "zip", installerUrl: "https://example.com/app.zip" }), true);
  assert.equal(isPortablePackage({ installerType: "", installerUrl: "https://example.com/app.zip" }), true);
  assert.equal(isPortablePackage({ installerType: "msi", installerUrl: "https://example.com/app.zip" }), false);
  assert.equal(isPortablePackage({ installerType: "nullsoft", installerUrl: "https://example.com/setup.exe" }), false);
});

function makeVm(context, overrides = {}) {
  if (process.platform !== "win32") {
    context.skip("The PRISMA virtual machine is available only on Windows.");
    return null;
  }
  const userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-vm-"));
  context.after(() => fs.rmSync(userDataPath, { recursive: true, force: true }));
  return new PrismaVirtualMachine({ userDataPath, ...overrides });
}

test("registers a store app only inside the virtual machine folders", (context) => {
  const vm = makeVm(context);
  if (!vm) return;
  const row = vm.registerStoreApp({
    packageId: "9NCBCSZSJRSB", source: "msstore", name: "Spotify",
    publisher: "Spotify AB", version: "Unknown", homepage: "https://www.spotify.com"
  });
  assert.equal(row.kind, "store");
  assert.equal(row.storeUrl, "https://apps.microsoft.com/detail/9NCBCSZSJRSB");
  assert.ok(fs.existsSync(vm.appDirectory("msstore", "9NCBCSZSJRSB")));
  assert.ok(fs.existsSync(path.join(vm.appDataDirectory("msstore", "9NCBCSZSJRSB"), "appdata")));
  assert.equal(vm.listApps().length, 1);
  vm.close();
});

test("installs a portable executable only into the VM after verifying its hash", async (context) => {
  const fakeExe = Buffer.from("MZ-fake-portable-app");
  const sha256 = createHash("sha256").update(fakeExe).digest("hex");
  const vm = makeVm(context, {
    fetchImpl: async () => new Response(fakeExe, { status: 200 })
  });
  if (!vm) return;
  const row = await vm.installPortable({
    packageId: "Example.App", source: "winget", name: "Example App",
    publisher: "Example", version: "1.0", installerType: "portable",
    installerUrl: "https://example.com/example.exe", installerSha256: sha256
  });
  assert.equal(row.kind, "portable");
  assert.ok(isPathInside(vm.vmRoot, row.executablePath));
  assert.equal(fs.readFileSync(row.executablePath).toString(), "MZ-fake-portable-app");

  await assert.rejects(() => vm.installPortable({
    packageId: "Example.App", source: "winget", name: "Example App",
    installerType: "portable", installerUrl: "https://example.com/example.exe",
    installerSha256: "0".repeat(64)
  }), /SHA-256/);
  vm.close();
});

test("refuses system installers instead of installing them on Windows", async (context) => {
  const vm = makeVm(context, { fetchImpl: async () => { throw new Error("should not download"); } });
  if (!vm) return;
  await assert.rejects(() => vm.installPortable({
    packageId: "Example.App", source: "winget", name: "Example App",
    installerType: "msi", installerUrl: "https://example.com/setup.msi"
  }), /instalador de sistema/);
  assert.equal(vm.listApps().length, 0);
  vm.close();
});

test("launches portable apps with the virtual environment folders", async (context) => {
  const fakeExe = Buffer.from("MZ-fake-portable-app");
  const calls = [];
  const vm = makeVm(context, {
    fetchImpl: async () => new Response(fakeExe, { status: 200 }),
    spawnProcess: (exe, args, options) => {
      calls.push({ exe, args, options });
      const child = new EventEmitter();
      child.unref = () => {};
      return child;
    }
  });
  if (!vm) return;
  await vm.installPortable({
    packageId: "Example.App", source: "winget", name: "Example App",
    installerType: "portable", installerUrl: "https://example.com/example.exe"
  });
  const result = await vm.launchApp("winget", "Example.App");
  assert.equal(result.launched, true);
  assert.equal(calls.length, 1);
  assert.ok(isPathInside(vm.vmRoot, calls[0].exe));
  assert.match(calls[0].options.env.APPDATA, /VM[\\/]data[\\/]winget__Example\.App[\\/]appdata$/);
  assert.match(calls[0].options.cwd, /VM[\\/]apps[\\/]winget__Example\.App$/);

  const removed = await vm.removeApp("winget", "Example.App");
  assert.equal(removed.removed, true);
  assert.equal(vm.listApps().length, 0);
  assert.equal(fs.existsSync(vm.appDirectory("winget", "Example.App")), false);
  vm.close();
});

test("a broken ZIP update does not delete the working app already in the VM", async (context) => {
  const tarPath = "C:\\Windows\\System32\\tar.exe";
  if (process.platform !== "win32" || !fs.existsSync(tarPath)) {
    context.skip("Windows tar.exe is required for the ZIP extraction test.");
    return;
  }
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-vm-zip-bad-"));
  context.after(() => fs.rmSync(staging, { recursive: true, force: true }));
  fs.writeFileSync(path.join(staging, "zipapp.exe"), "MZ-zip-app");
  const goodZip = path.join(staging, "good.zip");
  assert.equal(spawnSync(tarPath, ["-a", "-cf", goodZip, "-C", staging, "zipapp.exe"]).status, 0);
  fs.writeFileSync(path.join(staging, "only-readme.txt"), "no exe here");
  const badZip = path.join(staging, "bad.zip");
  assert.equal(spawnSync(tarPath, ["-a", "-cf", badZip, "-C", staging, "only-readme.txt"]).status, 0);

  let payload = fs.readFileSync(goodZip);
  const vm = makeVm(context, { fetchImpl: async () => new Response(payload, { status: 200 }) });
  if (!vm) return;
  const installed = await vm.installPortable({
    packageId: "Zip.App", source: "winget", name: "Zip App",
    installerType: "portable (zip)", installerUrl: "https://example.com/good.zip"
  });
  assert.ok(fs.existsSync(installed.executablePath));

  payload = fs.readFileSync(badZip);
  await assert.rejects(() => vm.installPortable({
    packageId: "Zip.App", source: "winget", name: "Zip App",
    installerType: "portable (zip)", installerUrl: "https://example.com/bad.zip"
  }), /não contém um executável/);
  assert.ok(fs.existsSync(installed.executablePath), "previous install must survive a broken update");
  assert.equal(vm.listApps().length, 1);
  vm.close();
});

test("extracts a portable ZIP package into the VM", async (context) => {
  const tarPath = "C:\\Windows\\System32\\tar.exe";
  if (process.platform !== "win32" || !fs.existsSync(tarPath)) {
    context.skip("Windows tar.exe is required for the ZIP extraction test.");
    return;
  }
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "prisma-vm-zip-src-"));
  context.after(() => fs.rmSync(staging, { recursive: true, force: true }));
  fs.writeFileSync(path.join(staging, "zipapp.exe"), "MZ-zip-app");
  fs.writeFileSync(path.join(staging, "readme.txt"), "hello");
  const zipPath = path.join(staging, "bundle.zip");
  const created = spawnSync(tarPath, ["-a", "-cf", zipPath, "-C", staging, "zipapp.exe", "readme.txt"], { encoding: "utf8" });
  assert.equal(created.status, 0, created.stderr);
  const zipBytes = fs.readFileSync(zipPath);

  const vm = makeVm(context, { fetchImpl: async () => new Response(zipBytes, { status: 200 }) });
  if (!vm) return;
  const row = await vm.installPortable({
    packageId: "Zip.App", source: "winget", name: "Zip App",
    installerType: "zip", installerUrl: "https://example.com/bundle.zip"
  });
  assert.equal(row.kind, "portable");
  assert.match(row.executablePath, /zipapp\.exe$/i);
  vm.close();
});
