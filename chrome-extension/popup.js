const DEFAULT_SERVER_URL = 'https://ecom-tau-pearl.vercel.app';

const $ = (id) => document.getElementById(id);

let currentTabId = null;
let inboxState = null;

function todayDhakaYmd() {
  const now = new Date(Date.now() + 6 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

async function pingServer() {
  const badge = $('conn-badge');
  badge.textContent = 'Checking connection…';
  badge.style.color = '#68707a';
  const res = await chrome.runtime.sendMessage({ type: 'PING' });
  if (res?.ok) {
    badge.textContent = 'Connected to ThreadOps ✓';
    badge.style.color = '#16864d';
    return true;
  }
  badge.textContent = res?.error || 'Not connected — open ⚙ Settings';
  badge.style.color = '#c23a3a';
  return false;
}

function renderResult(data, errorMsg) {
  const box = $('result-box');
  box.classList.remove('hidden', 'ok', 'err');
  if (errorMsg) {
    box.classList.add('err');
    box.textContent = errorMsg;
    return;
  }
  if (!data) {
    box.classList.add('hidden');
    return;
  }
  const matched = data.matched?.length || 0;
  const skipped = data.skipped?.length || 0;
  const unmatched = data.unmatched || [];
  box.classList.add(unmatched.length && !matched && !skipped ? 'err' : 'ok');

  const parts = [];
  if (matched) parts.push(`${matched} synced`);
  if (skipped) parts.push(`${skipped} already synced`);
  if (unmatched.length) parts.push(`${unmatched.length} not matched`);
  box.innerHTML = '';
  const head = document.createElement('div');
  head.textContent = parts.join(' · ') || 'Nothing changed.';
  box.appendChild(head);

  if (unmatched.length) {
    const ul = document.createElement('ul');
    ul.className = 'unmatched-list';
    for (const u of unmatched.slice(0, 8)) {
      const li = document.createElement('li');
      li.textContent = `${u.name}: ${u.reason}`;
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
}

async function runSync(date, chats) {
  const btnList = $('sync-list');
  const btnChips = $('sync-chips');
  btnList.disabled = true;
  btnChips.disabled = true;
  renderResult(null, null);

  try {
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_CHATS', date, chats });
    if (!res?.ok) {
      renderResult(null, res?.error || 'Could not sync');
      return;
    }
    renderResult(res.data, null);
    if (currentTabId && res.data?.matched?.length) {
      chrome.tabs.sendMessage(currentTabId, {
        type: 'SHOW_TOAST',
        text: `Synced ${res.data.matched.length} chat${res.data.matched.length === 1 ? '' : 's'} to ThreadOps ✓`,
      }).catch(() => {});
    }
  } finally {
    btnList.disabled = false;
    btnChips.disabled = false;
  }
}

async function init() {
  const stored = await chrome.storage.sync.get(['serverUrl', 'syncKey', 'autoSync']);
  $('server-url').value = stored.serverUrl || DEFAULT_SERVER_URL;
  $('sync-key').value = stored.syncKey || '';
  $('auto-sync').checked = stored.autoSync !== false;

  const connected = await pingServer();
  if (!connected && !stored.syncKey) {
    $('settings-panel').classList.remove('hidden');
  }

  $('toggle-settings').addEventListener('click', () => {
    $('settings-panel').classList.toggle('hidden');
  });

  $('save-settings').addEventListener('click', async () => {
    const serverUrl = $('server-url').value.trim().replace(/\/+$/, '') || DEFAULT_SERVER_URL;
    const syncKey = $('sync-key').value.trim();
    await chrome.storage.sync.set({ serverUrl, syncKey });
    const status = $('settings-status');
    status.textContent = 'Testing…';
    status.className = 'status';
    const ok = await pingServer();
    status.textContent = ok ? 'Saved & connected ✓' : 'Saved, check key/login';
    status.className = `status ${ok ? 'ok' : 'err'}`;
  });

  $('auto-sync').addEventListener('change', async (e) => {
    await chrome.storage.sync.set({ autoSync: e.target.checked });
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id || null;
  if (!tab?.url?.includes('business.facebook.com/latest/inbox')) {
    $('not-inbox').classList.remove('hidden');
    return;
  }

  try {
    inboxState = await chrome.tabs.sendMessage(tab.id, { type: 'READ_STATE' });
  } catch {
    $('not-inbox').classList.remove('hidden');
    $('not-inbox').querySelector('p').textContent = 'Reload the Business Suite Inbox tab once after installing the extension.';
    return;
  }

  if (!inboxState?.onInbox) {
    $('not-inbox').classList.remove('hidden');
    return;
  }

  $('inbox-panel').classList.remove('hidden');
  const rows = inboxState.rows || [];
  $('row-count').textContent = `${rows.length} chat${rows.length === 1 ? '' : 's'} visible`;

  if (inboxState.activeFilterDate) {
    $('filter-pill').textContent = `Filter: ${inboxState.activeFilterLabel}`;
    $('filter-pill').classList.remove('hidden');
    $('target-date').value = inboxState.activeFilterDate;
  } else {
    $('target-date').value = todayDhakaYmd();
  }

  const chipRows = rows.filter((r) => r.labelDates?.length);
  if (chipRows.length) {
    $('sync-chips').classList.remove('hidden');
    $('sync-chips').textContent = `Sync ${chipRows.length} row${chipRows.length === 1 ? '' : 's'} with visible date labels`;
  }

  $('sync-list').addEventListener('click', () => {
    const date = $('target-date').value;
    if (!date) return renderResult(null, 'Pick a date first');
    if (!rows.length) return renderResult(null, 'No chats visible in Business Suite');
    runSync(date, rows.map(({ platform, name, snippet, time, threadId }) => ({ platform, name, snippet, time, threadId })));
  });

  $('sync-chips').addEventListener('click', () => {
    const payload = chipRows.map((r) => ({
      platform: r.platform,
      name: r.name,
      snippet: r.snippet,
      time: r.time,
      threadId: r.threadId,
      date: r.labelDates.at(-1).date,
    }));
    runSync(null, payload);
  });
}

init();
