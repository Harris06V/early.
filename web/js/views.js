import { esc, logo, ageLabel, locationSummary, formatDate, timeAgo, postedDay, postedLabel, payLabel, icons, REGION_LABELS, SOURCE_LABELS, publicLink } from './format.js';
import { state, APPLICATION_STATUSES } from './store.js';

const DAY = 86400000;

export const REGION_FILTERS = [
  ['gta', 'GTA', ['gta']],
  ['ontario', 'Ontario', ['gta', 'ontario']],
  ['canada', 'Canada', ['gta', 'ontario', 'canada', 'remote_ca']],
  ['us', 'US', ['us', 'remote_us']],
  ['remote', 'Remote', ['remote', 'remote_ca', 'remote_us']],
];
const POSTED = [['1h', 'Last hour', 3600000], ['24h', 'Last 24 hours', DAY], ['3d', 'Last 3 days', 3 * DAY], ['7d', 'Last week', 7 * DAY], ['any', 'Any time', Infinity]];
const SPECS = ['Software', 'Backend', 'Frontend', 'Full stack', 'Mobile', 'ML / AI', 'Data', 'Infrastructure', 'Security', 'Embedded & Systems', 'Quant', 'Research'];

export const isWatched = (job) => state.watch.includes(job.company);
export const isForYou = (job) => job.relevant || isWatched(job);

