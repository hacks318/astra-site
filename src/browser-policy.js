const path = require("node:path");

const blockedBrowserExtensions = new Set([
  ".appx",
  ".appxbundle",
  ".bat",
  ".cab",
  ".cmd",
  ".com",
  ".exe",
  ".hta",
  ".lnk",
  ".msi",
  ".msix",
  ".msixbundle",
  ".msu",
  ".pif",
  ".ps1",
  ".reg",
  ".scr",
  ".vbs"
]);

function isStorePackageUrl(value) {
  try {
    const url = new URL(String(value));
    return url.origin === "https://hacks318.github.io" &&
      !url.username &&
      !url.password &&
      url.pathname.startsWith("/astra-site/site/store/apps/") &&
      path.extname(url.pathname) === ".prismaapp" &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

function isBlockedBrowserDownload(filename) {
  return blockedBrowserExtensions.has(path.extname(String(filename)).toLowerCase());
}

function normalizeBrowserApp(input = {}) {
  const appInput = input && typeof input === "object" ? input : {};
  let url;
  try {
    url = new URL(String(appInput.url || "").trim());
  } catch {
    throw new Error("Informe o endereço HTTPS do app web.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Somente apps web HTTPS sem credenciais no endereço podem ser instalados no PRISMA.");
  }

  url.search = "";
  url.hash = "";
  const name = String(appInput.name || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return { name: name || url.hostname, url: url.href };
}

function validateStoreAppManifest(manifest, catalogEntry) {
  if (!manifest || manifest.version !== 1 || manifest.id !== catalogEntry.id) {
    throw new Error("O pacote de app do PRISMA não corresponde ao catálogo.");
  }
  const app = normalizeBrowserApp(manifest);
  if (app.name !== catalogEntry.name || app.url !== catalogEntry.url) {
    throw new Error("O pacote de app do PRISMA não corresponde ao catálogo.");
  }
  return app;
}

module.exports = {
  isBlockedBrowserDownload,
  isStorePackageUrl,
  normalizeBrowserApp,
  validateStoreAppManifest
};
