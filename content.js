const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const randomDelay = (min, max) => sleep(Math.floor(Math.random() * (max - min + 1) + min));

let globalAbort = false;
let wakeLock = null;

async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) {
            wakeLock = await navigator.wakeLock.request('screen');
            console.log('[AntiBlue] Wake Lock active.');
        }
    } catch (err) { console.error(`${err.name}, ${err.message}`); }
}

function releaseWakeLock() {
    if (wakeLock !== null) {
        wakeLock.release().then(() => {
            wakeLock = null;
            console.log('[AntiBlue] Wake Lock released.');
        });
    }
}

// 1. State Management
window.addEventListener('load', async () => {
    const state = await chrome.storage.local.get(['blockQueue', 'isAutoBlocking', 'originalTimelineUrl', 'blockedInThisSession', 'abortRequested', 'isAutoUnblocking', 'unblockTarget']);
    if (state.isAutoUnblocking && state.unblockTarget) {
        if (window.location.href.includes(`x.com/${state.unblockTarget}`)) {
            await processUnblock(state.unblockTarget);
            return;
        }
    }
    if (state.abortRequested) {
        await chrome.storage.local.set({ isAutoBlocking: false, blockQueue: [], abortRequested: false });
        return;
    }
    if (state.isAutoBlocking && state.blockQueue && state.blockQueue.length > 0) {
        await processNextInQueue(state);
    }
});

// 2. Main Listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "START_SCAN") {
    globalAbort = false;
    chrome.storage.local.set({ abortRequested: false, currentSessionLogs: [] });
    startScan().then(sendResponse);
    return true;
  }
  if (request.action === "STOP_SCAN") {
    globalAbort = true;
    chrome.storage.local.set({ abortRequested: true, isAutoBlocking: false });
    releaseWakeLock();
    const overlay = document.getElementById('antiblue-debug-overlay');
    if (overlay) logToOverlay(overlay, "Stop requested by user.", "#f4212e");
  }
});

async function startScan() {
  const settings = await chrome.storage.local.get({
    blockKeywords: [], whitelist: [], maxTweetsToScan: 50, maxBlocksPerScan: 10, vacuumMode: false, reducePremium: true
  });

  await requestWakeLock();
  const overlay = await createDebugOverlay();
  switchTab(overlay, 'logs');

  const candidates = new Map();
  let scannedCount = 0;
  const processedTweets = new Set();

  logToOverlay(overlay, "Scan Started (Full Info Collection)", "#1d9bf0");

  while (scannedCount < settings.maxTweetsToScan && !globalAbort) {
    const currentTweets = document.querySelectorAll('article[data-testid="tweet"]');
    for (const tweet of currentTweets) {
      if (globalAbort) break;
      if (processedTweets.has(tweet)) continue;
      processedTweets.add(tweet);
      scannedCount++;

      const userNameArea = tweet.querySelector('[data-testid="User-Name"]');
      if (!userNameArea) continue;
      const userLink = userNameArea.querySelector('a[role="link"][href^="/"]');
      if (!userLink) continue;
      const handle = userLink.getAttribute('href').split('/')[1];
      if (!handle || settings.whitelist.includes(handle)) continue;

      const isPremium = !!userNameArea.querySelector('svg[data-testid="icon-verified"]') || 
                        !!userNameArea.querySelector('svg[aria-label="Verified account"]') ||
                        !!userNameArea.querySelector('svg[aria-label="Premium"]');

      const nameEl = userNameArea.querySelector('span');
      const name = nameEl ? nameEl.innerText : "Unknown";
      const tweetTextEl = tweet.querySelector('[data-testid="tweetText"]');
      const fullTweetBody = tweetTextEl ? tweetTextEl.innerText : "";
      const tweetLink = tweet.querySelector('time')?.closest('a');
      const tweetUrl = tweetLink ? `https://x.com${tweetLink.getAttribute('href')}` : `https://x.com/${handle}`;

      let shouldBlock = isPremium;
      let bio = "";

      if (shouldBlock) {
        logToOverlay(overlay, `Fetching info for @${handle}...`, "#71767b");
        bio = await getBioViaHover(userLink, overlay, handle);
        if (settings.blockKeywords.length > 0) {
            const match = settings.blockKeywords.some(k => bio.toLowerCase().includes(k.toLowerCase()));
            if (!isPremium && !match) shouldBlock = false;
        }
      }

      if (shouldBlock) {
        candidates.set(handle, { handle, name, bio: bio.substring(0, 50), fullBio: bio, tweetBody: fullTweetBody.substring(0, 50), fullTweetBody, tweetUrl, reason: isPremium ? "Premium" : "Keyword" });
        logToOverlay(overlay, `Found: @${handle}`, "#17bf63");
        if (settings.reducePremium) {
            await executeNotInterested(tweet, overlay, handle);
        }
      }
      if (scannedCount >= settings.maxTweetsToScan) break;
    }
    if (scannedCount >= settings.maxTweetsToScan || globalAbort) break;
    window.scrollBy(0, window.innerHeight);
    updateDebugOverlay(overlay, `Scanning...`, `${scannedCount} Scanned / ${candidates.size} Blues`);
    await randomDelay(1000, 2000);
  }

  if (globalAbort) { 
      logToOverlay(overlay, "Scan stopped.", "#ffd400"); 
      releaseWakeLock();
      return { scannedCount }; 
  }
  logToOverlay(overlay, `Finished. Found ${candidates.size} targets.`, "#17bf63");
  
  if (settings.vacuumMode) {
    await initiateQueue(Array.from(candidates.values()), overlay, settings);
  } else {
    releaseWakeLock();
    switchTab(overlay, 'blocks');
    await renderConfirmationList(Array.from(candidates.values()), overlay, settings);
  }
  return { scannedCount };
}

