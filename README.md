# FileSure – Smart Company Search

A lightweight, frontend-only company search website built for the FileSure internship assessment. It loads the provided sample dataset of **600 Indian company records** and helps users find the right company by **current name, previous name or CIN (company identification number)**. Search works with partial names, small spelling mistakes and incomplete CINs. State and company-status filters work together with the search box.

> **Data note:** All company records come only from the provided `data/companies.csv` sample dataset. They are fictional sample records. This project is for assessment and demonstration only and is not an official FileSure product.

---

## Live demo

**Live site:** https://s-jeevanantham.github.io/filesure-company-search/

**Source code:** https://github.com/S-Jeevanantham/filesure-company-search

The site is hosted on GitHub Pages from the `main` branch (root folder).

---

## Project overview

The app is a single static website with no backend, no database and no paid service:

1. `index.html` defines the page structure (semantic HTML5).
2. `css/style.css` gives a responsive professional fintech dashboard layout (CSS3).
3. `js/app.js` loads the CSV, runs the search, applies filters and renders results.
4. Papa Parse reads `data/companies.csv` in the browser.
5. Fuse.js finds fuzzy candidates for typos.
6. A small rule-based scoring layer ranks results so exact matches and exact CINs stay on top.
7. Lucide icons provide the interface icons.

### Dataset facts (checked before coding)

| Item | Value |
| --- | --- |
| Records loaded | 600 |
| Columns | `company_number`, `name`, `old_name`, `state`, `incorporated`, `status`, `paid_up_capital_inr` |
| Unique CINs | 600 (all 21 characters, preserved as strings) |
| Registered states | 10 (generated from the CSV) |
| Company statuses | 4: Active, Amalgamated, Strike Off, Under Liquidation (generated from the CSV) |
| Records with a previous name | 90 |
| Duplicate-name groups | 132 (every record stays separate by CIN) |
| Missing previous names | 510 (shown as no "Previous name" block) |

The dropdown options, result counts and dataset statistics are all generated at runtime from the CSV. No state, status or company is hard-coded in the application.

---

## Features

- **Smart search** across current company name, previous company name and CIN.
- **Typo tolerance** with Fuse.js plus a word-level fuzzy check, so unrelated companies are not returned.
- **Reliable CIN matching**: exact CIN ranks first, then CIN prefix, then CIN fragment, then name matches.
- **Previous-name search**: for example, `Everline Foods` finds *Quillon Agro India Private Limited*.
- **Duplicate-safe results**: each card has its own CIN, so companies with the same name stay separate.
- **Dynamic filters**: Registered state and Company status dropdowns, filled from the CSV.
- **Combined filtering**: search + state + status at the same time, with a matching-record count and a Reset filters button.
- **Clear states**: loading indicator, helpful intro state before searching, "No companies found" state with suggestions, and an error state with a Try again button if the CSV fails to load.
- **Result cards** show registered name, CIN, status badge, previous name (if any), state, incorporation date and paid-up capital in Indian currency format (`₹1,42,00,000`).
- **Responsive** on desktop, laptop, tablet and mobile (360px and wider tested). Filters stack on phones, tap targets are at least 44px high and there is no horizontal overflow.
- **Safe output**: every CSV value is escaped before display; highlighting splits text first and escapes each piece.
- **Accessible basics**: semantic headings, visible labels, skip link, focus styles, live status messages, `aria-current`, reduced-motion support.
- **Lightweight**: three small vendored libraries, no framework, no build step, no API calls at runtime.

---

## Technology stack

