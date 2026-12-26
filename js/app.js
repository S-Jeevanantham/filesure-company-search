/*
 * FileSure – Smart Company Search
 * ---------------------------------------------------------------------------
 * A small frontend-only application that:
 *   1. Loads data/companies.csv at runtime with Papa Parse.
 *   2. Builds a fuzzy index of company names and previous names with Fuse.js.
 *   3. Scores every candidate with a clear rule-based ranking, so exact CIN
 *      matches always come before partial CIN matches and fuzzy name matches.
 *   4. Applies state and status filters together with the search query.
 *   5. Renders safe, accessible result cards (all CSV values are escaped).
 *
 * The file is one IIFE so no variables leak into the global scope.
 */
(function () {
  'use strict';

  /* ========================================================================
   * 1. Configuration and constants
   * ====================================================================== */

  const CONFIG = {
    csvUrl: 'data/companies.csv',
    pageSize: 48,              // Number of result cards shown at first ("Show more" adds this many)
    maxQueryLength: 200,       // Must match the maxlength attribute of the search input
    maxQueryDisplay: 80,       // Long queries are shortened in the results summary
    minFuzzyLength: 4,         // Very short queries skip fuzzy matching to avoid noise
    fuseThreshold: 0.4,        // Fuse.js sensitivity (0 = exact, 1 = anything)
    requiredColumns: ['company_number', 'name', 'state', 'incorporated', 'status', 'paid_up_capital_inr'],
    optionalColumns: ['old_name'],
  };

  /*
   * Ranking tiers, highest first:
   *   Exact CIN (2000) > partial CIN (1100-1500) > exact name (1000)
   *   > name starts with query (820-870) > word match (720-770)
   *   > name contains query (680-730) > all query words match (620-670)
   *   > fuzzy match (1-480).
   * A previous-name match gets a small penalty (-20) so a current-name match
   * of the same quality ranks slightly higher.
   */
  const SCORE = {
    cinExact: 2000,
    cinPrefix: 1400,
    cinPartial: 1100,
    nameExact: 1000,
    nameStartsWith: 820,
    nameWordMatch: 720,
    nameContains: 680,
    nameTokens: 620,
    oldNamePenalty: 20,
    fuzzyMax: 480,
  };

  /* Common company-name abbreviations are treated as their full forms. */
  const TOKEN_ALIASES = {
    pvt: 'private',
    ltd: 'limited',
    pte: 'private',
    co: 'company',
    corp: 'corporation',
    inc: 'incorporated',
  };

  const collator = new Intl.Collator('en', { sensitivity: 'base' });

  /* Application state (single source of truth for the UI). */
  const state = {
    status: 'loading',   // 'loading' | 'ready' | 'error'
    records: [],
    fuse: null,
    skippedRows: 0,
    results: [],         // [{ record, score }] for the current search
    visibleCount: CONFIG.pageSize,
  };

  /* Cached DOM elements. */
  const els = {};

  /* ========================================================================
   * 2. Small utilities
   * ====================================================================== */

  function $(id) {
    return document.getElementById(id);
  }

  /** Trim a CSV cell and always return a string. Missing cells become ''. */
  function cleanValue(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  /**
   * Normalise text for comparison: Unicode NFKC, lowercase, and every run of
   * non-alphanumeric characters becomes one space. This makes search
   * case-insensitive, ignores punctuation such as "(" and ")", and removes
   * extra whitespace.
   */
  function normalizeText(value) {
    return String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /** Normalise a CIN for comparison: uppercase letters and digits only. */
  function normalizeCin(value) {
    return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function canonicalToken(token) {
    return TOKEN_ALIASES[token] || token;
  }

  function tokenize(normalizedText) {
    return normalizedText ? normalizedText.split(' ').filter(Boolean) : [];
  }

  /** Escape text before it is placed inside HTML. Prevents HTML injection. */
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (character) {
      switch (character) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function slugify(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'not-specified';
  }

  function formatNumber(value) {
    return Number(value).toLocaleString('en-IN');
  }

  /**
   * Format an amount using the Indian numbering system (lakh, crore):
   * 14200000 -> "₹1,42,00,000". Returns null when the value is not a number,
   * so the caller can show a safe fallback instead of "₹NaN".
   */
  function formatINR(rawValue) {
    const raw = cleanValue(rawValue);
    if (!/^\d+(\.\d+)?$/.test(raw)) return null;
    const parts = raw.split('.');
    const whole = parts[0].replace(/^0+(?=\d)/, '');
    const fraction = parts[1] ? parts[1].slice(0, 2) : '';
    const lastThree = whole.slice(-3);
    const rest = whole.slice(0, -3);
    const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + lastThree : lastThree;
    return '₹' + grouped + (fraction ? '.' + fraction : '');
  }

  /**
   * Format an ISO date (YYYY-MM-DD) as "22 Jul 2023" without changing the
   * underlying value. The <time datetime="..."> attribute keeps the original.
   * Non-ISO values are shown as they are.
   */
  function formatDate(rawValue) {
    const raw = cleanValue(rawValue);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) return raw || 'Not available';
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) return raw;
    const formatted = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
    return formatted;
  }

  function createIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  /* ========================================================================
   * 3. Loading and validating the CSV dataset
   * ====================================================================== */

  function loadCompanies() {
    state.status = 'loading';
    state.records = [];
    state.fuse = null;
    state.results = [];
    state.skippedRows = 0;

    els.datasetStats.hidden = true;
    els.datasetNotice.hidden = true;
    els.errorDetail.hidden = true;
    clearResultArea();
    setControlsEnabled(false);
    showView('loading');
    setStatusMessage('Loading company records.');

    /*
     * Papa.parse with download:true fetches the CSV and parses it in the
     * browser. header:true turns each row into an object keyed by column name.
     * dynamicTyping stays false, so company numbers stay strings and keep
     * leading zeros or letters exactly as they are in the file.
     */
    window.Papa.parse(CONFIG.csvUrl, {
      download: true,
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
      transformHeader: function (header) {
        return String(header || '').replace(/^\uFEFF/, '').trim();
      },
      complete: handleCsvLoaded,
      error: function (error) {
        showError(
          'The company data file could not be loaded.',
          error && error.message ? error.message : 'Network or file error. Check that data/companies.csv exists.'
        );
      },
    });
  }

  function handleCsvLoaded(parseResult) {
    try {
      initialiseDataset(parseResult);
    } catch (error) {
      showError(
        error && error.message ? error.message : 'The company data file is not valid.',
        ''
      );
    }
  }

  /** Return an error text when a required column is missing, else ''. */
  function findColumnError(fields) {
    const present = new Set((fields || []).map(function (field) {
      return String(field || '').trim();
    }));
    const missing = CONFIG.requiredColumns.filter(function (column) {
      return !present.has(column);
    });
    if (missing.length === 0) return '';
    return 'The company data file is missing required column' + (missing.length > 1 ? 's' : '') +
      ': ' + missing.join(', ') + '.';
  }

  /**
   * Convert one CSV row into an internal record. Returns null when the row is
   * unusable (no company number or no name). Missing previous names are kept
   * as an empty string. Extra cached fields speed up the search.
   */
  function prepareRecord(row, index) {
    const record = {
      company_number: cleanValue(row.company_number),
      name: cleanValue(row.name),
      old_name: cleanValue(row.old_name),
      state: cleanValue(row.state),
      incorporated: cleanValue(row.incorporated),
      status: cleanValue(row.status),
      paid_up_capital_inr: cleanValue(row.paid_up_capital_inr),
    };

    if (!record.company_number || !record.name) return null;

    record.sourceRow = index + 2; // +1 for the header row, +1 for 1-based line numbers
    record._nameNorm = normalizeText(record.name);
    record._oldNorm = normalizeText(record.old_name);
    record._cin = normalizeCin(record.company_number);
    record._nameWords = tokenize(record._nameNorm).map(canonicalToken);
    record._oldWords = tokenize(record._oldNorm).map(canonicalToken);
    return record;
  }

  function initialiseDataset(parseResult) {
    const fields = (parseResult.meta && parseResult.meta.fields) || [];
    const headerError = findColumnError(fields);
    if (headerError) throw new Error(headerError);

    const rows = Array.isArray(parseResult.data) ? parseResult.data : [];
    const records = [];
    let skipped = 0;

    rows.forEach(function (row, index) {
      const record = prepareRecord(row || {}, index);
      if (record) records.push(record);
      else skipped += 1;
    });

    if (records.length === 0) {
      throw new Error('The company data file does not contain any usable records.');
    }

    state.records = records;
    state.skippedRows = skipped;

    /*
     * Fuse.js finds approximate matches (typos, missing or extra letters).
     * It is used as a candidate finder for fuzzy matching only; exact and
     * partial matches are scored separately so their ranking stays reliable.
     */
    state.fuse = new window.Fuse(records, {
      includeScore: true,
      ignoreLocation: true,
      threshold: CONFIG.fuseThreshold,
      minMatchCharLength: 2,
      keys: [
        { name: 'name', weight: 0.6 },
        { name: 'old_name', weight: 0.4 },
      ],
    });

    state.status = 'ready';
    state.results = [];
    state.visibleCount = CONFIG.pageSize;

    populateSelect(els.stateFilter, records.map(function (r) { return r.state; }), 'All states');
    populateSelect(els.statusFilter, records.map(function (r) { return r.status; }), 'All statuses');
    els.stateFilter.value = '';
    els.statusFilter.value = '';

    setControlsEnabled(true);
    renderDatasetInfo();
    updateResults(true);

    if (parseResult.errors && parseResult.errors.length) {
      console.warn('CSV parse warnings:', parseResult.errors);
    }
  }

  /** Fill a dropdown with unique values from the CSV, sorted alphabetically. */
  function populateSelect(select, values, allLabel) {
    const unique = Array.from(new Set(values.filter(Boolean))).sort(collator.compare);
    select.innerHTML = '';

    const allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = allLabel;
    select.appendChild(allOption);

    unique.forEach(function (value) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    });
  }

  function renderDatasetInfo() {
    const states = new Set(state.records.map(function (r) { return r.state; }).filter(Boolean));
    const statuses = new Set(state.records.map(function (r) { return r.status; }).filter(Boolean));

    const stats = [
      formatNumber(state.records.length) + (state.records.length === 1 ? ' company record' : ' company records'),
      formatNumber(states.size) + (states.size === 1 ? ' state' : ' states'),
      formatNumber(statuses.size) + (statuses.size === 1 ? ' status' : ' statuses'),
    ];
    els.datasetStats.textContent = stats.join('  ·  ');
    els.datasetStats.hidden = false;

    if (state.skippedRows > 0) {
      els.datasetNotice.textContent = state.skippedRows +
        (state.skippedRows === 1 ? ' record was' : ' records were') +
        ' skipped because the company number or name was missing.';
      els.datasetNotice.hidden = false;
    } else {
      els.datasetNotice.hidden = true;
      els.datasetNotice.textContent = '';
    }
  }

  /* ========================================================================
   * 4. Search engine
   * ====================================================================== */

  /**
   * Turn raw input into the values the search engine needs:
   *   raw             original trimmed text (for display)
   *   norm            lowercase text with single spaces
   *   tokens          words in the query
   *   canonicalTokens words with abbreviations expanded (pvt -> private)
   *   compact         uppercase letters and digits only (for CIN matching)
   *   isCinLike       true when the query could be a CIN or part of one
   */
  function parseQuery(rawValue) {
    const raw = String(rawValue || '').slice(0, CONFIG.maxQueryLength).trim();
    const norm = normalizeText(raw);
    const tokens = tokenize(norm);
    const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return {
      raw: raw,
      norm: norm,
      tokens: tokens,
      canonicalTokens: tokens.map(canonicalToken),
      compact: compact,
      isCinLike: compact.length >= 3 && /[0-9]/.test(compact),
    };
  }

  function coverageBonus(queryNorm, targetNorm) {
    return Math.round((queryNorm.length / Math.max(1, targetNorm.length)) * 50);
  }

  /**
   * Levenshtein distance check with an upper limit. Returns true when the two
   * words differ by at most maxEdits characters. Used to accept typos such as
   * "chandka" for "chandika" without accepting unrelated words.
   */
  function editDistanceWithin(a, b, maxEdits) {
    const lengthA = a.length;
    const lengthB = b.length;
    if (Math.abs(lengthA - lengthB) > maxEdits) return false;

    let previous = new Array(lengthB + 1);
    let current = new Array(lengthB + 1);
    for (let j = 0; j <= lengthB; j += 1) previous[j] = j;

    for (let i = 1; i <= lengthA; i += 1) {
      current[0] = i;
      let rowMinimum = current[0];
      for (let j = 1; j <= lengthB; j += 1) {
        const substitutionCost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        current[j] = Math.min(
          previous[j] + 1,
          current[j - 1] + 1,
          previous[j - 1] + substitutionCost
        );
        if (current[j] < rowMinimum) rowMinimum = current[j];
      }
      if (rowMinimum > maxEdits) return false;
      const swap = previous;
      previous = current;
      current = swap;
    }
    return previous[lengthB] <= maxEdits;
  }

  /** True when a query word equals, prefixes, or closely matches a name word. */
  function tokenMatchesWord(token, word) {
    if (!token || !word) return false;
    if (word.startsWith(token) || token.startsWith(word)) return true;
    // Short words must match exactly; longer words may contain small typos.
    let allowedEdits;
    if (token.length <= 3) allowedEdits = 0;
    else if (token.length <= 8) allowedEdits = 2;
    else allowedEdits = 3;
    return editDistanceWithin(token, word, allowedEdits);
  }

  function wordsMatchTokens(words, tokens) {
    if (!words || !words.length || !tokens || !tokens.length) return false;
    return tokens.every(function (token) {
      return words.some(function (word) {
        return tokenMatchesWord(token, word);
      });
    });
  }

  /**
   * Score a name (current or previous) against the query. Returns 0 when the
   * name does not match. Higher scores mean a better match.
   */
  function scoreName(nameNorm, nameWords, query) {
    if (!nameNorm) return 0;
    const q = query.norm;

    if (q === nameNorm) return SCORE.nameExact;

    if (nameNorm.startsWith(q)) {
      const atWordBoundary = nameNorm.length === q.length || nameNorm.charAt(q.length) === ' ';
      return (atWordBoundary ? SCORE.nameStartsWith : SCORE.nameStartsWith - 20) + coverageBonus(q, nameNorm);
    }

    if ((' ' + nameNorm).includes(' ' + q)) {
      return SCORE.nameWordMatch + coverageBonus(q, nameNorm);
    }

    if (nameNorm.includes(q)) {
      return SCORE.nameContains + coverageBonus(q, nameNorm);
    }

    // All query words match name words, in any order (e.g. "trading bluepeak").
    if (query.canonicalTokens.length && wordsMatchTokens(nameWords, query.canonicalTokens)) {
      return SCORE.nameTokens + coverageBonus(q, nameNorm);
    }

    return 0;
  }

  /**
   * Rule-based score for one record. CIN matching is exact and predictable:
   * full CIN > CIN prefix > CIN fragment. Name matches come next.
   */
  function scoreRecord(record, query) {
    let best = 0;

    if (query.isCinLike) {
      const q = query.compact;
      const cin = record._cin;
      if (cin === q) {
        best = SCORE.cinExact;
      } else if (cin.startsWith(q)) {
        best = Math.max(best, SCORE.cinPrefix + Math.round((q.length / cin.length) * 100));
      } else {
        const position = cin.indexOf(q);
        if (position !== -1) {
          // Earlier positions and longer fragments rank higher.
          best = Math.max(
            best,
            SCORE.cinPartial + Math.round((q.length / cin.length) * 100) - Math.min(position, 80)
          );
        }
      }
    }

    const currentScore = scoreName(record._nameNorm, record._nameWords, query);
    if (currentScore > best) best = currentScore;

    const previousScore = scoreName(record._oldNorm, record._oldWords, query);
    if (previousScore > 0) {
      best = Math.max(best, previousScore - SCORE.oldNamePenalty);
    }

    return best;
  }

  /** Fuzzy results are kept only when every query word matches a name word. */
  function passesFuzzyGate(record, query) {
    if (!query.canonicalTokens.length) return false;
    if (record._nameNorm && wordsMatchTokens(record._nameWords, query.canonicalTokens)) return true;
    if (record._oldNorm && wordsMatchTokens(record._oldWords, query.canonicalTokens)) return true;
    return false;
  }

  /** Convert a Fuse score (0 = perfect) into a rank between 1 and fuzzyMax. */
  function fuzzyRank(fuseScore) {
    const capped = Math.min(1, Math.max(0, fuseScore / CONFIG.fuseThreshold));
    return Math.round((1 - capped) * SCORE.fuzzyMax);
  }

  function shouldUseFuzzy(query) {
    return Boolean(state.fuse) &&
      query.norm.length >= CONFIG.minFuzzyLength &&
      /[a-z]/.test(query.norm);
  }

  function filterRecords(records, filters) {
    if (!filters.state && !filters.status) return records;
    return records.filter(function (record) {
      if (filters.state && record.state !== filters.state) return false;
      if (filters.status && record.status !== filters.status) return false;
      return true;
    });
  }

  function compareResults(a, b) {
    return b.score - a.score ||
      collator.compare(a.record.name, b.record.name) ||
      a.record.company_number.localeCompare(b.record.company_number);
  }

  function compareByName(a, b) {
    return collator.compare(a.record.name, b.record.name) ||
      a.record.company_number.localeCompare(b.record.company_number);
  }

  /**
   * Main search function. Filters the dataset first, then:
   *   - with no query: returns every filtered record, sorted by name;
   *   - with a query: combines exact/partial scores with Fuse.js fuzzy
   *     candidates that pass the token gate, then sorts by score.
   */
  function searchRecords(query, filters) {
    const pool = filterRecords(state.records, filters);

    if (!query.norm) {
      return pool.map(function (record) {
        return { record: record, score: 0 };
      }).sort(compareByName);
    }

    const poolSet = new Set(pool);
    const scoreByRecord = new Map();

    pool.forEach(function (record) {
      const score = scoreRecord(record, query);
      if (score > 0) scoreByRecord.set(record, score);
    });

    if (shouldUseFuzzy(query)) {
      state.fuse.search(query.norm).forEach(function (result) {
        const record = result.item;
        if (!record || !poolSet.has(record)) return;
        if (!passesFuzzyGate(record, query)) return;
        const rank = fuzzyRank(result.score);
        if (rank <= 0) return;
        const existing = scoreByRecord.get(record) || 0;
        if (rank > existing) scoreByRecord.set(record, rank);
      });
    }

    const matches = [];
    scoreByRecord.forEach(function (score, record) {
      matches.push({ record: record, score: score });
    });
    matches.sort(compareResults);
    return matches;
  }

  /* ========================================================================
   * 5. Rendering
   * ====================================================================== */

  const VIEW_PANELS = ['loading', 'error', 'empty', 'no-results'];

  function showView(view) {
    VIEW_PANELS.forEach(function (name) {
      const panel = els.panels[name];
      if (panel) panel.hidden = panel.dataset.view !== view;
    });
    const showResults = view === 'results';
    els.resultsHeader.hidden = !showResults;
    els.resultList.hidden = !showResults;
    if (!showResults) els.loadMore.hidden = true;
  }

  function setStatusMessage(message) {
    els.srStatus.textContent = message;
  }

  /** Remove old result cards and summary so hidden views never hold stale data. */
  function clearResultArea() {
    els.resultList.innerHTML = '';
    els.resultsSummary.textContent = '';
    els.resultsMeta.textContent = '';
    els.loadMore.hidden = true;
  }

  function showError(message, detail) {
    state.status = 'error';
    state.fuse = null;
    state.records = [];
    state.results = [];

    els.errorMessage.textContent = message;
    els.errorDetail.textContent = detail || '';
    els.errorDetail.hidden = !detail;
    els.datasetStats.hidden = true;
    els.datasetNotice.hidden = true;
    clearResultArea();

    setControlsEnabled(false);
    showView('error');
    setStatusMessage('Unable to load company records. ' + message);
  }

  function setControlsEnabled(enabled) {
    els.searchInput.disabled = !enabled;
    els.stateFilter.disabled = !enabled;
    els.statusFilter.disabled = !enabled;
    if (!enabled) {
      els.resetButton.disabled = true;
      els.clearSearch.hidden = true;
    }
  }

  function readQuery() {
    return parseQuery(els.searchInput.value);
  }

  function readFilters() {
    return {
      state: els.stateFilter.value,
      status: els.statusFilter.value,
    };
  }

  function truncateForDisplay(text) {
    const compact = String(text || '').replace(/\s+/g, ' ').trim();
    if (compact.length <= CONFIG.maxQueryDisplay) return compact;
    return compact.slice(0, CONFIG.maxQueryDisplay).trimEnd() + '…';
  }

  function buildSummary(total, query, filters) {
    let summary = formatNumber(total) + (total === 1 ? ' company found' : ' companies found');
    if (query.norm) summary += ' for “' + truncateForDisplay(query.raw) + '”';
    const filterLabels = [];
    if (filters.state) filterLabels.push(filters.state);
    if (filters.status) filterLabels.push(filters.status);
    if (filterLabels.length) summary += ' · ' + filterLabels.join(' · ');
    return summary;
  }

  function buildNoResultsText(query, filters) {
    const filterLabels = [];
    if (filters.state) filterLabels.push(filters.state);
    if (filters.status) filterLabels.push(filters.status);
    if (query.norm && filterLabels.length) {
      return 'No records match “' + truncateForDisplay(query.raw) + '” with the selected filters (' +
        filterLabels.join(', ') + ').';
    }
    if (query.norm) {
      return 'No records match “' + truncateForDisplay(query.raw) + '”. Try the suggestions below.';
    }
    return 'No records match the selected filters (' + filterLabels.join(', ') + '). Try the suggestions below.';
  }

  /**
   * Wrap query words inside a value with <mark>. The value is split on the
   * matched words FIRST, then every piece is escaped. This makes highlighting
   * safe for any CSV content, including HTML characters.
   */
  function highlight(value, tokens) {
    const text = String(value === null || value === undefined ? '' : value);
    const usable = (tokens || []).filter(function (token) {
      return token.length >= 2;
    }).sort(function (a, b) {
      return b.length - a.length;
    });

    if (!usable.length) return escapeHtml(text);

    const pattern = new RegExp('(' + usable.map(escapeRegExp).join('|') + ')', 'gi');
    return text.split(pattern).map(function (part, index) {
      return index % 2 === 1 ? '<mark>' + escapeHtml(part) + '</mark>' : escapeHtml(part);
    }).join('');
  }

  function iconMarkup(name, wrapperClass) {
    return '<span class="' + wrapperClass + '" aria-hidden="true"><i data-lucide="' + name + '"></i></span>';
  }

  /** Build the HTML for one result card. All CSV values are escaped. */
  function companyCardHtml(record, tokens) {
    const statusText = record.status || 'Not specified';
    const badgeClass = 'badge--' + slugify(statusText);
    const capitalFormatted = formatINR(record.paid_up_capital_inr);
    const capitalText = capitalFormatted !== null
      ? capitalFormatted
      : (record.paid_up_capital_inr || 'Not available');

    const formerNameHtml = record.old_name
      ? '<p class="former-name">' +
          iconMarkup('history', 'former-icon') +
          '<span class="former-label">Previous name:</span> ' +
          '<span class="former-value">' + highlight(record.old_name, tokens) + '</span>' +
        '</p>'
      : '';

    return '<li class="result-item">' +
      '<article class="company-card" data-cin="' + escapeHtml(record.company_number) + '">' +
        '<div class="card-top">' +
          '<h3 class="company-name">' + highlight(record.name, tokens) + '</h3>' +
          '<span class="badge ' + badgeClass + '">' + escapeHtml(statusText) + '</span>' +
        '</div>' +
        '<p class="cin-row">' +
          '<span class="cin-label">CIN</span>' +
          '<code class="cin-value">' + escapeHtml(record.company_number) + '</code>' +
        '</p>' +
        formerNameHtml +
        '<dl class="company-meta">' +
          '<div class="meta-item">' +
            '<dt>' + iconMarkup('map-pin', 'meta-icon') + 'Registered state</dt>' +
            '<dd>' + escapeHtml(record.state || 'Not specified') + '</dd>' +
          '</div>' +
          '<div class="meta-item">' +
            '<dt>' + iconMarkup('calendar-days', 'meta-icon') + 'Incorporated</dt>' +
            '<dd><time datetime="' + escapeHtml(record.incorporated) + '">' +
              escapeHtml(formatDate(record.incorporated)) + '</time></dd>' +
          '</div>' +
          '<div class="meta-item meta-item--wide">' +
            '<dt>' + iconMarkup('indian-rupee', 'meta-icon') + 'Paid-up capital</dt>' +
            '<dd>' + escapeHtml(capitalText) + '</dd>' +
          '</div>' +
        '</dl>' +
      '</article>' +
    '</li>';
  }

  function renderCards(query) {
    const total = state.results.length;
    const shown = Math.min(state.visibleCount, total);
    const tokens = query && query.norm ? query.tokens : [];

    els.resultList.innerHTML = state.results.slice(0, shown).map(function (entry) {
      return companyCardHtml(entry.record, tokens);
    }).join('');

    els.resultsMeta.textContent = shown >= total
      ? 'Showing all ' + formatNumber(total) + (total === 1 ? ' match' : ' matches')
      : 'Showing ' + formatNumber(shown) + ' of ' + formatNumber(total) + ' matches';

    if (shown < total) {
      const remaining = total - shown;
      const nextCount = Math.min(CONFIG.pageSize, remaining);
      els.loadMore.textContent = 'Show ' + formatNumber(nextCount) + ' more ' +
        (nextCount === 1 ? 'company' : 'companies') + ' (' + formatNumber(remaining) + ' remaining)';
      els.loadMore.hidden = false;
    } else {
      els.loadMore.hidden = true;
    }

    createIcons();
  }

  /* ========================================================================
   * 6. UI controller
   * ====================================================================== */

  let debounceTimer = null;

  /**
   * Re-run the search from the current inputs and show the correct view:
   * intro (no query, no filters), no results, or the result cards.
   */
  function updateResults(resetPaging) {
    if (state.status !== 'ready') return;

    const query = readQuery();
    const filters = readFilters();
    const hasFilters = Boolean(filters.state || filters.status);
    const hasQuery = Boolean(query.norm);

    els.clearSearch.hidden = els.searchInput.value.length === 0;
    els.resetButton.disabled = !(els.searchInput.value.trim().length > 0 || hasFilters);

    if (!hasQuery && !hasFilters) {
      state.results = [];
      clearResultArea();
      showView('empty');
      setStatusMessage('Start your company search. Search by company name, previous name or CIN.');
      return;
    }

    const matches = searchRecords(query, filters);
    state.results = matches;
    if (resetPaging) state.visibleCount = CONFIG.pageSize;

    if (matches.length === 0) {
      clearResultArea();
      els.noResultsText.textContent = buildNoResultsText(query, filters);
      showView('no-results');
      setStatusMessage('No companies found. ' + els.noResultsText.textContent);
      return;
    }

    showView('results');
    els.resultsSummary.textContent = buildSummary(matches.length, query, filters);
    setStatusMessage(els.resultsSummary.textContent);
    renderCards(query);
  }

  function scheduleUpdate() {
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(function () {
      updateResults(true);
    }, 120);
  }

  function resetAll() {
    window.clearTimeout(debounceTimer);
    els.searchInput.value = '';
    els.stateFilter.value = '';
    els.statusFilter.value = '';
    els.clearSearch.hidden = true;
    updateResults(true);
  }

  function bindEvents() {
    // Search form submit (Enter key) runs immediately.
    els.searchForm.addEventListener('submit', function (event) {
      event.preventDefault();
      window.clearTimeout(debounceTimer);
      updateResults(true);
    });

    els.searchInput.addEventListener('input', function () {
      els.clearSearch.hidden = els.searchInput.value.length === 0;
      els.resetButton.disabled = !(els.searchInput.value.trim().length > 0 ||
        els.stateFilter.value || els.statusFilter.value);
      scheduleUpdate();
    });

    // Escape clears the search box.
    els.searchInput.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && els.searchInput.value !== '') {
        els.searchInput.value = '';
        els.clearSearch.hidden = true;
        window.clearTimeout(debounceTimer);
        updateResults(true);
      }
    });

    els.clearSearch.addEventListener('click', function () {
      window.clearTimeout(debounceTimer);
      els.searchInput.value = '';
      els.clearSearch.hidden = true;
      updateResults(true);
      els.searchInput.focus();
    });

    els.stateFilter.addEventListener('change', function () {
      window.clearTimeout(debounceTimer);
      updateResults(true);
    });

    els.statusFilter.addEventListener('change', function () {
      window.clearTimeout(debounceTimer);
      updateResults(true);
    });

    els.resetButton.addEventListener('click', resetAll);
    els.noResultsReset.addEventListener('click', resetAll);
    els.retryButton.addEventListener('click', loadCompanies);

    // Example search buttons in the intro state.
    Array.prototype.forEach.call(document.querySelectorAll('.example-chip'), function (chip) {
      chip.addEventListener('click', function () {
        window.clearTimeout(debounceTimer);
        els.searchInput.value = chip.getAttribute('data-example') || '';
        els.clearSearch.hidden = els.searchInput.value.length === 0;
        updateResults(true);
      });
    });

    els.loadMore.addEventListener('click', function () {
      state.visibleCount += CONFIG.pageSize;
      renderCards(readQuery());
      if (els.loadMore.hidden) {
        els.resultsTitle.focus({ preventScroll: true });
      }
    });
  }

  function cacheDom() {
    els.searchForm = $('search-form');
    els.searchInput = $('search-input');
    els.clearSearch = $('clear-search');
    els.stateFilter = $('state-filter');
    els.statusFilter = $('status-filter');
    els.resetButton = $('reset-filters');
    els.datasetStats = $('dataset-stats');
    els.datasetNotice = $('dataset-notice');
    els.errorMessage = $('error-message');
    els.errorDetail = $('error-detail');
    els.retryButton = $('retry-button');
    els.noResultsText = $('no-results-text');
    els.noResultsReset = $('no-results-reset');
    els.resultsHeader = $('results-header');
    els.resultsTitle = $('results-title');
    els.resultsSummary = $('results-summary');
    els.resultsMeta = $('results-meta');
    els.resultList = $('results-list');
    els.loadMore = $('load-more');
    els.srStatus = $('sr-status');

    els.panels = {
      loading: $('state-loading'),
      error: $('state-error'),
      empty: $('state-empty'),
      'no-results': $('state-no-results'),
    };
    els.panels.loading.dataset.view = 'loading';
    els.panels.error.dataset.view = 'error';
    els.panels.empty.dataset.view = 'empty';
    els.panels['no-results'].dataset.view = 'no-results';
  }

  function init() {
    cacheDom();

    if (!window.Papa || !window.Fuse) {
      showError('A required library could not be loaded.', 'Check that js/vendor/papaparse.min.js and js/vendor/fuse.min.js exist.');
      createIcons();
      return;
    }

    bindEvents();
    createIcons();
    loadCompanies();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
