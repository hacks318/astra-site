const assert = require("node:assert/strict");
const { test } = require("node:test");
const { isAuthorizedMainAppEvent } = require("./ipc-security");

test("authorizes IPC from the owning app window without relying on frame URL metadata", () => {
  const mainWebContents = {};
  const event = { sender: mainWebContents };

  assert.equal(isAuthorizedMainAppEvent(event, mainWebContents), true);
});

test("rejects requests from another window or before the main window exists", () => {
  const mainWebContents = {};
  const otherWebContents = {};

  assert.equal(isAuthorizedMainAppEvent({ sender: otherWebContents }, mainWebContents), false);
  assert.equal(isAuthorizedMainAppEvent({ sender: mainWebContents }, null), false);
});