async function executeNotInterested(tweet, overlay, handle) {
    try {
        const moreBtn = tweet.querySelector('[data-testid="caret"]');
        if (!moreBtn) { logToOverlay(overlay, `Warning: More button not found for @${handle}`, "#ffd400"); return; }
        moreBtn.click();
        let dislikeBtn = null;
        for (let i = 0; i < 10; i++) {
            await sleep(200);
            dislikeBtn = document.querySelector('[data-testid="dislike"]') || 
                         Array.from(document.querySelectorAll('[role="menuitem"]')).find(el => el.innerText.includes('Not interested') || el.innerText.includes('관심 없음'));
            if (dislikeBtn) break;
        }
        if (dislikeBtn) {
            dislikeBtn.click();
            logToOverlay(overlay, `Feedback: Not interested in @${handle}`, "#71767b");
            await randomDelay(300, 500);
        } else {
            logToOverlay(overlay, `Warning: Not interested button not found for @${handle}`, "#ffd400");
            document.body.click();
        }
    } catch (e) { logToOverlay(overlay, `Error in feedback for @${handle}: ${e.message}`, "#f4212e"); }
}

async function getBioViaHover(linkElement, overlay, handle) {
    try {
        for (let i = 0; i < 5; i++) { if (!document.querySelector('[data-testid="HoverCard"]')) break; await sleep(100); }
        const events = ['mouseover', 'mouseenter', 'mousemove'];
        events.forEach(name => linkElement.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, view: window })));
        let bio = "";
        for (let i = 0; i < 15; i++) {
            await sleep(250);
            const hoverCard = document.querySelector('[data-testid="HoverCard"]');
            if (hoverCard && !!hoverCard.querySelector(`a[href="/${handle}"]`)) {
                const bioEl = hoverCard.querySelector('[data-testid="UserDescription"]') || hoverCard.querySelector('div[dir="auto"] > span');
                if (bioEl) { const text = bioEl.innerText.trim(); if (text) { bio = text; break; } }
            }
        }
        linkElement.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
        return bio;
    } catch (e) { }
    return "";
}