export function filterJobs(jobs, query, now = Date.now()) {
  const f = state.filters;
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const regionSet = new Set(REGION_FILTERS.filter(([id]) => f.regions.includes(id)).flatMap(([, , r]) => r));
  const window = POSTED.find(([id]) => id === f.posted)?.[2] ?? Infinity;

  const out = jobs.filter((job) => {
    if (state.hidden[job.id]) return false;
    if (job.status === 'closed' && !f.showClosed) return false;
    if (f.view === 'foryou' && !isForYou(job)) return false;
    if (f.view === 'watching' && !isWatched(job)) return false;
    if (f.terms.length && !job.terms.some((t) => f.terms.includes(t))) return false;
    if (regionSet.size && !job.regions.some((r) => regionSet.has(r))) return false;
    if (f.specs.length && !f.specs.includes(job.spec)) return false;
    if (window !== Infinity && (job.baseline || now - job.firstSeenAt > window)) return false;
    if (f.tier === 'top' && job.tier !== 'top') return false;
    if (f.tier === 'tiered' && !job.tier) return false;
    if (f.hideApplied && state.applications[job.id]) return false;
    if (f.coopOnly && !job.coop) return false;
    if (tokens.length) {
      const hay = `${job.title} ${job.company} ${job.locations.join(' ')} ${job.spec} ${job.terms.join(' ')} ${job.regions.map((r) => REGION_LABELS[r]).join(' ')}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) return false;
    }
    return true;
  });

  // Postings that predate tracking sort by their publish date (unknown → last), never as "just found".
  const discovered = (j) => (j.baseline ? j.postedAt || 0 : j.discoveredAt ?? j.firstSeenAt);
  const by = {
    discovered: (a, b) => discovered(b) - discovered(a),
    posted: (a, b) => (b.postedAt || b.firstSeenAt) - (a.postedAt || a.firstSeenAt),
    company: (a, b) => a.company.localeCompare(b.company) || b.firstSeenAt - a.firstSeenAt,
  }[f.sort] || ((a, b) => b.firstSeenAt - a.firstSeenAt);
  return out.sort(by);
}

export function rowHtml(job, { lastVisit = 0, now = Date.now(), side } = {}) {
  const age = ageLabel(job, now);
  const app = state.applications[job.id];
  const saved = Boolean(state.saved[job.id]);
  const closed = job.status === 'closed';
  const isNew = !job.baseline && (job.discoveredAt ?? job.firstSeenAt) > lastVisit && lastVisit > 0;
  const status = app ? APPLICATION_STATUSES.find(([id]) => id === app.status)?.[1] : null;
  const posted = postedLabel(job);
  const pay = payLabel(job);
  const sub = [job.terms?.length ? esc(job.terms.join(', ')) : null, job.spec ? `<span${job.terms?.length ? ' class="dot"' : ''}>${esc(job.spec)}</span>` : null]
    .filter(Boolean)
    .join(' ');
  return `<li class="row${closed ? ' closed' : ''}" data-id="${esc(job.id)}" tabindex="0">
    ${logo(job.company, job.domain)}
    <div>
      <div class="row-title">${isNew ? '<span class="new-dot" title="New since your last visit"></span>' : ''}${esc(job.title)}${status ? ` <span class="badge applied">${esc(status)}</span>` : ''}${closed ? ' <span class="badge closed">Closed</span>' : ''}</div>
      <div class="row-meta">${esc(job.company)} · ${esc(locationSummary(job))}</div>
      <div class="row-facts">
        ${pay ? `<span class="pay" title="${esc(pay.title)}">${esc(pay.value)}/hr${pay.currency ? ` <small>${esc(pay.currency)}</small>` : ''}</span>` : `<span class="pay none">${job.desc ? 'Pay not listed' : 'Pay unknown'}</span>`}
        <span class="posted" title="${esc(posted.title)}">${esc(posted.text)}</span>
      </div>
      <div class="row-sub">${sub}${job.tier === 'top' ? ' <span class="badge top">Top tier</span>' : ''}${job.coop ? ' <span class="badge">Co-op</span>' : ''}</div>
    </div>
    <div class="row-side">
      ${side ?? `<span class="age ${age.cls}" data-age="${esc(job.id)}" title="${job.baseline ? 'Posted before tracking began' : `Discovered ${new Date(job.discoveredAt ?? job.firstSeenAt).toLocaleString()}`}">${esc(age.text)}</span>`}
      <div class="row-actions">
        ${publicLink(job.url) ? `<button class="mini-btn hover-only" data-action="cover" title="Generate cover letter">${icons.sparkle}</button>
        <a class="mini-btn hover-only" data-action="apply" href="${esc(publicLink(job.url))}" target="_blank" rel="noopener" title="Open application">${icons.external}</a>` : ''}
        <button class="mini-btn${saved ? ' on' : ''}" data-action="save" title="${saved ? 'Saved' : 'Save'}" aria-pressed="${saved}">${icons.bookmark}</button>
      </div>
    </div>
  </li>`;
}

function chip(label, { on = false, attrs = '', count } = {}) {
  return `<button class="chip${on ? ' on' : ''}" ${attrs}>${esc(label)}${count != null ? ` <span class="n">${count}</span>` : ''}</button>`;
}

export function discoverHtml(ctx) {
  const { jobs, query, limit, lastVisit, now, panelOpen } = ctx;
  const f = state.filters;
  const open = jobs.filter((j) => j.status === 'open' && !state.hidden[j.id]);
  const forYou = open.filter(isForYou);
  const fresh = (j) => !j.baseline;
  const newSince = lastVisit ? forYou.filter((j) => fresh(j) && (j.discoveredAt ?? j.firstSeenAt) > lastVisit).length : 0;
  const today = forYou.filter((j) => fresh(j) && now - j.firstSeenAt < DAY).length;
  const week = forYou.filter((j) => fresh(j) && now - j.firstSeenAt < 7 * DAY).length;

  const termCounts = {};
  for (const j of forYou) for (const t of j.terms) termCounts[t] = (termCounts[t] || 0) + 1;
  const terms = Object.entries(termCounts).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const topTerms = terms.slice(0, 3);
  for (const t of f.terms) if (!topTerms.includes(t)) topTerms.push(t);

  const results = filterJobs(jobs, query, now);
  const activeAdvanced = f.specs.length + (f.tier !== 'any') + f.hideApplied + f.coopOnly + f.showClosed + (f.posted !== 'any' && f.posted !== '24h');

  return `
  <section class="hero">
    <h1>${newSince ? `<em>${newSince} new</em> since your last visit` : `${forYou.length.toLocaleString()} open roles for you`}</h1>
    <div class="stats">
      ${newSince ? `<span><b>${forYou.length.toLocaleString()}</b> open for you</span>` : ''}
      <span class="fresh"><b>${today}</b> new today</span>
      <span><b>${week}</b> this week</span>
      <span><b>${open.length.toLocaleString()}</b> total open</span>
    </div>
  </section>

  <label class="search">
    ${icons.search}
    <input id="q" type="search" placeholder="Search companies, roles, or locations" value="${esc(query)}" autocomplete="off" spellcheck="false">
    <kbd>/</kbd>
    <button class="icon-btn${panelOpen || activeAdvanced ? ' on' : ''}" data-action="toggle-panel" title="More filters" aria-expanded="${panelOpen}">${icons.sliders}</button>
  </label>

  <div class="chips scroll">
    ${chip('For you', { on: f.view === 'foryou', attrs: 'data-action="view" data-value="foryou"' })}
    ${chip('All jobs', { on: f.view === 'all', attrs: 'data-action="view" data-value="all"' })}
    ${state.watch.length ? chip('Watching', { on: f.view === 'watching', attrs: 'data-action="view" data-value="watching"' }) : ''}
    <span class="chip-sep"></span>
    ${topTerms.map((t) => chip(t, { on: f.terms.includes(t), attrs: `data-action="term" data-value="${esc(t)}"` })).join('')}
    <span class="chip-sep"></span>
    ${REGION_FILTERS.slice(0, 4).map(([id, label]) => chip(label, { on: f.regions.includes(id), attrs: `data-action="region" data-value="${id}"` })).join('')}
    ${chip('Last 24 hours', { on: f.posted === '24h', attrs: 'data-action="posted" data-value="24h"' })}
  </div>

  ${panelOpen ? `<div class="filters-panel">
    <div><h4>Term</h4><div class="chips">${terms.map((t) => chip(t, { on: f.terms.includes(t), attrs: `data-action="term" data-value="${esc(t)}"`, count: termCounts[t] })).join('') || '<span class="row-sub">No terms detected yet</span>'}</div></div>
    <div><h4>Location</h4><div class="chips">${REGION_FILTERS.map(([id, label]) => chip(label, { on: f.regions.includes(id), attrs: `data-action="region" data-value="${id}"` })).join('')}</div></div>
    <div><h4>Focus</h4><div class="chips">${SPECS.map((s) => chip(s, { on: f.specs.includes(s), attrs: `data-action="spec" data-value="${esc(s)}"` })).join('')}</div></div>
    <div><h4>Discovered</h4><div class="chips">${POSTED.map(([id, label]) => chip(label, { on: f.posted === id, attrs: `data-action="posted" data-value="${id}"` })).join('')}</div></div>
    <div><h4>Company</h4><div class="chips">
      ${chip('Any company', { on: f.tier === 'any', attrs: 'data-action="tier" data-value="any"' })}
      ${chip('Top & strong tech', { on: f.tier === 'tiered', attrs: 'data-action="tier" data-value="tiered"' })}
      ${chip('Top tier only', { on: f.tier === 'top', attrs: 'data-action="tier" data-value="top"' })}
    </div></div>
    <div><h4>Options</h4><div class="chips">
      ${chip('Co-op only', { on: f.coopOnly, attrs: 'data-action="flag" data-value="coopOnly"' })}
      ${chip('Hide applied', { on: f.hideApplied, attrs: 'data-action="flag" data-value="hideApplied"' })}
      ${chip('Show closed', { on: f.showClosed, attrs: 'data-action="flag" data-value="showClosed"' })}
      <button class="link" data-action="reset-filters">Reset filters</button>
    </div></div>
  </div>` : ''}

  <div class="list-head">
    <h2>${f.view === 'foryou' ? 'Latest for you' : f.view === 'watching' ? 'Watching' : 'Latest opportunities'}<span class="n">${results.length.toLocaleString()}</span></h2>
    <select class="select" data-action="sort" aria-label="Sort">
      <option value="discovered"${f.sort === 'discovered' ? ' selected' : ''}>Recently discovered</option>
      <option value="posted"${f.sort === 'posted' ? ' selected' : ''}>Recently posted</option>
      <option value="company"${f.sort === 'company' ? ' selected' : ''}>Company A–Z</option>
    </select>
  </div>
  ${results.length
    ? `<ul class="rows">${results.slice(0, limit).map((j) => rowHtml(j, { lastVisit, now })).join('')}</ul>
       ${results.length > limit ? `<div class="more"><button class="btn" data-action="more">Show more <span class="tab-count">${(results.length - limit).toLocaleString()}</span></button></div>` : ''}`
    : `<div class="empty"><h3>No matching roles</h3><p>${query ? 'Try a different search, or ' : ''}<button class="link" data-action="reset-filters">reset your filters</button>.</p></div>`}`;
}

/** Saved / applied items keep a snapshot so they survive the posting being pulled. */
function resolveJob(id, snap, jobsById) {
  return jobsById.get(id) || { ...snap, status: 'closed', gone: true, firstSeenAt: 0, baseline: true, terms: snap.terms || [], regions: snap.regions || [], locations: snap.locations || [] };
}

export function savedHtml({ jobsById, now }) {
  const items = Object.entries(state.saved).sort((a, b) => b[1].savedAt - a[1].savedAt);
  if (!items.length) return `<section class="hero"><h1>Saved</h1></section><div class="empty"><p>Nothing saved yet. Use the bookmark on any role.</p></div>`;
  return `<section class="hero"><h1>Saved</h1><p>${items.length} saved role${items.length > 1 ? 's' : ''}</p></section>
    <ul class="rows">${items.map(([id, s]) => rowHtml(resolveJob(id, s.job, jobsById), { now, side: `<span class="age baseline">Saved ${esc(formatDate(s.savedAt))}</span>` })).join('')}</ul>`;
}

export function applicationsHtml({ jobsById, now }) {
  const apps = Object.entries(state.applications);
  const counts = Object.fromEntries(APPLICATION_STATUSES.map(([id]) => [id, apps.filter(([, a]) => a.status === id).length]));
  const head = `<section class="hero"><h1>Applications</h1><p>${apps.length ? `${apps.length} submitted` : 'No applications tracked yet'}</p></section>
    <div class="stat-grid">${APPLICATION_STATUSES.map(([id, label]) => `<div class="stat"><span>${label}</span><b>${counts[id]}</b></div>`).join('')}</div>`;
  if (!apps.length) return `${head}<div class="empty"><p>When you apply, hit <b>Mark applied</b> on a role and it will show up here.</p></div>`;

  return head + APPLICATION_STATUSES.filter(([id]) => counts[id])
    .map(([id, label]) => {
      const rows = apps
        .filter(([, a]) => a.status === id)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .map(([jid, a]) => {
          const job = resolveJob(jid, a.job, jobsById);
          const side = `<span class="age baseline" title="Applied ${esc(new Date(a.appliedAt).toLocaleString())}">Applied ${esc(formatDate(a.appliedAt))}</span>`;
          return rowHtml(job, { now, side });
        });
      return `<div class="group-title">${label}</div><ul class="rows">${rows.join('')}</ul>`;
    })
    .join('');
}

export function companiesHtml({ jobs, sources, query, filter, repo, limit }) {
  const map = new Map();
  const ensure = (name, domain, tier) => {
    if (!map.has(name)) map.set(name, { name, domain, tier, open: 0, forYou: 0, ats: new Set(), latest: 0 });
    const c = map.get(name);
    c.domain ||= domain;
    c.tier ||= tier;
    return c;
  };
  for (const j of jobs) {
    if (j.status !== 'open') continue;
    const c = ensure(j.company, j.domain, j.tier);
    c.open++;
    if (isForYou(j)) c.forYou++;
    if (!j.baseline) c.latest = Math.max(c.latest, j.firstSeenAt);
  }
  for (const s of sources) if (s.company) ensure(s.company, null, null).ats.add(SOURCE_LABELS[s.ats] || s.ats);

  const q = query.toLowerCase();
  let list = [...map.values()].filter((c) => (!q || c.name.toLowerCase().includes(q)));
  if (filter === 'watching') list = list.filter((c) => state.watch.includes(c.name));
  if (filter === 'monitored') list = list.filter((c) => c.ats.size);
  if (filter === 'tiered') list = list.filter((c) => c.tier);
  list.sort((a, b) => Number(state.watch.includes(b.name)) - Number(state.watch.includes(a.name)) || b.forYou - a.forYou || b.open - a.open || a.name.localeCompare(b.name));

  const monitored = [...map.values()].filter((c) => c.ats.size).length;
  const filters = [['all', 'All'], ['watching', `Watching`], ['monitored', 'Polled directly'], ['tiered', 'Top & strong']];
  return `<section class="hero"><h1>Companies</h1><p>${monitored} career sites polled directly every few minutes, plus ${(map.size - monitored).toLocaleString()} more via community feeds. Star a company to always see and get notified about its roles, wherever they are.</p></section>
  <label class="search">${icons.search}<input id="cq" type="search" placeholder="Search companies" value="${esc(query)}" autocomplete="off"></label>
  <div class="chips">${filters.map(([id, label]) => chip(label, { on: filter === id, attrs: `data-action="company-filter" data-value="${id}"` })).join('')}</div>
  <ul class="rows" style="margin-top:14px">${list.slice(0, limit).map((c) => {
    const watched = state.watch.includes(c.name);
    return `<li class="row company-row" data-company="${esc(c.name)}" tabindex="0">
      ${logo(c.name, c.domain, 'sm')}
      <div>
        <div class="row-title">${esc(c.name)}${c.tier === 'top' ? ' <span class="badge top">Top tier</span>' : c.tier === 'strong' ? ' <span class="badge">Strong</span>' : ''}</div>
        <div class="row-sub">${c.open ? `${c.open} open${c.forYou !== c.open ? ` · ${c.forYou} for you` : ''}` : 'No open internships right now'}${c.ats.size ? `<span class="dot">Polled via ${esc([...c.ats].join(', '))}</span>` : ''}${c.latest ? `<span class="dot">Latest ${esc(timeAgo(c.latest))}</span>` : ''}</div>
      </div>
      <button class="mini-btn${watched ? ' on' : ''}" data-action="watch" title="${watched ? 'Stop watching' : 'Watch'}" aria-pressed="${watched}">${icons.star}</button>
    </li>`;
  }).join('')}</ul>
  ${list.length > limit ? `<div class="more"><button class="btn" data-action="more">Show more</button></div>` : ''}
  ${addCompanyHtml(repo)}`;
}

function addCompanyHtml(repo) {
  return `<div class="add-company">
    <h3>Add a company</h3>
    <p>Find the company's careers page. If it's hosted on Greenhouse, Lever, Ashby or Workday, paste the board slug or URL, test it, then add the generated line to <code>config/companies.json</code>.</p>
    <form class="form-row" id="add-company">
      <input name="name" placeholder="Company name" required>
      <select name="ats"><option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option><option value="workday">Workday</option></select>
      <input name="ref" placeholder="Slug or careers URL" required>
      <button class="btn" type="submit">Test</button>
    </form>
    <div id="add-company-result"></div>
    ${repo ? `<p style="margin:12px 0 0"><a class="link" target="_blank" rel="noopener" href="https://github.com/${esc(repo.owner)}/${esc(repo.repo)}/edit/main/config/companies.json">Open companies.json on GitHub ↗</a></p>` : ''}
  </div>`;
}

export function drawerHtml(job, { description, loadingDescription, extension, now }) {
  const app = state.applications[job.id];
  const saved = Boolean(state.saved[job.id]);
  const hidden = Boolean(state.hidden[job.id]);
  const age = ageLabel(job, now);
  const pay = payLabel(job);
  const facts = [
    ['Pay', pay ? `${pay.value}/hr${pay.currency ? ` ${pay.currency}` : ''}${pay.original ? ` (${pay.original})` : ''}` : job.desc ? 'Not listed' : 'Unknown'],
    ['Location', job.locations?.length ? job.locations.slice(0, 4).join(' / ') + (job.locations.length > 4 ? ` +${job.locations.length - 4}` : '') : REGION_LABELS[job.regions?.[0]] || '—'],
    ['Term', [job.terms?.join(', '), job.duration].filter(Boolean).join(' · ') || 'Not specified'],
    ['Discovered', job.gone ? '—' : job.discoveredAt ? timeAgo(job.discoveredAt, now) : job.baseline ? 'Before tracking began' : timeAgo(job.firstSeenAt, now)],
    ['Posted', job.postedAt ? `${postedDay(job, true)}${job.postedFrom === 'feed' ? ' (feed date)' : ''}` : 'Not given by employer'],
    ['Focus', job.spec || '—'],
    ['Found via', (job.sources || []).map((s) => SOURCE_LABELS[s] || s).join(', ') || '—'],
  ];
  return `<div class="drawer-inner">
    <div class="drawer-top">
      <span class="age ${age.cls}">${job.gone ? 'No longer listed' : job.status === 'closed' ? `Closed ${esc(timeAgo(job.closedAt, now))}` : esc(age.text)}</span>
      <button class="icon-btn" data-action="close-drawer" aria-label="Close">${icons.close}</button>
    </div>
    <div class="company-line">${logo(job.company, job.domain, 'lg')}<div><b>${esc(job.company)}</b>${job.tier === 'top' ? '<span class="badge top">Top tier</span>' : job.tier === 'strong' ? '<span class="badge">Strong tech</span>' : ''}</div></div>
    <h2>${esc(job.title)}</h2>
    <div class="facts">${facts.map(([k, v]) => `<div class="fact"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <div class="actions">
      ${publicLink(job.url) ? `<a class="btn primary" data-action="apply" href="${esc(publicLink(job.url))}" target="_blank" rel="noopener">Apply ${icons.external}</a>` : ''}
      <button class="btn" data-action="cover">${icons.sparkle} Generate cover letter</button>
      <button class="btn ghost${saved ? ' on' : ''}" data-action="save">${saved ? 'Saved' : 'Save'}</button>
    </div>
    <div class="track">
      ${app ? `<div class="track-row"><span>Applied ${esc(formatDate(app.appliedAt, true))}</span>
        <select class="status-select" data-action="status">${APPLICATION_STATUSES.map(([id, label]) => `<option value="${id}"${app.status === id ? ' selected' : ''}>${label}</option>`).join('')}<option value="__remove">Remove from applications</option></select></div>
        <textarea data-action="notes" autocomplete="off" spellcheck="false" placeholder="Notes: referral, recruiter, OA date…">${esc(app.notes || '')}</textarea>`
      : `<div class="track-row"><span style="color:var(--text-3)">Track this application</span><button class="btn sm" data-action="mark-applied">Mark applied</button></div>`}
    </div>
    <div class="section-title"><span>Job description</span>${extension ? '' : '<span style="text-transform:none;letter-spacing:0">Manual prompt preview</span>'}</div>
    ${loadingDescription ? '<div class="skeleton"></div><div class="skeleton" style="width:85%"></div><div class="skeleton" style="width:70%"></div>'
      : description ? `<div class="description">${esc(description)}</div>`
        : `<div class="description muted">The prompt will include a link to the posting. ${extension ? 'For the full description, open the posting and use the extension on that page.' : 'Open the posting to read it.'}</div>`}
    <p style="margin-top:28px"><button class="link${hidden ? '' : ' danger'}" data-action="hide">${hidden ? 'Unhide this role' : 'Not interested: hide this role'}</button></p>
  </div>`;
}
