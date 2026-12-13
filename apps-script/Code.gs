/**
 * Friend Radar: server for the phone app (Google Apps Script, standalone project).
 *
 * Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 * "Anyone" only lets your phone reach this script. Every request must carry the secret token
 * that this script gives your phone once; without it the script answers nothing.
 * There is no AI and no API key in this script: the coach lives in Claude Duet.
 * This script never reads contacts and never sends messages to anyone.
 */

const SHEET_ID = '__SHEET_ID__';
const APP_URL = '__APP_URL__';

// Everything inside FR_ is private: the web can't call it directly.
const FR_ = (function () {
  const APP_VERSION = '2.0';

  // ---- Sheet structure (keep in sync with the README tab) -------------------
  const SCHEMA = {
    People: ['Name', 'Where we met', 'Callback1', 'Callback2', 'Callback3', 'Last contact', 'Comfort level', 'Notes'],
    Log: ['Date', 'Person', 'What happened', 'Shared about me', 'Asked follow-up', 'How it went'],
    Plans: ['Date', 'Who', 'Activity', 'Place', 'Status'],
    Lines: ['Category', 'Line'],
    Feedback: ['Date', 'Summary']
  };
  // Date columns are stored as plain text (yyyy-MM-dd) so every reader sees the same value.
  const TEXT_COLUMNS = {
    People: ['Last contact'],
    Log: ['Date'],
    Plans: ['Date'],
    Feedback: ['Date']
  };
  // Comfort level is 0 to 7; the label for level n is COMFORT_LEVELS[n].
  const COMFORT_LEVELS = ['Stranger', 'Name', 'Relaxed language', 'Teasing', 'Greeting upgrade', 'Casual touch', 'Small honesty', 'Nickname'];
  const PLAN_STATUSES = ['Idea', 'Invited', 'Confirmed', 'Done', 'Cancelled'];
  const CLEARABLE_TABS = ['People', 'Log', 'Plans', 'Feedback'];
  const EXPORTABLE_TABS = ['People', 'Log', 'Plans', 'Lines', 'Feedback'];

  // Used only if the Lines tab is empty. Categories match the README of the Friend Radar Sheet.
  const STARTER_LINES = [
    ['Callback', 'Ach wqe3 f dik l7aja li kont gelti liya 3liha?'],
    ['Callback', 'Tfakart dak l hadra dyalek lyoum, kifach mchat?'],
    ['Callback', 'Wach mazal 3la dak l plan li kont hdrti 3lih?'],
    ['Callback', 'Kifach daz dak chi li kan chaghlek? Ghir bghit n3ref.'],
    ['Callback', 'Kifach dazt l\'exam? Kont kanfakar fik.'],
    ['Playful answer to labas?', 'Labas, ghir l9raya li bghat t9telni hhh'],
    ['Playful answer to labas?', '50%. 3tini chi qahwa w ngoul lik 100%.'],
    ['Playful answer to labas?', 'Bikhir, walakin ma tsewelnich 3la l TD.'],
    ['Playful answer to labas?', 'Hamdoullah, w daba wlit hsen mli chftek.'],
    ['Invite (day/time/place)', 'Nchrbou chi qahwa had l3chiya f l café dyal l fac?'],
    ['Invite (day/time/place)', 'Sebt f 4 ghadi nl3bou foot, wach nta m3ana?'],
    ['Invite (day/time/place)', 'Ghedda mn b3d l cours ndiro chi dora, ji m3aya.'],
    ['Invite (day/time/place)', 'Kayn match had l weekend, nchoufouh m3a b3d?'],
    ['Invite (day/time/place)', 'Jem3a n9raw f la bibliothèque w mn b3d nakloo chi 7aja?'],
    ['Follow-up question', 'Bsa7? W kifach wselti l had l9arar?'],
    ['Follow-up question', 'W chno 3jbek fiha ktar?'],
    ['Follow-up question', 'Wa3r! W mn b3d, ach w9e3?'],
    ['Follow-up question', '3awd liya kolchi, bghit n3ref.'],
    ['Follow-up question', 'W nta, kifach 7ssiti?'],
    ['Share about me', '7ta ana dazet 3liya bhal hadchi, kant 7aja ghriba.'],
    ['Share about me', 'Sra7a, had l osbou3 kont 3iyan chwiya, walakin daba hsen.'],
    ['Share about me', 'Ana mn sghri kanmout 3la lfoot, w nta?'],
    ['Share about me', 'Ana bdit kan9ra bzaf had liyam, 3tini chi naseeha.'],
    ['Teasing / exaggeration', 'Haha nta dima m3ttel, wach 3ndek chi montre?'],
    ['Teasing / exaggeration', 'Safi a l\'expert, 3llemna 7na tani!'],
    ['Teasing / exaggeration', 'Wliti star, ma bqitich katjaweb hhh'],
    ['Deeper question', 'Chno l7aja li katfrre7ek had liyam?'],
    ['Deeper question', 'Ila kan 3ndek 3am kamel bla 9raya, chno ghadi dir?'],
    ['Deeper question', 'Chkoun li bddel fik bzaf f 7yatek?'],
    ['Deeper question', 'Chno l7aja li baghi tjerrebha had l3am?']
  ];

  // =========================================================================
  // Entry points
  // =========================================================================

  function setup() {
    ensureSchema_();
    CacheService.getScriptCache().put('schema_ok_v1', '1', 21600);
    return 'Friend Radar is set up. Tabs: ' + Object.keys(SCHEMA).join(', ') + ', README.';
  }

  // =========================================================================
  // Functions the web page calls (google.script.run)
  // =========================================================================

  function getBootstrap() {
    ensureSchemaCached_();
    const today = today_();
    const people = readPeople_();
    const lines = readTable_('Lines').rows
      .map(r => ({ category: String(r['Category'] || '').trim(), line: String(r['Line'] || '').trim() }))
      .filter(l => l.line);
    const plans = readTable_('Plans').rows.map(r => ({
      row: r._row,
      date: toDateStr_(r['Date']),
      who: String(r['Who'] || ''),
      activity: String(r['Activity'] || ''),
      place: String(r['Place'] || ''),
      status: normalizeStatus_(r['Status'])
    }));
    plans.sort((a, b) => (a.date < b.date ? 1 : -1));
    const recentLog = recentLog_(14);
    const feedback = readTable_('Feedback').rows
      .map(r => ({ date: toDateStr_(r['Date']), summary: String(r['Summary'] || '') }))
      .filter(f => f.summary)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 5);
    return {
      version: APP_VERSION,
      today: today,
      people: people,
      suggestions: suggestions_(people, lines, today),
      lines: lines,
      plans: plans.slice(0, 50),
      recentLog: recentLog,
      feedback: feedback,
      comfortLevels: COMFORT_LEVELS,
      settings: settingsInfo_()
    };
  }

  function markDone(row, name) {
    withLock_(() => {
      const t = readTable_('People');
      const p = findRow_(t, row, r => sameName_(r['Name'], name));
      if (!p) throw new Error('Could not find ' + name + ' in People. Reload and try again.');
      writeCells_(t, p._row, { 'Last contact': today_() });
    });
    return getBootstrap();
  }

  function skipToday(name) {
    const props = PropertiesService.getUserProperties();
    const today = today_();
    let data = {};
    try { data = JSON.parse(props.getProperty('SKIPS') || '{}'); } catch (e) { data = {}; }
    if (data.date !== today) data = { date: today, names: [] };
    const n = cleanText_(name, 40);
    if (n && data.names.indexOf(n.toLowerCase()) === -1) data.names.push(n.toLowerCase());
    props.setProperty('SKIPS', JSON.stringify(data));
    return getBootstrap();
  }

  function savePerson(p) {
    const name = cleanText_(p && p.name, 40);
    if (!name) throw new Error('Please add a name or nickname.');
    const comfort = clampInt_(p.comfort, 0, 7, 0);
    const lastContact = cleanText_(p.lastContact, 10);
    if (lastContact && !isYmd_(lastContact)) throw new Error('Last contact must be a date.');
    if (lastContact && lastContact > today_()) throw new Error('Last contact can\'t be in the future.');
    const callbacks = (p.callbacks || []).slice(0, 3).map(c => cleanText_(c, 120));
    while (callbacks.length < 3) callbacks.push('');
    const values = {
      'Name': name,
      'Where we met': cleanText_(p.where, 80),
      'Callback1': callbacks[0],
      'Callback2': callbacks[1],
      'Callback3': callbacks[2],
      'Last contact': lastContact,
      'Comfort level': comfort,
      'Notes': cleanText_(p.notes, 500)
    };
    withLock_(() => {
      const t = readTable_('People');
      const original = p.row ? findRow_(t, p.row, r => sameName_(r['Name'], p.originalName)) : null;
      if (p.row && !original) throw new Error('That person changed in the Sheet. Reload and try again.');
      const clash = t.rows.find(r => sameName_(r['Name'], name) && (!original || r._row !== original._row));
      if (clash) throw new Error('You already have someone called ' + name + '. Use a nickname to tell them apart.');
      if (original) writeCells_(t, original._row, values);
      else appendRow_(t, values);
    });
    return getBootstrap();
  }

  function deletePerson(row, name) {
    withLock_(() => {
      const t = readTable_('People');
      const p = findRow_(t, row, r => sameName_(r['Name'], name));
      if (!p) throw new Error('Could not find ' + name + '. Reload and try again.');
      t.sheet.deleteRow(p._row);
    });
    return getBootstrap();
  }

  function addLog(entry) {
    const date = cleanText_(entry && entry.date, 10) || today_();
    if (!isYmd_(date)) throw new Error('Pick a valid date.');
    if (date > today_()) throw new Error('The date can\'t be in the future.');
    const person = cleanText_(entry.person, 120);
    if (!person) throw new Error('Who did you talk to?');
    // "Yes" or "No", optionally followed by ": what I shared / asked" (see README).
    const yesNo = (flag, detail) => {
      const base = flag === 'Y' ? 'Yes' : 'No';
      const d = cleanText_(detail, 200);
      return d ? base + ': ' + d : base;
    };
    const values = {
      'Date': date,
      'Person': person,
      'What happened': cleanText_(entry.what, 500),
      'Shared about me': yesNo(entry.shared, entry.sharedDetail),
      'Asked follow-up': yesNo(entry.followup, entry.followupDetail),
      'How it went': cleanText_(entry.how, 500)
    };
    withLock_(() => {
      appendRow_(readTable_('Log'), values);
      const t = readTable_('People');
      splitNames_(person).forEach(name => {
        const p = t.rows.find(r => sameName_(r['Name'], name));
        if (!p) return;
        const current = toDateStr_(p['Last contact']).slice(0, 10);
        if (!isYmd_(current) || date > current) writeCells_(t, p._row, { 'Last contact': date });
      });
    });
    return getBootstrap();
  }

  function savePlan(plan) {
    const who = cleanText_(plan && plan.who, 120);
    if (!who) throw new Error('Who is the plan with?');
    const day = cleanText_(plan.day, 10);
    if (day && !isYmd_(day)) throw new Error('Pick a valid day.');
    const time = cleanText_(plan.time, 5);
    if (time && !/^\d{2}:\d{2}$/.test(time)) throw new Error('Pick a valid time.');
    const status = PLAN_STATUSES.indexOf(plan.status) > -1 ? plan.status : 'Idea';
    // README: Date is the day only; the time goes in Activity.
    const activity = cleanText_(plan.activity, 80);
    const values = {
      'Date': day,
      'Who': who,
      'Activity': time ? (activity ? activity + ', ' + time : time) : activity,
      'Place': cleanText_(plan.place, 80),
      'Status': status
    };
    withLock_(() => appendRow_(readTable_('Plans'), values));
    return getBootstrap();
  }

  function setPlanStatus(row, who, status) {
    if (PLAN_STATUSES.indexOf(status) === -1) throw new Error('Unknown status.');
    withLock_(() => {
      const t = readTable_('Plans');
      const p = findRow_(t, row, r => sameName_(r['Who'], who));
      if (!p) throw new Error('That plan changed in the Sheet. Reload and try again.');
      writeCells_(t, p._row, { 'Status': status });
    });
    return getBootstrap();
  }

  function deletePlan(row, who) {
    withLock_(() => {
      const t = readTable_('Plans');
      const p = findRow_(t, row, r => sameName_(r['Who'], who));
      if (!p) throw new Error('That plan changed in the Sheet. Reload and try again.');
      t.sheet.deleteRow(p._row);
    });
    return getBootstrap();
  }

  function exportCsv(tab) {
    if (EXPORTABLE_TABS.indexOf(tab) === -1) throw new Error('Unknown tab.');
    const values = sheet_(tab).getDataRange().getDisplayValues();
    return values.map(row => row.map(csvCell_).join(',')).join('\r\n');
  }

  function deleteAllData(confirmText) {
    if (confirmText !== 'DELETE') throw new Error('Type DELETE to confirm.');
    withLock_(() => {
      CLEARABLE_TABS.forEach(name => {
        const sh = sheet_(name);
        const rows = sh.getMaxRows() - 1;
        const cols = sh.getMaxColumns();
        if (rows > 0) sh.getRange(2, 1, rows, cols).clearContent();
      });
    });
    PropertiesService.getUserProperties().deleteProperty('SKIPS');
    return getBootstrap();
  }

  function settingsInfo_() {
    return { version: APP_VERSION };
  }

  // =========================================================================
  // Sheet helpers
  // =========================================================================

  let ssCache_ = null;
  function ss_() {
    if (!ssCache_) ssCache_ = SpreadsheetApp.openById(SHEET_ID);
    return ssCache_;
  }

  function sheet_(name) {
    const sh = ss_().getSheetByName(name);
    if (!sh) {
      ensureSchema_();
      return ss_().getSheetByName(name);
    }
    return sh;
  }

  function ensureSchemaCached_() {
    const cache = CacheService.getScriptCache();
    if (cache.get('schema_ok_v1')) return;
    ensureSchema_();
    cache.put('schema_ok_v1', '1', 21600);
  }

  /**
   * Creates missing tabs and missing header cells. Never renames, reorders or deletes existing
   * tabs or columns: a missing column is added at the end of the header row. An existing README
   * is never touched (Claude Duet and you own it); one is written only if the tab is missing.
   */
  function ensureSchema_() {
    const ss = ss_();
    Object.keys(SCHEMA).forEach(name => {
      let sh = ss.getSheetByName(name);
      if (!sh) sh = ss.insertSheet(name);
      const want = SCHEMA[name];
      const lastCol = sh.getLastColumn();
      let have = lastCol > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v).trim()) : [];
      if (have.every(h => h === '')) {
        sh.getRange(1, 1, 1, want.length).setValues([want]);
        have = want.slice();
      } else {
        const missing = want.filter(h => have.indexOf(h) === -1);
        if (missing.length) {
          sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing]);
          have = have.concat(missing);
        }
      }
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, have.length).setFontWeight('bold');
      (TEXT_COLUMNS[name] || []).forEach(col => {
        const idx = have.indexOf(col);
        const rows = sh.getMaxRows() - 1;
        if (idx > -1 && rows > 0) sh.getRange(2, idx + 1, rows, 1).setNumberFormat('@');
      });
    });
    seedLines_();
    if (!ss.getSheetByName('README')) writeReadme_();
  }

  function seedLines_() {
    const t = readTable_('Lines');
    if (t.rows.length) return;
    const ci = t.headers.indexOf('Category');
    const li = t.headers.indexOf('Line');
    const width = t.headers.length;
    const out = STARTER_LINES.map(l => {
      const row = new Array(width).fill('');
      row[ci] = l[0];
      row[li] = l[1];
      return row;
    });
    t.sheet.getRange(2, 1, out.length, width).setValues(out);
  }

  function readTable_(name) {
    const sh = ss_().getSheetByName(name) || sheet_(name);
    const values = sh.getDataRange().getValues();
    const headers = (values[0] || []).map(h => String(h).trim());
    const rows = [];
    for (let r = 1; r < values.length; r++) {
      const obj = { _row: r + 1 };
      let any = false;
      headers.forEach((h, i) => {
        if (!h) return;
        const v = values[r][i];
        obj[h] = v;
        if (v !== '' && v !== null) any = true;
      });
      if (any) rows.push(obj);
    }
    return { sheet: sh, headers: headers, rows: rows };
  }

  function findRow_(table, row, test) {
    const direct = table.rows.find(r => r._row === Number(row));
    if (direct && test(direct)) return direct;
    return table.rows.find(test) || null;
  }

  /** Updates only the named columns of one row; other columns (including ones added later) stay. */
  function writeCells_(table, rowNum, values) {
    const textCols = TEXT_COLUMNS[table.sheet.getName()] || [];
    Object.keys(values).forEach(h => {
      const idx = table.headers.indexOf(h);
      if (idx === -1) return;
      const cell = table.sheet.getRange(rowNum, idx + 1);
      if (textCols.indexOf(h) > -1) cell.setNumberFormat('@');
      cell.setValue(safeCell_(values[h]));
    });
  }

  function appendRow_(table, values) {
    const width = Math.max(table.headers.length, 1);
    const out = new Array(width).fill('');
    Object.keys(values).forEach(h => {
      const idx = table.headers.indexOf(h);
      if (idx > -1) out[idx] = safeCell_(values[h]);
    });
    // Write below the last row that has data.
    const sh = table.sheet;
    const target = sh.getLastRow() + 1;
    if (target > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
    // Keep date columns as plain text so "2026-12-13" is not turned into a date value.
    (TEXT_COLUMNS[sh.getName()] || []).forEach(h => {
      const idx = table.headers.indexOf(h);
      if (idx > -1) sh.getRange(target, idx + 1).setNumberFormat('@');
    });
    sh.getRange(target, 1, 1, width).setValues([out]);
    table.rows.push(Object.assign({ _row: target }, values));
  }

  function readPeople_() {
    const today = today_();
    return readTable_('People').rows.map(r => {
      const last = toDateStr_(r['Last contact']).slice(0, 10);
      const comfort = clampInt_(r['Comfort level'], 0, 7, 0);
      return {
        row: r._row,
        name: String(r['Name'] || '').trim(),
        where: String(r['Where we met'] || ''),
        callbacks: [r['Callback1'], r['Callback2'], r['Callback3']].map(c => String(c == null ? '' : c).trim()),
        lastContact: isYmd_(last) ? last : '',
        days: isYmd_(last) ? daysBetween_(last, today) : null,
        comfort: comfort,
        notes: String(r['Notes'] || '')
      };
    }).filter(p => p.name);
  }

  function logSince_(days) {
    const today = today_();
    return readTable_('Log').rows.map(r => ({
      row: r._row,
      date: toDateStr_(r['Date']).slice(0, 10),
      person: String(r['Person'] || '').trim(),
      what: String(r['What happened'] || ''),
      shared: yesNo_(r['Shared about me']),
      sharedText: String(r['Shared about me'] || '').trim(),
      followup: yesNo_(r['Asked follow-up']),
      followupText: String(r['Asked follow-up'] || '').trim(),
      how: String(r['How it went'] == null ? '' : r['How it went']).trim()
    })).filter(l => isYmd_(l.date) && daysBetween_(l.date, today) >= 0 && daysBetween_(l.date, today) < days)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.row - b.row));
  }

  function recentLog_(days) {
    return logSince_(days).reverse().slice(0, 30);
  }

  function suggestions_(people, lines, today) {
    let skips = [];
    try {
      const s = JSON.parse(PropertiesService.getUserProperties().getProperty('SKIPS') || '{}');
      if (s.date === today) skips = s.names || [];
    } catch (e) { skips = []; }
    const callbackLines = lines.filter(l => l.category.toLowerCase() === 'callback');
    const pool = callbackLines.length ? callbackLines : lines;
    // Callback1 is the newest callback (README), so it is the one to bring up.
    return people
      .filter(p => p.callbacks.some(c => c))
      .filter(p => p.days === null || p.days > 0)
      .filter(p => skips.indexOf(p.name.toLowerCase()) === -1)
      .sort((a, b) => {
        const da = a.days === null ? 1e9 : a.days;
        const db = b.days === null ? 1e9 : b.days;
        return db - da;
      })
      .slice(0, 3)
      .map(p => {
        const cbs = p.callbacks.filter(c => c);
        const h = hash_(p.name + today);
        const line = pool.length ? pool[h % pool.length].line : '';
        return {
          row: p.row,
          name: p.name,
          days: p.days,
          comfort: p.comfort,
          callback: cbs[0],
          line: line.replace(/\{name\}/g, p.name)
        };
      });
  }

  // =========================================================================
  // Small utilities
  // =========================================================================

  function withLock_(fn) {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      return fn();
    } finally {
      lock.releaseLock();
    }
  }

  let tzCache_ = null;
  function tz_() {
    if (!tzCache_) { try { tzCache_ = ss_().getSpreadsheetTimeZone(); } catch (e) { tzCache_ = ''; } }
    return tzCache_ || 'Africa/Casablanca';
  }

  function today_() {
    return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  }

  function isYmd_(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  }

  function daysBetween_(a, b) {
    const pa = a.split('-').map(Number);
    const pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  /** Reads a date cell (a real date or text) and returns "yyyy-MM-dd" or "yyyy-MM-dd HH:mm". */
  function toDateStr_(v) {
    if (v instanceof Date && !isNaN(v.getTime())) {
      const hm = Utilities.formatDate(v, tz_(), 'HH:mm');
      return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd') + (hm !== '00:00' ? ' ' + hm : '');
    }
    const s = String(v == null ? '' : v).trim();
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(.*)$/); // dd/MM/yyyy, as used in Morocco
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) + m[4];
    return s;
  }

  function cleanText_(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
  }

  function clampInt_(v, min, max, dflt) {
    const n = parseInt(v, 10);
    if (isNaN(n)) return dflt;
    return Math.min(max, Math.max(min, n));
  }

  function sameName_(a, b) {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase() && String(a || '').trim() !== '';
  }

  function mentions_(text, name) {
    if (!name) return false;
    const safe = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^\\p{L}\\p{N}])' + safe + '($|[^\\p{L}\\p{N}])', 'iu').test(text);
  }

  /** Stops text that starts with = + - @ from being run as a Sheets formula. */
  function safeCell_(v) {
    if (typeof v !== 'string') return v;
    return /^[=+\-@]/.test(v) ? "'" + v : v;
  }

  function csvCell_(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /** "Yes", "yes: told him about my trip", "Y", "Oui" -> 'Y'; anything else -> 'N'. */
  function yesNo_(v) {
    const first = String(v == null ? '' : v).trim().split(/[\s:,.;\-]+/)[0].toLowerCase();
    return ['yes', 'y', 'oui', 'true', 'iyeh', 'ah'].indexOf(first) > -1 ? 'Y' : 'N';
  }

  /** Log.Person and Plans.Who can hold several names separated by commas. */
  function splitNames_(v) {
    return String(v == null ? '' : v).split(',').map(x => x.trim()).filter(Boolean);
  }

  function normalizeStatus_(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    const hit = PLAN_STATUSES.find(x => x.toLowerCase() === s);
    return hit || (s ? String(v).trim() : 'Idea');
  }

  function hash_(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h;
  }

  // =========================================================================
  // README tab: written ONLY if the tab is missing. Same layout as the original README.
  // =========================================================================

  function writeReadme_() {
    const sh = ss_().insertSheet('README');
    const rows = [
      ['Tab', 'Column', 'Description'],
      ['(all)', '(rules)', 'Row 1 of every tab is the header row; data starts on row 2. Do not rename, reorder or delete tabs or columns, because Claude Duet routines and the Apps Script app address them by name. Append new rows at the bottom. Write dates as YYYY-MM-DD.'],
      ['People', '(tab)', 'One row per person I\'m getting to know. Name is the key that Log and Plans refer to.'],
      ['People', 'Name', 'First name or nickname, unique across the tab.'],
      ['People', 'Where we met', 'Class, club, place, or the friend who introduced us.'],
      ['People', 'Callback1, Callback2, Callback3', 'Specific things they told me that I can bring up next time. Newest in Callback1.'],
      ['People', 'Last contact', 'Date of the last real interaction or message (YYYY-MM-DD).'],
      ['People', 'Comfort level', 'Highest comfort-ladder step reached, 0 to 7: 0 stranger, 1 name, 2 relaxed language, 3 teasing, 4 greeting upgrade, 5 casual touch, 6 small honesty, 7 nickname.'],
      ['People', 'Notes', 'Everyday facts only, no sensitive info (health, family, religion, relationships, phone numbers).'],
      ['Log', '(tab)', 'Evening log, one row per interaction.'],
      ['Log', 'Date', 'Day of the interaction (YYYY-MM-DD).'],
      ['Log', 'Person', 'Name as written in People. Several people separated by commas.'],
      ['Log', 'What happened', 'Short description of the situation and what was said.'],
      ['Log', 'Shared about me', 'Yes or No, optionally followed by what I shared.'],
      ['Log', 'Asked follow-up', 'Yes or No, optionally followed by the follow-up question I asked.'],
      ['Log', 'How it went', 'My read of the interaction, plus anything to try next time.'],
      ['Plans', '(tab)', 'Specific invites and hangouts, one row per plan.'],
      ['Plans', 'Date', 'Day of the plan (YYYY-MM-DD). Put the time in Activity if known.'],
      ['Plans', 'Who', 'Names from People, separated by commas.'],
      ['Plans', 'Activity', 'What we do: food, study session, football, film, club.'],
      ['Plans', 'Place', 'Where it happens.'],
      ['Plans', 'Status', 'One of: Idea, Invited, Confirmed, Done, Cancelled.'],
      ['Lines', '(tab)', 'Ready-to-use Darija lines in Latin script. Add new ones at the bottom.'],
      ['Lines', 'Category', 'One of: Callback, Playful answer to labas?, Invite (day/time/place), Follow-up question, Share about me, Teasing / exaggeration, Deeper question.'],
      ['Lines', 'Line', 'The example line itself.'],
      ['Feedback', '(tab)', 'Coaching feedback written by Claude, one row per review.'],
      ['Feedback', 'Date', 'Day the feedback was written (YYYY-MM-DD).'],
      ['Feedback', 'Summary', 'What went well, which pattern showed up, and one thing to try next. The app ends it with a line starting "Focus next week:".'],
      ['README', '(tab)', 'This description of the structure.']
    ];
    sh.getRange(1, 1, rows.length, 3).setValues(rows);
    sh.getRange(1, 1, 1, 3).setFontWeight('bold');
    sh.setFrozenRows(1);
  }

  return {
    getBootstrap: getBootstrap,
    markDone: markDone,
    skipToday: skipToday,
    savePerson: savePerson,
    deletePerson: deletePerson,
    addLog: addLog,
    savePlan: savePlan,
    setPlanStatus: setPlanStatus,
    deletePlan: deletePlan,
    exportCsv: exportCsv,
    deleteAllData: deleteAllData,
    setup: setup,
  };
})();

