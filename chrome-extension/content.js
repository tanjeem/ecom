(() => {
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const STANDARD_FILTERS = new Set(['unread', 'priority', 'ad replies', 'follow up']);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const MAX_FUTURE_LABEL_MS = 30 * 24 * 3600_000;

  function pickYear(month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const now = Date.now();
    const y = new Date(now).getUTCFullYear();
    let best = null;
    let bestGap = Infinity;
    for (const year of [y - 1, y, y + 1]) {
      const d = new Date(Date.UTC(year, month - 1, day));
      if (d.getUTCMonth() !== month - 1) continue;
      if (d.getTime() - now > MAX_FUTURE_LABEL_MS) continue;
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

  function findListScroller() {
    for (const abbr of document.querySelectorAll('abbr[data-utime]')) {
      const row = abbr.closest('[role="presentation"]');
      if (!row || !row.querySelector('img[alt="Instagram"], img[alt="Messenger"]')) continue;
      let el = row.parentElement;
      while (el && el !== document.body) {
        if (el.scrollHeight > el.clientHeight + 20) {
          const oy = getComputedStyle(el).overflowY;
          if (oy === 'auto' || oy === 'scroll') return el;
        }
        el = el.parentElement;
      }
      break;
    }
    return null;
  }

  // Business Suite virtualizes its chat list (~12 rows in DOM at once).
  // Sweeping the scroll container mounts all rows so none are missed.
  async function collectAllRows({ maxSteps = 25, allowLazy = true } = {}) {
    const bag = new Map();
    const merge = (list) => {
      for (const r of list) {
        const key = `${r.platform}|${r.name}|${r.time || ''}`;
        const prev = bag.get(key);
        if (!prev || (!prev.threadId && r.threadId)) bag.set(key, r);
      }
    };

    merge(readVisibleRows());
    const scroller = findListScroller();
    if (!scroller) return [...bag.values()];

    const origTop = scroller.scrollTop;
    const stepSize = Math.max(240, Math.floor(scroller.clientHeight * 0.65));

    try {
      scroller.scrollTop = 0;
      await wait(140);
      merge(readVisibleRows());

      let pos = 0;
      for (let i = 0; i < maxSteps; i++) {
        const maxTop = scroller.scrollHeight - scroller.clientHeight;
        if (pos >= maxTop) {
          if (allowLazy) {
            // Give Business Suite a moment in case hitting bottom loads more rows
            const prevH = scroller.scrollHeight;
            await wait(550);
            merge(readVisibleRows());
            if (scroller.scrollHeight > prevH + 20) continue;
          }
          break;
        }
        pos = Math.min(maxTop, pos + stepSize);
        scroller.scrollTop = pos;
        await wait(160);
        merge(readVisibleRows());
      }
    } finally {
      scroller.scrollTop = origTop;
    }
    return [...bag.values()];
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
      syncVisibleNow({ manual: true, sweep: true });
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
    const scroller = findListScroller();
    const more = scroller && scroller.scrollHeight > scroller.clientHeight + 20 ? '+' : '';
    const chipped = rows.filter((r) => r.labelDates.length);
    if (filter) {
      setPill(`ThreadOps · Sync ${filter.label} (${rows.length}${more})`);
    } else if (chipped.length) {
      setPill(`ThreadOps · Sync ${chipped.length}${more} dated chat${chipped.length === 1 ? '' : 's'}`);
    } else {
      setPill(`ThreadOps · ${rows.length}${more} chats`);
    }
  }

  // ── Sync engine (auto-sync visible list/chips + live open-chat label) ─────

  const syncedRowKeys = new Set();
  const sweptFilters = new Set();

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

  async function syncRows({ manual = false, sweep = false, overrideDate = null, mode = 'auto' } = {}) {
    if (!location.pathname.includes('/latest/inbox') || syncingNow) {
      return { ok: false, error: 'Already syncing' };
    }
    if (!manual) {
      const { autoSync } = await chrome.storage.sync.get(['autoSync']);
      if (autoSync === false) return { ok: true, data: { matched: [], skipped: [], unmatched: [] } };
    }

    const filter = readActiveFilter();
    const shouldSweep = sweep || (!!filter && !sweptFilters.has(filter.date));
    if (filter) sweptFilters.add(filter.date);

    syncingNow = true;
    if (shouldSweep) setPill('ThreadOps · Reading full list…');
    try {
      const rows = shouldSweep
        ? await collectAllRows({ maxSteps: manual ? 30 : 10, allowLazy: manual })
        : readVisibleRows();

      if (!rows.length) {
        if (manual) showToast('No chats visible in Business Suite', 'err');
        return { ok: false, error: 'No chats visible in Business Suite' };
      }

      const candidates = [];
      for (const r of rows) {
        const targetDate = mode === 'chips'
          ? (r.labelDates.at(-1)?.date || null)
          : (overrideDate || filter?.date || r.labelDates.at(-1)?.date || null);
        if (!targetDate) continue;
        // During background scrolling without an active date filter, ignore very old stale date labels
        if (!manual && !overrideDate && !filter) {
          const ageMs = Date.now() - Date.parse(targetDate);
          if (ageMs > 14 * 864e5 || ageMs < -14 * 864e5) continue;
        }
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
          const msg = filter ? `All ${rows.length} chats already synced ✓` : 'No date labels found — filter by a date label (e.g. Nov 28)';
          showToast(msg, filter ? 'ok' : 'err');
        } else {
          updateIdlePill();
        }
        return { ok: true, data: { matched: [], skipped: rows.map((r) => ({ name: r.name })), unmatched: [] } };
      }

      setPill(`ThreadOps · Syncing ${candidates.length}…`);
      const res = await sendSync(overrideDate || filter?.date || null, candidates.map((c) => c.payload));
      if (!res?.ok) {
        showToast(`ThreadOps: ${res?.error || 'Check extension settings'}`, 'err');
        return res;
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
      return res;
    } finally {
      syncingNow = false;
    }
  }

  function syncVisibleNow(opts) {
    return syncRows(opts);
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

  function scheduleListSync(delay = 900) {
    clearTimeout(listSyncTimer);
    listSyncTimer = setTimeout(() => { syncVisibleNow({ manual: false }); }, delay);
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

    scheduleListSync(900);
  }

  const observer = new MutationObserver(() => {
    clearTimeout(mutateTimer);
    mutateTimer = setTimeout(checkLabelChanges, 300);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });

  // Also capture manual scrolling of the virtualized chat list
  document.addEventListener('scroll', () => {
    if (!location.pathname.includes('/latest/inbox') || syncingNow) return;
    scheduleListSync(500);
  }, true);

  setTimeout(checkLabelChanges, 1200);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'READ_STATE') {
      const onInbox = location.pathname.includes('/latest/inbox');
      const filter = onInbox ? readActiveFilter() : null;
      const rows = onInbox ? readVisibleRows() : [];
      const openChat = onInbox ? readOpenChat() : null;
      const scroller = onInbox ? findListScroller() : null;
      const hasMore = !!(scroller && scroller.scrollHeight > scroller.clientHeight + 20);
      sendResponse({
        onInbox,
        activeFilterLabel: filter?.label || null,
        activeFilterDate: filter?.date || null,
        rows,
        hasMore,
        openChat,
      });
      return;
    }
    if (msg?.type === 'SYNC_FROM_POPUP') {
      syncRows({ manual: true, sweep: true, overrideDate: msg.date || null, mode: msg.mode || 'auto' })
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err?.message || 'Sync failed' }));
      return true;
    }
    if (msg?.type === 'SHOW_TOAST') {
      showToast(msg.text, msg.kind);
    }
  });
})();
