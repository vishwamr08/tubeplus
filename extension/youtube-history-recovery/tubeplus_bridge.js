/* TubePlus Bridge Content Script (MV3)
 * Relays automatic local watch-history sync events between the TubePlus extension
 * service worker and the open TubePlus web app via window.postMessage.
 * Zero cookies, zero passwords, strictly origin-scoped.
 */
(() => {
  if (window.__tubeplusBridgeLoaded) return;
  window.__tubeplusBridgeLoaded = true;

  const BRIDGE_SOURCE = 'tubeplus-extension-bridge';
  const PAGE_SOURCE = 'tubeplus-web-app';
  const pendingAcks = new Map();

  function postToPage(type, payload = {}) {
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type,
        version: '2.0.0',
        ...payload,
      },
      window.location.origin,
    );
  }

  // Receive acks or status requests from TubePlus React app
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== PAGE_SOURCE || !data.type) return;

    if (data.type === 'TUBEPLUS_EVENTS_ACK' && data.syncId) {
      const resolver = pendingAcks.get(data.syncId);
      if (resolver) {
        pendingAcks.delete(data.syncId);
        resolver(data);
      }
      return;
    }

    if (data.type === 'TUBEPLUS_APP_READY') {
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_BRIDGE_READY' }, (res) => {
        if (chrome.runtime.lastError) return;
        postToPage('BRIDGE_CONNECTED', { status: res?.status || null });
      });
      return;
    }

    if (data.type === 'TUBEPLUS_REQUEST_SYNC') {
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_TRIGGER_FLUSH' }).catch(() => {});
    }
  });

  // Receive event batches & live status from MV3 background service worker
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'TUBEPLUS_BRIDGE_EVENTS') {
      const syncId = msg.syncId || `ack_${Date.now()}`;
      const timer = setTimeout(() => {
        if (pendingAcks.has(syncId)) {
          pendingAcks.delete(syncId);
          sendResponse({ ok: false, error: 'Page ack timeout' });
        }
      }, 8000);

      pendingAcks.set(syncId, (ack) => {
        clearTimeout(timer);
        sendResponse({ ok: true, added: ack.added || 0, duplicatesSkipped: ack.duplicatesSkipped || 0 });
      });

      postToPage('SYNC_EVENTS', {
        syncId,
        sentAtMs: msg.sentAtMs || Date.now(),
        entries: msg.entries || [],
      });
      return true;
    }

    if (msg.type === 'TUBEPLUS_BRIDGE_STATUS') {
      postToPage('SYNC_STATUS', { status: msg.status || null });
      sendResponse({ ok: true });
    }
  });

  // Announce readiness immediately so any queued events flush in sub-second time!
  chrome.runtime.sendMessage({ type: 'TUBEPLUS_BRIDGE_READY' }, (res) => {
    if (chrome.runtime.lastError) return;
    postToPage('BRIDGE_CONNECTED', { status: res?.status || null });
  });
})();
