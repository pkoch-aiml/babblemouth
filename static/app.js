'use strict';

const TRAY_MAX = 34;
const PAGE = 200;
const MASTERY = 1.4;
const STATUSES = ['unknown', 'seen', 'learned', 'mastered'];
const KINDS = ['harvester', 'tower', 'modifier', 'curse'];
const RESOURCES = ['wood', 'ore', 'crystal'];
const HARVEST_STATS = ['Harvest Amount', 'Harvest Interval', 'Multi-Harvest', 'Harvest Aura', 'Range', 'HP'];

const mostRepeats = (counts) => Math.max(...counts);
// Letter patterns to filter by. Each test gets the word and its letter counts.
const PATTERNS = {
  'double pairs': ['Two different letters that each appear at least twice', (w, n) => n.filter((c) => c >= 2).length >= 2],
  triples: ['Three or more of any one letter', (w, n) => mostRepeats(n) >= 3],
  quads: ['Four or more of any one letter', (w, n) => mostRepeats(n) >= 4],
  palindromes: ['Reads the same backwards', (w) => w === [...w].reverse().join('')],
  bookended: ['Starts and ends with the same letter', (w) => w[0] === w.at(-1)],
  'vowel-heavy': ['6 or more letters with at most 2 consonants (Y counts as a consonant)',
    (w) => w.length >= 6 && w.replace(/[aeiou]/g, '').length <= 2],
};
const POINTS = {};
for (const [letters, value] of [
  ['aeilnorstu', 1], ['dg', 2], ['bcmp', 3], ['fhvwy', 4], ['k', 5], ['jx', 8], ['qz', 10],
]) for (const c of letters) POINTS[c] = value;

const $ = (id) => document.getElementById(id);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

let baseWords = [];        // the bundled word list
let entries = new Map();   // word -> {status, kind, resources, stats, notes}
let rejected = new Set();  // words the game does not accept
let tray = localStorage.getItem('tray') || '';
let played = JSON.parse(localStorage.getItem('played') || '[]');
let view = 'tray';
let descending = false;
let results = [];
let limit = PAGE;
const picked = { status: new Set(), kind: new Set(), resource: new Set(), pattern: new Set() };

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'data') Object.assign(node.dataset, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

// ---- Words -----------------------------------------------------------------

const points = (word) => [...word].reduce((sum, c) => sum + POINTS[c], 0);
const statusOf = (word) => entries.get(word)?.status || 'unknown';

// Each status includes the ones above it: a mastered word is also learned and
// seen. "Unknown" matches only unknown words.
const reaches = (status, wanted) => wanted === 'unknown'
  ? status === 'unknown'
  : STATUSES.indexOf(status) >= STATUSES.indexOf(wanted);

function letterCounts(letters) {
  const counts = new Array(26).fill(0);
  for (const c of letters) counts[c.charCodeAt(0) - 97]++;
  return counts;
}

function canMake(word, counts) {
  const left = counts.slice();
  for (let i = 0; i < word.length; i++) {
    if (--left[word.charCodeAt(i) - 97] < 0) return false;
  }
  return true;
}

// Dictionary words missing from the bundled list still count as playable.
function allWords() {
  const known = new Set(baseWords);
  return baseWords.concat([...entries.keys()].filter((w) => !known.has(w)));
}

// Mastery boosts only the stats that help. That means positive values, except
// for Harvest Interval, where a negative value (a shorter wait) is the bonus.
function scale(name, value, factor, digits) {
  // Only plain amounts such as "12", "+30%" or "-0.5s" can be scaled.
  const match = /^([+-]?)(\d*\.?\d+)\s*(%|s)?$/.exec(value.trim());
  const lowerIsBetter = name.toLowerCase() === 'harvest interval';
  if (!match || (match[1] === '-') !== lowerIsBetter) return value;
  return match[1] + Number((match[2] * factor).toFixed(digits)) + (match[3] || '');
}

// Stats are stored unboosted. These convert to and from what the game shows for
// a word of the given status. Stored values keep extra digits so that a mastered
// amount comes back exactly as it was typed.
const boosted = (name, value) => scale(name, value, MASTERY, 3);
const toShown = (name, value, status) => status === 'mastered' ? boosted(name, value) : scale(name, value, 1, 3);
const toStored = (name, value, status) => status === 'mastered' ? scale(name, value, 1 / MASTERY, 6) : value;

// ---- Saving ----------------------------------------------------------------

let queue = Promise.resolve();

// Saves run one at a time, in order.
function save(word, path, request) {
  queue = queue.then(async () => {
    try {
      const response = await fetch(`/api/${path}/${word}`, request);
      if (!response.ok) throw new Error((await response.json()).error);
      $('error').hidden = true;
    } catch (err) {
      $('error').textContent = `${word.toUpperCase()} was not saved (${err.message}). Check that server.py is running, then make the change again.`;
      $('error').hidden = false;
    }
  });
}

// These update the page at once, then save.
function setEntry(word, entry) {
  if (entry) entries.set(word, entry);
  else entries.delete(word);
  redrawRow(word);
  save(word, 'entries', entry
    ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }
    : { method: 'DELETE' });
}

