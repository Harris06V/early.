export const SITE = 'https://harris06v.github.io/early./';
export const FEED = 'https://raw.githubusercontent.com/Harris06V/early./data';

export function conversation(raw) {
  try {
    const u = new URL(raw);
    if (!['https://chatgpt.com', 'https://chat.openai.com'].includes(u.origin) || u.username || u.password) return '';
    const match = u.pathname.match(/^((?:\/g\/[\w-]+)?\/c\/[\w-]+)\/?$/);
    return match ? `https://chatgpt.com${match[1]}` : '';
  } catch { return ''; }
}

// Send public job identifiers, never browser session keys, tracking parameters
// or fragments from a signed-in tab.
export function postingUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    const clean = new URL(u.origin + u.pathname);
    for (const name of ['gh_jid', 'jobId', 'jobid', 'reqId', 'requisitionId']) {
      const id = u.searchParams.get(name);
      if (id && /^[\w-]{1,64}$/.test(id)) clean.searchParams.set(name, id);
    }
    return clean.href;
  } catch { return ''; }
}

export function isTracker(sender) {
  if (sender.frameId !== 0 || !sender.tab || !sender.url) return false;
  return [SITE, `${SITE}index.html`].includes(sender.url.split(/[?#]/)[0]);
}

// Migrate only after the local write succeeds. A local preference always wins.
export async function migrateSettings(storage) {
  await Promise.all([storage.local, storage.sync].map(area => area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })));
  const { settings } = await storage.local.get('settings');
  const legacy = (await storage.sync.get('settings')).settings;
  if (!settings && legacy) await storage.local.set({ settings: {
    conversationUrl: conversation(legacy.conversationUrl),
    promptPrefix: legacy.promptPrefix,
    notifications: legacy.notifications !== false,
  } });
  if (legacy) await storage.sync.remove('settings');
}
