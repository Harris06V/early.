import { fetchText } from './http.mjs';

const MAX_INDIVIDUAL = 4;

function line(job) {
  return `${job.title} · ${job.company} · ${job.locations.slice(0, 2).join(' / ') || 'Location n/a'}`;
}

/** Optional push channels configured via repository secrets. Failures never fail the scan. */
export async function notify(jobs, { siteUrl, log, env = process.env }) {
  if (!jobs.length) return;
  const { NTFY_TOPIC, NTFY_SERVER = 'https://ntfy.sh', DISCORD_WEBHOOK_URL } = env;
  const sorted = [...jobs].sort((a, b) => Number(b.regions.includes('gta')) - Number(a.regions.includes('gta')));
  // Keep webhook URLs and private topic names out of public Actions logs.
  async function send(channel, url, body) {
    try {
      const target = new URL(url);
      if (target.protocol !== 'https:' || target.username || target.password) throw Error('Invalid notification endpoint');
      await fetchText(url, { method: 'POST', body, redirect: 'error', accept: '*/*', timeoutMs: 8000, retries: 1 });
    } catch (error) {
      log(`::warning::${channel} delivery failed (${error.status || 'network error'})`);
    }
  }

  if (NTFY_TOPIC) {
    const size = sorted.length > MAX_INDIVIDUAL ? 8 : 1;
    for (let i = 0; i < sorted.length; i += size) {
      const batch = sorted.slice(i, i + size);
      const j = batch[0];
      await send('ntfy', NTFY_SERVER, {
        topic: NTFY_TOPIC, tags: ['briefcase'], priority: 4,
        title: batch.length === 1 ? `${j.company}: ${j.title}` : `${batch.length} new internships`,
        message: batch.map((job) => line(job).slice(0, 125)).join('\n'),
        click: batch.length === 1 ? j.url : siteUrl || j.url,
      });
    }
  }

  if (DISCORD_WEBHOOK_URL) {
    const embeds = sorted.map((j) => ({
      title: `${j.title}`.slice(0, 250),
      url: j.url,
      description: `**${j.company}** · ${j.locations.slice(0, 3).join(' / ')}${j.terms.length ? ` · ${j.terms.join(', ')}` : ''}`.slice(0, 340),
      color: 0x3ddc84,
    }));
    for (let i = 0; i < embeds.length; i += 10) {
      await send('Discord', DISCORD_WEBHOOK_URL, { embeds: embeds.slice(i, i + 10), allowed_mentions: { parse: [] } });
    }
  }
}
