function isAuthorizedMainAppEvent(event, mainWebContents) {
  return Boolean(mainWebContents && event?.sender === mainWebContents);
}

module.exports = { isAuthorizedMainAppEvent };
