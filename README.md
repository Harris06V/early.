# early.

A personal software engineering internship tracker for Canada and the US, with a focus on the Greater Toronto Area.

## How it works

- **Scanner** (`scraper/`): polls company job boards directly (Greenhouse, Lever, Ashby, Workday, SuccessFactors, Amazon, Google Canada, Apple Canada, Eightfold, Recruitee and SmartRecruiters) plus the Simplify community feed and LinkedIn's public job search. Postings are classified, deduplicated, timestamped and published to the `data` branch.
- **Site** (`web/`): a static page on GitHub Pages that reads that data. Filter by term, location, and focus; save roles; track applications. Personal data stays in your browser.
- **Extension** (`extension/`): "Generate cover letter" focuses your ChatGPT conversation and fills the message box with the job posting. You review and send it yourself. It also sends desktop alerts for new roles.

"For you" means any company in the GTA, Ontario, or remote in Canada, plus top tech companies anywhere in Canada or the US. Rules are in `config/preferences.json`; companies and tiers are in `config/companies.json`.

## Setup

1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Actions → General → Workflow permissions: **Read and write**.
3. Actions → **Scan** → Run workflow, then **Deploy site**.
4. Load `extension/` at `chrome://extensions` (Developer mode → Load unpacked) and paste your ChatGPT conversation URL in its settings.

Open the tracker once after loading or reloading the extension. It checks for updates every three minutes while Chrome is running. Optional phone alerts: add a random, private `NTFY_TOPIC` repository secret and subscribe to that topic in the [ntfy](https://ntfy.sh) app. Discord alerts use `DISCORD_WEBHOOK_URL`.

## Scan timing

GitHub Actions requests scans at :13 and :43 UTC each hour. GitHub may delay or skip scheduled runs. For independent scheduling, use a trusted timer to call `gh workflow run scan.yml --ref main` in the repo when no scan is running and the last successful scan started over 26 minutes ago. A local timer only works while its host and scheduler are running. Keep GitHub credentials out of the website and extension.

The target is delivery within an hour. Employer indexing lag, source throttling, search limits, scan time and notification settings affect delivery. Each source's initial import avoids bulk push notifications. The scan log warns about boards with no success in the past hour. Workday requests run sequentially; on slow runs the scanner defers remaining boards after 16 minutes and prioritizes them next time. Check the site's source status for individual failures.

## Adding a company

Add a line to `config/companies.json`:

```json
"Figma": { "tier": "top", "domain": "figma.com", "sources": [{ "ats": "greenhouse", "slug": "figma" }] },
```

Test it with `npm run verify -- greenhouse figma Figma`.

## Local development

```bash
npm run scan   # scan into ./data
npm run dev    # http://localhost:5173
npm test
```