function setRejected(word, isRejected) {
  if (isRejected) rejected.add(word);
  else rejected.delete(word);
  redrawRow(word);
  save(word, 'rejected', { method: isRejected ? 'PUT' : 'DELETE' });
}

function setStatus(word, status) {
  const entry = entries.get(word);
  if (status !== 'unknown') return setEntry(word, { ...entry, status });
  if ((entry.stats.length || entry.notes) &&
      !confirm(`Set ${word.toUpperCase()} to unknown? This deletes its stats and notes.`)) {
    return redrawRow(word);
  }
  setEntry(word, null);
}

// ---- Tray ------------------------------------------------------------------

function setTray(letters) {
  tray = letters.toLowerCase().replace(/[^a-z]/g, '');
  localStorage.setItem('tray', tray);
  localStorage.setItem('played', JSON.stringify(played));
  if ($('tray').value.toLowerCase() !== tray) $('tray').value = tray.toUpperCase();
  $('tray-count').textContent = `${tray.length}/${TRAY_MAX}`;
  $('tray-count').classList.toggle('over', tray.length > TRAY_MAX);
  $('played').replaceChildren(...(played.length ? ['Played: '] : []), ...played.map((word, i) =>
    el('button', { type: 'button', title: 'Return these letters to the tray', data: { index: i } },
      word.toUpperCase() + ' ↶')));
  refresh();
}

function play(word) {
  let left = tray;
  for (const c of word) left = left.replace(c, '');
  played.push(word);
  setTray(left);
}

// ---- List ------------------------------------------------------------------

function refresh() {
  const counts = letterCounts(tray);
  const letters = (id) => $(id).value.toLowerCase().replace(/[^a-z]/g, '');
  const [starts, contains] = [letters('starts'), letters('contains')];
  const range = (id, fallback) => $(id).value === '' ? fallback : Number($(id).value);
  const [lenMin, lenMax] = [range('len-min', 0), range('len-max', Infinity)];
  const [ptsMin, ptsMax] = [range('pts-min', 0), range('pts-max', Infinity)];

  const matches = (word) => {
    if (word.length < lenMin || word.length > lenMax) return false;
    if (!word.startsWith(starts)) return false;
    if (contains || picked.pattern.size) {
      const own = letterCounts(word);
      if (!canMake(contains, own)) return false;
      if (![...picked.pattern].every((p) => PATTERNS[p][1](word, own))) return false;
    }
    const entry = entries.get(word);
    if (picked.status.size && ![...picked.status].some((s) => reaches(statusOf(word), s))) return false;
    if (picked.kind.size && !picked.kind.has(entry?.kind)) return false;
    if (picked.resource.size && !(entry?.kind === 'harvester' &&
        entry.resources.some((r) => picked.resource.has(r)))) return false;
    const pts = points(word);
    return pts >= ptsMin && pts <= ptsMax;
  };

  const source = view === 'tray'
    ? allWords().filter((w) => w.length <= tray.length && !rejected.has(w) && canMake(w, counts))
    : [...(view === 'dictionary' ? entries.keys() : rejected)];
  results = source.filter(matches);

  const sort = $('sort').value;
  const key = {
    alpha: () => 0,
    points,
    length: (w) => w.length,
    status: (w) => STATUSES.indexOf(statusOf(w)),
  }[sort];
  const keys = new Map(results.map((w) => [w, key(w)]));
  const sign = descending ? -1 : 1;
  const alphaSign = sort === 'alpha' ? sign : 1; // ties always run A to Z
  results.sort((a, b) => sign * (keys.get(a) - keys.get(b)) || alphaSign * (a < b ? -1 : a > b ? 1 : 0));

  const n = `${results.length.toLocaleString()} of ${source.length.toLocaleString()}`;
  $('summary').textContent =
    view === 'rejected' ? `${n} unplayable words. These are left out of your tray results.`
      : view === 'dictionary' ? `${n} dictionary words`
        : tray ? `${n} possible words` : 'Type the letters in your tray to see what they can make.';
  limit = PAGE;
  drawList();
}

