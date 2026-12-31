import { esc, ageLabel, timeAgo, logo, locationSummary, SOURCE_LABELS } from './format.js';
import { state, save, toggleSaved, setApplication, toggleHidden, toggleWatch, exportData, importData, resetData, DEFAULT_PROMPT_PREFIX } from './store.js';
import { fetchJobs, loadDescription, repoInfo, dataBase, publicDataBase } from './data.js';
import { initBridge, generateCoverLetter, extensionInfo, onExtensionChange, syncToExtension, openChatGPT, conversationUrl } from './coverletter.js';
import { discoverHtml, savedHtml, applicationsHtml, companiesHtml, drawerHtml, isForYou, rowHtml } from './views.js';
import { initSync, bindSync, syncControls, disconnect } from './sync.js';

const POLL_MS = 120000;
const PAGE = 60;
const $ = (sel, root = document) => root.querySelector(sel);

const ui = {
  data: null,
  jobs: [],
  jobsById: new Map(),
  tab: 'discover',
  query: '',
  companyQuery: '',
  companyFilter: 'all',
  limit: PAGE,
  panelOpen: false,
  drawerId: null,
  unseen: 0,
  loadError: null,
};

// "New since last visit" compares against the previous session's timestamp.
const lastVisit = state.lastVisitAt;
state.lastVisitAt = Date.now();
state.settings.dataUrl = publicDataBase(state.settings.dataUrl);
state.settings.chatgptUrl = conversationUrl(state.settings.chatgptUrl);
save();

/* ---------- Data ---------- */

function ingest(data) {
  ui.data = data;
  ui.jobs = data.jobs || [];
  ui.jobsById = new Map();
  for (const j of ui.jobs) {
    ui.jobsById.set(j.id, j);
    for (const alt of j.altIds || []) ui.jobsById.set(alt, j);
  }
}

async function refresh({ initial = false } = {}) {
  try {
    const { data, changed } = await fetchJobs();
    ui.loadError = null;
    if (!changed && !initial) return renderStatus();
    const before = new Set(ui.jobs.map((j) => j.id));
    ingest(data);
    if (!initial) {
      const fresh = ui.jobs.filter((j) => !before.has(j.id) && !j.baseline && j.status === 'open' && isForYou(j) && !state.hidden[j.id]);
      if (fresh.length) announce(fresh);
    }
    render({ keepScroll: !initial });
  } catch (error) {
    ui.loadError = error.message;
    if (initial) render();
    else renderStatus();
  }
}

