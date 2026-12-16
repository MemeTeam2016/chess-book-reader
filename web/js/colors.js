// Colour modes for the book's pages (CSS filters on the rendered pages, so they
// work on scanned books too) and colour themes for the analysis board.
// Each mode's filter is a function of its intensity t (0–1); def = starting intensity.
const f2 = (x) => +x.toFixed(3);
export const PAGE_MODES = [
  { id: 'day', name: 'Day', bg: '#1a1a1d', def: 0, f: () => 'none' },
  { id: 'paper', name: 'Paper', note: 'warm off-white', bg: '#1d1b18', def: 0.5,
    f: (t) => `sepia(${f2(0.45 * t)}) contrast(${f2(1 + 0.08 * t)})` },
  { id: 'sepia', name: 'Sepia', bg: '#1f1a14', def: 0.6,
    f: (t) => `sepia(${f2(t)}) brightness(${f2(1 - 0.1 * t)})` },
  { id: 'sepia-contrast', name: 'Sepia contrast', bg: '#1f1a14', def: 0.6,
    f: (t) => `sepia(${f2(0.5 + 0.5 * t)}) contrast(${f2(1 + 0.7 * t)}) brightness(${f2(1 - 0.1 * t)})` },
  { id: 'high-contrast', name: 'High contrast', note: 'for faded scans', bg: '#1a1a1d', def: 0.5,
    f: (t) => `grayscale(1) contrast(${f2(1 + 1.6 * t)}) brightness(${f2(1 + 0.08 * t)})` },
  { id: 'dim', name: 'Dim', note: 'grey page, black text', bg: '#111113', def: 0.5,
    f: (t) => `grayscale(${f2(0.4 * t)}) brightness(${f2(1 - 0.55 * t)}) contrast(${f2(1 + 0.15 * t)})` },
  { id: 'night', name: 'Night', note: 'light text on dark', bg: '#000', def: 1,
    f: (t) => `invert(${f2(0.78 + 0.22 * t)}) hue-rotate(180deg)` },
  { id: 'night-contrast', name: 'Night contrast', bg: '#000', def: 0.6,
    f: (t) => `invert(1) hue-rotate(180deg) contrast(${f2(1 + 0.8 * t)})` },
  { id: 'twilight', name: 'Twilight', note: 'soft grey on charcoal', bg: '#18181b', def: 0.5,
    f: (t) => `invert(0.86) hue-rotate(180deg) sepia(${f2(0.4 * t)}) contrast(${f2(1 - 0.15 * t)})` },
  { id: 'amber', name: 'Amber night', note: 'no blue light', bg: '#0b0700', def: 0.7,
    f: (t) => `invert(1) grayscale(1) sepia(1) saturate(${f2(1 + 2.5 * t)}) hue-rotate(-8deg) brightness(${f2(1 - 0.25 * t)})` },
  { id: 'console', name: 'Console', note: 'green on black', bg: '#000', def: 0.7,
    f: (t) => `invert(1) grayscale(1) sepia(1) saturate(${f2(1 + 4 * t)}) hue-rotate(68deg) brightness(${f2(1 - 0.2 * t)})` },
  { id: 'midnight', name: 'Midnight', note: 'pale blue on navy', bg: '#070d1a', def: 0.6,
    f: (t) => `invert(0.92) grayscale(1) sepia(1) hue-rotate(180deg) saturate(${f2(0.6 + 2 * t)}) brightness(${f2(1 - 0.25 * t)})` },
];

// light, dark square colours
export const BOARD_THEMES = [
  { id: 'minimal', name: 'Minimal', light: '#eceef1', dark: '#a7b0bd' },
  { id: 'brown', name: 'Brown', light: '#f0d9b5', dark: '#b58863' },
  { id: 'blue', name: 'Blue', light: '#dee3e6', dark: '#8ca2ad' },
  { id: 'green', name: 'Green', light: '#ffffdd', dark: '#86a666' },
  { id: 'gray', name: 'Grey', light: '#e0e0e0', dark: '#9e9e9e' },
  { id: 'purple', name: 'Purple', light: '#e9e3f2', dark: '#9b87b8' },
  { id: 'coral', name: 'Coral', light: '#f5e6d8', dark: '#d38c72' },
  { id: 'book', name: 'Book', note: 'like a printed diagram', light: '#ffffff', dark: '#c8c8c8' },
  { id: 'slate', name: 'Slate', light: '#8a94a3', dark: '#525c6b' },
  { id: 'sand', name: 'Sand', light: '#efe9df', dark: '#c9b99f' },
  { id: 'ink', name: 'Ink', light: '#d9dce1', dark: '#3d4450' },
];