async function renderConfirmationList(candidates, overlay, settings) {
    const blocksArea = overlay.querySelector('#tab-blocks');
    blocksArea.innerHTML = '';
    const container = document.createElement('div');
    container.style.cssText = 'padding: 10px; background: #15181c; border-radius: 12px; border: 1px solid #333;';
    container.innerHTML = `<div style="font-weight:bold; margin-bottom:12px; color:#1d9bf0;">Review Blues (${candidates.length})</div>`;
    const list = document.createElement('div');
    list.style.cssText = 'max-height: 350px; overflow-y: auto; margin-bottom: 12px;';
    candidates.forEach(c => {
        const item = document.createElement('div');
        item.style.cssText = 'padding: 8px; border-bottom: 1px solid #2f3336; font-size: 11px;';
        const bioDisplay = c.fullBio ? c.bio : '<span style="color:#536471; font-style:italic;">(Bio not collected)</span>';
        item.innerHTML = `<label style="display:flex; gap:10px; cursor:pointer;"><input type="checkbox" class="block-check" data-handle="${c.handle}" checked><div style="flex:1; min-width:0;"><div style="font-weight:bold; color:#fff; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${c.name} (@${c.handle})</div><div style="color:#71767b; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${c.fullBio || ''}">${bioDisplay}</div><div style="color:#1d9bf0; margin-top:2px; font-style:italic; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${c.fullTweetBody}">${c.tweetBody || 'N/A'}</div></div></label>`;
        list.appendChild(item);
    });
    const btn = document.createElement('button');
    btn.textContent = "Block Start";
    btn.style.cssText = 'width:100%; padding:10px; background:#1d9bf0; color:white; border:none; border-radius:20px; cursor:pointer; font-weight:bold;';
    container.appendChild(list); container.appendChild(btn); blocksArea.appendChild(container);
    btn.onclick = async () => {
        const toBlock = [];
        const newWhitelist = [...settings.whitelist];
        container.querySelectorAll('.block-check').forEach(check => {
            const h = check.getAttribute('data-handle');
            if (check.checked) toBlock.push(candidates.find(c => c.handle === h));
            else if (!newWhitelist.includes(h)) newWhitelist.push(h);
        });
        await chrome.storage.local.set({ whitelist: newWhitelist });
        container.remove();
        switchTab(overlay, 'logs');
        await initiateQueue(toBlock, overlay, settings);
    };
}

async function initiateQueue(targets, overlay, settings) {
    if (targets.length === 0) return logToOverlay(overlay, "No targets selected.", "#ffd400");
    await requestWakeLock(); // Reactivate wake lock for blocking phase
    await chrome.storage.local.set({ blockQueue: targets, isAutoBlocking: true, originalTimelineUrl: window.location.href, blockedInThisSession: 0, abortRequested: false });
    addStopButtonToOverlay(overlay);
    logToOverlay(overlay, "Starting blocking process...", "#1d9bf0");
    window.location.href = `https://x.com/${targets[0].handle}`;
}

async function processNextInQueue(state) {
    const overlay = await createDebugOverlay();
    switchTab(overlay, 'logs');
    addStopButtonToOverlay(overlay);
    const current = state.blockQueue[0];
    updateDebugOverlay(overlay, `Blocking...`, `${state.blockQueue.length} Left / ${state.blockedInThisSession} Blocked`);
    if (state.abortRequested) {
        logToOverlay(overlay, "Operation stopped by user.", "#ffd400");
        await chrome.storage.local.set({ isAutoBlocking: false, blockQueue: [], abortRequested: false });
        releaseWakeLock();
        await sleep(2000);
        window.location.href = state.originalTimelineUrl;
        return;
    }
    if (!window.location.href.includes(`x.com/${current.handle}`)) { window.location.href = `https://x.com/${current.handle}`; return; }
    await randomDelay(2000, 3000);
    try {
        const name = document.querySelector('[data-testid="UserName"] span')?.innerText || current.name;
        const bio = document.querySelector('[data-testid="UserDescription"]')?.innerText || current.fullBio;
        const moreBtn = document.querySelector('[data-testid="userActions"]');
        if (moreBtn) {
            moreBtn.click(); await randomDelay(400, 800);
            const blockBtn = document.querySelector('[data-testid="block"]');
            if (blockBtn) {
                blockBtn.click(); await randomDelay(400, 800);
                const confirm = document.querySelector('[data-testid$="Confirm"]');
                if (confirm) {
                    confirm.click();
                    logToOverlay(overlay, `Blocked @${current.handle}`, "#17bf63");
                    await addBlockLog(current.handle, name, bio, current.tweetUrl, current.reason);
                    state.blockedInThisSession++;
                }
            }
        }
    } catch (e) {}
    const remaining = state.blockQueue.slice(1);
    const settings = await chrome.storage.local.get({ maxBlocksPerScan: 10 });
    if (remaining.length > 0 && state.blockedInThisSession < settings.maxBlocksPerScan) {
        await chrome.storage.local.set({ blockQueue: remaining, blockedInThisSession: state.blockedInThisSession });
        await randomDelay(1000, 2000);
        window.location.href = `https://x.com/${remaining[0].handle}`;
    } else {
        logToOverlay(overlay, "Finished. Returning to timeline...", "#1d9bf0");
        await chrome.storage.local.set({ isAutoBlocking: false, blockQueue: [] });
        releaseWakeLock();
        await sleep(2000);
        window.location.href = state.originalTimelineUrl;
    }
}