function announce(fresh) {
  ui.unseen += fresh.length;
  updateTitle();
  toast(`${fresh.length} new ${fresh.length === 1 ? 'role' : 'roles'} for you`, {
    action: 'Show',
    onAction: () => {
      location.hash = '#/discover';
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  });
  if (state.settings.notifications && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
    const first = fresh[0];
    const previews = state.settings.showPreviews;
    const n = new Notification(previews && fresh.length === 1 ? `${first.company}: ${first.title}` : `${fresh.length} new internship${fresh.length === 1 ? '' : 's'} for you`, {
      body: !previews ? 'Open early. to view.' : fresh.length === 1 ? locationSummary(first) : fresh.slice(0, 4).map((j) => `${j.company} · ${j.title}`).join('\n'),
      tag: 'early-new',
    });
    n.onclick = () => {
      window.focus();
      if (fresh.length === 1) openDrawer(first.id);
    };
  }
}

function updateTitle() {
  document.title = ui.unseen ? `(${ui.unseen}) early.` : 'early.';
  $('.bell-dot').hidden = !ui.unseen;
}

/* ---------- Rendering ---------- */

function render({ keepScroll = false } = {}) {
  const y = window.scrollY;
  const view = $('#view');
  const now = Date.now();
  for (const a of document.querySelectorAll('.tabs a')) a.classList.toggle('active', a.dataset.tab === ui.tab);
  $('[data-count="saved"]').textContent = Object.keys(state.saved).length || '';
  $('[data-count="applications"]').textContent = Object.keys(state.applications).length || '';
  $('#avatar').textContent = (state.settings.initials || '⚙').slice(0, 2).toUpperCase();

  if (!ui.data) {
    view.innerHTML = ui.loadError
      ? `<div class="empty"><h3>Couldn't load jobs.</h3><p>${esc(ui.loadError)}<br><span style="color:var(--text-4)">Data source: ${esc(dataBase())}/jobs.json. If you just set this up, the first scan may still be running.</span></p><p><button class="btn" data-action="retry">Try again</button></p></div>`
      : `<section class="hero"><div class="skeleton" style="height:40px;width:70%"></div><div class="skeleton" style="width:40%"></div></section>${'<div class="skeleton" style="height:56px;margin:18px 0"></div>'.repeat(5)}`;
    renderStatus();
    return;
  }

  const ctx = { jobs: ui.jobs, jobsById: ui.jobsById, query: ui.query, limit: ui.limit, lastVisit, now, panelOpen: ui.panelOpen };
  if (ui.tab === 'saved') view.innerHTML = savedHtml(ctx);
  else if (ui.tab === 'applications') view.innerHTML = applicationsHtml(ctx);
  else if (ui.tab === 'companies') view.innerHTML = companiesHtml({ ...ctx, sources: ui.data.sources || [], query: ui.companyQuery, filter: ui.companyFilter, repo: repoInfo() });
  else view.innerHTML = discoverHtml(ctx);

  if (keepScroll) window.scrollTo(0, y);
  renderStatus();
  if (ui.drawerId) renderDrawer();
}

function rerenderKeepingFocus() {
  const active = document.activeElement;
  const id = active?.id;
  const pos = active?.selectionStart;
  render({ keepScroll: true });
  if (id) {
    const el = document.getElementById(id);
    if (el) {
      el.focus();
      if (pos != null) el.setSelectionRange(pos, pos);
    }
  }
}

function sourceHealth(s, now = Date.now()) {
  // Partly read boards still delivered their first pages, and bot checks are not quota limits.
  if (s.lastError && s.partial) return ['warn', 'Partly read'];
  if (s.throttledUntil && s.throttledUntil > now) return ['warn', s.challenged ? 'Bot check' : 'Rate limited'];
  if (!s.lastAttemptAt) return s.auto ? ['ok', 'Queued'] : ['warn', 'Pending'];
  if (!s.consecutiveFailures) return ['ok', 'Healthy'];
  return s.consecutiveFailures < 3 ? ['warn', 'Retrying'] : ['bad', 'Failing'];
}

function renderStatus() {
  const el = $('#source-status');
  const text = $('.status-text', el);
  const updated = $('#updated');
  if (!ui.data) {
    el.className = `status${ui.loadError ? ' bad' : ''}`;
    text.textContent = ui.loadError ? 'Data unavailable' : 'Loading sources…';
    updated.textContent = '';
    return;
  }
  const now = Date.now();
  const sources = ui.data.sources || [];
  const unhealthy = sources.filter((s) => sourceHealth(s, now)[0] !== 'ok').length;
  const staleMin = (now - ui.data.generatedAt) / 60000;
  let cls = 'ok';
  let label = 'All sources operational';
  if (staleMin > 45) {
    cls = staleMin > 180 ? 'bad' : 'warn';
    label = `Scanner last ran ${timeAgo(ui.data.generatedAt, now)}`;
  } else if (unhealthy) {
    cls = unhealthy > sources.length / 4 ? 'bad' : 'warn';
    label = `${unhealthy} of ${sources.length} sources degraded`;
  }
  el.className = `status ${cls}`;
  text.textContent = label;
  updated.textContent = ui.loadError ? `Offline · showing data from ${timeAgo(ui.data.generatedAt, now)}` : `Updated ${timeAgo(ui.data.generatedAt, now)}`;
}

/** Keeps "4 min ago" labels honest without re-rendering the list. */
function tick() {
  const now = Date.now();
  for (const el of document.querySelectorAll('[data-age]')) {
    const job = ui.jobsById.get(el.dataset.age);
    if (!job) continue;
    const age = ageLabel(job, now);
    el.textContent = age.text;
    el.className = `age ${age.cls}`;
  }
  renderStatus();
}

/* ---------- Drawer ---------- */

let drawerDesc = { id: null, text: null, loading: false };
let focusBeforeDrawer = null;

function findJob(id) {
  const job = ui.jobsById.get(id);
  if (job) return job;
  const snap = state.applications[id]?.job || state.saved[id]?.job;
  return snap ? { ...snap, status: 'closed', gone: true, baseline: true, terms: snap.terms || [], regions: snap.regions || [], locations: snap.locations || [], sources: [] } : null;
}

function openDrawer(id, { push = true } = {}) {
  const job = findJob(id);
  if (!job) return toast('That role is no longer listed.');
  if (!ui.drawerId) focusBeforeDrawer = document.activeElement?.closest?.('[data-id]')?.dataset.id || null;
  ui.drawerId = job.id;
  if (push) history.pushState(null, '', `#/job/${encodeURIComponent(job.id)}`);
  $('#scrim').hidden = false;
  const drawer = $('#drawer');
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  if (drawerDesc.id !== job.id) {
    drawerDesc = { id: job.id, text: null, loading: job.desc };
    if (job.desc) {
      loadDescription(job.id).then((text) => {
        if (drawerDesc.id !== job.id) return;
        drawerDesc = { id: job.id, text, loading: false };
        renderDrawer();
      });
    }
  }
  renderDrawer();
  drawer.scrollTop = 0;
  drawer.focus({ preventScroll: true });
}

function renderDrawer() {
  const job = findJob(ui.drawerId);
  if (!job) return closeDrawer();
  $('#drawer').innerHTML = drawerHtml(job, { description: drawerDesc.text, loadingDescription: drawerDesc.loading, extension: extensionInfo(), now: Date.now() });
}

function closeDrawer({ fromHistory = false } = {}) {
  if (!ui.drawerId) return;
  ui.drawerId = null;
  $('#scrim').hidden = true;
  const drawer = $('#drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  if (!fromHistory) history.replaceState(null, '', `#/${ui.tab}`);
  render({ keepScroll: true });
  const row = focusBeforeDrawer && document.querySelector(`.row[data-id="${CSS.escape(focusBeforeDrawer)}"]`);
  if (row) row.focus({ preventScroll: true });
  else drawer.blur();
}

/* ---------- Actions ---------- */

async function coverLetter(job, button) {
  if (button) {
    button.disabled = true;
    button.dataset.label = button.innerHTML;
    button.innerHTML = '<span class="spinner"></span>' + (button.classList.contains('btn') ? ' Preparing…' : '');
  }
  try {
    const result = await generateCoverLetter(job);
    if (result.mode === 'extension') {
      toast('Ready in ChatGPT. Review and press Enter.');
    } else {
      const reason = result.reason === 'draft-present' ? 'Your existing draft was left intact.' :
        result.reason ? 'The extension could not fill ChatGPT. This preview uses the default instructions.' : '';
      openSheet(`<h3>Review cover letter prompt</h3><p>${esc(reason)} Copy only what you want to share. Clipboard history may retain a copy.</p>
        <div class="field"><textarea id="cover-preview" rows="10" autocomplete="off" spellcheck="false"></textarea></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn" data-sheet-close>Close</button>
        <button class="btn" id="cover-open">Open ChatGPT</button><button class="btn primary" id="cover-copy">Copy prompt</button></div>`);
      $('#cover-preview').value = result.prompt;
      $('[data-sheet-close]').onclick = closeSheet;
      $('#cover-open').onclick = openChatGPT;
      $('#cover-copy').onclick = async () => {
        const preview = $('#cover-preview');
        try { await navigator.clipboard.writeText(preview.value); toast('Prompt copied'); }
        catch { preview.select(); toast('Use your browser’s Copy command.'); }
      };
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = button.dataset.label;
    }
  }
}

function afterApplyClick(job) {
  if (state.applications[job.id]) return;
  setTimeout(() => toast(`Applied to ${job.company}?`, {
    action: 'Mark applied',
    duration: 12000,
    onAction: () => {
      setApplication(job, { status: 'applied' });
      render({ keepScroll: true });
    },
  }), 800);
}

function jobFromEvent(target) {
  const id = target.closest('[data-id]')?.dataset.id || ui.drawerId;
  return id ? findJob(id) : null;
}

function handleFilterAction(action, value) {
  const f = state.filters;
  const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  switch (action) {
    case 'view': f.view = value; break;
    case 'term': f.terms = toggle(f.terms, value); break;
    case 'region': f.regions = toggle(f.regions, value); break;
    case 'spec': f.specs = toggle(f.specs, value); break;
    case 'posted': f.posted = f.posted === value ? 'any' : value; break;
    case 'tier': f.tier = value; break;
    case 'flag': f[value] = !f[value]; break;
    case 'reset-filters':
      Object.assign(f, { view: 'foryou', terms: [], regions: [], specs: [], posted: 'any', tier: 'any', hideApplied: false, coopOnly: false, showClosed: false });
      ui.query = '';
      break;
    default: return false;
  }
  ui.limit = PAGE;
  save();
  rerenderKeepingFocus();
  return true;
}

document.addEventListener('click', async (event) => {
  const target = event.target;
  const actionEl = target.closest('[data-action]');
  const action = actionEl?.dataset.action;

  if (action) {
    if (handleFilterAction(action, actionEl.dataset.value)) return;
    const job = jobFromEvent(actionEl);
    switch (action) {
      case 'toggle-panel':
        event.preventDefault();
        ui.panelOpen = !ui.panelOpen;
        return rerenderKeepingFocus();
      case 'more':
        ui.limit += PAGE;
        return render({ keepScroll: true });
      case 'retry':
        return refresh({ initial: true });
      case 'save':
        event.stopPropagation();
        if (job) toast(toggleSaved(job) ? 'Saved' : 'Removed from saved');
        return render({ keepScroll: true });
      case 'apply':
        event.stopPropagation();
        if (job) afterApplyClick(job);
        return;
      case 'cover':
        event.stopPropagation();
        if (job) coverLetter(job, actionEl);
        return;
      case 'mark-applied':
        if (job) setApplication(job, { status: 'applied' });
        toast('Added to applications');
        return render({ keepScroll: true });
      case 'hide':
        if (!job) return;
        toggleHidden(job.id);
        toast(state.hidden[job.id] ? 'Hidden. You won’t see this role again.' : 'Unhidden', state.hidden[job.id] ? { action: 'Undo', onAction: () => { toggleHidden(job.id); render({ keepScroll: true }); } } : {});
        syncToExtension();
        return state.hidden[job.id] ? closeDrawer() : renderDrawer();
      case 'close-drawer':
        return closeDrawer();
      case 'watch': {
        event.stopPropagation();
        const name = actionEl.closest('[data-company]')?.dataset.company;
        if (!name) return;
        toast(toggleWatch(name) ? `Watching ${name}: its roles will always show in For you` : `Stopped watching ${name}`);
        syncToExtension();
        return render({ keepScroll: true });
      }
      case 'company-filter':
        ui.companyFilter = actionEl.dataset.value;
        ui.limit = PAGE;
        return rerenderKeepingFocus();
    }
  }

  const row = target.closest('.row[data-id]');
  if (row && !target.closest('a,button,select,textarea,input')) return openDrawer(row.dataset.id);

  const companyRow = target.closest('.company-row[data-company]');
  if (companyRow && !target.closest('button')) {
    ui.query = companyRow.dataset.company;
    state.filters.view = 'all';
    save();
    location.hash = '#/discover';
  }
});

document.addEventListener('change', (event) => {
  const el = event.target;
  if (el.dataset.action === 'sort') {
    state.filters.sort = el.value;
    save();
    render({ keepScroll: true });
  } else if (el.dataset.action === 'status') {
    const job = findJob(ui.drawerId);
    if (!job) return;
    if (el.value === '__remove') setApplication(job, null);
    else setApplication(job, { status: el.value });
    render({ keepScroll: true });
  }
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.id === 'q') {
    ui.query = el.value;
    ui.limit = PAGE;
    rerenderKeepingFocus();
  } else if (el.id === 'cq') {
    ui.companyQuery = el.value;
    rerenderKeepingFocus();
  } else if (el.dataset.action === 'notes') {
    const job = findJob(ui.drawerId);
    if (job) setApplication(job, { notes: el.value });
  }
});

document.addEventListener('submit', async (event) => {
  if (event.target.id !== 'add-company') return;
  event.preventDefault();
  const form = new FormData(event.target);
  await testCompanySource(String(form.get('name')).trim(), String(form.get('ats')), String(form.get('ref')).trim());
});

document.addEventListener('keydown', (event) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (event.key === 'Escape') {
    if (!$('#sheet').hidden) return closeSheet();
    if (ui.drawerId) return closeDrawer();
  }
  if (event.key === '/' && !typing) {
    event.preventDefault();
    if (ui.tab !== 'discover') location.hash = '#/discover';
    setTimeout(() => $('#q')?.focus(), 0);
  }
  if (event.key === 'Enter' && !typing && document.activeElement?.matches('.row[data-id]')) openDrawer(document.activeElement.dataset.id);
});