| Layer | Tool | Version | How it is used |
| --- | --- | --- | --- |
| Structure | HTML5 | – | Semantic layout, form controls, result cards |
| Styling | CSS3 | – | Custom properties, grid/flex, media queries |
| Logic | Vanilla JavaScript (ES6+) | – | Search engine, filtering, rendering, error handling |
| Fuzzy search | [Fuse.js](https://fusejs.io/) | 7.1.0 (MIT) | Typo-tolerant candidate search on name and previous name |
| CSV parsing | [Papa Parse](https://www.papaparse.com/) | 5.5.3 (MIT) | Browser CSV download and parsing with headers |
| Icons | [Lucide](https://lucide.dev/) | 0.468.0 (ISC) | Interface icons |
| Font | Inter (Google Fonts, OFL) | – | Typography, with system-font fallback |

The libraries are stored locally in `js/vendor/` so the site does not depend on a third-party script CDN. The Inter font is loaded from Google Fonts and falls back to system fonts if it cannot load.

---

## Project structure

```
filesure-company-search/
│
├── index.html            # Page structure and empty containers for states
├── css/
│   └── style.css         # Responsive fintech dashboard styling
├── js/
│   ├── app.js            # CSV loading, search engine, filters, rendering
│   └── vendor/           # Local copies of Fuse.js, Papa Parse and Lucide
├── data/
│   └── companies.csv     # The provided 600-record dataset (unchanged values)
├── assets/
│   └── logo.svg          # Text-style FileSure mark
├── ai-chats/             # AI-assistance notes and transcript exports
├── .nojekyll             # Tells GitHub Pages to serve files as they are
├── .gitignore
└── README.md
```

---

## Installation and local run

No build step is needed. Node.js or Python is only used to start a small local web server.

**Important:** Do not open `index.html` directly from the file system (`file://`). Browsers block loading `data/companies.csv` that way. Serve the folder over HTTP as shown below.

### Option A: Python (recommended, already on most machines)

```bash
cd filesure-company-search
python -m http.server 8000
```

Open `http://localhost:8000` in your browser.

### Option B: Node.js

```bash
cd filesure-company-search
npx serve .
```

Open the URL printed by the tool.

### Option C: VS Code Live Server

Right-click `index.html` in VS Code and choose **Open with Live Server**.

---

## How search works

Search runs fully in the browser. The main steps are:

1. **Normalise the input** (`parseQuery` in `js/app.js`)
   - Trim spaces, collapse repeated spaces, lowercase, remove punctuation.
   - Keep a compact uppercase form with only letters and digits for CIN matching.
   - Split the query into words and expand common abbreviations (`pvt` → `private`, `ltd` → `limited`).
   - Very long input is capped at 200 characters, and the summary shows at most 80 characters.

2. **Apply filters first**
   - The state and status filters reduce the dataset to a pool of records.
   - With no query and no filters, the intro state is shown.
   - With filters but no query, every filtered record is listed (sorted by name, then CIN).

3. **Score every record in the pool** (`scoreRecord`, `scoreName`)
   Each record gets the highest score it can achieve:

   | Rank | Match type | Score range | Example |
   | --- | --- | --- | --- |
   | 1 | Exact CIN | 2000 | `U63241UP2023PTC100000` |
   | 2 | CIN starts with query | 1400–1500 | `U63241UP2023` |
   | 3 | CIN contains query | 1100–1200 | `100137`, `PTC1000` |
   | 4 | Name exactly equals query | 1000 | `Chandika Textiles Private Limited` |
   | 5 | Name starts with query | 820–870 | `bluepeak trad` → Bluepeak Trading… |
   | 6 | Query starts at a later word | 720–770 | `Electricals India` |
   | 7 | Query inside the name | 680–730 | `peak`, `tiles` |
   | 8 | All query words match name words (any order) | 620–670 | `trading bluepeak` |
   | 9 | Fuzzy match (Fuse.js) | 1–480 | `Chandka Textiles`, `Bluepk Tradng` |
   | – | Previous-name matches | score − 20 | exact previous name scores 980 |

   Ties are sorted by company name, then by CIN.

4. **Fuzzy candidates with a precision gate** (`passesFuzzyGate`)
   - Fuse.js searches `name` and `old_name` with `threshold: 0.4`, `ignoreLocation: true` and weights 0.6 / 0.4.
   - A Fuse candidate is accepted **only if every query word matches a word in the company's current or previous name**.
   - A word matches by prefix, or by a small edit distance: 0 edits for words up to 3 letters, up to 2 edits for 4–8 letters, up to 3 edits for longer words (for example `chandka` → `chandika`, `softwares` → `software`).
   - This keeps typo tolerance high while rejecting unrelated companies. For example, `Bluepeak Trading Private Limited` does not return *Bluepeak Chemicals Private Limited*.

5. **Render results** (`renderCards`, `companyCardHtml`)
   - Cards are drawn in pages of 48 with a **Show more** button, so broad searches stay fast.
   - All CSV values pass through `escapeHtml`. Query word highlights (`<mark>`) are built by splitting the raw text first and escaping each piece, so CSV content cannot inject HTML.
   - Dates use `<time datetime="YYYY-MM-DD">` with a display format like `22 Jul 2023`. Paid-up capital is formatted with Indian digit grouping.

6. **CSV validation and error handling** (`initialiseDataset`, `loadCompanies`)
   - Required columns: `company_number`, `name`, `state`, `incorporated`, `status`, `paid_up_capital_inr`. `old_name` is optional and treated as empty if the column is absent.
   - Rows without a company number or name are skipped and a notice shows how many were skipped.
   - A missing file, network failure, empty dataset or missing columns show the error panel with a **Try again** button.

### Verified example searches

These results were observed in a headless Chrome test against the real CSV:

| Input | Result |
| --- | --- |
| `Bluepeak` | 25 companies (current or previous name contains Bluepeak) |
| `Chandka Textiles` | Finds the 3 *Chandika Textiles Private Limited* records first |
| `Bluepk Tradng` | 3 Bluepeak Trading records (2 exact name + 1 India variant) |
| `Zephyrs Logistics` | 2 records, including *Zephyrus Logistics Private Limited* (current) and one previous-name match |
| `Everline Foods` | 1 record: *Quillon Agro India Private Limited*, previous name *Everline Foods Pvt Ltd* |
| `U63241UP2023PTC100000` | Exact CIN: that record only, ranked first |
| `U63241UP2023PTC1000` | Partial CIN prefix: same record |
| `100137` | *Bluepeak Infra India Limited* (`U26441RJ1988PLC100137`) first |
| `PTC1000` | All CINs containing `PTC1000` (1 record) and nothing else |
| `chandika textiles private limited` | 3 exact-name records first, then the 2 *Chandika Textiles India Private Limited* variants |
| `Reliance Industries` | No companies found (not in the dataset) |
| `Bluepeak` + Tamil Nadu + Active | 2 records; all three conditions applied together |
| State = Tamil Nadu only | 52 records; first 48 shown, **Show more** reveals all 52 |

**Why do similar longer names appear after an exact full-name search?** All query words appear in *Chandika Textiles India Private Limited*, so it is a legitimate "all words match" result. It ranks below the exact matches and stays a separate record with its own CIN. Exact-name records always come first.

---

## Testing

The app was tested in a real browser (Chrome, controlled by Playwright in headless mode) while served from a local HTTP server. Company records returned by the UI were compared with an independent read of `data/companies.csv`.

**Final test run: 93 checks passed, 0 failed.** The checks covered:

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Exact company name | Pass – 3 exact duplicate-name records first, then 2 longer-name variants |
| 2 | Partial company name | Pass – `Bluepeak`, `Trading` |
| 3 | Misspelled company name | Pass – missing, added and swapped letters |
| 4 | Previous company name | Pass – exact, partial and displayed previous name |
| 5 | Exact CIN (case and spaces ignored) | Pass – exact record ranked first |
| 6 | Partial CIN (prefix and fragment) | Pass – only matching CINs returned |
| 7 | Duplicate company names | Pass – 3 records with distinct CINs |
| 8 | Similar company names | Pass – exact name ranks above the India variant; no Chemicals false match |
| 9 | State filter | Pass – 52 Tamil Nadu records, paging works |
| 10 | Status filter | Pass – 339 Active records, dropdown from CSV |
| 11 | Combined search + filters | Pass – counts match the CSV |
| 12 | No matching results | Pass – correct panel, 5 suggestions, reset works |
| 13 | Empty / whitespace / case-insensitive search | Pass |
| 14 | Very long search input | Pass – 5000+ characters, no layout break |
| 15 | Mobile responsiveness | Pass – 390px, 360px, 768px and 1280px widths, no horizontal overflow |
| 16 | CSV loading failure and retry | Pass – 404, missing columns, malformed rows, missing `old_name`, invalid capital |
| 17 | Field accuracy / HTML safety | Pass – 2010 rendered cards checked against the CSV; HTML in CSV values escaped (no script ran) |
| – | Ranking rules on a controlled CSV | Pass – exact CIN > partial CIN prefix > name; current-name exact > previous-name exact |

Visual checks were done from screenshots at desktop (1440px), tablet (768px) and mobile (390px) widths.

**Not verified:** Safari/iOS and Firefox rendering, screen-reader output with real assistive technology, and behaviour on a live hosting provider. Check those yourself after deployment.

---

## Deployment

The website is fully static. No environment variables, build command, login or server are needed. All paths are relative (`css/...`, `js/...`, `data/companies.csv`, `assets/...`).

### Option A: GitHub Pages (free)

The site is already live at https://s-jeevanantham.github.io/filesure-company-search/ . To set it up from scratch:

1. Create a new empty repository on GitHub, for example `filesure-company-search`.
2. In this project folder, run:

   ```bash
   git init -b main
   git add .
   git commit -m "Build FileSure smart company search"
   git remote add origin https://github.com/<your-username>/filesure-company-search.git
   git push -u origin main
   ```

3. Open the repository on GitHub → **Settings** → **Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**.
5. Select branch **main** and folder **/ (root)**, then click **Save**.
6. Wait 1–2 minutes. The site will be available at:

   ```text
   https://<your-username>.github.io/filesure-company-search/
   ```

7. Open the link in a private/incognito window and on a phone. Confirm that the loading state changes to the intro state and that `600 company records · 10 states · 4 statuses` appears. That confirms `data/companies.csv` loaded on the live site.

The included `.nojekyll` file stops GitHub Pages from processing the files with Jekyll. All asset paths are relative, so the site works from a repository sub-path.

### Option B: Vercel (free)

1. Push the project to GitHub as above.
2. Go to [vercel.com](https://vercel.com) → **Add New…** → **Project** and import the GitHub repository.
3. Settings:
   - **Framework Preset:** Other
   - **Build Command:** leave empty
   - **Output Directory:** leave empty (or `.`)
   - **Install Command:** leave empty
4. Click **Deploy**. Vercel gives a public URL such as `https://filesure-company-search.vercel.app`.
5. Test the public URL on desktop and mobile in a private window.

Command-line alternative:

```bash
npx vercel        # first deploy (preview)
npx vercel --prod # production deploy
```

### After deployment checklist

- [x] Public URL opens without a login.
- [x] Dataset stats show 600 records (CSV loads on the deployed site).
- [ ] Search works: `Bluepeak`, `Chandka Textiles`, `Everline Foods`, `U63241UP2023PTC100000`.
- [ ] State + status filters work together with search.
- [ ] Mobile layout has no horizontal scroll.
- [x] Add the live URL to the top of this README.

---

## AI assistance and verification

This project was built with an AI coding assistant (Freebuff / Buffy) as a pair-programming tool. See `ai-chats/` for the session notes and instructions for adding the full chat export. Before submitting or interviewing:

- Read `js/app.js` and be ready to explain `parseQuery`, `scoreName`, `scoreRecord`, `passesFuzzyGate`, `searchRecords` and `updateResults`.
- Change one value (for example the Fuse threshold or a score) and observe the effect. This shows you understand the ranking.
- Repeat a few searches from the table above yourself.

---

## Limitations and possible improvements

- Search is client-side and tuned for a 600-record sample. A real dataset with lakhs of records would need a server-side search index.
- Search state is not stored in the URL, so a search cannot be shared as a link.
- The dataset has no director, financial or filing fields, so cards show the seven CSV fields only.
- Pagination uses a simple "Show more" button (48 cards at a time).

---

## Credits

- Dataset and brand reference: FileSure assessment materials.
- [Fuse.js](https://fusejs.io/) (MIT), [Papa Parse](https://www.papaparse.com/) (MIT), [Lucide](https://lucide.dev/) (ISC), [Inter](https://rsms.me/inter/) (OFL).
