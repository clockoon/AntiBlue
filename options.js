document.getElementById('saveBtn').addEventListener('click', () => {
  const blockKeywords = document.getElementById('blockKeywords').value.split(',').map(s => s.trim()).filter(s => s);
  const whitelist = document.getElementById('whitelist').value.split(',').map(s => s.trim()).filter(s => s);
  const maxTweetsToScan = parseInt(document.getElementById('maxTweetsToScan').value, 10) || 50;
  const maxBlocksPerScan = parseInt(document.getElementById('maxBlocksPerScan').value, 10) || 10;
  const vacuumMode = document.getElementById('vacuumMode').checked;
  const reducePremium = document.getElementById('reducePremium').checked;

  chrome.storage.local.set({
    blockKeywords, whitelist, maxTweetsToScan, maxBlocksPerScan, vacuumMode, reducePremium
  }, () => {
    const status = document.getElementById('status');
    status.textContent = 'Settings saved.';
    setTimeout(() => { status.textContent = ''; }, 2000);
  });
});

function loadData() {
  chrome.storage.local.get({
    blockKeywords: [], whitelist: [], maxTweetsToScan: 50, maxBlocksPerScan: 10, vacuumMode: false, reducePremium: true, blockLogs: []
  }, (items) => {
    document.getElementById('blockKeywords').value = items.blockKeywords.join(', ');
    document.getElementById('whitelist').value = items.whitelist.join(', ');
    document.getElementById('maxTweetsToScan').value = items.maxTweetsToScan;
    document.getElementById('maxBlocksPerScan').value = items.maxBlocksPerScan;
    document.getElementById('vacuumMode').checked = items.vacuumMode;
    document.getElementById('reducePremium').checked = items.reducePremium;
    renderLogs(items.blockLogs);
  });
}

function renderLogs(logs) {
  const logBody = document.getElementById('logBody');
  logBody.innerHTML = '';
  logs.forEach(log => {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td>
        <div style="font-weight:bold;">${log.name || 'Unknown'}</div>
        <div style="color:#536471;">@${log.handle}</div>
        <div style="font-size:10px; color:#888; margin-top:4px;">${log.timestamp}</div>
      </td>
      <td>
        <span class="bio-text">${log.bio || 'No bio captured.'}</span>
      </td>
      <td>
        <span style="background:#e1f5fe; color:#0288d1; padding:2px 6px; border-radius:4px; font-size:11px;">${log.reason}</span>
      </td>
      <td>
        <a href="${log.tweetUrl}" target="_blank" style="color:#1d9bf0; text-decoration:none; font-size:11px;">View Tweet</a>
      </td>
      <td>
        <a href="#" class="cancel-block-link" data-handle="${log.handle}" style="color:#f4212e; text-decoration:none; font-weight:bold; font-size:11px;">Cancel</a>
      </td>
    `;
    const cancelLink = row.querySelector('.cancel-block-link');
    cancelLink.onclick = async (e) => {
        e.preventDefault();
        const handle = cancelLink.getAttribute('data-handle');
        const data = await chrome.storage.local.get({ whitelist: [] });
        const newWhitelist = data.whitelist.includes(handle) ? data.whitelist : [...data.whitelist, handle];
        await chrome.storage.local.set({ isAutoUnblocking: true, unblockTarget: handle, whitelist: newWhitelist });
        cancelLink.textContent = 'Processing...';
        window.open(`https://x.com/${handle}`, '_blank');
        loadData();
    };
    logBody.appendChild(row);
  });
}

document.getElementById('exportLogsBtn').addEventListener('click', () => {
  chrome.storage.local.get({ blockLogs: [] }, (items) => {
    if (items.blockLogs.length === 0) return alert('No logs to export.');
    const csvContent = "data:text/csv;charset=utf-8," 
      + "Time,Handle,Name,Bio,Reason,Tweet URL\n"
      + items.blockLogs.map(log => `"${log.timestamp}","@${log.handle}","${log.name}","${(log.bio || '').replace(/"/g, '""')}","${log.reason}","${log.tweetUrl}"`).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `antiblue_history.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  });
});

document.getElementById('clearLogsBtn').addEventListener('click', () => {
  if (confirm('Clear history?')) {
    chrome.storage.local.set({ blockLogs: [] }, () => renderLogs([]));
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.blockLogs || changes.whitelist)) loadData();
});

loadData();
