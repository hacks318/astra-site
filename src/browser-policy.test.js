const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const {
  isBlockedBrowserDownload,
  isStorePackageUrl,
  normalizeBrowserApp,
  validateStoreAppManifest
} = require("./browser-policy");

test("blocks Windows installers and executable scripts", () => {
  for (const filename of ["setup.EXE", "package.msi", "app.msix", "run.ps1", "shortcut.lnk"]) {
    assert.equal(isBlockedBrowserDownload(filename), true, filename);
  }
  assert.equal(isBlockedBrowserDownload("guide.pdf"), false);
  assert.equal(isBlockedBrowserDownload("archive.zip"), false);
});

test("stores HTTPS web apps without query strings or fragments", () => {
  assert.deepEqual(
    normalizeBrowserApp({
      name: "  Minha\n aplicação ",
      url: "https://example.com/app?token=secret#session"
    }),
    { name: "Minha aplicação", url: "https://example.com/app" }
  );
});

test("rejects insecure or credential-bearing web app URLs", () => {
  assert.throws(() => normalizeBrowserApp({ url: "http://example.com" }), /Somente apps web HTTPS/);
  assert.throws(() => normalizeBrowserApp({ url: "file:///C:/app.html" }), /HTTPS/);
  assert.throws(() => normalizeBrowserApp({ url: "https://user:pass@example.com" }), /Somente apps web HTTPS/);
});

test("accepts only HTTPS packages from the unlisted PRISMA store path", () => {
  assert.equal(isStorePackageUrl("https://hacks318.github.io/astra-site/site/store/apps/youtube.prismaapp"), true);
  assert.equal(isStorePackageUrl("https://hacks318.github.io/astra-site/store/apps/youtube.prismaapp"), false);
  assert.equal(isStorePackageUrl("https://example.com/youtube.prismaapp"), false);
  assert.equal(isStorePackageUrl("https://user@hacks318.github.io/astra-site/site/store/apps/youtube.prismaapp"), false);
  assert.equal(isStorePackageUrl("https://hacks318.github.io:8443/astra-site/site/store/apps/youtube.prismaapp"), false);
  assert.equal(isStorePackageUrl("https://hacks318.github.io/astra-site/site/store/apps/youtube.exe"), false);
});

test("validates a downloaded app package against its catalog entry", () => {
  const catalogEntry = { id: "youtube", name: "YouTube", url: "https://www.youtube.com/" };
  assert.deepEqual(
    validateStoreAppManifest({ version: 1, ...catalogEntry }, catalogEntry),
    { name: "YouTube", url: "https://www.youtube.com/" }
  );
  assert.throws(
    () => validateStoreAppManifest({ version: 1, ...catalogEntry, url: "https://evil.example/" }, catalogEntry),
    /não corresponde ao catálogo/
  );
});

test("keeps the published store catalog and app packages consistent", () => {
  const storePath = path.join(__dirname, "..", "site", "store");
  const mainSource = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
  const homeSource = fs.readFileSync(path.join(__dirname, "..", "site", "index.html"), "utf8");
  const catalog = JSON.parse(fs.readFileSync(path.join(storePath, "catalog.json"), "utf8"));
  assert.equal(catalog.version, 1);
  assert.equal(catalog.apps.length, 6);
  assert.match(mainSource, /const STORE_CATALOG_URL = "https:\/\/hacks318\.github\.io\/astra-site\/site\/store\/catalog\.json";/);
  assert.match(homeSource, /curl -fL .*https:\/\/hacks318\.github\.io\/astra-site\/site\/downloads\/PRISMA-Setup-1\.0\.39\.exe/);

  for (const entry of catalog.apps) {
    assert.equal(isStorePackageUrl(entry.packageUrl), true, entry.id);
    const packageName = path.basename(new URL(entry.packageUrl).pathname);
    const manifest = JSON.parse(fs.readFileSync(path.join(storePath, "apps", packageName), "utf8"));
    assert.deepEqual(validateStoreAppManifest(manifest, entry), {
      name: entry.name,
      url: entry.url
    });
  }
});