$('#scrim').addEventListener('click', () => closeDrawer());
$('#avatar').addEventListener('click', () => openSettings());
$('#sync-badge').addEventListener('click', openSettings);
$('#source-status').addEventListener('click', () => openSources());
$('#bell').addEventListener('click', () => openWhatsNew());

/* ---------- Add company ---------- */

async function testCompanySource(name, ats, ref) {
  const out = $('#add-company-result');
  const slug = ats === 'workday' ? ref : ref.replace(/^https?:\/\/[^/]+\//, '').split(/[/?#]/)[0];
  const entry = ats === 'workday' ? { ats, url: ref } : { ats, slug };
  const snippet = `"${name}": { "domain": "", "sources": [${JSON.stringify(entry).replace(/,/g, ', ').replace(/:/g, ': ')}] },`;
  out.innerHTML = '<div class="code">Testing…</div>';
  const endpoints = {
    greenhouse: [`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, (d) => d.jobs.map((j) => j.title)],
    lever: [`https://api.lever.co/v0/postings/${slug}?mode=json`, (d) => d.map((j) => j.text)],
    ashby: [`https://api.ashbyhq.com/posting-api/job-board/${slug}`, (d) => d.jobs.map((j) => j.title)],
  };
  let verdict;
  if (ats === 'workday') {
    verdict = `Workday blocks browser requests. Verify locally with: npm run verify -- workday ${ref} "${name}"`;
  } else {
    try {
      const [url, titles] = endpoints[ats];
      const res = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`HTTP ${res.status}: board "${slug}" not found`);
      const list = titles(await res.json());
      const interns = list.filter((t) => /intern|co-?op|student/i.test(t));
      verdict = `✓ ${list.length} open postings, ${interns.length} look like internships${interns.length ? `:\n  ${interns.slice(0, 5).join('\n  ')}` : ' (that’s fine: they’ll be caught the minute they post)'}`;
    } catch (error) {
      verdict = `✗ ${error.message}`;
    }
  }
  out.innerHTML = `<div class="code">${esc(verdict)}\n\nAdd to config/companies.json:\n${esc(snippet)}</div>`;
}

/* ---------- Sheets ---------- */

function openSheet(html) {
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="sheet-card">${html}</div>`;
  sheet.hidden = false;
  sheet.onclick = (e) => { if (e.target === sheet) closeSheet(); };
}
function closeSheet() {
  $('#sheet').hidden = true;
  $('#sheet').innerHTML = '';
}

function openSources() {
  if (!ui.data) return;
  const now = Date.now();
  const sources = [...(ui.data.sources || [])].sort((a, b) => {
    const rank = { bad: 0, warn: 1, ok: 2 };
    return rank[sourceHealth(a, now)[0]] - rank[sourceHealth(b, now)[0]] || (a.company || '').localeCompare(b.company || '');
  });
  const healthy = sources.filter((s) => sourceHealth(s, now)[0] === 'ok').length;
  // Boards learned from feeds number in the hundreds; list only those with openings or trouble.
  const learned = sources.filter((s) => s.auto).length;
  const listed = sources.filter((s) => !s.auto || s.count || sourceHealth(s, now)[0] !== 'ok');
  openSheet(`<h3>Sources</h3>
    <p>${healthy} of ${sources.length} healthy · last scan ${esc(timeAgo(ui.data.generatedAt, now))} · took ${Math.round((ui.data.scanDurationMs || 0) / 1000)}s${learned ? `<br>Includes ${learned.toLocaleString()} employer boards found automatically. Those without matching roles are not listed.` : ''}</p>
    <div class="source-list">${listed.map((s) => {
      const [cls, label] = sourceHealth(s, now);
      return `<div class="source-item"><span>${esc(s.company || s.label || SOURCE_LABELS[s.ats])} <span style="color:var(--text-4)">· ${esc(s.label || SOURCE_LABELS[s.ats])}</span></span><span class="pill-status ${cls}">${label}</span>
        <span class="err">${s.lastSuccessAt ? `Last success ${esc(timeAgo(s.lastSuccessAt, now))} · ${s.count ?? 0} matching` : 'Never succeeded'}${s.lastError && cls !== 'ok' ? ` · ${esc(s.lastError)}` : ''}</span></div>`;
    }).join('')}</div>
    <p style="margin-top:16px"><button class="btn" data-sheet-close>Done</button></p>`);
  $('[data-sheet-close]').onclick = closeSheet;
}

function openWhatsNew() {
  ui.unseen = 0;
  updateTitle();
  if (!ui.data) return;
  const now = Date.now();
  const recent = ui.jobs.filter((j) => j.status === 'open' && !j.baseline && isForYou(j) && !state.hidden[j.id] && now - j.firstSeenAt < 86400000).slice(0, 30);
  openSheet(`<h3>Last 24 hours</h3><p>${recent.length ? `${recent.length} new role${recent.length > 1 ? 's' : ''} for you.` : 'Nothing new in the last day. The scanner checks every few minutes.'}</p>
    <ul class="rows">${recent.map((j) => rowHtml(j, { now, lastVisit })).join('')}</ul>
    ${notificationHint()}
    <p style="margin-top:16px"><button class="btn" data-sheet-close>Close</button></p>`);
  $('[data-sheet-close]').onclick = closeSheet;
  $('#sheet .rows')?.addEventListener('click', (e) => {
    const row = e.target.closest('.row[data-id]');
    if (row && !e.target.closest('a,button')) { closeSheet(); openDrawer(row.dataset.id); }
  });
}

function notificationHint() {
  if (extensionInfo()) return '<p class="hint" style="color:var(--text-3)">Desktop alerts are on via the extension, even when this tab is closed.</p>';
  return '<p class="hint" style="color:var(--text-3)">Install the companion extension for alerts when this tab is closed, or set up ntfy for phone push (see README).</p>';
}

function openSettings() {
  const s = state.settings;
  const ext = extensionInfo();
  openSheet(`<h3>Settings</h3><p>Local by default. Sync is optional.</p>
    ${syncControls()}
    <div class="sheet-section">
      <h4>Profile</h4>
      <div class="field"><label for="s-initials">Initials</label><input id="s-initials" maxlength="2" value="${esc(s.initials)}"></div>
    </div>
    <div class="sheet-section">
      <div class="switch-row"><div><h4>Desktop notifications</h4><p class="hint" style="margin:4px 0 0">Alert me about new roles for me while this tab is open.</p></div>
        <label class="switch"><input type="checkbox" id="s-notify"${s.notifications ? ' checked' : ''}><span></span></label></div>
      ${notificationHint()}
      <div class="switch-row"><div><h4>Show details in website alerts</h4><p class="hint" style="margin:4px 0 0">Company and role names may appear on your lock screen.</p></div>
        <label class="switch"><input type="checkbox" id="s-previews"${s.showPreviews ? ' checked' : ''}><span></span></label></div>
    </div>
    <div class="sheet-section">
      <h4>Cover letters</h4>
      ${ext ? `<p class="hint" style="margin:0">Extension connected (v${esc(ext.version)}). Manage your conversation and instructions in the extension.</p>
        <div><button class="btn sm" id="s-ext-options">Open extension settings</button></div>` :
        `<p class="hint" style="margin:0">Review and copy the prompt manually. These two fields are cleared when this page reloads.</p>
        <div class="field"><label for="s-url">ChatGPT conversation URL</label><input id="s-url" autocomplete="off" spellcheck="false" placeholder="https://chatgpt.com/c/…" value="${esc(s.chatgptUrl)}"></div>
        <div class="field"><label for="s-prefix">Prompt prefix</label><textarea id="s-prefix" rows="4" autocomplete="off" spellcheck="false">${esc(s.promptPrefix)}</textarea></div>`}
    </div>
    <div class="sheet-section">
      <h4>Your data</h4>
      <p class="hint">JSON exports are unencrypted and include notes. Keep them private. Settings and sync keys are excluded.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn sm" id="s-export">Export</button>
        <label class="btn sm" style="cursor:pointer">Import<input type="file" id="s-import" accept="application/json" hidden></label>
        <button class="btn sm ghost" id="s-reset" style="color:var(--danger)">Reset this browser</button>
      </div>
      <div class="field"><label for="s-data">Public data folder (this site or raw.githubusercontent.com)</label><input id="s-data" autocomplete="off" spellcheck="false" placeholder="${esc(dataBase())}" value="${esc(s.dataUrl)}"></div>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;padding-top:6px">
      <button class="btn ghost" data-sheet-close>Cancel</button><button class="btn primary" id="s-save">Save</button>
    </div>`);

  $('[data-sheet-close]').onclick = closeSheet;
  bindSync();
  $('#s-ext-options')?.addEventListener('click', () => window.postMessage({ source: 'early-tracker', type: 'OPEN_OPTIONS' }, location.origin));
  $('#s-export').onclick = () => {
    if (!confirm('Save an unencrypted file including your application notes? Keep this file out of public folders.')) return;
    const blob = new Blob([exportData()], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `early-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('#s-import').onchange = async (e) => {
    try {
      importData(await e.target.files[0].text());
      toast('Imported');
      closeSheet();
      render();
    } catch (error) {
      toast(`Import failed: ${error.message}`);
    }
  };
  $('#s-reset').onclick = async () => {
    if (!confirm('Disconnect sync and delete local data in this browser? The encrypted file will stay intact.')) return;
    try { await disconnect(); } catch { return toast('Could not disconnect. No data was reset.'); }
    resetData();
    syncToExtension();
    closeSheet();
    render();
  };
  $('#s-save').onclick = async () => {
    const wantsNotify = $('#s-notify').checked;
    if (wantsNotify && 'Notification' in window && Notification.permission !== 'granted') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') toast('Notifications are blocked in your browser settings.');
    }
    const source = $('#s-data').value.trim();
    if (source && !publicDataBase(source)) return toast('Use a public data folder on this site or raw.githubusercontent.com without credentials or query parameters.');
    const chat = $('#s-url')?.value.trim() || '';
    if (chat && !conversationUrl(chat)) return toast('Enter a ChatGPT conversation URL containing /c/.');
    const dataChanged = publicDataBase(source) !== s.dataUrl;
    Object.assign(s, {
      initials: $('#s-initials').value.trim(),
      notifications: wantsNotify,
      showPreviews: $('#s-previews').checked,
      chatgptUrl: conversationUrl(chat),
      promptPrefix: $('#s-prefix')?.value.trim() || DEFAULT_PROMPT_PREFIX,
      dataUrl: publicDataBase(source),
    });
    save();
    closeSheet();
    toast('Settings saved');
    if (dataChanged) refresh({ initial: true });
    else render({ keepScroll: true });
  };
}

