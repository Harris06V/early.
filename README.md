# early.

A personal internship tracker that finds software engineering internships in Canada and the US minutes after they're posted, plus a Chrome extension that turns any posting into a cover letter prompt in your own ChatGPT conversation.

## How it works

- **Scanner** (`scraper/`): a GitHub Action runs every 5 minutes and polls ~100 company job boards directly (Greenhouse, Lever, Ashby, Workday, Amazon) plus the Simplify community feed. Postings are classified (internship, software, term, location), deduplicated across sources, timestamped, and published to the `data` branch.
- **Site** (`web/`): a static page on GitHub Pages that reads that data. Filter by term, location, and focus; save roles; track applications. Personal data stays in your browser.
- **Extension** (`extension/`): "Generate cover letter" focuses your ChatGPT conversation and fills the message box with the job posting. You review and send it yourself. It also sends desktop alerts for new roles.

"For you" means any company in the GTA, Ontario, or remote in Canada, plus top tech companies anywhere in Canada or the US. Rules are in `config/preferences.json`; companies and tiers are in `config/companies.json`.

## Setup

1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Actions → General → Workflow permissions: **Read and write**.
3. Actions → **Scan** → Run workflow, then **Deploy site**.
4. Load `extension/` at `chrome://extensions` (Developer mode → Load unpacked) and paste your ChatGPT conversation URL in its settings.

Optional phone alerts: add an `NTFY_TOPIC` repository secret and subscribe to that topic in the [ntfy](https://ntfy.sh) app.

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
