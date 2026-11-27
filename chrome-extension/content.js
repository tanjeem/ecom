(() => {
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const STANDARD_FILTERS = new Set(['unread', 'priority', 'ad replies', 'follow up']);

  function pickYear(month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const now = Date.now();
    const y = new Date(now).getUTCFullYear();
    let best = null;
    let bestGap = Infinity;
    for (const year of [y - 1, y, y + 1]) {
      const d = new Date(Date.UTC(year, month - 1, day));
      if (d.getUTCMonth() !== month - 1) continue;
      const gap = Math.abs(d.getTime() - now);
      if (gap < bestGap) { bestGap = gap; best = d.toISOString().slice(0, 10); }
    }
    return best;
  }

  function parseLabelDate(name) {
    const t = String(name || '').replace(/\u200b/g, '').trim();
    if (!t || !/\d/.test(t) || t.length > 20) return null;
    const full = t.match(new RegExp(`^(\\d{1,2})\\s*${MONTH_RE}\\s*'?(\\d{2}|\\d{4})$`, 'i'));
    if (full) {
      const year = full[3].length === 2 ? 2000 + Number(full[3]) : Number(full[3]);
      const month = MONTHS.indexOf(full[2].slice(0, 3).toLowerCase()) + 1;
      const d = new Date(Date.UTC(year, month - 1, Number(full[1])));
      return d.getUTCMonth() === month - 1 ? d.toISOString().slice(0, 10) : null;
    }
    const clean = t.replace(/^#/, '');
    let m = clean.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-./]*${MONTH_RE}$`, 'i'));
    if (m) return pickYear(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1]));
    m = clean.match(new RegExp(`^${MONTH_RE}[\\s\\-./]*(\\d{1,2})(?:st|nd|rd|th)?$`, 'i'));
    if (m) return pickYear(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2]));
    m = clean.match(/^(\d{1,2})[\-./](\d{1,2})$/);
    if (m) return pickYear(Number(m[2]), Number(m[1]));
    return null;
  }

  function cleanText(s) {
    return String(s || '').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
  }

  function urlSelection() {
    const sp = new URLSearchParams(location.search);
    const id = sp.get('selected_item_id') || '';
    const tt = sp.get('thread_type') || '';
    const platform = tt === 'IG_MESSAGE' ? 'instagram' : tt === 'FB_MESSAGE' ? 'messenger' : 'unknown';
    return { threadId: /^\d{5,60}$/.test(id) ? id : null, platform };
  }

  function readOpenChat() {
    const { threadId, platform } = urlSelection();
    let name = '';
    const cardHeading = document.querySelector('[data-pagelet="BusinessCometInboxContextCardInnerContainer"] [role="heading"]');
    if (cardHeading) name = cleanText(cardHeading.textContent);
    if (!name) {
      const header = document.querySelector('[data-pagelet="BizInboxDetailViewHeaderSectionWrapper"]');
      if (header) {
        const w = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const t = cleanText(n.nodeValue);
          if (t) { name = t; break; }
        }
      }
    }

    const labels = [];
    const headings = document.querySelectorAll('[role="heading"]');
    for (const h of headings) {
      if (cleanText(h.textContent) !== 'Labels') continue;
      const box = h.parentElement;
      if (!box) continue;
      for (const btn of box.querySelectorAll('[role="button"][aria-label]')) {
        if (!btn.querySelector('[aria-label="clearLabel"]')) continue;
        const lbl = cleanText(btn.getAttribute('aria-label'));
        if (lbl && !labels.includes(lbl)) labels.push(lbl);
      }
      if (labels.length || box.querySelector('input[placeholder="Add label"]')) break;
    }

    return { threadId, platform, name, labels };
  }

  function readVisibleRows() {
    const open = readOpenChat();
    const rows = [];
    const seen = new Set();

    for (const abbr of document.querySelectorAll('abbr[data-utime]')) {
      const time = Number(abbr.getAttribute('data-utime'));
      if (!Number.isFinite(time) || time < 1e9) continue;
      const row = abbr.closest('[role="presentation"]');
      if (!row || seen.has(row)) continue;

      const igImg = row.querySelector('img[alt="Instagram"]');
      const fbImg = row.querySelector('img[alt="Messenger"]');
      if (!igImg && !fbImg) continue;
      seen.add(row);

      const platform = igImg ? 'instagram' : 'messenger';
      const timeWrap = abbr.parentElement;
      const before = [];
      const after = [];

      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const el = node.parentElement;
        if (!el) continue;
        if (timeWrap && timeWrap.contains(el)) continue;
        if (el.closest('[role="grid"]') || el.closest('[aria-label="clearLabel"]')) continue;
        const t = cleanText(node.nodeValue);
        if (!t) continue;
        const pos = abbr.compareDocumentPosition(node);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) after.push(t);
        else before.push(t);
      }

      const titleEl = row.querySelector('[data-surface*="thread_title"]');
      const name = cleanText(titleEl?.textContent) || before[0] || '';
      if (!name) continue;
      const snippet = before.find((t, idx) => (titleEl ? t !== name : idx > 0)) || '';
      const labels = after.filter((t) => !/^\+\d+\s+more$/i.test(t));
      const labelDates = labels
        .map((label) => ({ label, date: parseLabelDate(label) }))
        .filter((x) => !!x.date);

      const isOpen = open.threadId && open.name && open.name === name && (open.platform === 'unknown' || open.platform === platform);
      rows.push({
        platform,
        name,
        snippet,
        time,
        threadId: isOpen ? open.threadId : null,
        labels,
        labelDates,
      });
    }
    return rows;
  }

  function readActiveFilter() {
    const bar = document.querySelector('[data-surface*="quick_filters"]');
    if (!bar) return null;
    const w = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = w.nextNode())) {
      const t = cleanText(node.nodeValue);
      if (!t || STANDARD_FILTERS.has(t.toLowerCase())) continue;
      const date = parseLabelDate(t);
      if (date) return { label: t, date };
    }
    return null;
  }

  // ── Floating status pill & toast inside Business Suite ────────────────────

  let pillEl = null;
  let toastTimer = null;
  let syncingNow = false;

  function ensurePill() {
    if (!location.pathname.includes('/latest/inbox')) return null;
    if (pillEl && document.body.contains(pillEl)) return pillEl;
    pillEl = document.createElement('button');
    pillEl.id = 'threadops-sync-pill';
    pillEl.type = 'button';
    Object.assign(pillEl.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '2147483647',
      padding: '9px 14px',
      borderRadius: '999px',
      border: '1px solid rgba(255,255,255,0.2)',
      background: '#5b21b6',
      color: '#fff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '12.5px',
      fontWeight: '700',
      boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
      cursor: 'pointer',
      maxWidth: '380px',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
    pillEl.textContent = 'ThreadOps · Sync labels';
    pillEl.addEventListener('click', () => {
      syncVisibleNow({ manual: true });
    });
    document.body.appendChild(pillEl);
    return pillEl;
  }

  function setPill(text, kind = 'idle') {
    const el = ensurePill();
    if (!el) return;
    el.textContent = text;
    el.style.background = kind === 'err' ? '#991b1b' : kind === 'ok' ? '#166534' : '#5b21b6';
  }

  function showToast(text, kind = 'ok') {
    setPill(text, kind);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { updateIdlePill(); }, 4500);
  }

  function updateIdlePill() {
    if (syncingNow || !location.pathname.includes('/latest/inbox')) return;
    const filter = readActiveFilter();
    const rows = readVisibleRows();
    const chipped = rows.filter((r) => r.labelDates.length);
    if (filter) {
      setPill(`ThreadOps · Sync ${filter.label} (${rows.length})`);
    } else if (chipped.length) {
      setPill(`ThreadOps · Sync ${chipped.length} dated chat${chipped.length === 1 ? '' : 's'}`);
    } else {
      setPill(`ThreadOps · ${rows.length} chats`);
    }
  }

  // ── Sync engine (auto-sync visible list/chips + live open-chat label) ─────

  const syncedRowKeys = new Set();

  function sendSync(date, chats) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'SYNC_CHATS', date, chats }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res || { ok: false, error: 'No response' });
      });
    });
  }

  async function syncVisibleNow({ manual = false } = {}) {
    if (!location.pathname.includes('/latest/inbox') || syncingNow) return;
    if (!manual) {
      const { autoSync } = await chrome.storage.sync.get(['autoSync']);
      if (autoSync === false) return;
    }

    const filter = readActiveFilter();
    const rows = readVisibleRows();
    if (!rows.length) {
      if (manual) showToast('No chats visible in Business Suite', 'err');
      return;
    }

    // Build payload: if a date filter is active, every row belongs to that date;
    // otherwise sync rows that visibly display a date label chip.
    const candidates = [];
    for (const r of rows) {
      const targetDate = filter?.date || r.labelDates.at(-1)?.date || null;
      if (!targetDate) continue;
      const key = `${r.platform}|${r.name}|${r.time || ''}|${targetDate}`;
      if (!manual && syncedRowKeys.has(key)) continue;
      candidates.push({
        key,
        payload: {
          platform: r.platform,
          name: r.name,
          snippet: r.snippet,
          time: r.time,
          threadId: r.threadId,
          date: targetDate,
        },
      });
    }

    if (!candidates.length) {
      if (manual) {
        showToast(filter ? `All ${rows.length} chats already synced ✓` : 'No date labels visible — filter by a date label (e.g. Nov 28)', filter ? 'ok' : 'err');
      }
      return;
    }

    syncingNow = true;
    setPill(`ThreadOps · Syncing ${candidates.length}…`);
    try {
      const res = await sendSync(filter?.date || null, candidates.map((c) => c.payload));
      if (!res?.ok) {
        showToast(`ThreadOps: ${res?.error || 'Check extension settings'}`, 'err');
        return;
      }
      for (const c of candidates) syncedRowKeys.add(c.key);
      const d = res.data || {};
      const added = d.matched?.length || 0;
      const kept = d.skipped?.length || 0;
      const miss = d.unmatched?.length || 0;
      const parts = [];
      if (added) parts.push(`${added} synced`);
      if (kept) parts.push(`${kept} up to date`);
      if (miss) parts.push(`${miss} unmatched`);
      showToast(`ThreadOps: ${parts.join(' · ') || 'Done'} ✓`, miss && !added && !kept ? 'err' : 'ok');
    } finally {
      syncingNow = false;
    }
  }

  // ── Live auto-sync when a date label is added to the open chat ────────────

  let activeThreadKey = null;
  let settledThreadKey = null;
  let settleTimer = null;
  let knownLabels = new Set();
  let mutateTimer = null;
  let listSyncTimer = null;

  async function syncSingleLabel(open, label, date) {
    const { autoSync } = await chrome.storage.sync.get(['autoSync']);
    if (autoSync === false) return;

    const rows = readVisibleRows();
    const match = rows.find((r) => r.threadId && r.threadId === open.threadId)
      || rows.find((r) => r.name === open.name && (open.platform === 'unknown' || r.platform === open.platform));

    const payload = {
      platform: match?.platform || open.platform,
      name: open.name,
      snippet: match?.snippet || '',
      time: match?.time || null,
      threadId: open.threadId,
      labelName: label,
      date,
    };
    if (!payload.name) return;

    setPill(`ThreadOps · Syncing ${open.name}…`);
    const res = await sendSync(date, [payload]);
    if (!res?.ok) {
      showToast(`ThreadOps: ${res?.error || 'Could not sync'}`, 'err');
      return;
    }
    const d = res.data || {};
    if (d.matched?.length || d.skipped?.length) {
      syncedRowKeys.add(`${payload.platform}|${payload.name}|${payload.time || ''}|${date}`);
      showToast(`Synced ${open.name} → ${label} ✓`);
    } else if (d.unmatched?.length) {
      showToast(`Couldn't match ${open.name} (${d.unmatched[0].reason})`, 'err');
    }
  }

  function checkLabelChanges() {
    if (!location.pathname.includes('/latest/inbox')) return;
    ensurePill();
    updateIdlePill();

    const open = readOpenChat();
    const key = `${open.threadId || ''}|${open.name}`;

    if (key !== activeThreadKey) {
      activeThreadKey = key;
      settledThreadKey = null;
      knownLabels = new Set(open.labels);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const current = readOpenChat();
        knownLabels = new Set(current.labels);
        settledThreadKey = `${current.threadId || ''}|${current.name}`;
      }, 700);
    } else if (settledThreadKey !== key) {
      for (const l of open.labels) knownLabels.add(l);
    } else {
      for (const l of open.labels) {
        if (knownLabels.has(l)) continue;
        knownLabels.add(l);
        const date = parseLabelDate(l);
        if (date && open.name) {
          syncSingleLabel(open, l, date);
        }
      }
    }

    // Also auto-sync visible filtered / date-chipped rows (e.g. initial load, filter select, or scroll)
    clearTimeout(listSyncTimer);
    listSyncTimer = setTimeout(() => { syncVisibleNow({ manual: false }); }, 900);
  }

  const observer = new MutationObserver(() => {
    clearTimeout(mutateTimer);
    mutateTimer = setTimeout(checkLabelChanges, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });

  // Kick off once on initial page load
  setTimeout(checkLabelChanges, 1200);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'READ_STATE') {
      const onInbox = location.pathname.includes('/latest/inbox');
      const filter = onInbox ? readActiveFilter() : null;
      const rows = onInbox ? readVisibleRows() : [];
      const openChat = onInbox ? readOpenChat() : null;
      sendResponse({
        onInbox,
        activeFilterLabel: filter?.label || null,
        activeFilterDate: filter?.date || null,
        rows,
        openChat,
      });
      return;
    }
    if (msg?.type === 'SHOW_TOAST') {
      showToast(msg.text, msg.kind);
    }
  });
})();
