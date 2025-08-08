// Content script injected on https://app.bigshort.com/*
(function () {
  const XPATH = 
    '/html/body/div[1]/div[1]/main/div[1]/div[1]/div/div[2]/div[2]/div[3]/div[3]/span[1]';

  // Debounce/stability settings
  const STABLE_MS = 750;      // value must remain unchanged for this long
  const MIN_EMIT_MS = 1000;   // minimum time between emissions
  const POLL_MS = 250;        // periodic check cadence

  // Keep the service worker awake while streaming by using a long-lived port
  let port = null;
  function ensurePort() {
    if (!port) {
      try {
        port = chrome.runtime.connect({ name: 'bs-stream' });
        port.onDisconnect.addListener(() => {
          port = null;
          // Try to reconnect shortly
          setTimeout(ensurePort, 2000);
        });
      } catch (e) {
        // Retry later if connect fails
        setTimeout(ensurePort, 2000);
      }
    }
  }
  ensurePort();

  function sendSample(value) {
    const sample = { type: 'sample', ts: Date.now(), value };
    if (port) {
      try { port.postMessage(sample); return; } catch {}
    }
    // Fallback if port not available
    try { chrome.runtime.sendMessage(sample); } catch {}
  }

  function getNodeByXPath(xpath) {
    try {
      const result = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return result.singleNodeValue || null;
    } catch (e) {
      return null;
    }
  }

  function parseNumeric(text) {
    if (!text) return null;
    // Normalize common dashes and whitespace artifacts
    const t = String(text).replace(/[\u2012-\u2015\s]/g, '');
    const cleaned = t.replace(/[^0-9+\-\.]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  let targetNode = null;
  let nodeObserver = null;

  // Stability/emit state
  let candidateValue = undefined;
  let candidateSince = 0;
  let lastEmittedValue = undefined;
  let lastEmitTs = 0;

  function consider(value) {
    if (value == null) return;
    const now = Date.now();

    if (candidateValue !== value) {
      candidateValue = value;
      candidateSince = now;
      return;
    }

    // Same candidate value; check stability and rate limit
    if (lastEmittedValue === value) return; // no change since last emit
    if (now - candidateSince < STABLE_MS) return; // not stable long enough
    if (now - lastEmitTs < MIN_EMIT_MS) return; // too soon

    lastEmittedValue = value;
    lastEmitTs = now;
    sendSample(value);
  }

  function handleValueUpdate() {
    if (!targetNode) return;
    consider(parseNumeric(targetNode.textContent));
  }

  function observeTarget(node) {
    if (nodeObserver) nodeObserver.disconnect();
    nodeObserver = new MutationObserver(handleValueUpdate);
    nodeObserver.observe(node, {
      characterData: true,
      subtree: true,
      childList: true,
    });
    // Initial read
    handleValueUpdate();
  }

  function locateAndObserve() {
    const found = getNodeByXPath(XPATH);
    if (found !== targetNode) {
      targetNode = found;
      if (targetNode) observeTarget(targetNode);
    }
  }

  // Periodic poll to catch changes that might not fire characterData mutations
  setInterval(() => {
    if (targetNode) handleValueUpdate();
  }, POLL_MS);

  // Try to find the node periodically (handles SPA route changes)
  setInterval(locateAndObserve, 1000);

  // Also observe the whole document for structure changes to re-locate the node sooner
  const docObserver = new MutationObserver(locateAndObserve);
  docObserver.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true,
  });
})();