function drawList() {
  const counts = letterCounts(tray);
  $('list').replaceChildren(...results.slice(0, limit).map((w) => row(w, counts)));
  $('more').hidden = results.length <= limit;
}

// Redraws one row in place. The list is not re-filtered, so a word you just
// marked stays put while you finish describing it.
function redrawRow(word) {
  const old = $('list').querySelector(`[data-word="${word}"]`);
  if (!old) return;
  const focused = old.contains(document.activeElement) ? document.activeElement.dataset : null;
  const fresh = row(word, letterCounts(tray));
  old.replaceWith(fresh);
  if (focused?.act) {
    const same = [...fresh.querySelectorAll('[data-act]')]
      .find((n) => n.dataset.act === focused.act && n.dataset.value === focused.value);
    (same || fresh.querySelector('[data-act]')).focus();
  }
}

const shape = (kind) => el('span', { className: `shape ${kind}`, 'aria-hidden': 'true' });

function button(act, word, label, content, value = '') {
  return el('button', {
    type: 'button', className: act, title: label, 'aria-label': `${word}: ${label}`, data: { act, value },
  }, content);
}

// Short enough for a compact entry: "Harvest Amount" becomes "Amount".
const shortStat = (name) => name.replace(/^Harvest /, '').replace(/^Multi-Harvest$/, 'Multi');

function row(word, counts) {
  const entry = entries.get(word);
  const mastered = entry?.status === 'mastered';
  const main = el('span', { className: 'main' },
    el('span', { className: 'word' }, word.toUpperCase()),
    el('sup', { title: `${points(word)} points` }, String(points(word))));
  const actions = el('span', { className: 'actions' });

  if (rejected.has(word)) {
    actions.append(button('restore', word, 'Mark as playable again', '↶'));
    return el('li', { className: 'rejected', data: { word } },
      el('span', { className: 'indicator', title: 'Unplayable' }, shape('none'), el('span', { className: 'sr' }, 'unplayable')),
      main, actions);
  }

  if (entry) {
    const star = mastered
      ? button('master', word, 'Mastered. Click to set back to learned', '★')
      : button('master', word, 'Master this word', '☆');
    star.classList.toggle('on', mastered);
    main.append(star);
    if (entry.kind === 'harvester') {
      main.append(el('span', { className: 'resources' }, ...RESOURCES.map((r) => {
        const toggle = button('resource', word, cap(r), r[0].toUpperCase(), r);
        toggle.setAttribute('aria-pressed', String(entry.resources.includes(r)));
        return toggle;
      })));
    }
    const stats = entry.status === 'seen' ? [] : entry.stats
      .map(([name, value]) => [name, toShown(name, value, entry.status)]);
    const text = (label) => [...stats.map(([name, value]) => label(name) + '\u00a0' + value),
      ...(entry.notes ? [entry.notes] : [])].join(' · ');
    if (text(shortStat)) main.append(' ', el('span', { className: 'details', title: text(String) }, text(shortStat)));
    actions.append(button('edit', word, 'Edit', '✎'));
  } else {
    actions.append(...KINDS.map((kind) => button('mark', word, `Mark as seen: ${kind}`, shape(kind), kind)),
      button('reject', word, 'Mark as unplayable and hide', '✕'));
  }
  const playButton = button('play', word, 'Play this word', '▶');
  playButton.disabled = !canMake(word, counts);
  actions.append(playButton);

  return el('li', { className: entry ? 'known' : '', data: { word } },
    el('span', { className: 'indicator', title: entry ? `${cap(entry.kind)}, ${entry.status}` : 'Unknown' },
      shape(entry?.kind || 'none'), el('span', { className: 'sr' }, entry?.kind || 'unknown')),
    main, actions);
}

// ---- Editor ----------------------------------------------------------------

let editing = null; // the word being edited, or null when adding a new one

function choices(type, name, values) {
  return values.map((value) => el('label', {},
    el('input', { type, name, value }), ...(name === 'kind' ? [shape(value)] : []), cap(value)));
}

let shownStatus = null; // the status whose amounts the stat boxes currently show

function statRow(name = '', stored = '', fixedName = false) {
  const shown = toShown(name, stored, shownStatus);
  let label;
  if (fixedName) {
    label = el('span', {}, name);
  } else {
    label = el('input', { className: 'stat-name', placeholder: 'Stat', value: name, 'aria-label': 'Stat name' });
    label.setAttribute('list', 'stat-names');
  }
  return el('div', { data: { name, stored, shown } }, label, el('input', {
    className: 'stat-value', placeholder: 'e.g. +30%', value: shown, 'aria-label': fixedName ? name : 'Stat value',
  }));
}