async function createDebugOverlay() {
  let div = document.getElementById('antiblue-debug-overlay');
  if (div) return div;
  div = document.createElement('div');
  div.id = 'antiblue-debug-overlay';
  div.style.cssText = `position: fixed; bottom: 20px; right: 20px; width: 450px; height: 600px; background: rgba(15, 20, 25, 0.98); color: #fff; padding: 15px; border-radius: 12px; font-family: -apple-system, sans-serif; font-size: 12px; z-index: 10000; overflow: hidden; border: 1px solid #333; box-shadow: 0 8px 24px rgba(0,0,0,0.3); display: flex; flex-direction: column;`;
  div.innerHTML = `
    <div style="font-weight: bold; border-bottom: 1px solid #333; margin-bottom: 10px; padding-bottom: 10px; color: #1d9bf0; display: flex; justify-content: space-between; align-items: center;">
      <span>AntiBlue</span>
      <div style="display: flex; align-items: center; gap: 10px;">
        <span id="debug-stats" style="color: #71767b; font-weight: normal; font-size: 11px;">Ready</span>
        <button id="close-debug-overlay" style="background: none; border: none; color: #71767b; cursor: pointer; font-size: 16px;">&times;</button>
      </div>
    </div>
    <div style="display: flex; gap: 5px; margin-bottom: 10px;">
      <button class="antiblue-tab-btn active" data-tab="blocks" style="flex:1; background:#333; color:white; border:none; padding:5px; border-radius:4px; cursor:pointer; font-size:11px;">Blocks</button>
      <button class="antiblue-tab-btn" data-tab="logs" style="flex:1; background:#111; color:#71767b; border:none; padding:5px; border-radius:4px; cursor:pointer; font-size:11px;">Logs</button>
    </div>
    <div id="debug-status" style="margin-bottom: 10px; font-weight: 500;">Ready...</div>
    <div id="tab-blocks" class="antiblue-tab-content" style="flex: 1; overflow: hidden;"></div>
    <div id="tab-logs" class="antiblue-tab-content" style="flex: 1; overflow: auto; display: none; padding-right: 5px; font-family: monospace; font-size: 11px; white-space: nowrap;"></div>
  `;
  document.body.appendChild(div);
  const data = await chrome.storage.local.get({ currentSessionLogs: [] });
  const logsArea = div.querySelector('#tab-logs');
  data.currentSessionLogs.forEach(log => {
      const msgDiv = document.createElement('div');
      msgDiv.style.color = log.color; msgDiv.style.marginBottom = '6px';
      msgDiv.innerHTML = `<span style="color: #71767b;">[${log.time}]</span> ${log.message}`;
      logsArea.appendChild(msgDiv);
  });
  logsArea.scrollTop = logsArea.scrollHeight;
  div.querySelectorAll('.antiblue-tab-btn').forEach(btn => { btn.onclick = () => switchTab(div, btn.dataset.tab); });
  div.querySelector('#close-debug-overlay').onclick = () => { globalAbort = true; chrome.storage.local.set({ isAutoBlocking: false }); releaseWakeLock(); div.remove(); };
  return div;
}

