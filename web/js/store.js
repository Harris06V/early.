// Personal state lives in localStorage only: nothing about your applications is published.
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
  settings: { initials: 'HV', notifications: false, chatgptUrl: '', promptPrefix: DEFAULT_PROMPT_PREFIX, dataUrl: '' },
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

export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  for (const fn of listeners) fn();
}

export const onChange = (fn) => listeners.add(fn);

export function snapshot(job) {
  const { id, title, company, domain, url, locations, terms, tier, regions } = job;
  return { id, title, company, domain, url, locations, terms, tier, regions };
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
  return JSON.stringify({ exportedAt: new Date().toISOString(), ...state }, null, 2);
}

export function importData(text) {
  const data = JSON.parse(text);
  if (typeof data !== 'object' || !data) throw new Error('Not a valid export file');
  for (const key of ['saved', 'applications', 'hidden', 'watch', 'filters', 'settings']) {
    if (data[key] !== undefined) state[key] = Array.isArray(state[key]) ? [...data[key]] : { ...state[key], ...data[key] };
  }
  save();
}

export function resetData() {
  localStorage.removeItem(KEY);
  Object.assign(state, defaults());
  save();
}
