# Session notes – FileSure Smart Company Search

## Goal

Build a frontend-only company search website for the FileSure internship assessment using the provided `companies.csv` (600 fictional Indian company records). The site must handle partial names, previous names, CINs and small spelling mistakes, with state and status filters.

## 1. Dataset inspection (before coding)

The CSV was inspected before any application code was written:

- 600 data rows, header:
  `company_number, name, old_name, state, incorporated, status, paid_up_capital_inr`
- 600 unique company numbers, each 21 characters (letters and digits), so they are kept as strings.
- 10 states: Delhi, Gujarat, Karnataka, Kerala, Maharashtra, Rajasthan, Tamil Nadu, Telangana, Uttar Pradesh, West Bengal.
- 4 statuses: Active (339), Amalgamated (91), Strike Off (85), Under Liquidation (85).
- 90 records have a previous name (`old_name`); 510 have an empty previous name.
- 424 unique company names. 132 names appear more than once (for example, five records are named *Manthan Logistics Private Limited*). Duplicates must stay separate records, identified by CIN.
- Dates are ISO `YYYY-MM-DD`; capital values are plain integers.
- No commas, quotes or HTML characters exist in the data, but the UI still escapes every value.

The attachment arrived as extracted table text. It was converted to `data/companies.csv` with a Python script, and a round-trip check confirmed all 600 rows and every field value were identical to the attachment.

## 2. Architecture decisions

- Static site only: `index.html`, `css/style.css`, `js/app.js`, `data/companies.csv`, `assets/logo.svg`.
- Fuse.js, Papa Parse and Lucide are stored in `js/vendor/` so the site does not rely on a third-party CDN at runtime.
- Search is a hybrid engine:
  - deterministic scoring for exact CIN, partial CIN, exact name, prefix, substring and all-words matches;
  - Fuse.js for typo candidates;
  - a word-level fuzzy gate (prefix or small edit distance per word) so Fuse cannot return unrelated companies.
- Ranking order: exact CIN (2000) > CIN prefix (1400+) > CIN fragment (1100+) > exact name (1000) > name prefix (820+) > word match (720+) > substring (680+) > all query words (620+) > fuzzy (≤480). Previous-name matches get a −20 penalty.
- Filters reduce the record pool first; search runs inside that pool, so query, state and status always combine.
- Results are rendered as cards in pages of 48 with a "Show more" button.
- Highlighting (`<mark>`) is applied by splitting raw text first and escaping each piece; all other values use `escapeHtml`.

## 3. Test run and failures found

A headless Chrome test (Playwright, local HTTP server) was run against the real CSV. The first run passed 81 checks and failed 7. Each failure was examined:

| Failure | Cause | Action |
| --- | --- | --- |
| Exact name "Chandika Textiles Private Limited" returned 5 records, not 3 | The 2 *Chandika Textiles India Private Limited* records contain all query words, so the "all words match" tier and fuzzy gate returned them below the exact matches | Kept as intended behaviour (similar companies remain separate and rank lower); updated the test to check that the 3 exact records come first and the 2 variants follow |
| "Reliance Industries" and "Tata Consultancy" test saw old cards | The no-results view hid the old cards but left them in the DOM; the test counted hidden elements | App fix: `clearResultArea()` now clears cards, summary and meta text when switching to the intro or no-results view (`js/app.js`). This also removes stale hidden content for assistive technology |
| "Harbourly Electricals" returned 7 records; test expected all to match through previous names | 4 records have Harbourly Electricals as their current name, 3 through previous names. All 7 are valid matches | Corrected the test expectation; added a check that the 3 previous-name matches display their previous name |
| Kerala + "Bluepeak" count mismatch in test | Test expected Kerala + Active only, but had cleared the status filter | Corrected the expected value in the test |

Other fixes from screenshot review:

- Hero heading line break was unbalanced ("…Every / time."). Added `text-wrap: balance` to the hero heading.
- The error detail chip sat beside the "Try again" button. Changed `.error-detail` to a centred block.

## 4. Final test run

**93 checks passed, 0 failed.** Covered: initial load and dynamic dropdowns, exact/partial/misspelled names, previous names, exact/partial CIN, duplicate names, similar names, state/status/combined filters, reset, no-results state and suggestions, empty and whitespace queries, a 5000-character query, a controlled CSV for ranking precedence, 404 error and retry, missing columns, malformed rows, missing `old_name`, invalid capital value, HTML-injection attempt, 2010 rendered cards checked against the CSV, and responsive layout at 360px, 390px, 768px, 1280px and 1440px.

Screenshots reviewed: desktop intro, results, duplicates and previous-name cards, error state, mobile intro/results, tablet results.

## 5. Not covered by automated tests

- Safari, iOS and Firefox rendering.
- Real screen-reader testing.
- Deployment on GitHub Pages / Vercel (deployment link must be added after the owner pushes the repository).
