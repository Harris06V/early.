# early.

A personal software engineering internship tracker for Canada and the US, with a focus on the Greater Toronto Area.

## How it works

- **Scanner** (`scraper/`): polls company job boards directly (Greenhouse, Lever, Ashby, Workday, SuccessFactors, Oracle, Amazon, Google Canada, Apple Canada, Eightfold, Recruitee, SmartRecruiters, Workable, BambooHR and Rippling) plus the Simplify community feed and LinkedIn's public job search. Postings are classified, deduplicated, timestamped and published to the `data` branch.
- **Site** (`web/`): a static page on GitHub Pages that reads that data. Filter by term, location, and focus; save roles; track applications. Personal data stays in your browser unless you opt into file sync or export it.
- **Extension** (`extension/`): "Generate cover letter" focuses your configured ChatGPT conversation and fills an empty composer. You review and send it yourself. It also sends desktop alerts for new roles.

"For you" means any company in the GTA, Ontario, or remote in Canada, plus top tech companies anywhere in Canada or the US. Rules are in `config/preferences.json`; companies and tiers are in `config/companies.json`.

## Pay and posting dates

Each role shows its pay as an hourly rate. Rates come from the job board's own pay field when it has one, otherwise from the description. Weekly, monthly and yearly figures are converted at 40 hours a week and marked with ≈; the original figure is in the role's details. "Pay not listed" means the description gives no figure, and "Pay unknown" means the description could not be read.

"Posted" is the employer's own date. "Listed" is the date a job feed picked the role up, which can be later. Roles from boards that publish no date show when the scanner first saw them.

## Employer discovery

Besides the employers in `config/companies.json`, the scanner learns boards by itself. When a feed links to an employer's Greenhouse, Lever, Ashby, SmartRecruiters, Workable, BambooHR, Rippling or Oracle board for a role in Canada, that board is scanned directly from then on, Ontario employers first. Boards that no longer exist are dropped. Learned boards, and entries marked `"canadaOnly": true`, contribute only software roles in Canada.

## Setup

1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Actions → General → Workflow permissions: **Read and write**.
3. Actions → **Scan** → Run workflow, then **Deploy site**.
4. Load `extension/` at `chrome://extensions` (Developer mode → Load unpacked) and paste your ChatGPT conversation URL in its settings.

Open the tracker once after loading or reloading the extension. It checks for updates every three minutes while Chrome is running. Optional phone alerts: add a random, private `NTFY_TOPIC` repository secret and subscribe to that topic in the [ntfy](https://ntfy.sh) app. Discord alerts use `DISCORD_WEBHOOK_URL`.

## Private sync

1. On the browser that already has your data, open **Settings → Private sync**. Choose a long, unique passphrase and store it in your password manager. There is no recovery service.
2. Select **Create sync file**. Use a new filename outside the repository, in a private folder accessible to your other browser. OneDrive or another desktop sync client can carry the file between computers.
3. On the other browser, enter the same passphrase, select **Link existing file**, and choose that `.early` file. Allow read/write access. Only link devices you trust.

Desktop Chrome and Edge check the file every 10 seconds while visible, when returning to the tab, and shortly after edits. If permission expires, use **Resume sync**. Browsers without the File System Access API can download and merge encrypted copies manually. No GitHub or cloud credentials are required. Cloud transfer time depends on your sync client.

The file contains saved roles, applications including notes, hidden roles, watched companies and deletion timestamps. Changes merge per record; the latest edit to the same record wins. Keep device clocks accurate. Wait for cloud sync before editing on another computer to avoid conflicting copies. ChatGPT links, prompts, preferences, and browser visit history stay local. JSON exports are plaintext and include notes.

The browser encrypts the file with AES-256-GCM, using a fresh IV per write and a key derived with PBKDF2-SHA-256 (600,000 iterations, random 16-byte salt). The browser keeps a non-exportable key and the file handle in IndexedDB. Local tracker data remains readable in this browser. Trust the code running on this origin, including other pages sharing the same GitHub Pages hostname. **Disconnect** forgets the link and key; **Reset this browser** also removes local tracker data. Neither deletes the file. To remove it everywhere, disconnect all browsers and delete the file and its cloud backups.

## Privacy and browser permissions

- Reload the unpacked extension after updating it, then refresh the tracker. Version 1.2 moves old Chrome Sync settings to extension-local storage and removes the synced copy. Other devices may need their conversation link and prompt set again. The extension keeps its settings separate from the website. Without the extension, cover letter preferences last until the page reloads.
- The companion reads a posting tab only after you click its toolbar button or context menu. If it cannot identify a job description, select the desired text and use the selection menu. A tracker role without a description uses its public link. ChatGPT can access text placed in the composer, even before submission. The manual preview only uses the clipboard after **Copy prompt**.
- Website and extension alerts hide role details by default. Enable previews separately in each settings screen if desired. Optional Discord and ntfy integrations send job details to their respective services. Keep topics and webhook URLs private.
- The public feed contains job postings, matching rules and source health. GitHub can see requests for the site, feed and individual job descriptions. The site uses system fonts and one local image containing company logos. Browser data remains accessible to someone using the same unlocked profile.
- The extension is restricted to `https://harris06v.github.io/early./`. Forks need to update `extension/manifest.json`, `extension/bridge.js` and the trusted site and feed constants in `extension/privacy.js`. The website's optional custom data source must be a public folder on the same origin or `raw.githubusercontent.com`.

## Scan timing

GitHub Actions requests scans at :13 and :43 UTC each hour. GitHub may delay or skip scheduled runs. For independent scheduling, use a trusted timer to call `gh workflow run scan.yml --ref main` in the repo when no scan is running and the last successful scan started over 26 minutes ago. A local timer only works while its host and scheduler are running. Keep GitHub credentials out of the website and extension.

The target is delivery within an hour. Employer indexing lag, source throttling, search limits, scan time and notification settings affect delivery. Each source's initial import avoids bulk push notifications. The scan log warns about boards with no success in the past hour. Workday and Eightfold sometimes answer with a bot check or a limit (HTTP 429). The scanner does not try to defeat these. It reads boards in few, spaced requests, keeps the pages it already has, and returns to an interrupted board twice later in the same scan. If that fails, the board is marked "Bot check" or "Partly read" and goes first next time. On slow runs the remaining boards are deferred after 13 minutes. Check the site's source status for individual failures.

## Adding a company

Add a line to `config/companies.json`:

```json
"Figma": { "tier": "top", "domain": "figma.com", "sources": [{ "ats": "greenhouse", "slug": "figma" }] },
```

Add `"canadaOnly": true` to a source to skip its roles outside Canada. Test it with `npm run verify -- greenhouse figma Figma`.

To refresh the logo sheet, run `python scripts/make-logos.py` with Pillow and requests installed. It looks up the public registry's domains via Google and DuckDuckGo at build time. Commit `web/logos.css` and `web/logos.webp` together. Unlisted employers fall back to initials.

## Local development

```bash
npm run scan   # scan into ./data
npm run dev    # http://localhost:5173
npm test
```
