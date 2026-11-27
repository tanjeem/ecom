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

  // ── Non-intrusive toast notification inside Business Suite ────────────────

  let toastTimer = null;
  function showToast(text, kind = 'ok') {
    let el = document.getElementById('threadops-sync-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'threadops-sync-toast';
      Object.assign(el.style, {
        position: 'fixed',
        right: '20px',
        bottom: '20px',
        zIndex: '2147483647',
        padding: '10px 14px',
        borderRadius: '10px',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '13px',
        fontWeight: '600',
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
        transition: 'opacity 0.2s ease',
        maxWidth: '340px',
      });
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.background = kind === 'err' ? '#991b1b' : '#5b21b6';
    el.style.color = '#fff';
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (el) el.style.opacity = '0'; }, 3800);
  }

  // ── Live auto-sync when a date label is added to the open chat ────────────

  let activeThreadKey = null;
  let settledThreadKey = null;
  let settleTimer = null;
  let knownLabels = new Set();
  let mutateTimer = null;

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

    chrome.runtime.sendMessage({ type: 'SYNC_CHATS', date, chats: [payload] }, (res) => {
      if (chrome.runtime.lastError) return;
      if (!res?.ok) {
        showToast(`ThreadOps: ${res?.error || 'Could not sync'}`, 'err');
        return;
      }
      const d = res.data;
      if (d?.matched?.length) {
        showToast(`Synced ${open.name} → ${label} on ThreadOps ✓`);
      } else if (d?.unmatched?.length) {
        showToast(`ThreadOps couldn't match ${open.name} (${d.unmatched[0].reason})`, 'err');
      }
    });
  }

  function checkLabelChanges() {
    if (!location.pathname.includes('/latest/inbox')) return;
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
      return;
    }

    if (settledThreadKey !== key) {
      for (const l of open.labels) knownLabels.add(l);
      return;
    }

    for (const l of open.labels) {
      if (knownLabels.has(l)) continue;
      knownLabels.add(l);
      const date = parseLabelDate(l);
      if (date && open.name) {
        syncSingleLabel(open, l, date);
      }
    }
  }

  const observer = new MutationObserver(() => {
    clearTimeout(mutateTimer);
    mutateTimer = setTimeout(checkLabelChanges, 250);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });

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