function switchTab(overlay, tabName) {
    overlay.querySelectorAll('.antiblue-tab-btn').forEach(btn => {
        if (btn.dataset.tab === tabName) {
            btn.style.background = '#333'; btn.style.color = 'white'; btn.classList.add('active');
        } else {
            btn.style.background = '#111'; btn.style.color = '#71767b'; btn.classList.remove('active');
        }
    });
    overlay.querySelectorAll('.antiblue-tab-content').forEach(content => {
        content.style.display = content.id === `tab-${tabName}` ? 'block' : 'none';
    });
}

function updateDebugOverlay(overlay, status, stats) {
  overlay.querySelector('#debug-status').textContent = status;
  overlay.querySelector('#debug-stats').textContent = stats;
}

async function logToOverlay(overlay, message, color = "#eff3f4") {
  const logContainer = overlay.querySelector('#tab-logs');
  const time = new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  if (logContainer) {
    const msgDiv = document.createElement('div');
    msgDiv.style.color = color; msgDiv.style.marginBottom = '6px';
    msgDiv.innerHTML = `<span style="color: #71767b;">[${time}]</span> ${message}`;
    logContainer.appendChild(msgDiv); logContainer.scrollTop = logContainer.scrollHeight;
  }
  const data = await chrome.storage.local.get({ currentSessionLogs: [] });
  const updatedLogs = [...data.currentSessionLogs, { time, message, color }];
  await chrome.storage.local.set({ currentSessionLogs: updatedLogs });
}

async function addBlockLog(handle, name, bio, tweetUrl, reason) {
  const data = await chrome.storage.local.get({ blockLogs: [] });
  const updatedLogs = [{ timestamp: new Date().toLocaleString(), handle, name, bio, tweetUrl, reason }, ...data.blockLogs].slice(0, 100);
  await chrome.storage.local.set({ blockLogs: updatedLogs });
}

async function processUnblock(handle) {
    const overlay = await createDebugOverlay();
    switchTab(overlay, 'logs');
    logToOverlay(overlay, `Starting auto-unblock for @${handle}...`, "#ffd400");
    await randomDelay(2000, 3000);
    try {
        let unblockBtn = document.querySelector('[data-testid$="-unblock"]');
        if (!unblockBtn) {
            const moreBtn = document.querySelector('[data-testid="userActions"]');
            if (moreBtn) { moreBtn.click(); await randomDelay(500, 800); unblockBtn = document.querySelector('[data-testid="block"]'); }
        }
        if (unblockBtn) {
            unblockBtn.click(); await randomDelay(500, 800);
            const confirm = document.querySelector('[data-testid$="Confirm"]');
            if (confirm) confirm.click();
            logToOverlay(overlay, `Successfully unblocked @${handle}`, "#17bf63");
        } else { logToOverlay(overlay, "Unblock button not found.", "#ffd400"); }
    } catch (e) { logToOverlay(overlay, `Unblock failed: ${e.message}`, "#f4212e"); }
    finally {
        await chrome.storage.local.set({ isAutoUnblocking: false, unblockTarget: null });
        logToOverlay(overlay, "Finishing up...", "#71767b");
        await sleep(2000); overlay.remove();
    }
}

function addStopButtonToOverlay(overlay) {
    if (document.getElementById('antiblue-stop-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'antiblue-stop-btn';
    btn.textContent = "Stop";
    btn.style.cssText = 'background: #f4212e; color: white; border: none; border-radius: 4px; padding: 2px 8px; font-size: 11px; cursor: pointer; font-weight: bold; margin-left: 10px;';
    overlay.querySelector('#debug-stats').parentElement.appendChild(btn);
    btn.onclick = async () => {
        await chrome.storage.local.set({ abortRequested: true, isAutoBlocking: false });
        releaseWakeLock();
        logToOverlay(overlay, "Stop signal sent. Returning soon...", "#ffd400");
    };
}
