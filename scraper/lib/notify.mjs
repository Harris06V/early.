import { fetchJson } from './http.mjs';

const MAX_INDIVIDUAL = 4;

function line(job) {
  return `${job.title} · ${job.company} · ${job.locations.slice(0, 2).join(' / ') || 'Location n/a'}`;
}

/** Optional push channels configured via repository secrets. Failures never fail the scan. */
export async function notify(jobs, { siteUrl, log }) {
  if (!jobs.length) return;
  const { NTFY_TOPIC, NTFY_SERVER = 'https://ntfy.sh', DISCORD_WEBHOOK_URL } = process.env;
  const tasks = [];

  if (NTFY_TOPIC) {
    const batch = jobs.length > MAX_INDIVIDUAL
      ? [{ title: `${jobs.length} new internships`, body: jobs.slice(0, 8).map(line).join('\n'), click: siteUrl }]
      : jobs.map((j) => ({ title: `${j.company}: ${j.title}`, body: line(j), click: siteUrl ? `${siteUrl}#/job/${encodeURIComponent(j.id)}` : j.url }));
    for (const msg of batch) {
      tasks.push(
        fetch(`${NTFY_SERVER.replace(/\/$/, '')}/${NTFY_TOPIC}`, {
          method: 'POST',
          body: msg.body,
          headers: { Title: msg.title, Tags: 'briefcase', Priority: '4', ...(msg.click ? { Click: msg.click } : {}) },
        }).then((r) => { if (!r.ok) throw new Error(`ntfy ${r.status}`); }),
      );
    }
  }

  if (DISCORD_WEBHOOK_URL) {
    const embeds = jobs.slice(0, 10).map((j) => ({
      title: `${j.title}`.slice(0, 250),
      url: j.url,
      description: `**${j.company}** · ${j.locations.slice(0, 3).join(' / ')}${j.terms.length ? ` · ${j.terms.join(', ')}` : ''}`,
      color: 0x3ddc84,
    }));
    tasks.push(fetchJson(DISCORD_WEBHOOK_URL + '?wait=true', { method: 'POST', body: { content: `${jobs.length} new internship${jobs.length > 1 ? 's' : ''}`, embeds }, retries: 1 }));
  }

  const results = await Promise.allSettled(tasks);
  for (const r of results) if (r.status === 'rejected') log(`notify failed: ${r.reason?.message || r.reason}`);
}
