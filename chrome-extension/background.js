const DEFAULT_SERVER_URL = 'https://ecom-tau-pearl.vercel.app';

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(['serverUrl', 'autoSync']);
  const patch = {};
  if (!existing.serverUrl) patch.serverUrl = DEFAULT_SERVER_URL;
  if (typeof existing.autoSync !== 'boolean') patch.autoSync = true;
  if (Object.keys(patch).length) await chrome.storage.sync.set(patch);
});

async function getConfig() {
  const data = await chrome.storage.sync.get(['serverUrl', 'syncKey', 'autoSync']);
  return {
    serverUrl: (data.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, ''),
    syncKey: (data.syncKey || '').trim(),
    autoSync: data.autoSync !== false,
  };
}

async function apiRequest(path, init = {}) {
  const { serverUrl, syncKey } = await getConfig();
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (syncKey) headers['Authorization'] = `Bearer ${syncKey}`;

  const res = await fetch(`${serverUrl}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'PING') {
    apiRequest('/api/inbox-orders/label-sync', { method: 'GET' })
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg?.type === 'SYNC_CHATS') {
    apiRequest('/api/inbox-orders/label-sync', {
      method: 'POST',
      body: JSON.stringify({
        date: msg.date || undefined,
        labelName: msg.labelName || undefined,
        chats: msg.chats || [],
        dryRun: msg.dryRun === true,
        force: msg.force === true,
      }),
    })
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