export function setupColors(ui, saveUi) {
  const $ = (id) => document.getElementById(id);
  const menu = $('colorMenu');
  const pageList = $('pageModes');
  const boardList = $('boardThemes');

  const slider = $('strength');
  // keep only known modes/themes and intensities that are numbers in 0–1
  const strengths = {};
  if (ui.strength && typeof ui.strength === 'object')
    for (const [k, v] of Object.entries(ui.strength)) if (Number.isFinite(+v) && v !== null && v !== '') strengths[k] = Math.min(1, Math.max(0, +v));
  ui.strength = strengths;
  if (!PAGE_MODES.some((m) => m.id === ui.pageMode)) ui.pageMode = 'day';
  if (!PAGE_MODES.some((m) => m.id === ui.lastDark && m.id !== 'day')) delete ui.lastDark;
  if (!BOARD_THEMES.some((t) => t.id === ui.boardTheme)) ui.boardTheme = 'minimal';
  const strengthOf = (m) => (ui.strength[m.id] ?? m.def);
  const applyPage = (id) => {
    const m = PAGE_MODES.find((x) => x.id === id) || PAGE_MODES[0];
    const t = strengthOf(m);
    document.documentElement.style.setProperty('--page-filter', m.f(t));
    slider.value = Math.round(t * 100);
    slider.disabled = m.id === 'day';
    $('strengthMode').textContent = m.id === 'day' ? '' : `· ${m.name}`;
    $('strengthVal').textContent = m.id === 'day' ? '' : `${Math.round(t * 100)}%`;
    document.documentElement.style.setProperty('--page-bg', m.bg);
    document.documentElement.dataset.pageMode = m.id;
    for (const b of pageList.children) b.classList.toggle('on', b.dataset.id === m.id);
    $('colorBtn').classList.toggle('on', m.id !== 'day');
  };
  const applyBoard = (id) => {
    const t = BOARD_THEMES.find((x) => x.id === id) || BOARD_THEMES[0];
    const root = document.documentElement.style;
    root.setProperty('--sq-light', t.light);
    root.setProperty('--sq-dark', t.dark);
    document.documentElement.dataset.boardTheme = t.id;
    for (const b of boardList.children) b.classList.toggle('on', b.dataset.id === t.id);
  };

  for (const m of PAGE_MODES) {
    const b = document.createElement('button');
    b.className = 'mode';
    b.dataset.id = m.id;
    const sw = document.createElement('span');
    sw.className = 'mode-swatch';
    sw.style.filter = m.f(m.def);
    sw.textContent = 'Aa';
    const label = document.createElement('span');
    label.className = 'mode-name';
    label.textContent = m.name;
    if (m.note) { const n = document.createElement('small'); n.textContent = m.note; label.append(n); }
    b.append(sw, label);
    b.onclick = () => {
      ui.pageMode = m.id;
      if (m.id !== 'day') ui.lastDark = m.id;
      applyPage(m.id);
      saveUi();
    };
    pageList.append(b);
  }
  for (const t of BOARD_THEMES) {
    const b = document.createElement('button');
    b.className = 'theme';
    b.dataset.id = t.id;
    b.title = t.note ? `${t.name}: ${t.note}` : t.name;
    b.style.setProperty('--l', t.light);
    b.style.setProperty('--d', t.dark);
    const name = document.createElement('span');
    name.textContent = t.name;
    b.append(document.createElement('i'), name);
    b.onclick = () => { ui.boardTheme = t.id; applyBoard(t.id); saveUi(); };
    boardList.append(b);
  }

  slider.addEventListener('input', () => {
    const m = PAGE_MODES.find((x) => x.id === (ui.pageMode || 'day'));
    if (!m || m.id === 'day') return;
    ui.strength[m.id] = slider.value / 100;
    applyPage(m.id);
  });
  slider.addEventListener('change', () => saveUi());

  // Quick switch: flip between Day and the last other mode you used
  const quick = () => {
    const next = (ui.pageMode || 'day') === 'day' ? (ui.lastDark || 'night') : 'day';
    ui.pageMode = next;
    applyPage(next);
    saveUi();
  };
  $('quickSwitch').onclick = () => { quick(); menu.hidden = true; };
  $('colorBtn').onclick = () => { menu.hidden = !menu.hidden; };
  menu.addEventListener('click', (e) => { if (e.target === menu) menu.hidden = true; });
  $('colorDone').onclick = () => { menu.hidden = true; };

  applyPage(ui.pageMode || 'day');
  applyBoard(ui.boardTheme || 'minimal');
  return { quick, close: () => { if (menu.hidden) return false; menu.hidden = true; return true; } };
}
