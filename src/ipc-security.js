const { pathToFileURL } = require("node:url");

function isAuthorizedMainAppEvent(event, mainWebContents, appEntryPath) {
  if (
    !mainWebContents ||
    event?.sender !== mainWebContents ||
    event.senderFrame?.isMainFrame !== true ||
    typeof event.senderFrame.url !== "string"
  ) {
    return false;
  }

  try {
    const frameUrl = new URL(event.senderFrame.url);
    const appUrl = pathToFileURL(appEntryPath);
    frameUrl.hash = "";
    return frameUrl.href === appUrl.href;
  } catch {
    return false;
  }
}

module.exports = { isAuthorizedMainAppEvent };
