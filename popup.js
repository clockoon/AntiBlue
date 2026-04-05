document.getElementById('scanBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const statusDiv = document.getElementById('status');
  const scanBtn = document.getElementById('scanBtn');

  if (!tab || (!tab.url.includes('x.com') && !tab.url.includes('twitter.com'))) {
    statusDiv.textContent = 'Please run on X.com';
    return;
  }

  scanBtn.disabled = true;
  statusDiv.textContent = 'Scanning...';

  chrome.tabs.sendMessage(tab.id, { action: "START_SCAN" }, (response) => {
    if (chrome.runtime.lastError) {
      statusDiv.textContent = 'Error: Reload X.com';
    } else if (response) {
      statusDiv.textContent = `Done. Scanned: ${response.scannedCount}`;
    }
    scanBtn.disabled = false;
  });
});

document.getElementById('stopBtn').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { action: "STOP_SCAN" });
    document.getElementById('status').textContent = 'Stopping...';
  }
});