/* ---------- Toasts ---------- */

function toast(message, { action, onAction, duration = 4500 } = {}) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button>${esc(action)}</button>` : ''}`;
  const remove = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 200);
  };
  if (action) el.querySelector('button').onclick = () => { onAction?.(); remove(); };
  const container = $('#toasts');
  while (container.children.length > 2) container.firstChild.remove();
  container.append(el);
  setTimeout(remove, duration);
}

/* ---------- Routing ---------- */

function route() {
  const hash = decodeURIComponent(location.hash.slice(2));
  if (hash.startsWith('job/')) {
    const id = hash.slice(4);
    if (!ui.data) return; // opened once data arrives
    if (ui.drawerId !== id) openDrawer(id, { push: false });
    return;
  }
  if (ui.drawerId) closeDrawer({ fromHistory: true });
  const tab = ['discover', 'saved', 'applications', 'companies'].includes(hash) ? hash : 'discover';
  if (tab !== ui.tab) {
    ui.tab = tab;
    ui.limit = PAGE;
    render();
    window.scrollTo(0, 0);
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    ui.unseen = 0;
    updateTitle();
    if (Date.now() - (ui.data?.generatedAt || 0) > 60000) refresh();
  }
});

onExtensionChange(() => {
  if (ui.drawerId) renderDrawer();
});

/* ---------- Boot ---------- */

(async function boot() {
  const initialHash = decodeURIComponent(location.hash.slice(2));
  if (['saved', 'applications', 'companies'].includes(initialHash)) ui.tab = initialHash;
  initBridge();
  initSync(() => {
    syncToExtension();
    const active = document.activeElement;
    if (active?.dataset.action === 'notes') {
      active.addEventListener('blur', () => render({ keepScroll: true }), { once: true });
    } else if (active?.id === 'q' || active?.id === 'cq') rerenderKeepingFocus();
    else render({ keepScroll: true });
  });
  render();
  await refresh({ initial: true });
  if (initialHash.startsWith('job/') && ui.data) openDrawer(initialHash.slice(4), { push: false });
  setInterval(refresh, POLL_MS);
  setInterval(tick, 30000);
})();
