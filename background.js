function updateIcon(tabId, url) {
  if (!url) return;
  
  const isX = url.match(/https?:\/\/(www\.)?(x\.com|twitter\.com)/i);
  
  if (isX) {
    chrome.action.enable(tabId);
    chrome.action.setIcon({
      tabId: tabId,
      path: { "16": "icons/icon_active_16.png" }
    }).catch(() => {});
  } else {
    chrome.action.disable(tabId);
    chrome.action.setIcon({
      tabId: tabId,
      path: { "16": "icons/icon_inactive_16.png" }
    }).catch(() => {});
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.url) {
    updateIcon(tabId, tab.url);
  }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  chrome.tabs.get(activeInfo.tabId, (tab) => {
    if (tab && tab.url) {
      updateIcon(activeInfo.tabId, tab.url);
    }
  });
});