// Returns stored (unboosted) amounts. Untouched rows keep their exact stored
// amount, so opening and saving a word never shifts it by rounding.
function readStats() {
  return [...$('stat-rows').children].map((r) => {
    const nameInput = r.querySelector('.stat-name');
    const name = nameInput ? nameInput.value.trim() : r.dataset.name;
    const value = r.querySelector('.stat-value').value.trim();
    const untouched = name === r.dataset.name && value === r.dataset.shown;
    return [name, untouched ? r.dataset.stored : toStored(name, value, shownStatus)];
  }).filter(([name, value]) => name && value);
}

function syncEditor(stats = readStats()) {
  const kind = $('edit-kind').querySelector(':checked')?.value;
  shownStatus = $('edit-status').value;
  $('edit-resources').hidden = kind !== 'harvester';
  $('stat-hint').textContent = `Enter the amounts the game shows for the ${shownStatus === 'mastered' ? 'mastered' : 'learned'} word, ` +
    'leaving out any abilities its letters gave it in a level.';
  const presets = kind === 'harvester' ? HARVEST_STATS : [];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const filled = presets.map((name) => stats.find((s) => same(s[0], name)));
  const others = stats.filter((s) => !filled.includes(s));
  $('stat-rows').replaceChildren(
    ...presets.map((name, i) => statRow(name, filled[i]?.[1], true)),
    ...others.map((s) => statRow(...s)),
    ...(presets.length || others.length ? [] : [statRow()]));
}

function checkNewWord() {
  const word = $('new-word').value.trim().toLowerCase();
  $('new-word').setCustomValidity(
    !/^[a-z]{3,15}$/.test(word) ? 'Enter a word of 3 to 15 letters.'
      : entries.has(word) ? `${word.toUpperCase()} is already in your dictionary.` : '');
}

function openEditor(word = null) {
  editing = word;
  const adding = !word;
  const entry = entries.get(word) || { status: 'seen', kind: null, resources: [], stats: [], notes: '' };
  $('editor').querySelector('h2').textContent = adding ? 'Add a word' : word.toUpperCase();
  $('new-word-label').hidden = !adding;
  $('new-word').disabled = !adding; // a disabled box is skipped by form validation
  $('new-word').value = '';
  checkNewWord();
  const unknown = $('edit-status').querySelector('[value=unknown]');
  unknown.hidden = unknown.disabled = adding;
  for (const radio of $('edit-kind').querySelectorAll('input')) radio.checked = radio.value === entry.kind;
  $('edit-status').value = entry.status;
  for (const box of $('edit-resources').querySelectorAll('input')) box.checked = entry.resources.includes(box.value);
  $('edit-notes').value = entry.notes;
  const names = new Set(HARVEST_STATS);
  for (const e of entries.values()) for (const [name] of e.stats) names.add(name);
  $('stat-names').replaceChildren(...[...names].sort().map((value) => el('option', { value })));
  syncEditor(entry.stats);
  $('editor').showModal();
  if (adding) $('new-word').focus();
}

function saveEditor() {
  if ($('edit-status').value === 'unknown') return setStatus(editing, 'unknown');
  const word = editing || $('new-word').value.trim().toLowerCase();
  const kind = $('edit-kind').querySelector(':checked').value;
  if (rejected.has(word)) setRejected(word, false);
  setEntry(word, {
    status: $('edit-status').value,
    kind,
    resources: kind === 'harvester'
      ? [...$('edit-resources').querySelectorAll(':checked')].map((b) => b.value) : [],
    stats: readStats(),
    notes: $('edit-notes').value.trim(),
  });
  if (!editing) {
    refresh();
    $('summary').textContent += `. ${word.toUpperCase()} was added to your dictionary.`;
  }
}

// ---- Wiring ----------------------------------------------------------------

