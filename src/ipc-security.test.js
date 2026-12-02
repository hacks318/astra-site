const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");
const { isAuthorizedMainAppEvent } = require("./ipc-security");

const appEntryPath = path.join(os.tmpdir(), "PRISMA app", "index.html");

test("authorizes the trusted main app document, including its hash route", () => {
  const mainWebContents = {};
  const event = {
    sender: mainWebContents,
    senderFrame: {
      isMainFrame: true,
      url: `${pathToFileURL(appEntryPath).href}#store`
    }
  };

  assert.equal(isAuthorizedMainAppEvent(event, mainWebContents, appEntryPath), true);
});

test("rejects other documents, subframes, and other web contents", () => {
  const mainWebContents = {};
  const otherWebContents = {};
  const trustedUrl = pathToFileURL(appEntryPath).href;
  const eventFor = (sender, url, isMainFrame = true) => ({
    sender,
    senderFrame: { isMainFrame, url }
  });

  assert.equal(isAuthorizedMainAppEvent(eventFor(mainWebContents, "https://example.com"), mainWebContents, appEntryPath), false);
  assert.equal(isAuthorizedMainAppEvent(eventFor(mainWebContents, trustedUrl, false), mainWebContents, appEntryPath), false);
  assert.equal(isAuthorizedMainAppEvent(eventFor(otherWebContents, trustedUrl), mainWebContents, appEntryPath), false);
});
