import { entries, track, materialize, records, merge } from './vault.js';
const KEY = 'early:v1';

export const APPLICATION_STATUSES = [
  ['applied', 'Applied'],
  ['assessment', 'Assessment'],
  ['interview', 'Interview'],
  ['offer', 'Offer'],
  ['rejected', 'Rejected'],
];

export const DEFAULT_PROMPT_PREFIX =
  'Using my resume, experience, and the cover letter instructions already in this conversation, write a tailored cover letter for the job posting below.';

const defaults = () => ({
  saved: {},
  applications: {},
  hidden: {},
  watch: [],
  lastVisitAt: 0,
  filters: { view: 'foryou', terms: [], regions: [], specs: [], posted: 'any', tier: 'any', hideApplied: false, coopOnly: false, showClosed: false, sort: 'discovered' },
  settings: { initials: '', notifications: false, showPreviews: false, chatgptUrl: '', promptPrefix: DEFAULT_PROMPT_PREFIX, dataUrl: '' },
});

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const base = defaults();
    return { ...base, ...raw, filters: { ...base.filters, ...raw.filters }, settings: { ...base.settings, ...raw.settings } };
  } catch {
    return defaults();
  }
}

const listeners = new Set();
export const state = load();
let previous = structuredClone(entries(state));

export function onTabUpdate(fn) {
  window.addEventListener('storage', event => {
    if (event.key !== KEY || event.storageArea !== localStorage) return;
    const latest = load();
    const changed = JSON.stringify(records(latest)) !== JSON.stringify(records(state));
    if (!changed) return;
    Object.assign(state, { revisions: {} }, latest, { settings: state.settings });
    previous = structuredClone(entries(state));
    fn();
  });
}

// Keep the no-extension cover letter fallback in memory for this page only.
function persist(data) {
  const { initials, notifications, showPreviews, dataUrl } = data.settings;
  localStorage.setItem(KEY, JSON.stringify({ ...data, settings: { initials, notifications, showPreviews, dataUrl } }));
}

export function save() {
  previous = track(state, previous);
  persist(state);
  for (const fn of listeners) fn();
}

export function applyRecords(data) {
  const current = records(state);
  const combined = merge(current, data);
  if (JSON.stringify(merge(current, {})) === JSON.stringify(combined)) return false;
  const patch = materialize(combined);
  persist({ ...state, ...patch });
  Object.assign(state, patch);
  previous = structuredClone(entries(state));
  return true;
}

export const onChange = (fn) => listeners.add(fn);

export function snapshot(job) {
  const { id, title, company, domain, url, locations, terms, tier, regions, pay, postedAt, postedPrecise, postedFrom } = job;
  return { id, title, company, domain, url, locations, terms, tier, regions, pay, postedAt, postedPrecise, postedFrom };
}

export function toggleSaved(job) {
  if (state.saved[job.id]) delete state.saved[job.id];
  else state.saved[job.id] = { savedAt: Date.now(), job: snapshot(job) };
  save();
  return Boolean(state.saved[job.id]);
}

export function setApplication(job, patch) {
  const prev = state.applications[job.id];
  if (patch === null) delete state.applications[job.id];
  else {
    state.applications[job.id] = {
      status: 'applied',
      appliedAt: Date.now(),
      notes: '',
      ...prev,
      ...patch,
      updatedAt: Date.now(),
      job: snapshot(job.title ? job : prev.job),
    };
  }
  save();
}

export function toggleHidden(id) {
  if (state.hidden[id]) delete state.hidden[id];
  else state.hidden[id] = Date.now();
  save();
}

export function toggleWatch(company) {
  const i = state.watch.indexOf(company);
  if (i >= 0) state.watch.splice(i, 1);
  else state.watch.push(company);
  save();
  return i < 0;
}

export function exportData() {
  const { saved, applications, hidden, watch, filters } = state;
  return JSON.stringify({ exportedAt: new Date().toISOString(), saved, applications, hidden, watch, filters }, null, 2);
}

export function importData(text) {
  const data = JSON.parse(text);
  if (typeof data !== 'object' || !data) throw new Error('Not a valid export file');
  for (const key of ['saved', 'applications', 'hidden', 'watch', 'filters']) {
    if (data[key] !== undefined) state[key] = Array.isArray(state[key]) ? [...data[key]] : { ...state[key], ...data[key] };
  }
  save();
}

export function resetData() {
  localStorage.removeItem(KEY);
  delete state.revisions;
  Object.assign(state, defaults());
  previous = {};
  save();
}