function drawControls() {
  for (const b of $('view').children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  for (const group of Object.keys(picked)) {
    for (const b of $(`${group}-filter`).children) {
      b.setAttribute('aria-pressed', String(picked[group].has(b.dataset.value)));
    }
  }
  const ends = { points: ['Low to high', 'High to low'], length: ['Short to long', 'Long to short'],
    alpha: ['A to Z', 'Z to A'], status: ['Unknown first', 'Mastered first'] }[$('sort').value];
  $('direction').textContent = ends[Number(descending)];
}

function setup() {
  for (const [group, values] of [['status', STATUSES], ['kind', KINDS], ['resource', RESOURCES], ['pattern', Object.keys(PATTERNS)]]) {
    $(`${group}-filter`).append(...values.map((value) => el('button', { type: 'button', data: { value } },
      ...(group === 'kind' ? [shape(value)] : []), cap(value))));
    $(`${group}-filter`).addEventListener('click', (e) => {
      const value = e.target.closest('button')?.dataset.value;
      if (!value) return;
      if (!picked[group].delete(value)) picked[group].add(value);
      drawControls();
      refresh();
    });
  }
  for (const b of $('pattern-filter').children) b.title = PATTERNS[b.dataset.value][0];
  $('status-filter').querySelector('[data-value=seen]').title = 'Seen, learned or mastered';
  $('status-filter').querySelector('[data-value=learned]').title = 'Learned or mastered';
  $('edit-kind').append(...choices('radio', 'kind', KINDS));
  for (const radio of $('edit-kind').querySelectorAll('input')) radio.required = true;
  $('edit-resources').append(...choices('checkbox', 'resource', RESOURCES));

  $('tray').value = tray.toUpperCase();
  $('tray').addEventListener('input', () => setTray($('tray').value));
  $('clear-tray').addEventListener('click', () => { played = []; setTray(''); $('tray').focus(); });
  $('add-word').addEventListener('click', () => openEditor());
  $('new-word').addEventListener('input', checkNewWord);
  $('played').addEventListener('click', (e) => {
    if (!e.target.dataset.index) return;
    const [word] = played.splice(Number(e.target.dataset.index), 1);
    setTray(tray + word);
  });
  $('view').addEventListener('click', (e) => {
    if (!e.target.dataset.view) return;
    view = e.target.dataset.view;
    drawControls();
    refresh();
  });
  for (const id of ['starts', 'contains', 'len-min', 'len-max', 'pts-min', 'pts-max']) {
    $(id).addEventListener('input', refresh);
  }
  $('sort').addEventListener('change', () => {
    descending = $('sort').value !== 'alpha';
    drawControls();
    refresh();
  });
  $('direction').addEventListener('click', () => { descending = !descending; drawControls(); refresh(); });
  $('reset').addEventListener('click', () => {
    for (const id of ['starts', 'contains', 'len-min', 'len-max', 'pts-min', 'pts-max']) $(id).value = '';
    for (const set of Object.values(picked)) set.clear();
    drawControls();
    refresh();
  });
  $('more').addEventListener('click', () => { limit += PAGE; drawList(); });

  $('list').addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    const word = button.closest('li').dataset.word;
    const { act, value } = button.dataset;
    const entry = entries.get(word);
    if (act === 'play') play(word);
    if (act === 'edit') openEditor(word);
    if (act === 'reject') setRejected(word, true);
    if (act === 'restore') setRejected(word, false);
    if (act === 'master') setStatus(word, entry.status === 'mastered' ? 'learned' : 'mastered');
    if (act === 'mark') setEntry(word, { status: 'seen', kind: value, resources: [], stats: [], notes: '' });
    if (act === 'resource') {
      setEntry(word, { ...entry, resources: RESOURCES.filter((r) => entry.resources.includes(r) !== (r === value)) });
    }
  });
  $('edit-kind').addEventListener('change', () => syncEditor());
  $('edit-status').addEventListener('change', () => syncEditor());
  // Knowing a word's stats means it is learned. Seen and learned amounts are
  // both unboosted, so the boxes don't need redrawing.
  $('stat-rows').addEventListener('input', (e) => {
    if (!e.target.matches('.stat-value') || !e.target.value.trim()) return;
    if (['unknown', 'seen'].includes($('edit-status').value)) $('edit-status').value = shownStatus = 'learned';
  });
  $('add-stat').addEventListener('click', () => {
    $('stat-rows').append(statRow());
    $('stat-rows').lastChild.firstChild.focus();
  });
  $('cancel').addEventListener('click', () => $('editor').close());
  $('editor').querySelector('form').addEventListener('submit', saveEditor);
}

async function start() {
  setup();
  drawControls();
  try {
    const get = async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(url);
      return response;
    };
    const [words, saved, hidden] = await Promise.all([
      get('/words.txt').then((r) => r.text()),
      get('/api/entries').then((r) => r.json()),
      get('/api/rejected').then((r) => r.json()),
    ]);
    baseWords = words.trim().split(/\s+/);
    entries = new Map(Object.entries(saved));
    rejected = new Set(hidden);
  } catch (err) {
    $('summary').textContent = 'Could not load your words. Restart server.py, then reload this page.';
    return;
  }
  setTray($('tray').value);
}

start();
