// ============================================================================
// RelayAI v2 — Upgraded Interactive Prototype Controller
// ============================================================================

const state = {
  currentView: 'today',
  aiMode: 'copilot',
  briefingLang: 'ur',
  briefingPlaying: false,
  briefingExpanded: true,
  promiseTab: 'mine',
  inboxFilter: 'all',
  channelFilter: 'all',
  selectedContactId: 'bilal',
  composerChannel: 'whatsapp',
  composerMode: 'reply', // 'reply' | 'note'
  copilotOpen: true,
  theme: 'light',
  multiPreviews: [],
  simCounter: 0,
  dictating: false,
  wizardStep: 1,
  parsedRoute: null,
  workspaceMode: 'pro', // 'pro' | 'dukan'
  selectedBizType: 'online',
  activeKhataId: null,
  voiceKhataToggle: 0
};

// ============================================================================
// Initialization
// ============================================================================
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openAskAiModal();
    }
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach(m => m.classList.remove('open'));
      closeSlashMenu();
    }
  });

  populateLanguageSelectors();
  renderAll();
});

function populateLanguageSelectors() {
  const toneSel = document.getElementById('toneSelect');
  if (toneSel) {
    toneSel.innerHTML = `
      <option value="match">🌐 Auto: Active AI Language</option>
      <option value="short">⚡ Short & Direct</option>
      ${LANGUAGES.map(l => `<option value="lang:${l.code}">${l.flag} Draft in ${l.native}</option>`).join('')}
    `;
  }
  updateLanguageButtonsUI();
}

function updateLanguageButtonsUI() {
  const meta = getLangMeta(state.briefingLang);
  const gText = document.getElementById('globalLangBtnText');
  if (gText) gText.textContent = `${meta.flag} ${meta.native}`;

  const bBtn = document.getElementById('briefingLangBtn');
  if (bBtn) {
    const isQuick = ['ur', 'en', 'urdu_script', 'ar'].includes(state.briefingLang);
    bBtn.textContent = isQuick ? '🌐 +21 More ▾' : `${meta.flag} ${meta.native} ▾`;
  }

  document.querySelectorAll('.lang-toggle button[data-lang]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === state.briefingLang);
  });
}

function openLangPicker() {
  const search = document.getElementById('langSearchInput');
  if (search) search.value = '';
  renderLangPickerGrid();
  openModal('langPickerModal');
  if (search) setTimeout(() => search.focus(), 50);
}

function renderLangPickerGrid() {
  const q = (document.getElementById('langSearchInput')?.value || '').toLowerCase();
  const grid = document.getElementById('langPickerGrid');
  if (!grid) return;

  const filtered = LANGUAGES.filter(l =>
    l.label.toLowerCase().includes(q) || l.native.toLowerCase().includes(q)
  );

  grid.innerHTML = filtered.map(l => `
    <button class="lang-option-tile ${l.code === state.briefingLang ? 'active' : ''}" onclick="setBriefingLang('${l.code}');closeModal('langPickerModal')">
      <span style="font-size:18px;">${l.flag}</span>
      <div style="min-width:0;">
        <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${l.native}</div>
        <div style="font-size:11px;color:var(--text-muted);">${l.label}${l.rtl ? ' • RTL' : ''}</div>
      </div>
    </button>
  `).join('');
}

function renderAll() {
  renderSidebarChannels();
  renderTodayView();
  renderChannelFilterStrip();
  renderChatList();
  renderActiveChat();
  renderOrdersView();
  renderKhataView();
  renderAiBrain();
  renderChannelsView();
  updateNavBadges();
}

// ============================================================================
// View Navigation, Theme & AI Mode
// ============================================================================
function switchView(viewId) {
  state.currentView = viewId;
  document.querySelectorAll('.nav-item[data-view]').forEach(el => {
    el.classList.toggle('active', el.dataset.view === viewId);
  });
  document.querySelectorAll('.view').forEach(el => {
    el.classList.toggle('active', el.id === `view-${viewId}`);
  });
  if (viewId === 'inbox') renderActiveChat();
  if (viewId === 'orders') renderOrdersView();
  if (viewId === 'khata') renderKhataView();
}

// ============================================================================
// 1-Click Workspace Mode Switcher (🏢 Business Pro ↔ 🏪 Simple Dukan Mode)
// ============================================================================
function setWorkspaceMode(mode) {
  state.workspaceMode = mode;
  const isDukan = mode === 'dukan';
  document.body.classList.toggle('dukan-mode', isDukan);

  const btnPro = document.getElementById('wsBtnPro');
  const btnDukan = document.getElementById('wsBtnDukan');
  if (btnPro && btnDukan) {
    btnPro.className = 'ws-mode-btn ' + (!isDukan ? 'active' : '');
    btnDukan.className = 'ws-mode-btn ' + (isDukan ? 'dukan-active' : '');
  }

  // Adaptive zero-jargon labels!
  document.getElementById('navLabelToday').textContent = isDukan ? 'Aaj Ka Hisab' : 'Today';
  document.getElementById('navLabelInbox').textContent = isDukan ? 'Messages' : 'Unified Inbox';
  document.getElementById('navLabelOrders').textContent = isDukan ? 'Orders & Parchi' : 'Orders';
  document.getElementById('navLabelChannels').textContent = isDukan ? 'Apps' : 'Channels';

  document.getElementById('wsAvatar').textContent = isDukan ? 'AM' : 'UT';
  document.getElementById('wsName').textContent = isDukan ? 'Al-Madina Karyana Store' : 'UrbanThread Studio';
  document.getElementById('wsPlan').textContent = isDukan ? '● 🏪 Simple Dukan Mode' : '● Business Pro Mode';

  if (isDukan && state.currentView === 'brain') {
    switchView('khata');
  } else if (isDukan) {
    switchView('khata');
  }

  showToast(isDukan
    ? '🏪 Simple Dukan Mode ON — Zero jargon, Udhaar Khata & Voice-First active!'
    : '🏢 Business Pro Mode ON — Full 8-app inbox, Team & AI Brain active!');
}

function toggleTheme() {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme === 'dark' ? 'dark' : '');
  const btn = document.getElementById('themeToggleBtn');
  btn.innerHTML = state.theme === 'dark'
    ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2m0 18v2M4.22 4.22l1.42 1.42m12.72 12.72 1.42 1.42M1 12h2m18 0h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>`
    : `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  showToast(state.theme === 'dark' ? '🌙 Midnight Dark Mode active' : '☀️ Crisp Light Mode active');
}

function setAiMode(mode) {
  state.aiMode = mode;
  document.querySelectorAll('.ai-mode-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  document.querySelectorAll('.mode-card').forEach(card => {
    card.classList.toggle('active', card.dataset.modeCard === mode);
  });
  const labels = {
    copilot: '🛡️ Copilot Mode: AI drafts only, you approve before sending.',
    afterhours: '🌙 After-Hours Mode: Auto-replies active 10 PM – 9 AM.',
    autopilot: '🚀 Autopilot Mode: Approved FAQs auto-handled safely.'
  };
  showToast(labels[mode]);
}

function updateNavBadges() {
  const totalUnread = CONTACTS.reduce((acc, c) => acc + c.unread, 0);
  const unreadEl = document.getElementById('navUnreadCount');
  unreadEl.textContent = totalUnread;
  unreadEl.style.display = totalUnread > 0 ? 'inline-block' : 'none';

  const deckEl = document.getElementById('navDeckCount');
  deckEl.textContent = FOLLOWUP_DECK.length;
  deckEl.style.display = FOLLOWUP_DECK.length > 0 ? 'inline-block' : 'none';

  const newOrders = ORDERS.filter(o => o.status === 'New').length;
  const ordEl = document.getElementById('navOrdersCount');
  ordEl.textContent = newOrders;
  ordEl.style.display = newOrders > 0 ? 'inline-block' : 'none';

  const kpiOrd = document.getElementById('kpiOrderReady');
  if (kpiOrd) kpiOrd.textContent = newOrders > 0 ? `${newOrders} New Order` : `${ORDERS.length} Orders Tracked`;

  const overdueKhata = UDHAAR_KHATA.filter(k => k.balance > k.limit || k.daysPending >= 15).length;
  const khataBadge = document.getElementById('navKhataCount');
  if (khataBadge) {
    khataBadge.textContent = overdueKhata;
    khataBadge.style.display = overdueKhata > 0 ? 'inline-block' : 'none';
  }

  const connected = Object.values(CHANNELS).filter(c => c.connected).length;
  document.getElementById('navChannelCount').textContent = `${connected}/${Object.values(CHANNELS).length}`;
}

function renderSidebarChannels() {
  document.getElementById('sidebarChannelDots').innerHTML = Object.values(CHANNELS).map(ch => `
    <button class="mini-channel-pill ${ch.connected ? '' : 'disconnected'}" title="${ch.name}: ${ch.connected ? 'Connected' : 'Click to connect'}" onclick="switchView('channels')">
      ${getChannelSvg(ch.id, 15)}
      <span class="status-dot"></span>
    </button>
  `).join('');
}

// ============================================================================
// VIEW 1: TODAY — 25-Language Structured Briefing Table (Auto-RTL)
// ============================================================================
const BRIEFING_ROW_META = [
  { contactId: 'usman', msgId: 'm_usman_2', badgeClass: 'rose', name: 'Usman Builders', channel: 'messenger', value: 'Rs. 1.45L' },
  { contactId: 'bilal', msgId: 'm_bilal_3', badgeClass: 'emerald', name: 'Bilal Khan', channel: 'whatsapp', value: 'Rs. 8,500' },
  { contactId: 'sarah', msgId: 'm_sarah_2', badgeClass: 'amber', name: 'Sarah Jenkins', channel: 'email', value: 'Rs. 1.25L' },
  { contactId: 'ayesha', msgId: 'm_ayesha_1', badgeClass: 'violet', name: 'Ayesha Malik', channel: 'instagram', value: 'Rs. 42,000' }
];

function renderTodayView() {
  renderBriefingTable();
  renderFollowUpDeck();
  renderPromises();
  updateMoneyAtRisk();
}

function renderBriefingTable() {
  const langMeta = getLangMeta(state.briefingLang);
  const pack = getLangPack(state.briefingLang);
  const bodyEl = document.getElementById('briefingBody');
  bodyEl.classList.toggle('rtl', langMeta.rtl);

  const greetEl = document.getElementById('todayGreeting');
  const subEl = document.getElementById('todayHeroSub');
  if (greetEl) greetEl.textContent = pack.greeting;
  if (subEl) subEl.innerHTML = pack.heroSub;

  document.getElementById('briefingMetaLine').innerHTML = `
    <span>${pack.meta}</span>
    <span style="font-size:11.5px;background:rgba(255,255,255,0.16);padding:3px 9px;border-radius:99px;">${langMeta.flag} AI Active: <strong>${langMeta.native}</strong></span>
  `;

  document.getElementById('briefingTableHead').innerHTML = `
    <tr>${pack.headers.map(h => `<th>${h}</th>`).join('')}</tr>
  `;

  document.getElementById('briefingTableBody').innerHTML = BRIEFING_ROW_META.map((r, i) => `
    <tr onclick="jumpToChat('${r.contactId}', '${r.msgId}')">
      <td><span class="b-status-pill ${r.badgeClass}">${pack.statuses[i]}</span></td>
      <td>
        <div style="display:flex;align-items:center;gap:7px;font-weight:700;white-space:nowrap;">
          ${getChannelSvg(r.channel, 15)}
          <span>${r.name}</span>
        </div>
      </td>
      <td>${pack.summaries[i]}</td>
      <td style="font-weight:700;white-space:nowrap;">${r.value}</td>
      <td><button class="b-row-action" onclick="event.stopPropagation();jumpToChat('${r.contactId}', '${r.msgId}')">${pack.actions[i]}</button></td>
    </tr>
  `).join('');
}

function toggleBriefingExpand() {
  state.briefingExpanded = !state.briefingExpanded;
  document.getElementById('briefingBody').classList.toggle('collapsed', !state.briefingExpanded);
  document.getElementById('briefingExpandBtn').textContent = state.briefingExpanded ? 'Hide' : 'Show';
}

