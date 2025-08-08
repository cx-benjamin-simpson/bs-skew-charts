// Logging helper
const log = (...args) => console.log('[bs-sidepanel]', ...args);

// Enable the side panel across all sites
async function enableSidePanel(tabId) {
  if (!chrome.sidePanel || !chrome.sidePanel.setOptions) {
    log('sidePanel.setOptions not available');
    return;
  }
  try {
    await chrome.sidePanel.setOptions({ tabId, path: 'sidepanel.html' });
    log('setOptions ok for tab', tabId);
  } catch (e) {
    console.warn('[bs-sidepanel] setOptions failed for tab', tabId, e);
  }
}

// On install, set default options for the side panel and let action click open it automatically
chrome.runtime.onInstalled.addListener(async () => {
  log('onInstalled');
  if (chrome.sidePanel) {
    try {
      if (chrome.sidePanel.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
        log('setPanelBehavior openPanelOnActionClick enabled');
      } else {
        log('setPanelBehavior not available');
      }
      if (chrome.sidePanel.setOptions) {
        await chrome.sidePanel.setOptions({ path: 'sidepanel.html' });
        log('default path set');
      } else {
        log('sidePanel.setOptions not available');
      }
    } catch (e) {
      console.warn('[bs-sidepanel] init behavior failed:', e);
    }
  } else {
    log('chrome.sidePanel not available');
  }
});

// Also initialize on browser startup (service worker revived)
chrome.runtime.onStartup?.addListener(async () => {
  log('onStartup');
  try {
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      log('setPanelBehavior re-applied');
    }
    if (chrome.sidePanel?.setOptions) {
      await chrome.sidePanel.setOptions({ path: 'sidepanel.html' });
      log('default path re-applied');
    }
  } catch (e) {
    console.warn('[bs-sidepanel] startup init failed:', e);
  }
});

// Keep side panel path set as tabs change (harmless if already set)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo?.status === 'loading' || changeInfo?.status === 'complete' || changeInfo?.url) {
    log('tabs.onUpdated', { tabId, status: changeInfo?.status, url: tab?.url || changeInfo?.url });
  }
  await enableSidePanel(tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  log('tabs.onActivated', { tabId });
  await enableSidePanel(tabId);
});

// Simple IndexedDB wrapper
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('bs-skew-charts', 1);
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('samples')) {
        const store = db.createObjectStore('samples', { keyPath: 'id', autoIncrement: true });
        store.createIndex('by_ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function addSample(sample) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('samples', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore('samples').add(sample);
    });
  } catch (e) {
    console.warn('Failed to persist sample', e);
  }
}

// Broadcast live updates to any listeners (e.g., side panel)
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bs-stream') : null;

function broadcast(sample) {
  try { bc?.postMessage(sample); } catch {}
}

// Listen for long-lived ports from content scripts
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'bs-stream') return;
  port.onMessage.addListener(async (msg) => {
    if (msg?.type === 'sample' && Number.isFinite(msg.value)) {
      await addSample({ ts: msg.ts || Date.now(), value: msg.value });
      broadcast({ ts: msg.ts || Date.now(), value: msg.value });
    }
  });
});

// Fallback for one-off messages
chrome.runtime.onMessage.addListener((msg, _sender, _sendResponse) => {
  if (msg?.type === 'sample' && Number.isFinite(msg.value)) {
    addSample({ ts: msg.ts || Date.now(), value: msg.value });
    broadcast({ ts: msg.ts || Date.now(), value: msg.value });
  }
});

// Log action clicks and provide manual open fallback if behavior API missing
chrome.action.onClicked.addListener(async (tab) => {
  log('action.onClicked', { tabId: tab?.id, url: tab?.url, hasSidePanel: !!chrome.sidePanel });
  if (!tab || tab.id == null) return;

  try {
    await enableSidePanel(tab.id);

    if (chrome.sidePanel?.setPanelBehavior) {
      log('panel behavior should open the panel automatically');
      // Nothing else to do; Chrome will open it
    } else if (chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ tabId: tab.id });
      log('manual open() invoked');
    } else {
      // Hard fallback: open our panel page in a popup window
      const url = chrome.runtime.getURL('sidepanel.html');
      log('sidePanel API unavailable; opening popup window instead', { url });
      try {
        await chrome.windows.create({ url, type: 'popup', width: 420, height: 700, focused: true });
      } catch (e) {
        console.warn('[bs-sidepanel] windows.create failed:', e);
      }
    }
  } catch (e) {
    console.warn('[bs-sidepanel] action click handling failed:', e);
  }
});
