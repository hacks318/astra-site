function isAuthorizedMainAppEvent(event, mainWebContents) {
  if (!mainWebContents || event?.sender !== mainWebContents) return false;
  // Em invocações reais o Electron sempre informa senderFrame. Quando ele
  // existe (e o frame principal também), exige identidade com o frame
  // principal: um iframe dentro da página não pode chamar os IPCs do app.
  // `senderFrame.isMainFrame` não é confiável no Electron atual (undefined).
  if (event?.senderFrame && mainWebContents.mainFrame) {
    return event.senderFrame === mainWebContents.mainFrame;
  }
  return true;
}

module.exports = { isAuthorizedMainAppEvent };