function setBriefingLang(lang) {
  if (!lang) return;
  state.briefingLang = lang;
  const meta = getLangMeta(lang);

  updateLanguageButtonsUI();
  renderBriefingTable();
  renderActiveChat();
  showToast(`${meta.flag} AI switched to ${meta.native} (${meta.label}) — Briefing, Drafts & Translate updated!`);
}

let briefingTimer = null;
function togglePlayBriefing() {
  state.briefingPlaying = !state.briefingPlaying;
  const wave = document.getElementById('briefingWave');
  const label = document.getElementById('playBriefingLabel');
  if (state.briefingPlaying) {
    wave.classList.add('playing');
    label.textContent = 'Playing...';
    showToast('🎧 Playing 60-second AI audio briefing');
    briefingTimer = setTimeout(() => {
      state.briefingPlaying = false;
      wave.classList.remove('playing');
      label.textContent = 'Replay (42s)';
    }, 6000);
  } else {
    clearTimeout(briefingTimer);
    wave.classList.remove('playing');
    label.textContent = 'Listen (42s)';
  }
}

function updateMoneyAtRisk() {
  const sum = FOLLOWUP_DECK.reduce((acc, item) => acc + (parseInt(item.dealValue.replace(/[^0-9]/g, ''), 10) || 0), 0);
  document.getElementById('kpiMoneyAtRisk').textContent = sum > 0 ? `Rs. ${sum.toLocaleString('en-IN')}` : 'Rs. 0 🎉';
  document.getElementById('kpiMoneySub').textContent = FOLLOWUP_DECK.length > 0
    ? `${FOLLOWUP_DECK.length} hot leads waiting for reply`
    : 'All silent leads rescued today!';
}

function renderFollowUpDeck() {
  const container = document.getElementById('followUpDeckContainer');
  const counter = document.getElementById('deckCounter');

  if (FOLLOWUP_DECK.length === 0) {
    counter.textContent = 'All caught up ✓';
    container.innerHTML = `
      <div class="deck-empty">
        <div style="font-size:34px;margin-bottom:8px;">🎉</div>
        <strong style="font-size:16px;">Zero Silent Leads Left!</strong>
        <p style="font-size:13px;color:var(--text-secondary);margin:6px 0 14px;">All follow-ups were delivered across WhatsApp, Messenger & Instagram.</p>
        <button class="btn btn-soft" onclick="switchView('inbox')">View Sent Replies in Inbox</button>
      </div>`;
    return;
  }

  const item = FOLLOWUP_DECK[0];
  const ch = CHANNELS[item.channel];
  counter.textContent = `${FOLLOWUP_DECK.length} left`;

  container.innerHTML = `
    <div class="deck-card">
      <div class="deck-card-top">
        <div class="deck-person">
          <div class="avatar-circle" style="background:${CONTACTS.find(c=>c.id===item.contactId)?.color || '#4F46E5'};">
            ${item.name.split(' ').map(w=>w[0]).join('').slice(0,2)}
          </div>
          <div>
            <div style="font-weight:700;font-size:14.5px;display:flex;align-items:center;gap:6px;">
              ${item.name}
              <span class="channel-pill-tag">${getChannelSvg(item.channel, 13)} ${ch.short}</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted);">Ready to send via ${ch.name}</div>
          </div>
        </div>
        <span class="deck-deal-tag">${item.dealValue}</span>
      </div>
      <div class="deck-context"><strong>Why now:</strong> ${item.context}</div>
      <div class="deck-draft-label">✨ AI Tone-Matched Draft (Editable)</div>
      <textarea class="deck-draft-box" id="deckDraftTextarea">${item.draft}</textarea>
      <div class="deck-actions">
        <button class="btn btn-ghost" onclick="skipDeckCard()">Skip</button>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-soft" onclick="jumpToChat('${item.contactId}')">Open Chat</button>
          <button class="btn btn-emerald" onclick="approveDeckCard()">✓ Approve & Send</button>
        </div>
      </div>
    </div>`;
}

function approveDeckCard() {
  if (FOLLOWUP_DECK.length === 0) return;
  const item = FOLLOWUP_DECK.shift();
  const text = document.getElementById('deckDraftTextarea').value.trim() || item.draft;
  const contact = CONTACTS.find(c => c.id === item.contactId);
  if (contact) {
    contact.messages.push({ id: 'm_' + Date.now(), dir: 'out', channel: item.channel, time: 'Just now', type: 'text', text });
    contact.unread = 0;
    contact.lastTime = 'Just now';
  }
  showToast(`✓ Sent to ${item.name} via ${CHANNELS[item.channel].short}!`);
  renderTodayView();
  renderChatList();
  updateNavBadges();
}

function skipDeckCard() {
  if (FOLLOWUP_DECK.length <= 1) return showToast('Only 1 follow-up remaining in deck.');
  FOLLOWUP_DECK.push(FOLLOWUP_DECK.shift());
  renderFollowUpDeck();
}

function switchPromiseTab(tab) {
  state.promiseTab = tab;
  document.getElementById('tabMine').classList.toggle('active', tab === 'mine');
  document.getElementById('tabTheirs').classList.toggle('active', tab === 'theirs');
  renderPromises();
}

function renderPromises() {
  document.getElementById('promiseListContainer').innerHTML = PROMISES[state.promiseTab].map(p => `
    <div class="promise-item">
      <div>
        <div class="promise-text">${p.text}</div>
        <div class="promise-meta">
          <span class="channel-pill-tag">${getChannelSvg(p.channel, 12)} ${CHANNELS[p.channel].short}</span>
          <span class="badge badge-${p.status}">${p.due}</span>
        </div>
      </div>
      <button class="btn btn-ghost" style="padding:5px 10px;font-size:12px;" onclick="jumpToChat('${p.contactId}', '${p.msgId}')">Jump →</button>
    </div>
  `).join('');
}

// ============================================================================
// VIEW 2: UNIFIED INBOX (Team Assignment + Internal Notes + Smart Routing)
// ============================================================================
function jumpToChat(contactId, highlightMsgId = null) {
  state.selectedContactId = contactId;
  const c = CONTACTS.find(x => x.id === contactId);
  if (c) {
    c.unread = 0;
    state.composerChannel = c.defaultChannel;
  }
  switchView('inbox');
  renderChatList();
  renderActiveChat(highlightMsgId);
  updateNavBadges();
}

function setInboxFilter(filter) {
  state.inboxFilter = filter;
  document.querySelectorAll('.filter-pill').forEach(btn => btn.classList.toggle('active', btn.dataset.filter === filter));
  renderChatList();
}

function setChannelFilter(chId) {
  state.channelFilter = chId;
  renderChannelFilterStrip();
  renderChatList();
}

function renderChannelFilterStrip() {
  const connected = Object.values(CHANNELS).filter(c => c.connected);
  document.getElementById('channelFilterStrip').innerHTML = `
    <button class="ch-filter-btn ${state.channelFilter === 'all' ? 'active' : ''}" onclick="setChannelFilter('all')">All Apps</button>
    ${connected.map(ch => `
      <button class="ch-filter-btn ${state.channelFilter === ch.id ? 'active' : ''}" onclick="setChannelFilter('${ch.id}')">
        ${getChannelSvg(ch.id, 13)} ${ch.short}
      </button>
    `).join('')}
  `;
}