// =========================================================================
// Friend Radar app: connection between your phone and this script
// =========================================================================
// Only the functions below are reachable from the web. Everything else lives inside FR_.
// The phone sends a secret token with every request. The token is made the first time you
// open this script's web app link, and it is locked to your phone once the app first uses it.

const API_ = {
  getBootstrap: FR_.getBootstrap,
  markDone: FR_.markDone,
  skipToday: FR_.skipToday,
  savePerson: FR_.savePerson,
  deletePerson: FR_.deletePerson,
  addLog: FR_.addLog,
  savePlan: FR_.savePlan,
  setPlanStatus: FR_.setPlanStatus,
  deletePlan: FR_.deletePlan,
  exportCsv: FR_.exportCsv,
  deleteAllData: FR_.deleteAllData
};

/** Run once from the editor if you like. The app also does this by itself. Safe to run again. */
function setup() {
  return FR_.setup();
}

/** Only if you change phones: run this from the editor, then open the web app link again. */
function resetPairing() {
  const p = PropertiesService.getScriptProperties();
  p.deleteProperty('PAIR_TOKEN');
  p.deleteProperty('PAIRED');
  return 'Done. Open your web app link on the new phone to connect it.';
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('PAIR_TOKEN');
    if (!token || typeof req.t !== 'string' || req.t !== token) throw new Error('NOT_PAIRED');
    if (props.getProperty('PAIRED') !== '1') props.setProperty('PAIRED', '1');
    const fn = Object.prototype.hasOwnProperty.call(API_, req.fn) ? API_[req.fn] : null;
    if (!fn) throw new Error('Unknown action.');
    const args = Array.isArray(req.args) ? req.args : [];
    out = { ok: true, result: fn.apply(null, args) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err).replace(/^Error:\s*/, '') };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  const props = PropertiesService.getScriptProperties();
  let page;
  if (props.getProperty('PAIRED') === '1') {
    page = pairPage_('<h1>Friend Radar est déjà connecté</h1><p>Ton téléphone est déjà relié à cette Sheet. Ouvre l\'app depuis ton écran d\'accueil.</p>' +
      '<p class="hint">Nouveau téléphone ? Dans Apps Script, lance la fonction resetPairing, puis rouvre ce lien.</p>' +
      '<a class="btn" href="' + escAttr_(APP_URL) + '" target="_top">Ouvrir Friend Radar</a>');
  } else {
    let token = props.getProperty('PAIR_TOKEN');
    if (!token) {
      token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
      props.setProperty('PAIR_TOKEN', token);
    }
    const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ u: ScriptApp.getService().getUrl(), t: token }), Utilities.Charset.UTF_8);
    const link = APP_URL + '#pair=' + payload;
    page = pairPage_(
      '<h1>Dernière étape</h1>' +
      '<p>Ouvre l\'app, puis touche <b>Installer</b>. Ton téléphone sera relié à ta Sheet.</p>' +
      '<a class="btn" href="' + escAttr_(link) + '" target="_top">Ouvrir Friend Radar</a>');
  }
  return HtmlService.createHtmlOutput(page)
    .setTitle('Friend Radar')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function pairPage_(inner) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' +
    'body{margin:0;background:#0b1020;color:#eef1f8;font:16px/1.5 system-ui,-apple-system,Roboto,sans-serif}' +
    'main{max-width:440px;margin:0 auto;padding:28px 20px}h1{font-size:24px;margin:0 0 14px}' +
    'p{margin:0 0 14px}.hint{color:#a0a9c0;font-size:14px}' +
        '.btn{display:block;box-sizing:border-box;width:100%;text-align:center;font:600 16px system-ui,sans-serif;padding:14px;border:0;border-radius:12px;background:#4565f5;color:#fff;text-decoration:none;margin:0 0 14px;cursor:pointer}' +
    '</style></head><body><main>' + inner + '</main></body></html>';
}

function escAttr_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
