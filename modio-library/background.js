// Al pulsar el icono: enfoca la pestaña de la biblioteca si ya está abierta, si no la abre.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('library.html');
  try {
    if (chrome.runtime.getContexts) {
      const [ctx] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
      if (ctx && ctx.tabId >= 0) {
        const tab = await chrome.tabs.update(ctx.tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    }
  } catch { /* sin soporte: abrimos pestaña nueva */ }
  await chrome.tabs.create({ url });
});