function renderChatList() {
  const q = (document.getElementById('chatSearchInput')?.value || '').toLowerCase();
  const list = CONTACTS.filter(c => {
    if (state.inboxFilter !== 'all' && !c.category.includes(state.inboxFilter)) return false;
    if (state.channelFilter !== 'all' && !c.channels.includes(state.channelFilter)) return false;
    if (q) {
      const hay = (c.name + ' ' + c.role + ' ' + c.assignedTo + ' ' + c.messages.map(m => m.text || m.transcript || '').join(' ')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const el = document.getElementById('chatListContainer');
  if (list.length === 0) {
    el.innerHTML = `<div style="text-align:center;padding:30px 12px;color:var(--text-muted);font-size:13px;">No matching conversations</div>`;
    return;
  }

  el.innerHTML = list.map(c => {
    const lastMsg = [...c.messages].reverse().find(m => m.dir !== 'note') || c.messages[c.messages.length - 1];
    let preview = lastMsg.text || '';
    if (lastMsg.type === 'voice') preview = '🎙️ Voice note (Transcribed)';
    if (lastMsg.type === 'receipt') preview = `🧾 Receipt ${lastMsg.amount} verified`;

    return `
      <div class="chat-row ${c.id === state.selectedContactId ? 'active' : ''}" onclick="selectContact('${c.id}')">
        <div class="chat-avatar-wrap">
          <div class="avatar-circle" style="background:${c.color};width:40px;height:40px;">${c.initials}</div>
          <div class="chat-channel-mini">${getChannelSvg(lastMsg.channel === 'internal' ? c.defaultChannel : lastMsg.channel, 13)}</div>
        </div>
        <div class="chat-row-body">
          <div class="chat-row-top">
            <span class="chat-name">${c.name}</span>
            <span class="chat-time">${c.lastTime}</span>
          </div>
          <div class="chat-preview">${preview}</div>
          <div class="chat-row-bottom">
            <div class="chat-tags">
              <span class="badge badge-${c.tag.type}">${c.tag.text}</span>
              ${c.assignedTo !== 'Unassigned' ? `<span class="agent-mini-tag">👤 ${c.assignedTo.split(' ')[0]}</span>` : ''}
            </div>
            ${c.unread > 0 ? `<span class="unread-dot">${c.unread}</span>` : ''}
          </div>
        </div>
      </div>`;
  }).join('');
}

function selectContact(contactId) {
  state.selectedContactId = contactId;
  const c = CONTACTS.find(x => x.id === contactId);
  if (c) {
    c.unread = 0;
    state.composerChannel = c.defaultChannel;
  }
  renderChatList();
  renderActiveChat();
  updateNavBadges();
}

function assignContactAgent(contactId, agentName) {
  const c = CONTACTS.find(x => x.id === contactId);
  if (!c) return;
  c.assignedTo = agentName;
  renderChatList();
  showToast(`👤 ${c.name} assigned to ${agentName}`);
}

function renderActiveChat(highlightMsgId = null) {
  const c = CONTACTS.find(x => x.id === state.selectedContactId) || CONTACTS[0];
  if (!c) return;

  const select = document.getElementById('composerChannelSelect');
  const connectedChannels = Object.values(CHANNELS).filter(ch => ch.connected);
  select.innerHTML = connectedChannels.map(ch => `
    <option value="${ch.id}" ${ch.id === state.composerChannel ? 'selected' : ''}>via ${ch.short}</option>
  `).join('');

  document.getElementById('chatHeader').innerHTML = `
    <div class="chat-header-left">
      <div class="avatar-circle" style="background:${c.color};width:38px;height:38px;">${c.initials}</div>
      <div style="min-width:0;">
        <div style="font-weight:700;font-size:15px;display:flex;align-items:center;gap:7px;min-width:0;">
          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${c.name}</span>
          <span class="badge badge-${c.tag.type}">${c.dealValue}</span>
        </div>
        <div class="chat-header-channels">
          ${c.channels.map(chId => `<span class="channel-pill-tag">${getChannelSvg(chId, 12)} ${CHANNELS[chId].short}</span>`).join('')}
        </div>
      </div>
    </div>
    <div class="chat-header-right">
      <select class="assign-select" title="Assign chat to team member" onchange="assignContactAgent('${c.id}', this.value)">
        ${TEAM_AGENTS.map(ag => `<option value="${ag}" ${c.assignedTo === ag ? 'selected' : ''}>👤 ${ag}</option>`).join('')}
      </select>
      ${c.windowStatus.open
        ? `<span class="window-pill open">● ${c.windowStatus.label}</span>`
        : `<button class="window-pill expired" onclick="openModal('templateModal')">⚠️ ${c.windowStatus.label}</button>`
      }
      <button class="privacy-toggle ${c.aiLocked ? 'locked' : ''}" onclick="toggleChatPrivacy('${c.id}')" title="AI Firewall">
        ${c.aiLocked ? '🔒 AI Paused' : '🛡️ AI On'}
      </button>
    </div>
  `;

  const newCustBanner = c.isNewCustomer && c.detectedProfile ? `
    <div class="new-customer-banner">
      <div class="new-customer-banner-info">
        <div><strong>🆕 New Contact — Can we add <span style="color:var(--accent);">${c.detectedProfile.name}</span> as a customer?</strong></div>
        <div style="font-size:11.5px;color:var(--text-secondary);">
          📍 ${c.detectedProfile.address} • 🧮 Auto-Bill: <strong>Rs. ${c.detectedProfile.total.toLocaleString('en-IN')}</strong> (or auto-saves after 1st delivery!)
        </div>
      </div>
      <div class="new-customer-banner-actions">
        <button class="btn btn-primary" style="padding:5px 10px;font-size:11.5px;" onclick="saveNewCustomer('${c.id}', false)">✓ Save Customer</button>
        <button class="btn btn-soft" style="padding:5px 10px;font-size:11.5px;" onclick="saveNewCustomer('${c.id}', true)">📒 Save + Khata</button>
        <button class="btn btn-emerald" style="padding:5px 10px;font-size:11.5px;" onclick="openRiderModal('${c.extractedOrder?.orderId || 'ORD-1043'}')">🛵 Send Rider</button>
      </div>
    </div>` : '';

  const stream = document.getElementById('messagesStream');
  stream.innerHTML = `
    ${newCustBanner}
    <div class="timeline-divider"><span>Unified Person Timeline • ${c.channels.map(id => CHANNELS[id].short).join(' + ')}</span></div>
    ${c.messages.map(m => renderMessageBubble(m)).join('')}
  `;

  if (highlightMsgId) {
    const target = document.getElementById(`msg-${highlightMsgId}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('highlight-flash');
      setTimeout(() => target.classList.remove('highlight-flash'), 2200);
    }
  } else {
    stream.scrollTop = stream.scrollHeight;
  }

  renderCopilotPanel(c);
}

function renderMessageBubble(m) {
  if (m.dir === 'note') {
    return `
      <div class="msg-row note" id="msg-${m.id}">
        <div class="msg-source-meta">🔒 Internal Team Note • ${m.author || 'You'} • ${m.time} (Customer cannot see)</div>
        <div class="msg-bubble">${m.text}</div>
      </div>`;
  }

  const ch = CHANNELS[m.channel] || CHANNELS.whatsapp;
  let contentHtml = '';

  if (m.type === 'voice') {
    const heights = [8, 16, 12, 22, 14, 19, 9, 24, 15, 11, 20, 13, 18, 10, 15, 8];
    contentHtml = `
      <div class="voice-note-card">
        <div class="voice-player">
          <button class="voice-play-btn" onclick="playVoiceNote('${m.id}', this)">▶</button>
          <div class="voice-bars" id="vbars-${m.id}">${heights.map(h => `<i style="height:${h}px;"></i>`).join('')}</div>
          <span style="font-size:11.5px;font-weight:700;color:var(--text-muted);">${m.duration}</span>
        </div>
        <div class="voice-transcript">
          <strong>✨ Auto-Transcribed (Roman Urdu) • Order Detected</strong>
          ${m.transcript}
        </div>
      </div>`;
  } else if (m.type === 'receipt') {
    contentHtml = `
      <div class="receipt-card">
        <div class="receipt-top">
          <div>
            <div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;">🧾 Receipt Parsed by AI</div>
            <div style="font-weight:700;font-size:13px;">${m.provider}</div>
          </div>
          <span class="badge badge-emerald">✓ Verified</span>
        </div>
        <div class="receipt-amount">${m.amount}</div>
        <div class="receipt-grid">
          <div><strong>Ref ID:</strong> ${m.ref}</div>
          <div><strong>From:</strong> ${m.sender}</div>
        </div>
      </div>`;
  } else {
    contentHtml = m.text;
  }

  const activeLangMeta = getLangMeta(state.briefingLang);
  const showTranslate = m.dir === 'in' && m.type === 'text';

  return `
    <div class="msg-row ${m.dir}" id="msg-${m.id}">
      <div class="msg-source-meta">
        ${getChannelSvg(ch.id, 12)}
        <span>via ${ch.short}</span>
        <span>•</span>
        <span>${m.time}</span>
        ${showTranslate ? `<button class="msg-translate-btn" onclick="translateMessageInline('${m.id}')">🌐 Translate (${activeLangMeta.native})</button>` : ''}
      </div>
      <div class="msg-bubble">
        ${contentHtml}
        <div id="trans-${m.id}"></div>
      </div>
    </div>`;
}

function translateMessageInline(msgId) {
  const slot = document.getElementById(`trans-${msgId}`);
  if (!slot) return;
  if (slot.innerHTML) {
    slot.innerHTML = '';
    return;
  }
  const meta = getLangMeta(state.briefingLang);
  const pack = getLangPack(state.briefingLang);
  slot.innerHTML = `<div class="msg-translated-box" style="${meta.rtl ? 'direction:rtl;text-align:right;' : ''}">${pack.inlineTranslation}</div>`;
}

function playVoiceNote(msgId, btn) {
  const bars = document.getElementById(`vbars-${msgId}`);
  const isPlaying = bars.classList.toggle('playing');
  btn.textContent = isPlaying ? '❚❚' : '▶';
  if (isPlaying) {
    setTimeout(() => { bars.classList.remove('playing'); btn.textContent = '▶'; }, 3500);
  }
}

function toggleChatPrivacy(contactId) {
  const c = CONTACTS.find(x => x.id === contactId);
  if (!c) return;
  c.aiLocked = !c.aiLocked;
  renderActiveChat();
  showToast(c.aiLocked ? `🔒 AI Firewall ON for ${c.name} — zero cloud processing.` : `🛡️ AI Co-Pilot active for ${c.name}.`);
}

function toggleCopilotPanel() {
  state.copilotOpen = !state.copilotOpen;
  document.getElementById('inboxLayout').classList.toggle('copilot-collapsed', !state.copilotOpen);
}

function renderCopilotPanel(c) {
  const panel = document.getElementById('copilotPanel');
  if (c.aiLocked) {
    panel.innerHTML = `
      <div class="copilot-locked">
        <div style="font-size:34px;margin-bottom:10px;">🔒</div>
        <strong style="font-size:15px;">AI Firewall Active</strong>
        <p style="font-size:12.5px;margin:8px 0 16px;">Messages in this conversation stay private and are never sent to AI.</p>
        <button class="btn btn-soft" onclick="toggleChatPrivacy('${c.id}')">Re-enable AI</button>
      </div>`;
    return;
  }

  const orderHtml = c.extractedOrder ? `
    <div class="order-extract-card">
      <div class="copilot-section-title" style="color:var(--emerald);margin-bottom:8px;">
        <span>🧾 Auto-Extracted Order</span>
        <span class="badge badge-emerald">${c.extractedOrder.confirmed ? 'Confirmed ✓' : 'Ready'}</span>
      </div>
      <div class="order-row"><span style="color:var(--text-muted);">Items</span><strong style="text-align:right;max-width:170px;">${c.extractedOrder.items}</strong></div>
      <div class="order-row"><span style="color:var(--text-muted);">Address</span><span style="text-align:right;max-width:170px;">${c.extractedOrder.address}</span></div>
      <div class="order-row"><span style="color:var(--text-muted);">Payment</span><strong style="color:var(--emerald);text-align:right;max-width:170px;">${c.extractedOrder.payment}</strong></div>
      <div style="display:flex;gap:6px;margin-top:10px;">
        <button class="btn ${c.extractedOrder.confirmed ? 'btn-ghost' : 'btn-emerald'}" style="flex:1;padding:7px 9px;font-size:12px;" onclick="confirmExtractedOrder('${c.id}')">
          ${c.extractedOrder.confirmed ? '✓ Confirmed' : '✓ Confirm Order'}
        </button>
        <button class="btn btn-soft" style="padding:7px 9px;font-size:12px;" onclick="openBillParchiModal('uk_5')" title="Send Visual WhatsApp Bill / Parchi">🧾 Parchi</button>
      </div>
    </div>` : '';

  const khataMatch = UDHAAR_KHATA.find(k =>
    (c.savedProfile && k.phone === c.savedProfile.phone) ||
    k.name.toLowerCase().includes(c.name.split(' ')[0].toLowerCase())
  );

  const profileCardHtml = c.isNewCustomer ? `
    <div class="saved-profile-card">
      <div class="copilot-section-title" style="color:var(--amber);margin-bottom:6px;">
        <span>🆕 Unsaved New Contact</span>
        <span class="badge badge-amber">1st Order</span>
      </div>
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
        <strong>Detected:</strong> ${c.detectedProfile.name}<br/>
        <strong>Address:</strong> ${c.detectedProfile.address}<br/>
        <span style="color:var(--emerald);font-weight:600;">✨ Auto-saves Name, Address & Khata on 1st Delivery!</span>
      </div>
      <button class="btn btn-primary" style="width:100%;padding:6px 10px;font-size:12px;" onclick="saveNewCustomer('${c.id}', true)">+ Save Customer & Khata Now</button>
    </div>` : `
    <div class="saved-profile-card verified">
      <div class="copilot-section-title" style="color:var(--emerald);margin-bottom:6px;">
        <span>👤 Saved Customer Memory</span>
        <span class="badge badge-emerald">${c.savedProfile?.verifiedByRider ? '✓ Rider Verified' : '✓ Saved'}</span>
      </div>
      <div class="order-row"><span style="color:var(--text-muted);">Name</span><strong>${c.name}</strong></div>
      ${c.savedProfile ? `<div class="order-row"><span style="color:var(--text-muted);">Address</span><span style="text-align:right;max-width:165px;">${c.savedProfile.address}</span></div>` : ''}
      <div class="order-row">
        <span style="color:var(--text-muted);">Udhaar Khata</span>
        <strong style="color:${khataMatch && khataMatch.balance > 0 ? 'var(--rose)' : 'var(--emerald)'};">
          ${khataMatch ? 'Rs. ' + khataMatch.balance.toLocaleString('en-IN') : 'Rs. 0 (Clear)'}
        </strong>
      </div>
    </div>`;

  panel.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
      <strong style="font-family:var(--font-display);font-size:14.5px;">✨ AI Co-Pilot</strong>
      <span class="badge badge-indigo">${c.mood}</span>
    </div>
    ${profileCardHtml}
    ${orderHtml}
    <div class="copilot-section">
      <div class="copilot-section-title"><span>3-Bullet Summary</span><span style="font-size:10px;opacity:0.7;">Click to jump</span></div>
      <ul class="summary-bullets">
        ${c.summaryBullets.map(b => `<li onclick="renderActiveChat('${b.msgId}')"><span style="color:var(--accent);font-weight:800;">•</span><span>${b.text}</span></li>`).join('')}
      </ul>
    </div>
    <div class="copilot-section">
      <div class="copilot-section-title"><span>⚡ 1-Click Smart Replies</span></div>
      ${c.quickReplies.map((r, i) => `<button class="quick-reply-btn" onclick="insertQuickReply(${i})">${r}</button>`).join('')}
    </div>`;
}

function confirmExtractedOrder(contactId) {
  const c = CONTACTS.find(x => x.id === contactId);
  if (!c || !c.extractedOrder) return;
  if (c.extractedOrder.confirmed) {
    switchView('orders');
    return;
  }
  c.extractedOrder.confirmed = true;
  const ord = ORDERS.find(o => o.id === c.extractedOrder.orderId);
  if (ord) ord.status = 'Confirmed';

  c.messages.push({
    id: 'm_order_' + Date.now(),
    dir: 'out',
    channel: 'whatsapp',
    time: 'Just now',
    type: 'text',
    text: '✅ Order Confirmed! 2x Black Hoodie (M) & 1x White Hoodie (L) for Gulshan-e-Iqbal Block 4. Payment Rs. 8,500 verified (#EP-98421). Tracking link coming on Telegram shortly!'
  });
  c.unread = 0;
  renderActiveChat();
  renderChatList();
  renderOrdersView();
  updateNavBadges();
  showToast('🎉 Order confirmed, synced to Orders tab & WhatsApp receipt sent!');
}

function insertQuickReply(idx) {
  const c = CONTACTS.find(x => x.id === state.selectedContactId);
  if (!c) return;
  setComposerMode('reply');
  const input = document.getElementById('composerInput');
  input.value = c.quickReplies[idx];
  input.focus();
  checkWhisper(input.value);
}

// ============================================================================
// MINIMAL COMPOSER + TRUE /whatsapp <Name> <Msg> ROUTING + TEAM NOTE + DICTATE
// ============================================================================
function setComposerMode(mode) {
  state.composerMode = mode;
  const box = document.getElementById('composerBox');
  const replyBtn = document.getElementById('modeReplyBtn');
  const noteBtn = document.getElementById('modeNoteBtn');
  const chSelect = document.getElementById('composerChannelSelect');
  const sendBtn = document.getElementById('composerSendBtn');
  const input = document.getElementById('composerInput');

  box.classList.toggle('note-mode', mode === 'note');
  replyBtn.classList.toggle('active', mode === 'reply');
  noteBtn.classList.toggle('note-active', mode === 'note');
  chSelect.style.display = mode === 'note' ? 'none' : 'inline-block';

  if (mode === 'note') {
    sendBtn.className = 'btn btn-amber';
    sendBtn.innerHTML = 'Post Team Note';
    input.placeholder = 'Write a private note for Ahmed, Sara, or Rawish (customer will NOT see this)...';
  } else {
    sendBtn.className = 'btn btn-primary';
    sendBtn.innerHTML = `Send <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>`;
    input.placeholder = 'Type a message, /whatsapp Usman Hi (routes to any contact), or /note for team...';
  }
}

function onComposerChannelChange() {
  state.composerChannel = document.getElementById('composerChannelSelect').value;
}

// Parses true cross-contact slash routing: "/whatsapp Usman Final quote ready"
function parseSmartRoute(raw) {
  if (!raw.startsWith('/')) return null;
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 2) return null;

  const cmdToken = parts[0].toLowerCase();
  const matchedCh = Object.values(CHANNELS).find(ch =>
    ch.cmd === cmdToken ||
    (cmdToken === '/telegram' && ch.id === 'telegram') ||
    (cmdToken === '/messenger' && ch.id === 'messenger')
  );
  if (!matchedCh) return null;

  const targetWord = parts[1].toLowerCase();
  const matchedContact = CONTACTS.find(c =>
    c.name.toLowerCase().includes(targetWord) || c.id === targetWord
  );

  if (matchedContact) {
    const messageBody = parts.slice(2).join(' ');
    return { channel: matchedCh, contact: matchedContact, body: messageBody };
  }
  return null;
}

function handleComposerInput() {
  const val = document.getElementById('composerInput').value;
  checkWhisper(val);

  // Instant /note mode switch
  if (val.toLowerCase().startsWith('/note ')) {
    setComposerMode('note');
    document.getElementById('composerInput').value = val.slice(6);
    closeSlashMenu();
    return;
  }

  // Check true cross-contact smart route (/whatsapp Usman Hello...)
  const route = parseSmartRoute(val);
  state.parsedRoute = route;
  const routeBanner = document.getElementById('routePreviewBanner');
  if (route) {
    routeBanner.classList.add('show');
    document.getElementById('routePreviewText').innerHTML =
      `⚡ Smart Route: Sending to <strong>${route.contact.name}</strong> via <strong>${route.channel.short}</strong>${route.body ? ` — "${route.body}"` : ' (type message...)'}`;
    closeSlashMenu();
    return;
  } else {
    routeBanner.classList.remove('show');
  }

  if (val.startsWith('/')) {
    const token = val.split(' ')[0].toLowerCase();
    if (token === '/multi' && val.includes(' ')) {
      document.getElementById('composerInput').value = '';
      closeSlashMenu();
      openMultiSendModal();
      return;
    }
    if (!val.includes(' ')) {
      openSlashMenu(token);
    } else {
      // User typed "/tg hello" (no contact name matched) -> switch channel for current chat!
      const matched = Object.values(CHANNELS).find(ch =>
        ch.cmd === token || (token === '/telegram' && ch.id === 'telegram') || (token === '/messenger' && ch.id === 'messenger')
      );
      if (matched && matched.connected) {
        state.composerChannel = matched.id;
        document.getElementById('composerChannelSelect').value = matched.id;
        document.getElementById('composerInput').value = val.slice(val.indexOf(' ') + 1);
        showToast(`Switched destination to ${matched.name}`);
        closeSlashMenu();
      }
    }
  } else {
    closeSlashMenu();
  }
}

function openSlashMenu(filter) {
  const menu = document.getElementById('slashMenu');
  const itemsEl = document.getElementById('slashMenuItems');

  const commands = [
    ...Object.values(CHANNELS).filter(ch => ch.connected).map(ch => ({
      cmd: ch.cmd,
      name: `Send via ${ch.short} (or ${ch.cmd} Name Msg)`,
      icon: getChannelSvg(ch.id, 16),
      action: () => pickSlashChannel(ch.id)
    })),
    {
      cmd: '/note',
      name: 'Private Internal Team Note',
      icon: '🔒',
      action: () => {
        document.getElementById('composerInput').value = '';
        setComposerMode('note');
        closeSlashMenu();
      }
    },
    {
      cmd: '/multi',
      name: 'Multi-App AI Action Send',
      icon: '⚡',
      action: () => {
        document.getElementById('composerInput').value = '';
        closeSlashMenu();
        openMultiSendModal();
      }
    }
  ].filter(item => item.cmd.includes(filter) || item.name.toLowerCase().includes(filter.slice(1)));

  if (commands.length === 0) return closeSlashMenu();

  itemsEl.innerHTML = commands.map((c, idx) => `
    <button class="slash-item ${idx === 0 ? 'selected' : ''}">
      <span>${c.icon}</span>
      <span class="slash-cmd">${c.cmd}</span>
      <span class="slash-desc">${c.name}</span>
    </button>
  `).join('');

  itemsEl.querySelectorAll('.slash-item').forEach((btn, idx) => btn.addEventListener('click', commands[idx].action));
  menu.classList.add('open');
}

function closeSlashMenu() {
  document.getElementById('slashMenu').classList.remove('open');
}

function pickSlashChannel(chId) {
  setComposerMode('reply');
  state.composerChannel = chId;
  document.getElementById('composerChannelSelect').value = chId;
  const input = document.getElementById('composerInput');
  input.value = `${CHANNELS[chId].cmd} `;
  input.focus();
  closeSlashMenu();
}

function handleComposerKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    if (document.getElementById('slashMenu').classList.contains('open')) {
      e.preventDefault();
      document.querySelector('.slash-item.selected')?.click();
      return;
    }
    e.preventDefault();
    sendCurrentMessage();
  }
}

let dictateTimer = null;
function toggleVoiceDictation() {
  const btn = document.getElementById('micDictateBtn');
  state.dictating = !state.dictating;
  btn.classList.toggle('recording', state.dictating);
  btn.textContent = state.dictating ? '🔴 Listening...' : '🎙️ Dictate';

  if (state.dictating) {
    showToast('🎙️ Listening (Urdu + English)... speak naturally');
    dictateTimer = setTimeout(() => {
      state.dictating = false;
      btn.classList.remove('recording');
      btn.textContent = '🎙️ Dictate';
      const input = document.getElementById('composerInput');
      input.value = 'Ji bhai bilkul, aapka parcel aaj shaam tak TCS se dispatch ho jayega aur tracking link share kar dunga 🙌';
      input.focus();
      showToast('✨ Voice transcribed into clean Roman Urdu!');
    }, 1800);
  } else {
    clearTimeout(dictateTimer);
  }
}

function checkWhisper(text) {
  if (state.composerMode === 'note') {
    document.getElementById('whisperBanner').classList.remove('show');
    return;
  }
  const harshWords = ['no refund', 'not possible', 'wait karo', 'late', 'cannot', 'nahi ho sakta', 'busy'];
  document.getElementById('whisperBanner').classList.toggle('show', harshWords.some(w => text.toLowerCase().includes(w)));
}

function applyWhisperRewrite() {
  document.getElementById('composerInput').value = 'Samajh sakta hun aapki baat! Hum isay priority par resolve kar rahe hain — kya main aapke liye ek behtar option share kar dun? 🙏';
  document.getElementById('whisperBanner').classList.remove('show');
  showToast('✨ Reply softened for higher customer satisfaction');
}

function generateMagicDraft() {
  setComposerMode('reply');
  const c = CONTACTS.find(x => x.id === state.selectedContactId);
  if (!c) return;
  const tone = document.getElementById('toneSelect').value;
  const firstName = c.name.split(' ')[0];

  let targetLang = state.briefingLang;
  if (tone.startsWith('lang:')) targetLang = tone.slice(5);

  const meta = getLangMeta(targetLang);
  const pack = getLangPack(targetLang);

  let draft = pack.aiDraft(firstName);
  if (tone === 'short') {
    draft = `Got it ${firstName}! Sending details right now 👍`;
  }

  const input = document.getElementById('composerInput');
  input.value = draft;
  input.style.direction = meta.rtl ? 'rtl' : 'ltr';
  showToast(`${meta.flag} AI drafted reply in ${meta.native} (${meta.label})`);
}

function sendCurrentMessage() {
  const input = document.getElementById('composerInput');
  let text = input.value.trim();
  if (!text) return;

  // Handle true cross-contact smart route (/whatsapp Usman Hello!)
  const route = parseSmartRoute(text);
  if (route && route.body) {
    const target = route.contact;
    const ch = route.channel;
    if (!ch.connected) return showToast(`⚠️ Connect ${ch.name} in Channels first.`);
    if (!target.channels.includes(ch.id)) target.channels.push(ch.id);
    target.messages.push({ id: 'm_' + Date.now(), dir: 'out', channel: ch.id, time: 'Just now', type: 'text', text: route.body });
    target.lastTime = 'Just now';
    target.unread = 0;

    input.value = '';
    document.getElementById('routePreviewBanner').classList.remove('show');
    state.selectedContactId = target.id;
    state.composerChannel = ch.id;
    renderChatList();
    renderActiveChat();
    updateNavBadges();
    showToast(`⚡ Smart Routed to ${target.name} via ${ch.short}!`);
    return;
  }

  const c = CONTACTS.find(x => x.id === state.selectedContactId);
  if (!c) return;

  if (state.composerMode === 'note') {
    c.messages.push({ id: 'm_note_' + Date.now(), dir: 'note', channel: 'internal', time: 'Just now', type: 'note', author: 'You', text });
    input.value = '';
    setComposerMode('reply');
    renderActiveChat();
    showToast('🔒 Private Team Note added (hidden from customer)');
    return;
  }

  const chId = state.composerChannel;
  if (!c.channels.includes(chId)) c.channels.push(chId);

  c.messages.push({ id: 'm_' + Date.now(), dir: 'out', channel: chId, time: 'Just now', type: 'text', text });
  c.lastTime = 'Just now';
  c.unread = 0;

  input.value = '';
  document.getElementById('whisperBanner').classList.remove('show');
  closeSlashMenu();
  renderActiveChat();
  renderChatList();
  updateNavBadges();
  showToast(`✓ Delivered to ${c.name} via ${CHANNELS[chId].short}`);
}

function sendApprovedTemplate() {
  const c = CONTACTS.find(x => x.id === 'usman');
  if (c) {
    c.messages.push({ id: 'm_tpl_' + Date.now(), dir: 'out', channel: 'whatsapp', time: 'Just now', type: 'text', text: '[Meta Approved Template] Hello Usman Builders, your requested quote for 50 Custom Logo Jackets is ready. Reply YES to view pricing & sample video.' });
    c.windowStatus = { open: true, label: 'Template Sent • Re-engaged' };
    c.unread = 0;
  }
  closeModal('templateModal');
  renderActiveChat();
  showToast('✓ Meta-approved WhatsApp template delivered safely!');
}

// ============================================================================
// VIEW 3: ORDERS PIPELINE + REAL CSV EXPORT
// ============================================================================
function renderOrdersView() {
  const tbody = document.getElementById('ordersTableBody');
  if (!tbody) return;

  tbody.innerHTML = ORDERS.map(o => {
    const statusBadge = o.status === 'New' ? 'badge-amber' : o.status === 'Confirmed' ? 'badge-indigo' : 'badge-emerald';
    const nextAction = o.status === 'New' ? 'Confirm' : o.status === 'Confirmed' ? 'Dispatch' : 'Delivered ✓';
    return `
      <tr>
        <td><strong style="font-family:var(--font-mono);font-size:12.5px;">${o.id}</strong><div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">${o.source}</div></td>
        <td>
          <div style="font-weight:700;">${o.customer}</div>
          <span class="channel-pill-tag" style="margin-top:3px;">${getChannelSvg(o.channel, 12)} ${CHANNELS[o.channel].short}</span>
        </td>
        <td>
          <div style="font-weight:600;">${o.items}</div>
          <div style="font-size:12px;color:var(--text-muted);">${o.city}</div>
        </td>
        <td>
          <div style="font-weight:700;color:var(--emerald);">${o.amount}</div>
          <div style="font-size:11.5px;color:var(--text-secondary);">${o.payment}</div>
        </td>
        <td><span class="badge ${statusBadge}">${o.status}</span></td>
        <td>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${o.status !== 'Delivered ✓'
              ? `<button class="btn btn-emerald" style="padding:5px 9px;font-size:11.5px;" onclick="openRiderModal('${o.id}')">🛵 Rider</button>`
              : `<span style="font-size:11.5px;color:var(--emerald);font-weight:700;">✓ Proof Saved</span>`}
            <button class="btn btn-soft" style="padding:5px 9px;font-size:11.5px;" onclick="openBillParchiModal('uk_5', '${o.id}')">🧾 Parchi</button>
            <button class="btn btn-ghost" style="padding:5px 9px;font-size:11.5px;" onclick="jumpToChat('${o.contactId}')">Chat</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function advanceOrderStatus(orderId) {
  const o = ORDERS.find(x => x.id === orderId);
  if (!o) return;
  if (o.status === 'New') {
    o.status = 'Confirmed';
    const c = CONTACTS.find(x => x.id === o.contactId);
    if (c && c.extractedOrder) c.extractedOrder.confirmed = true;
    showToast(`✓ ${o.id} confirmed for ${o.customer}!`);
  } else if (o.status === 'Confirmed') {
    o.status = 'Dispatched';
    showToast(`🚚 ${o.id} marked Dispatched — tracking queued!`);
  }
  renderOrdersView();
  renderActiveChat();
  updateNavBadges();
}

function exportOrdersCsv() {
  const headers = ['Order ID', 'Customer', 'Channel', 'Items', 'City', 'Amount', 'Payment', 'Status'];
  const rows = ORDERS.map(o => [o.id, o.customer, o.channel, `"${o.items}"`, `"${o.city}"`, `"${o.amount}"`, `"${o.payment}"`, o.status]);
  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'RelayAI_Orders_Export.csv';
  a.click();
  URL.revokeObjectURL(url);
  showToast('⬇️ Downloaded RelayAI_Orders_Export.csv!');
}

// ============================================================================
// VIEW 4: AI BRAIN & VIEW 5: CHANNELS
// ============================================================================
function renderAiBrain() {
  document.getElementById('ruleListContainer').innerHTML = AI_RULES.map(r => `
    <div class="rule-card">
      <div>
        <div style="font-size:13.5px;font-weight:600;margin-bottom:5px;">"${r.text}"</div>
        <span class="badge badge-indigo">⚡ ${r.trigger}</span>
      </div>
      <div class="switch ${r.enabled ? 'on' : ''}" onclick="toggleRule('${r.id}')"></div>
    </div>
  `).join('');

  document.getElementById('kbGrid').innerHTML = KNOWLEDGE_DOCS.map(k => `
    <div class="kb-item">
      <div style="font-size:24px;">${k.icon}</div>
      <div>
        <div style="font-weight:700;font-size:13px;">${k.title}</div>
        <div style="font-size:11.5px;color:var(--emerald);font-weight:600;">✓ ${k.meta}</div>
      </div>
    </div>
  `).join('');
}

function toggleRule(id) {
  const r = AI_RULES.find(x => x.id === id);
  if (!r) return;
  r.enabled = !r.enabled;
  renderAiBrain();
  showToast(r.enabled ? '✓ AI Rule enabled' : 'Rule paused');
}

function addNewRule() {
  const input = document.getElementById('newRuleInput');
  const text = input.value.trim();
  if (!text) return;
  AI_RULES.unshift({ id: 'r_' + Date.now(), text, trigger: 'Custom Plain-Language Rule', enabled: true });
  input.value = '';
  renderAiBrain();
  showToast('✨ New plain-language rule compiled & live!');
}

function runRuleTest() {
  const input = document.getElementById('testerInput');
  const msg = input.value.trim();
  if (!msg) return;
  const box = document.getElementById('testerMessages');
  box.innerHTML += `<div class="msg-row out" style="max-width:85%;"><div class="msg-bubble" style="font-size:12.5px;">${msg}</div></div>`;

  const meta = getLangMeta(state.briefingLang);
  const pack = getLangPack(state.briefingLang);
  let reply = pack.ruleReply;
  let ruleTag = `${meta.flag} AI (${meta.native}) • Rule Matched`;
  const lower = msg.toLowerCase();
  if (lower.includes('urgent') || lower.includes('payment')) {
    reply = `⚡ [${meta.native}] Urgent/Payment escalated to Owner + polite holding reply sent automatically.`;
    ruleTag = 'Rule: After-hours + Urgent Escalation';
  }

  setTimeout(() => {
    box.innerHTML += `<div class="msg-row in" style="max-width:92%;"><div class="msg-source-meta"><span class="badge badge-indigo">${ruleTag}</span></div><div class="msg-bubble" style="font-size:12.5px;${meta.rtl ? 'direction:rtl;text-align:right;' : ''}">${reply}</div></div>`;
    box.scrollTop = box.scrollHeight;
  }, 240);

  input.value = '';
  box.scrollTop = box.scrollHeight;
}

function addKnowledgeDoc(type) {
  KNOWLEDGE_DOCS.push(type === 'url'
    ? { id: 'k_' + Date.now(), title: 'instagram.com/urbanthread.pk', meta: 'Bio + Highlights indexed', icon: '📸' }
    : { id: 'k_' + Date.now(), title: 'Bulk_Corporate_Rates_2026.pdf', meta: '12 pricing tiers extracted', icon: '📄' });
  showToast(type === 'url' ? '🌐 Website / Instagram scanned into AI Brain!' : '📄 Price List PDF parsed into AI Brain!');
  renderAiBrain();
}

function renderChannelsView() {
  document.getElementById('channelsGrid').innerHTML = Object.values(CHANNELS).map(ch => `
    <div class="channel-card ${ch.connected ? 'connected' : ''}">
      <div class="channel-card-top">
        <div class="channel-icon-lg" style="background:${ch.bg};">${getChannelSvg(ch.id, 26)}</div>
        <span class="badge ${ch.connected ? 'badge-emerald' : 'badge-amber'}">${ch.connected ? '● Connected' : 'Not Connected'}</span>
      </div>
      <div>
        <div style="font-family:var(--font-display);font-weight:700;font-size:16px;margin-bottom:4px;">${ch.name}</div>
        <p style="font-size:12.5px;color:var(--text-secondary);">${ch.desc}</p>
      </div>
      <div class="channel-meta-box">
        <div><strong>Account:</strong> ${ch.account}</div>
        <div><strong>Method:</strong> ${ch.apiType} • <code>${ch.cmd}</code></div>
      </div>
      <div style="margin-top:auto;display:flex;gap:8px;">
        ${ch.connected
          ? `<button class="btn btn-ghost" style="flex:1;" onclick="disconnectChannel('${ch.id}')">Disconnect</button>
             <button class="btn btn-soft" onclick="setChannelFilter('${ch.id}');switchView('inbox')">Open Chats</button>`
          : `<button class="btn btn-primary" style="width:100%;" onclick="openConnectModal('${ch.id}')">⚡ 1-Click Connect ${ch.short}</button>`
        }
      </div>
    </div>
  `).join('');
}

function openConnectModal(chId) {
  const ch = CHANNELS[chId];
  document.getElementById('connectModalTitle').innerHTML = `${getChannelSvg(chId, 20)} &nbsp;Connect ${ch.name}`;
  document.getElementById('connectModalBody').innerHTML = `
    <div style="text-align:center;padding:8px 0 14px;">
      <div style="width:60px;height:60px;border-radius:16px;background:${ch.bg};display:grid;place-items:center;margin:0 auto 14px;">${getChannelSvg(chId, 34)}</div>
      <strong style="font-size:16px;">Zero API Keys. Zero Webhooks.</strong>
      <p style="font-size:13px;color:var(--text-secondary);margin:8px 0 18px;">Sign in with your official ${ch.name} account. RelayAI automatically syncs incoming chats and enables <code>${ch.cmd}</code>.</p>
      <button class="btn btn-primary" style="width:100%;padding:11px;" id="confirmConnectBtn" onclick="completeChannelConnect('${chId}')">Continue with ${ch.name} →</button>
    </div>`;
  openModal('connectChannelModal');
}

function completeChannelConnect(chId) {
  const btn = document.getElementById('confirmConnectBtn');
  btn.textContent = 'Authorizing securely...';
  btn.disabled = true;
  setTimeout(() => {
    const ch = CHANNELS[chId];
    ch.connected = true;
    ch.account = chId === 'sms' ? '+92 311 9900441 (Twilio + Webchat)' : chId === 'linkedin' ? 'UrbanThread Official Page' : '@urbanthread_co';
    closeModal('connectChannelModal');
    renderChannelsView();
    renderSidebarChannels();
    renderChannelFilterStrip();
    renderActiveChat();
    updateNavBadges();
    showToast(`🎉 ${ch.name} connected! Use ${ch.cmd} in Inbox.`);
  }, 600);
}

function disconnectChannel(chId) {
  CHANNELS[chId].connected = false;
  CHANNELS[chId].account = 'Not connected yet';
  renderChannelsView();
  renderSidebarChannels();
  renderChannelFilterStrip();
  updateNavBadges();
  showToast(`Disconnected ${CHANNELS[chId].name}`);
}

// ============================================================================
// 60-SECOND FRESH-USER SETUP WIZARD
// ============================================================================
function openSetupWizard() {
  state.wizardStep = 1;
  renderWizardStep();
  openModal('setupWizardModal');
}

function renderWizardStep() {
  const subs = {
    1: 'Step 1 of 3 — Select your messaging apps (1-click OAuth)',
    2: 'Step 2 of 3 — Train AI on your business in 10 seconds',
    3: 'Step 3 of 3 — Pick your AI comfort level'
  };
  document.getElementById('wizardSubtitle').textContent = subs[state.wizardStep];

  [1, 2, 3].forEach(n => {
    const el = document.getElementById(`wStep${n}`);
    el.className = 'wizard-step-pill ' + (n < state.wizardStep ? 'done' : n === state.wizardStep ? 'active' : '');
  });

  document.getElementById('wizardBackBtn').style.visibility = state.wizardStep === 1 ? 'hidden' : 'visible';
  document.getElementById('wizardNextBtn').textContent = state.wizardStep === 3 ? '🚀 Launch Workspace' : 'Continue →';

  const body = document.getElementById('wizardContent');
  if (state.wizardStep === 1) {
    const bizTypes = [
      { id: 'dukan', icon: '🏪', title: 'Parchun / Medical / Mart', sub: 'Voice Orders + Udhaar Khata + Rider Parchi', mode: 'dukan' },
      { id: 'wholesale', icon: '🏭', title: 'Wholesaler / Distributor', sub: 'Bulk Quotes + Party Credit Ledger + Due Alerts', mode: 'dukan' },
      { id: 'online', icon: '🛍️', title: 'Online Brand / E-Com', sub: 'IG/WA Orders + Payment Screenshots + CSV', mode: 'pro' },
      { id: 'agency', icon: '💼', title: 'Agency / Real Estate', sub: 'All 8 Apps + Team Assignment + AI Brain', mode: 'pro' }
    ];
    body.innerHTML = `
      <p style="font-size:13px;color:var(--text-secondary);">Aapka kaam select karein — RelayAI khud aapke hisab se simple UI set kar dega:</p>
      <div class="biz-type-grid">
        ${bizTypes.map(b => `
          <button class="biz-type-card ${state.selectedBizType === b.id ? 'selected' : ''}" onclick="pickWizardBizType('${b.id}', '${b.mode}')">
            <div style="font-size:22px;margin-bottom:5px;">${b.icon}</div>
            <div style="font-weight:700;font-size:13px;">${b.title}</div>
            <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">${b.sub}</div>
          </button>
        `).join('')}
      </div>`;
  } else if (state.wizardStep === 2) {
    body.innerHTML = `
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px;">Paste your website or Instagram link so RelayAI knows your exact prices, delivery times & FAQs:</p>
      <input type="text" class="deck-draft-box" style="min-height:42px;margin-bottom:10px;" value="https://urbanthread.pk" />
      <div class="copilot-section">
        <div style="font-size:12.5px;color:var(--emerald);font-weight:600;">✓ 24 products & Urdu/English return policies auto-detected!</div>
      </div>`;
  } else {
    body.innerHTML = `
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px;">You stay in complete control — change anytime from the top bar:</p>
      <div style="display:flex;flex-direction:column;gap:10px;">
        <button class="mode-card ${state.aiMode === 'copilot' ? 'active' : ''}" onclick="setAiMode('copilot');renderWizardStep()">
          <strong>🛡️ Copilot Mode (Recommended)</strong>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">AI prepares drafts & extracts orders — never sends without your approval.</div>
        </button>
        <button class="mode-card ${state.aiMode === 'afterhours' ? 'active' : ''}" onclick="setAiMode('afterhours');renderWizardStep()">
          <strong>🌙 After-Hours Auto-Reply</strong>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">Replies politely at night; wakes you only for urgent payments.</div>
        </button>
      </div>`;
  }
}

function toggleWizardChannel(id) {
  CHANNELS[id].connected = !CHANNELS[id].connected;
  if (CHANNELS[id].connected && CHANNELS[id].account === 'Not connected yet') {
    CHANNELS[id].account = '+92 311 9900441 (Connected)';
  }
  renderWizardStep();
  renderSidebarChannels();
  renderChannelsView();
  renderChannelFilterStrip();
  updateNavBadges();
}

function wizardNext() {
  if (state.wizardStep < 3) {
    state.wizardStep++;
    renderWizardStep();
  } else {
    closeModal('setupWizardModal');
    showToast('🎉 Workspace ready! Welcome to RelayAI.');
  }
}

function wizardPrev() {
  if (state.wizardStep > 1) {
    state.wizardStep--;
    renderWizardStep();
  }
}

// ============================================================================
// Global Ask AI (Ctrl+K), Multi-App Send, & Live Simulator
// ============================================================================
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function openAskAiModal() {
  openModal('askAiModal');
  document.getElementById('askAiInput').focus();
  if (!document.getElementById('askAiResult').innerHTML) quickAsk('Aaj sab apps ki summary do');
}

function quickAsk(q) {
  document.getElementById('askAiInput').value = q;
  runAskAi();
}

function runAskAi() {
  const raw = document.getElementById('askAiInput').value.trim();
  const res = document.getElementById('askAiResult');

  // Support true /whatsapp <Name> <Msg> directly inside Ctrl+K!
  const route = parseSmartRoute(raw);
  if (route && route.body) {
    const target = route.contact;
    const ch = route.channel;
    if (!target.channels.includes(ch.id)) target.channels.push(ch.id);
    target.messages.push({ id: 'm_cmd_' + Date.now(), dir: 'out', channel: ch.id, time: 'Just now', type: 'text', text: route.body });
    target.lastTime = 'Just now';
    target.unread = 0;
    closeModal('askAiModal');
    jumpToChat(target.id);
    showToast(`⚡ Sent to ${target.name} via ${ch.short} from Command Bar!`);
    return;
  }

  const q = raw.toLowerCase();
  if (q.includes('payment') || q.includes('order')) {
    res.innerHTML = `
      <div class="cmd-answer-box">
        <strong>🧾 Cross-App Payment & Order Status:</strong><br/>
        • <strong>Bilal Khan</strong> paid <strong>Rs. 8,500</strong> via Easypaisa (Ref #EP-98421) on WhatsApp for 3 hoodies (voice order) and requested tracking on Telegram.<br/>
        • <strong>Sarah Jenkins</strong> is awaiting her revised PDF invoice (<strong>Rs. 1,25,000</strong>) via Email/WhatsApp.<br/>
        <div>
          <button class="evidence-link" onclick="closeModal('askAiModal');jumpToChat('bilal','m_bilal_3')">WhatsApp: Bilal Receipt →</button>
          <button class="evidence-link" onclick="closeModal('askAiModal');switchView('orders')">Open Orders Pipeline →</button>
        </div>
      </div>`;
  } else if (q.includes('naraz') || q.includes('urgent') || q.includes('usman')) {
    res.innerHTML = `
      <div class="cmd-answer-box">
        <strong>🔴 Urgent / Frustrated Client Alert:</strong><br/>
        <strong>Usman Builders</strong> (<strong>Rs. 1,45,000</strong> bulk jacket order) messaged on WhatsApp last night and followed up frustrated on Facebook Messenger 14m ago.<br/>
        <div><button class="evidence-link" onclick="closeModal('askAiModal');jumpToChat('usman','m_usman_2')">Messenger: Jump to Usman →</button></div>
      </div>`;
  } else {
    const meta = getLangMeta(state.briefingLang);
    const pack = getLangPack(state.briefingLang);
    res.innerHTML = `
      <div class="cmd-answer-box" style="${meta.rtl ? 'direction:rtl;text-align:right;' : ''}">
        <strong>${meta.flag} ${pack.askSummaryTitle}</strong><br/>
        • <strong>Usman Builders:</strong> ${pack.summaries[0]}<br/>
        • <strong>Bilal Khan:</strong> ${pack.summaries[1]}<br/>
        • <strong>Sarah Jenkins:</strong> ${pack.summaries[2]}<br/>
        • <strong>Ayesha Malik:</strong> ${pack.summaries[3]}<br/>
        <div style="direction:ltr;text-align:left;">
          <button class="evidence-link" onclick="closeModal('askAiModal');jumpToChat('usman','m_usman_2')">Usman (Messenger) →</button>
          <button class="evidence-link" onclick="closeModal('askAiModal');jumpToChat('bilal','m_bilal_2')">Bilal Voice Order →</button>
          <button class="evidence-link" onclick="closeModal('askAiModal');jumpToChat('ayesha','m_ayesha_1')">Ayesha (IG) →</button>
        </div>
      </div>`;
  }
}

function openMultiSendModal() {
  openModal('multiSendModal');
  generateMultiPreview();
}

function generateMultiPreview() {
  state.multiPreviews = [
    { contactId: 'bilal', name: 'Bilal Khan', channel: 'whatsapp', text: 'Shukriya Bilal bhai! Aapka 3 hoodies ka order confirm ho gaya hai (Rs. 8,500 verified). Aaj shaam tak dispatch karwa rahe hain 🙌' },
    { contactId: 'devteam', name: 'Dev & Dispatch Team', channel: 'telegram', text: 'Team! Bilal Khan (Gulshan Block 4, 2x Black M + 1x White L, Paid) ko aaj ke afternoon dispatch batch mein add kar dein 👍' }
  ];
  document.getElementById('multiPreviewList').innerHTML = state.multiPreviews.map((p, idx) => `
    <div class="multi-preview-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:7px;">
        <strong style="font-size:13.5px;">To: ${p.name}</strong>
        <span class="channel-pill-tag">${getChannelSvg(p.channel, 13)} ${CHANNELS[p.channel].name}</span>
      </div>
      <textarea class="deck-draft-box" style="min-height:58px;margin-bottom:0;" id="multiPrev_${idx}">${p.text}</textarea>
    </div>
  `).join('');
}

function executeMultiSend() {
  state.multiPreviews.forEach((p, idx) => {
    const val = document.getElementById(`multiPrev_${idx}`)?.value.trim() || p.text;
    const c = CONTACTS.find(x => x.id === p.contactId);
    if (c) {
      c.messages.push({ id: 'm_multi_' + Date.now() + idx, dir: 'out', channel: p.channel, time: 'Just now', type: 'text', text: val });
      c.lastTime = 'Just now';
    }
  });
  closeModal('multiSendModal');
  renderChatList();
  renderActiveChat();
  showToast('⚡ Sent across WhatsApp & Telegram simultaneously!');
}

function simulateIncoming() {
  state.simCounter++;
  if (state.simCounter % 2 === 1) {
    const c = CONTACTS.find(x => x.id === 'ayesha');
    const msgId = 'm_sim_' + Date.now();
    c.messages.push({ id: msgId, dir: 'in', channel: 'whatsapp', time: 'Just now', type: 'voice', duration: '0:12', transcript: '“Hi! Maine abhi Instagram pe bhi message kiya tha, mujhy 15 hoodies ka urgent rate bata dein kal payment karni hai.”' });
    if (!c.channels.includes('whatsapp')) c.channels.push('whatsapp');
    c.unread += 1;
    c.lastTime = 'Just now';
    if (!c.category.includes('urgent')) c.category.push('urgent');
    c.summaryBullets.unshift({ text: 'NEW: Sent WhatsApp voice note asking urgent 15-hoodie rate (merged with IG).', msgId });
    showToast('🎙️ New WhatsApp Voice Note from Ayesha — auto-merged with IG!');
  } else {
    const c = CONTACTS.find(x => x.id === 'sarah');
    c.messages.push({ id: 'm_sim_' + Date.now(), dir: 'in', channel: 'whatsapp', time: 'Just now', type: 'text', text: 'Quick update — client just approved increasing order from 120 to 160 units! Please update the invoice 😊' });
    c.dealValue = 'Rs. 1,68,000';
    c.unread += 1;
    c.lastTime = 'Just now';
    showToast('🔥 Sarah Jenkins increased order to 160 units (Rs. 1.68L)!');
  }
  renderChatList();
  renderActiveChat();
  updateNavBadges();
}

function pickWizardBizType(bizId, targetMode) {
  state.selectedBizType = bizId;
  setWorkspaceMode(targetMode);
  renderWizardStep();
}

// ============================================================================
// UDHAAR KHATA, VOICE-TO-KHATA, PAPER SCAN, POLITE WASOOLI & BILL PARCHI
// ============================================================================
function renderKhataView() {
  const tbody = document.getElementById('khataTableBody');
  if (!tbody) return;

  const totalDue = UDHAAR_KHATA.reduce((acc, k) => acc + k.balance, 0);
  const overdueCount = UDHAAR_KHATA.filter(k => k.balance > k.limit || k.daysPending >= 15).length;

  document.getElementById('khataTotalDue').textContent = `Rs. ${totalDue.toLocaleString('en-IN')}`;
  document.getElementById('khataCustomerCount').textContent = `${UDHAAR_KHATA.length} active khata accounts`;
  document.getElementById('khataReceivedToday').textContent = `Rs. ${KHATA_RECEIVED_TODAY.toLocaleString('en-IN')}`;
  document.getElementById('khataOverdueCount').textContent = `${overdueCount} Customers`;

  tbody.innerHTML = UDHAAR_KHATA.map(k => {
    const overLimit = k.balance > k.limit;
    const isOverdue = k.daysPending >= 15;
    let statusBadge = `<span class="badge badge-emerald">🟢 Regular (${k.daysPending}d)</span>`;
    if (overLimit) statusBadge = `<span class="badge badge-rose">🔴 Over Limit (${k.daysPending}d)</span>`;
    else if (isOverdue) statusBadge = `<span class="badge badge-amber">🟡 ${k.daysPending}d Pending</span>`;
    if (k.balance === 0) statusBadge = `<span class="badge badge-emerald">✓ Clear</span>`;

    return `
      <tr>
        <td>
          <div style="font-weight:700;font-size:14px;">${k.name}</div>
          <div style="font-size:12px;color:var(--text-muted);">${k.address} • ${k.phone}</div>
        </td>
        <td>
          <div style="font-weight:600;font-size:12.8px;">${k.lastItems}</div>
          <div style="font-size:11.5px;color:var(--text-muted);">${k.lastNote}</div>
        </td>
        <td>
          <div style="font-family:var(--font-display);font-weight:800;font-size:15.5px;color:${k.balance > 0 ? 'var(--rose)' : 'var(--emerald)'};">
            Rs. ${k.balance.toLocaleString('en-IN')}
          </div>
          <div style="font-size:11px;color:var(--text-muted);">Limit: Rs. ${k.limit.toLocaleString('en-IN')}</div>
        </td>
        <td>${statusBadge}</td>
        <td>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button class="btn btn-emerald" style="padding:5px 9px;font-size:11.5px;" onclick="quickKhataAdjust('${k.id}', -1000)">✓ Wasooli</button>
            <button class="btn btn-ghost" style="padding:5px 9px;font-size:11.5px;" onclick="quickKhataAdjust('${k.id}', 500)">+ Udhaar</button>
            <button class="btn btn-soft" style="padding:5px 9px;font-size:11.5px;" onclick="openWasooliModal('${k.id}')">🙏 Reminder</button>
            <button class="btn btn-ghost" style="padding:5px 9px;font-size:11.5px;" onclick="openBillParchiModal('${k.id}')">🧾 Parchi</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function quickKhataAdjust(id, delta) {
  const k = UDHAAR_KHATA.find(x => x.id === id);
  if (!k) return;
  if (delta < 0) {
    const paid = Math.min(k.balance, Math.abs(delta));
    if (paid === 0) return showToast(`${k.name} ka hisab pehle hi clear hai ✓`);
    k.balance -= paid;
    KHATA_RECEIVED_TODAY += paid;
    showToast(`🟢 Rs. ${paid.toLocaleString('en-IN')} wasool hue (${k.name}) • Auto WhatsApp receipt bhej di!`);
  } else {
    k.balance += delta;
    k.daysPending = 0;
    showToast(`🔴 Rs. ${delta.toLocaleString('en-IN')} udhaar likh liya (${k.name}) • Baaqi: Rs. ${k.balance.toLocaleString('en-IN')}`);
  }
  renderKhataView();
  updateNavBadges();
}

function triggerVoiceKhata() {
  state.voiceKhataToggle++;
  showToast('🎙️ Listening... bol kar batayein (Urdu / Roman Urdu / Punjabi)');

  setTimeout(() => {
    if (state.voiceKhataToggle % 2 === 1) {
      const t = UDHAAR_KHATA.find(x => x.id === 'uk_1');
      if (t && t.balance >= 2000) {
        t.balance -= 2000;
        KHATA_RECEIVED_TODAY += 2000;
        showToast(`✨ Sun liya: "Tariq sahab ne 2,000 cash de diya" → Baaqi Rs. ${t.balance.toLocaleString('en-IN')} • WhatsApp receipt sent!`);
      }
    } else {
      const s = UDHAAR_KHATA.find(x => x.id === 'uk_4');
      if (s) {
        s.balance += 1450;
        s.lastItems = '2kg Chini, 1L Dalda Oil, 5kg Aata';
        s.lastNote = 'Voice-to-Khata entry (Just now)';
        showToast(`✨ Sun liya: "Sadia Aunty ka 1,450 rashan udhaar likh lo" → Updated & Parchi ready!`);
      }
    }
    switchView('khata');
    renderKhataView();
    updateNavBadges();
  }, 1100);
}

function openBillParchiModal(khataId, orderId = null) {
  state.activeKhataId = khataId;
  const k = UDHAAR_KHATA.find(x => x.id === khataId) || UDHAAR_KHATA[0];
  const shopName = state.workspaceMode === 'dukan' ? 'AL-MADINA KARYANA & GENERAL STORE' : 'URBANTHREAD STUDIO';
  const ord = orderId ? ORDERS.find(o => o.id === orderId) : null;

  document.getElementById('billParchiBody').innerHTML = `
    <div class="parchi-paper">
      <div class="parchi-header">
        <div style="font-family:var(--font-display);font-weight:800;font-size:16px;letter-spacing:0.02em;">${shopName}</div>
        <div style="font-size:11.5px;color:#64748B;margin-top:2px;">Main Market • WhatsApp: +92 300 8492011</div>
        <div style="font-size:11px;color:#059669;font-weight:700;margin-top:4px;">✓ DIGITAL BILL / RIDER PARCHI • ${ord ? ord.id : 'KHATA RECEIPT'}</div>
      </div>

      <div class="parchi-row"><span style="color:#64748B;">Customer:</span><strong>${ord ? ord.customer : k.name}</strong></div>
      <div class="parchi-row"><span style="color:#64748B;">Address:</span><span style="text-align:right;max-width:220px;">${ord ? ord.city : k.address}</span></div>
      <div class="parchi-row"><span style="color:#64748B;">Items:</span><strong style="text-align:right;max-width:220px;">${ord ? ord.items : k.lastItems}</strong></div>

      <div class="parchi-total-box">
        <span>${ord ? 'Order Total' : 'Baaqi Udhaar Balance'}</span>
        <span style="color:${ord ? '#059669' : '#E11D48'};">${ord ? ord.amount : 'Rs. ' + k.balance.toLocaleString('en-IN')}</span>
      </div>

      <div style="margin-top:10px;padding:8px 10px;background:#ECFDF5;border-radius:8px;font-size:12px;color:#065F46;text-align:center;">
        💳 <strong>Easypaisa / JazzCash:</strong> 0300-8492011 (Al-Madina Store)
      </div>

      <div class="parchi-footer">
        Shukriya! • <strong>Powered by RelayAI</strong> (Free for Local Shops)
      </div>
    </div>`;
  openModal('billParchiModal');
}

function sendParchiOnWhatsApp() {
  const k = UDHAAR_KHATA.find(x => x.id === state.activeKhataId) || UDHAAR_KHATA[0];
  closeModal('billParchiModal');
  showToast(`📤 Visual Bill Parchi sent to ${k.name} on WhatsApp!`);
}

function openWasooliModal(khataId) {
  state.activeKhataId = khataId;
  const k = UDHAAR_KHATA.find(x => x.id === khataId);
  if (!k) return;

  const politeUr = `Salam ${k.name} sahab! Umeed hai aap khairiyat se honge 🙏\n\nAapke khate mein Rs. ${k.balance.toLocaleString('en-IN')} (${k.lastItems}) pending hain. Jab asani ho Easypaisa/JazzCash (0300-8492011) ya cash bhijwa dein.\n\nShukriya — Al-Madina Store`;
  const politeUrdu = `السلام علیکم ${k.name} صاحب! امید ہے آپ خیریت سے ہوں گے 🙏\n\nآپ کے کھاتے میں Rs. ${k.balance.toLocaleString('en-IN')} بقایا ہیں۔ جب آسانی ہو ایزی پیسہ (0300-8492011) یا کیش بھجوا دیں۔ شکریہ!`;

  document.getElementById('wasooliModalBody').innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
      <strong>To: ${k.name} (${k.phone})</strong>
      <span class="badge badge-rose">Due: Rs. ${k.balance.toLocaleString('en-IN')}</span>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:10px;">
      <button class="btn btn-soft" style="padding:5px 10px;font-size:12px;" onclick="document.getElementById('wasooliDraftBox').value = \`${politeUr.replace(/`/g, '')}\`;document.getElementById('wasooliDraftBox').style.direction='ltr';">Roman Urdu (Naram)</button>
      <button class="btn btn-ghost" style="padding:5px 10px;font-size:12px;" onclick="document.getElementById('wasooliDraftBox').value = \`${politeUrdu.replace(/`/g, '')}\`;document.getElementById('wasooliDraftBox').style.direction='rtl';">اردو (ادب کے ساتھ)</button>
    </div>
    <textarea id="wasooliDraftBox" class="deck-draft-box" rows="5">${politeUr}</textarea>
  `;
  openModal('wasooliModal');
}

function sendPoliteWasooli() {
  const k = UDHAAR_KHATA.find(x => x.id === state.activeKhataId);
  closeModal('wasooliModal');
  showToast(`🙏 Polite WhatsApp wasooli reminder sent to ${k ? k.name : 'customer'}!`);
}

function openScanRegisterModal() {
  openModal('scanRegisterModal');
}

function simulatePaperScan() {
  const btn = document.getElementById('runScanBtn');
  btn.textContent = '✨ Reading handwriting & extracting udhaar...';
  btn.disabled = true;
  setTimeout(() => {
    UDHAAR_KHATA.unshift(
      { id: 'uk_' + Date.now(), name: 'Chacha Rafiq (Scanned)', phone: '+92 312 5540911', address: 'Gali 7, Mohalla Islamia', balance: 6200, limit: 8000, daysPending: 17, lastItems: 'Imported from Paper Register (Page 14)', lastNote: 'Auto-scanned via Camera AI', channel: 'whatsapp' },
      { id: 'uk_' + (Date.now() + 1), name: 'Naveed Electrician (Scanned)', phone: '+92 300 7781209', address: 'Opposite Masjid Gate', balance: 3150, limit: 5000, daysPending: 9, lastItems: 'Imported from Paper Register (Page 14)', lastNote: 'Auto-scanned via Camera AI', channel: 'whatsapp' }
    );
    btn.textContent = '✨ Simulate Scanning Sample Parchun Register';
    btn.disabled = false;
    closeModal('scanRegisterModal');
    renderKhataView();
    updateNavBadges();
    showToast('📸 Scanned! 2 purane udhaar accounts + 15 items khud enter ho gaye!');
  }, 900);
}

function openManualKhataModal() {
  openModal('manualKhataModal');
}

function saveManualKhata() {
  const name = document.getElementById('mkName').value.trim();
  const amount = parseInt(document.getElementById('mkAmount').value, 10) || 0;
  const items = document.getElementById('mkItems').value.trim() || 'Store Purchase';
  const type = document.getElementById('mkType').value;
  if (!name || amount <= 0) return showToast('⚠️ Customer name aur amount enter karein');

  let existing = UDHAAR_KHATA.find(k => k.name.toLowerCase().includes(name.toLowerCase()));
  if (!existing) {
    existing = { id: 'uk_' + Date.now(), name, phone: '+92 300 0000000', address: 'Local Customer', balance: 0, limit: 10000, daysPending: 0, lastItems: items, lastNote: 'Manual entry', channel: 'whatsapp' };
    UDHAAR_KHATA.unshift(existing);
  }

  if (type === 'udhaar') {
    existing.balance += amount;
    existing.lastItems = items;
    existing.daysPending = 0;
    showToast(`🔴 Rs. ${amount.toLocaleString('en-IN')} udhaar added for ${existing.name} • WhatsApp receipt sent!`);
  } else {
    existing.balance = Math.max(0, existing.balance - amount);
    KHATA_RECEIVED_TODAY += amount;
    showToast(`🟢 Rs. ${amount.toLocaleString('en-IN')} wasooli saved for ${existing.name} • Baaqi Rs. ${existing.balance.toLocaleString('en-IN')}`);
  }

  document.getElementById('mkName').value = '';
  document.getElementById('mkAmount').value = '';
  document.getElementById('mkItems').value = '';
  closeModal('manualKhataModal');
  renderKhataView();
  updateNavBadges();
}

// ============================================================================
// LIVE RATE LIST -> AUTO-BILL CALCULATOR & RIDER DELIVERY PROOF FLOW
// ============================================================================
let lastCalculatedBill = null;

function runAutoBillCalc() {
  const raw = (document.getElementById('autoBillInput')?.value || '').trim();
  const out = document.getElementById('autoBillResult');
  if (!raw || !out) return;

  const lower = raw.toLowerCase();
  const matchedLines = [];

  STORE_RATE_LIST.forEach(item => {
    for (const kw of item.key) {
      const regex = new RegExp(`(\\d+(?:\\.\\d+)?)?\\s*(?:kg|kilo|litre|liter|l|pack|pcs|pc)?\\s*${kw}`, 'i');
      const m = lower.match(regex);
      if (m) {
        const qty = m[1] ? parseFloat(m[1]) : 1;
        matchedLines.push({ name: item.name, qty, unit: item.unit, unitPrice: item.price, subtotal: Math.round(qty * item.price) });
        break;
      }
    }
  });

  if (matchedLines.length === 0) {
    out.innerHTML = `<div class="autobill-result" style="color:var(--amber);font-size:13px;">⚠️ Try items from your shop rate list like: <strong>aata, chawal, chini, oil, daal, milk, tea</strong> (e.g. <em>"2 kilo aata, 1 kilo chawal"</em>).</div>`;
    return;
  }

  const total = matchedLines.reduce((acc, l) => acc + l.subtotal, 0);
  lastCalculatedBill = {
    itemsText: matchedLines.map(l => `${l.qty}${l.unit} ${l.name.split(' (')[0]}`).join(', '),
    total,
    lines: matchedLines
  };

  out.innerHTML = `
    <div class="autobill-result">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <strong style="font-size:13px;color:var(--accent);">✨ Auto-Calculated From Shop Rate List</strong>
        <span class="badge badge-emerald">${matchedLines.length} items matched</span>
      </div>
      ${matchedLines.map(l => `
        <div class="order-row">
          <span>${l.qty} ${l.unit} × ${l.name} <span style="color:var(--text-muted);font-size:11.5px;">(@ Rs. ${l.unitPrice})</span></span>
          <strong>Rs. ${l.subtotal.toLocaleString('en-IN')}</strong>
        </div>
      `).join('')}
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:10px;border-top:1.5px solid var(--border-strong);flex-wrap:wrap;gap:10px;">
        <div style="font-family:var(--font-display);font-size:17px;font-weight:800;color:var(--emerald);">Grand Total: Rs. ${total.toLocaleString('en-IN')}</div>
        <button class="btn btn-emerald" onclick="createOrderFromAutoBill()">🛵 Create Order & Assign to Rider →</button>
      </div>
    </div>`;
}

function createOrderFromAutoBill() {
  if (!lastCalculatedBill) return;
  const newId = 'ORD-' + (1043 + ORDERS.length);
  ORDERS.unshift({
    id: newId,
    contactId: 'bilal',
    customer: 'Tariq Mahmood (WhatsApp)',
    channel: 'whatsapp',
    source: '🧮 Rate List Auto-Bill',
    items: lastCalculatedBill.itemsText,
    city: 'House 14, Street 3, Johar',
    amount: `Rs. ${lastCalculatedBill.total.toLocaleString('en-IN')}`,
    numericAmount: lastCalculatedBill.total,
    payment: 'Rider Assigned (COD / Udhaar)',
    status: 'Confirmed'
  });
  renderOrdersView();
  updateNavBadges();
  showToast(`✓ ${newId} created (Rs. ${lastCalculatedBill.total.toLocaleString('en-IN')}) — opening Rider Delivery View!`);
  openRiderModal(newId);
}

function updateRateVoiceSim() {
  const aata = STORE_RATE_LIST.find(i => i.key.includes('aata'));
  const chini = STORE_RATE_LIST.find(i => i.key.includes('chini'));
  if (aata) aata.price = aata.price === 130 ? 135 : 130;
  if (chini) chini.price = chini.price === 155 ? 160 : 155;
  showToast(`🎙️ Voice Rate Updated: Aata now Rs. ${aata.price}/kg • Chini now Rs. ${chini.price}/kg!`);
  if (document.getElementById('autoBillResult')?.innerHTML) runAutoBillCalc();
}

let riderProofAttached = false;
function openRiderModal(orderId) {
  const o = ORDERS.find(x => x.id === orderId);
  if (!o) return;
  riderProofAttached = false;
  const numAmount = o.numericAmount || parseInt(o.amount.replace(/[^0-9]/g, ''), 10) || 1500;

  document.getElementById('riderModalBody').innerHTML = `
    <div class="rider-phone-frame">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <span class="badge badge-indigo">🛵 Rider Slip • ${o.id}</span>
        <strong style="color:var(--emerald);font-size:15px;">${o.amount}</strong>
      </div>
      <div style="font-weight:700;font-size:14.5px;">${o.customer}</div>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">📍 ${o.city}</div>
      <div style="background:var(--bg-surface);padding:9px 11px;border-radius:10px;font-size:12.5px;margin-bottom:12px;border:1px solid var(--border-subtle);">
        <strong>Items:</strong> ${o.items}
      </div>

      <label style="font-size:11.5px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:5px;">PAYMENT COLLECTED BY RIDER:</label>
      <select id="riderPayMode" class="deck-draft-box" style="min-height:38px;margin-bottom:8px;" onchange="onRiderPayModeChange(${numAmount})">
        <option value="full_cash">💵 Full Cash Received (${o.amount})</option>
        <option value="partial">⚡ Partial Cash + Baqi Udhaar</option>
        <option value="full_udhaar">📒 Full Udhaar (Add to Customer Khata)</option>
        <option value="online">📱 Paid via Easypaisa / JazzCash</option>
      </select>

      <div id="riderPartialWrap" style="display:none;margin-bottom:8px;">
        <input type="number" id="riderCashInput" class="deck-draft-box" style="min-height:38px;margin:0;" value="${Math.round(numAmount / 2)}" placeholder="Cash received in Rs." />
      </div>

      <div class="proof-upload-box" id="riderProofBox" onclick="toggleRiderProof()">
        📷 Tap to Attach Delivery / Cash Photo Proof (Prevents Dispute!)
      </div>

      <button class="btn btn-emerald" style="width:100%;padding:12px;font-size:14px;" onclick="completeRiderDelivery('${o.id}', ${numAmount})">
        ✅ Mark Delivered & Notify Customer + Shop
      </button>
    </div>`;
  openModal('riderModal');
}

function onRiderPayModeChange() {
  const mode = document.getElementById('riderPayMode').value;
  document.getElementById('riderPartialWrap').style.display = mode === 'partial' ? 'block' : 'none';
}

function toggleRiderProof() {
  riderProofAttached = !riderProofAttached;
  const box = document.getElementById('riderProofBox');
  box.innerHTML = riderProofAttached
    ? '✅ Photo Attached: doorstep_delivery_proof.jpg (Timestamp & GPS Verified)'
    : '📷 Tap to Attach Delivery / Cash Photo Proof (Prevents Dispute!)';
}

function completeRiderDelivery(orderId, numAmount) {
  const o = ORDERS.find(x => x.id === orderId);
  if (!o) return;
  const mode = document.getElementById('riderPayMode').value;

  let cashCollected = numAmount;
  let udhaarAdded = 0;

  if (mode === 'full_udhaar') {
    cashCollected = 0;
    udhaarAdded = numAmount;
  } else if (mode === 'partial') {
    cashCollected = Math.min(numAmount, parseInt(document.getElementById('riderCashInput').value, 10) || 0);
    udhaarAdded = numAmount - cashCollected;
  }

  o.status = 'Delivered ✓';
  o.payment = mode === 'full_udhaar'
    ? `📒 Full Udhaar (Added to Khata)${riderProofAttached ? ' • 📷 Proof' : ''}`
    : mode === 'partial'
      ? `💵 Cash Rs. ${cashCollected} + 📒 Udhaar Rs. ${udhaarAdded}${riderProofAttached ? ' • 📷' : ''}`
      : `✓ Paid (${mode === 'online' ? 'Online' : 'Cash'})${riderProofAttached ? ' • 📷 Proof' : ''}`;

  if (cashCollected > 0) KHATA_RECEIVED_TODAY += cashCollected;

  // Auto-save First-Time New Customer Profile + Address + Udhaar Khata automatically on 1st Delivery!
  let autoSavedNew = false;
  const linkedContact = CONTACTS.find(c => c.id === o.contactId);
  if (linkedContact && linkedContact.isNewCustomer) {
    autoSaveCustomerProfile(linkedContact, udhaarAdded, true, riderProofAttached);
    o.customer = linkedContact.name;
    autoSavedNew = true;
  } else if (udhaarAdded > 0) {
    const t = UDHAAR_KHATA.find(k => k.name.toLowerCase().includes(o.customer.split(' ')[0].toLowerCase())) || UDHAAR_KHATA[0];
    if (t) {
      t.balance += udhaarAdded;
      t.lastItems = o.items;
      t.lastNote = `Rider delivered ${o.id} (${riderProofAttached ? 'Photo Verified' : 'Auto-logged'})`;
    }
  }

  closeModal('riderModal');
  renderOrdersView();
  renderKhataView();
  renderChatList();
  renderActiveChat();
  updateNavBadges();

  if (autoSavedNew) {
    showToast(`🎉 1st Delivery Complete! ${linkedContact.name} ka Naam, Address, Phone${udhaarAdded > 0 ? ' & Udhaar Khata (Rs. ' + udhaarAdded + ')' : ' & Customer Profile'} khud save ho gaya!`);
  } else {
    showToast(`✅ ${o.id} Delivered! Shop Khata updated & WhatsApp proof receipt sent to customer (Zero dispute)!`);
  }
}

function saveNewCustomer(contactId, openKhataAccount = false) {
  const c = CONTACTS.find(x => x.id === contactId);
  if (!c || !c.isNewCustomer) return;
  autoSaveCustomerProfile(c, 0, false, false, openKhataAccount);
  renderChatList();
  renderActiveChat();
  renderOrdersView();
  renderKhataView();
  updateNavBadges();
  showToast(openKhataAccount
    ? `✓ ${c.name} saved as Customer + Udhaar Khata opened (Limit Rs. 5,000)!`
    : `✓ ${c.name} saved to Customers with verified address & phone!`);
}

function autoSaveCustomerProfile(c, initialUdhaar = 0, verifiedByRider = false, hasProof = false, forceKhata = false) {
  const dp = c.detectedProfile || { name: c.name, phone: c.name, address: 'Verified Address', items: 'First Order', total: 0 };
  c.isNewCustomer = false;
  c.name = dp.name;
  c.initials = dp.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  c.color = '#059669';
  c.role = verifiedByRider ? 'Saved Customer • Rider Verified ✓' : 'Saved Customer • Address Saved';
  c.tag = { text: verifiedByRider ? '✓ Verified Customer' : '✓ Saved Customer', type: 'emerald' };
  c.savedProfile = {
    name: dp.name,
    phone: dp.phone,
    address: dp.address,
    verifiedByRider,
    savedAt: 'Just now'
  };

  // Update any linked order customer label cleanly
  ORDERS.forEach(o => {
    if (o.contactId === c.id) o.customer = dp.name;
  });

  // Auto-create Udhaar Khata entry if udhaar was added OR user clicked "Save + Khata" OR 1st delivery completed
  if (initialUdhaar > 0 || forceKhata || verifiedByRider) {
    let existing = UDHAAR_KHATA.find(k => k.phone === dp.phone);
    if (!existing) {
      UDHAAR_KHATA.unshift({
        id: 'uk_' + Date.now(),
        name: dp.name,
        phone: dp.phone,
        address: dp.address,
        balance: initialUdhaar,
        limit: 5000,
        daysPending: 0,
        lastItems: dp.items,
        lastNote: verifiedByRider
          ? `Auto-saved on 1st Delivery${hasProof ? ' (📷 Photo Proof)' : ''}`
          : 'Saved from WhatsApp chat (Starter Limit Rs. 5,000)',
        channel: 'whatsapp'
      });
    } else {
      existing.balance += initialUdhaar;
    }
  }
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3400);
}
