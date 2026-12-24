let marketplaces = [];
let selectedPluginId = null;
let searchFilter = '';
let scopeFilter = 'installed';
let skillUsage = {};
let pluginUsageData = {};
let heatmapMode = localStorage.getItem('heatmap-mode') === '1';
let heatSkillsOnly = localStorage.getItem('heat-skills-only') === '1';
const expandedNodes = new Set();
let componentCache = {};
// Which Claude config dir this server reads and writes, from GET /api/project.
let claudeConfigDir = '';
// Under the hub every config dir's marketplace is proxied on one public port, so localStorage is
// shared between them. Recents are keyed by config dir to keep each one's project separate.
const projectInfoPromise = fetch('/api/project')
  .then((r) => r.json())
  .then((info) => {
    claudeConfigDir = info.configDir || '';
    migrateLegacyRecents();
    return info;
  });
const detailHistory = [];
let focusedRowId = null;
// What the detail panel held before the current search took it over. `undefined`
// means no search is borrowing the panel; null means nothing was open.
let preSearchSelection;
let searchTimer;
let _focusedRowEl = null;
let treeContainer;

function matchKey(e, ...keys) {
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  return keys.some((k) => e.key === k || e.code === k);
}

const SVG = (d, w = 14) =>
  `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  marketplace: SVG(
    '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  ),
  plugin: SVG(
    '<path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  ),
  skills: SVG('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'),
  commands: SVG('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>'),
  agents: SVG(
    '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>',
  ),
  mcpServers: SVG(
    '<path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  ),
  hooks: SVG('<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 00-4-4H4"/>'),
  lspServers: SVG(
    '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>',
  ),
  monitors: SVG('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>'),
  mods: SVG(
    '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><polyline points="8 10 6 12 8 14"/><polyline points="16 10 18 12 16 14"/><line x1="13" y1="9" x2="11" y2="15"/>',
  ),
  folder: SVG('<path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/>'),
  file: SVG('<path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/>'),
  lock: SVG('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
  gear: SVG(
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/>',
  ),
  kebab:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="12" cy="5" r="2.5"/><circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="19" r="2.5"/></svg>',
};
ICONS.readme = SVG(
  '<path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2z"/><path d="M22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z"/>',
);
ICONS.settings = ICONS.gear;
ICONS.claudeMd = ICONS.readme;
ICONS.agentsMd = ICONS.readme;
ICONS.agentSkills = ICONS.skills;
ICONS.syncedSkills = ICONS.skills;
ICONS.openEditor =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M17.583 2.207a1.1 1.1 0 0 1 1.541.033l2.636 2.636a1.1 1.1 0 0 1 .033 1.541L10.68 17.53a1.1 1.1 0 0 1-.345.247l-4.56 1.903a.55.55 0 0 1-.725-.725l1.903-4.56a1.1 1.1 0 0 1 .247-.345zm.902 1.87-8.794 8.793-.946 2.268 2.268-.946 8.794-8.793z"/></svg>';
ICONS.copyPath =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
ICONS.copySource = SVG(
  '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
);
ICONS.trash = SVG(
  '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
);
const COMP_DIR_MAP = { skills: 'skills', commands: 'commands', agents: 'agents', agentSkills: '~agents' };
const COMP_HAS_DIR = new Set(Object.keys(COMP_DIR_MAP));
const COMP_LABELS = {
  skills: 'Skills',
  commands: 'Commands',
  agents: 'Agents',
  mcpServers: 'MCP Servers',
  hooks: 'Hooks',
  lspServers: 'LSP Servers',
  monitors: 'Monitors',
  mods: 'Mods',
  settings: 'Settings',
  claudeMd: 'CLAUDE.md',
  agentsMd: 'AGENTS.md',
  agentSkills: 'Agent Skills (not-supported)',
  syncedSkills: 'Synced skills (claude.ai)',
  readme: 'README',
};

const VIRTUAL_ROOT_PREFIX = '~root/';
const VIRTUAL_AGENTS_PREFIX = '~agents/';

function encodePathSegments(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

function getContentRelativePath() {
  const el = document.getElementById('contentViewerPath');
  return el.dataset.rawPath || el.textContent || '';
}

function claudeMdLabel(name, count) {
  if (name.startsWith(VIRTUAL_ROOT_PREFIX)) return count > 1 ? 'CLAUDE.md (project root)' : 'CLAUDE.md';
  return count > 1 ? 'CLAUDE.md (.claude/)' : name;
}

function compItemLabel(type, name, count) {
  if (type === 'claudeMd') return claudeMdLabel(name, count);
  if (type === 'agentsMd' && name.startsWith(VIRTUAL_ROOT_PREFIX)) return name.slice(VIRTUAL_ROOT_PREFIX.length);
  return name;
}

function updateArrow(p) {
  if (!p.hasUpdate) return '';
  const title =
    p.version && p.availableVersion
      ? `Update available: v${esc(p.version)} \u2192 v${esc(p.availableVersion)}`
      : 'Update available';
  return `<span class="update-indicator" title="${title}">\u2191</span>`;
}

// --- Init ---
document.addEventListener('DOMContentLoaded', () => {
  treeContainer = document.getElementById('treeContainer');
  document.getElementById('contentOpenEditor').innerHTML = ICONS.openEditor;
  document.getElementById('contentCopyPath').innerHTML = ICONS.copyPath;
  restoreAppState();
  initProjectScope();
  initSidebarResize();
  initDetailHeaderActions();

  const search = document.getElementById('searchInput');
  search.addEventListener('input', (e) => {
    searchFilter = e.target.value.toLowerCase();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      applySearch();
    }, 150);
  });
  // Bound on the input because the global handler returns early on INPUT targets.
  search.addEventListener('keydown', handleSearchNav);

  document.getElementById('scopeFilter').addEventListener('change', (e) => {
    scopeFilter = e.target.value;
    renderTree();
  });

  document.getElementById('refreshBtn').addEventListener('click', refresh);
  document.getElementById('heatmapBtn').addEventListener('click', toggleHeatmap);
  document.body.classList.toggle('heatmap', heatmapMode);
  document.getElementById('heatmapBtn').classList.toggle('heat-active', heatmapMode);
  const skillsOnlyCb = document.getElementById('heatSkillsOnly');
  skillsOnlyCb.checked = heatSkillsOnly;
  skillsOnlyCb.addEventListener('change', () => {
    heatSkillsOnly = skillsOnlyCb.checked;
    localStorage.setItem('heat-skills-only', heatSkillsOnly ? '1' : '0');
    _heatScale = null;
    refreshHeatViews();
  });
  document.getElementById('themeBtn').addEventListener('click', toggleTheme);
  document.getElementById('themePickerBtn').addEventListener('click', toggleThemeMenu);
  buildThemeMenu();

  document.getElementById('projectBtn').addEventListener('click', changeProject);
  document.getElementById('addMarketplaceBtn').addEventListener('click', openAddMarketplace);
  document.getElementById('helpBtn').addEventListener('click', showHelpModal);

  function bindModalKeys(inputId, modalId, onSubmit) {
    document.getElementById(inputId).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onSubmit();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal(modalId);
      }
    });
  }
  bindModalKeys('marketplaceSource', 'addMarketplaceModal', submitAddMarketplace);
  onEscapeBlur(document.getElementById('marketplaceSource'), document.getElementById('addMarketplaceModal'), () =>
    closeModal('addMarketplaceModal'),
  );
  initProjectPicker();

  const savedTheme = localStorage.getItem('theme');
  // No saved choice means follow the OS: the CSS default is dark, so only the OS light preference
  // needs a class here.
  const isLight = savedTheme ? savedTheme === 'light' : window.matchMedia('(prefers-color-scheme: light)').matches;
  document.body.classList.add(isLight ? 'light' : 'dark-forced');
  const savedColorTheme = localStorage.getItem('color-theme');
  if (savedColorTheme) document.body.dataset.colorTheme = savedColorTheme;
  syncColorThemeMenu(savedColorTheme || 'ember');
  syncHljsTheme();
  updateThemeColor(isLight);

  document.addEventListener('keydown', handleKeydown);

  document.getElementById('treeContainer').addEventListener('click', (e) => {
    const row = e.target.closest('.tree-row');
    if (!row?.dataset.rowId) return;
    const rowId = row.dataset.rowId;
    const rows = getVisibleRows();
    const idx = rows.findIndex((r) => r.dataset.rowId === rowId);
    if (idx >= 0) setFocusedRow(idx, rows);
  });
});

function syncHljsTheme() {
  const light = document.body.classList.contains('light');
  const darkSheet = document.getElementById('hljsDark');
  const lightSheet = document.getElementById('hljsLight');
  if (darkSheet) darkSheet.disabled = light;
  if (lightSheet) lightSheet.disabled = !light;
}

function updateThemeColor(isLight) {
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', isLight ? '#e8e6e3' : '#101114');
  });
}

function toggleTheme() {
  const isLight = document.body.classList.contains('light');
  document.body.classList.remove('light', 'dark-forced');
  if (isLight) {
    document.body.classList.add('dark-forced');
    localStorage.setItem('theme', 'dark');
  } else {
    document.body.classList.add('light');
    localStorage.setItem('theme', 'light');
  }
  syncHljsTheme();
  updateThemeColor(!isLight);
}

const COLOR_THEMES = [
  ['ember', 'Ember'],
  ['gruvbox', 'Gruvbox'],
  ['catppuccin', 'Catppuccin'],
  ['tokyo-night', 'Tokyo Night'],
  ['solarized', 'Solarized'],
  ['dracula', 'Dracula'],
  ['nord', 'Nord'],
  ['rose-pine', 'Rosé Pine'],
  ['everforest', 'Everforest'],
  ['kanagawa', 'Kanagawa'],
  ['one-dark', 'One Dark'],
  ['night-owl', 'Night Owl'],
  ['monokai', 'Monokai Pro'],
  ['github', 'GitHub'],
  ['ayu', 'Ayu'],
  ['vitesse', 'Vitesse'],
  ['synthwave', "Synthwave '84"],
];

// 'ember' (the :root default) has no override block — selecting it clears the attribute.
function setColorTheme(id) {
  if (!id || id === 'ember') {
    delete document.body.dataset.colorTheme;
    localStorage.removeItem('color-theme');
  } else {
    document.body.dataset.colorTheme = id;
    localStorage.setItem('color-theme', id);
  }
  syncColorThemeMenu(id);
}

function renderThemeMenu(themes = COLOR_THEMES) {
  document.getElementById('themeMenu').innerHTML = themes
    .map(
      ([id, label]) =>
        `<button type="button" class="theme-menu-item theme-swatch-${id}" data-theme-id="${id}">
         <span class="theme-swatch theme-swatch-${id}"><i class="sw-bg"></i><i class="sw-accent"></i><i class="sw-ink"></i></span>${esc(label)}
       </button>`,
    )
    .join('');
}

function buildThemeMenu() {
  const menu = document.getElementById('themeMenu');
  renderThemeMenu();
  // stopPropagation keeps the click from bubbling to the picker button, which would re-toggle the menu
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.theme-menu-item');
    if (!item) return;
    e.stopPropagation();
    setColorTheme(item.dataset.themeId);
    menu.classList.remove('open');
  });
}

function toggleThemeMenu(e) {
  e?.stopPropagation();
  const menu = document.getElementById('themeMenu');
  const open = menu.classList.toggle('open');
  if (open) {
    document.addEventListener('click', () => menu.classList.remove('open'), { once: true });
  }
}

function syncColorThemeMenu(id) {
  document.querySelectorAll('.theme-menu-item').forEach((el) => {
    el.classList.toggle('on', el.dataset.themeId === (id || 'ember'));
  });
}

// Shared by the project picker and the hub project shim.
async function putProject(dirPath) {
  // Recents can only be written under the right key once the config dir is known.
  await projectInfoPromise.catch(() => {});
  const res = await fetch('/api/project', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: dirPath }),
  });
  const { path, error } = await readJsonOrThrow(res);
  if (!res.ok) throw new Error(error || `${res.status}`);
  // Only a switch feeds the recents list — never the server's reported path, which may be its cwd
  // fallback (the hub's own directory) rather than anything the user picked.
  saveRecentProject(path);
  return path;
}

function renderProjectPath(dirPath) {
  document.getElementById('projectPath').textContent = shortenPath(dirPath);
  document.getElementById('projectBtn').title = dirPath;
}

async function loadData() {
  try {
    componentCache = {};
    const [res, usageRes] = await Promise.all([fetch('/api/marketplaces'), fetch('/api/skill-usage')]);
    marketplaces = await res.json();
    if (res.headers.get('X-Builtins-Pending')) loadPendingBuiltins();
    const usage = await usageRes.json();
    skillUsage = usage.skills || {};
    pluginUsageData = usage.plugins || {};
    _heatScale = null;
    for (const m of marketplaces) {
      m.updateCount = m.plugins.filter((p) => p.hasUpdate).length;
    }

    renderTree();
    if (document.getElementById('addMarketplaceModal').classList.contains('open')) renderMarketplaceList();
    if (selectedPluginId) {
      showDetail(selectedPluginId);
    } else {
      const userCustom = marketplaces.flatMap((m) => m.plugins).find((p) => p.fullId === '_custom/user');
      if (userCustom) showDetail('_custom/user');
    }

    // Seed the cache from the list response, which already carries `components` and
    // `_pluginDir` per plugin — exactly what the endpoint answers for a non-virtual
    // plugin. Only a virtual one needs the request, because the endpoint rescans its
    // directory. A plugin with no dir has no answer at all, so it stays uncached.
    for (const m of marketplaces) {
      for (const p of m.plugins) {
        if (componentCache[p.fullId] || !p._pluginDir) continue;
        if (p.isVirtual) fetchComponents(p.fullId);
        else componentCache[p.fullId] = { ...p.components, _pluginDir: p._pluginDir };
      }
    }
  } catch (err) {
    document.getElementById('treeContainer').innerHTML =
      `<div class="loading" style="color:var(--error)">Failed to load: ${err.message}</div>`;
  }
}

// The server lists the built-ins through the claude CLI after it starts, so the first
// page load can come before the answer.
async function loadPendingBuiltins() {
  try {
    const res = await fetch('/api/builtins');
    if (!res.ok) return;
    const builtins = await res.json();
    marketplaces = [...marketplaces.filter((m) => !m.isBuiltin), ...builtins];
    renderTree();
    if (findPlugin(selectedPluginId)?.isBuiltin) showDetail(selectedPluginId);
  } catch {}
}

async function refresh() {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('loading');
  btn.disabled = true;
  await fetch('/api/refresh', { method: 'POST' });
  await loadData();
  btn.classList.remove('loading');
  btn.disabled = false;
  toast('Data refreshed', 'success');
}

const RECENT_PROJECTS_MAX = 20;
const LEGACY_RECENTS_KEY = 'recentProjects';

function recentsKey() {
  return claudeConfigDir ? `${LEGACY_RECENTS_KEY}::${claudeConfigDir}` : LEGACY_RECENTS_KEY;
}

function migrateLegacyRecents() {
  const legacy = localStorage.getItem(LEGACY_RECENTS_KEY);
  if (!legacy || !claudeConfigDir) return;
  if (!localStorage.getItem(recentsKey())) localStorage.setItem(recentsKey(), legacy);
  localStorage.removeItem(LEGACY_RECENTS_KEY);
}

function getRecentProjects() {
  try {
    return JSON.parse(localStorage.getItem(recentsKey()) || '[]');
  } catch {
    return [];
  }
}

function saveRecentProject(projectPath) {
  const recent = getRecentProjects().filter((p) => p !== projectPath);
  recent.unshift(projectPath);
  localStorage.setItem(recentsKey(), JSON.stringify(recent.slice(0, RECENT_PROJECTS_MAX)));
}

// The recents list is the switcher; typing a path is the secondary act behind "+ Add path".
let pickerRows = [];
let pickerIdx = -1;

function changeProject() {
  document.getElementById('projectPickerInput').value = '';
  renderProjectPicker();
  document.getElementById('projectPickerModal').classList.add('open');
  setPickerMode(false);
}

function setPickerMode(add) {
  document.getElementById('projectPickerFilter').hidden = add;
  document.getElementById('projectPickerAddForm').hidden = !add;
  const input = document.getElementById(add ? 'projectPathInput' : 'projectPickerInput');
  if (add) input.value = document.getElementById('projectBtn').title;
  // The overlay fades in, so a focus() on a field that is still hidden is dropped.
  setTimeout(() => input.focus(), 100);
}

function splitProjectPath(p) {
  const trimmed = p.replace(/[/\\]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return { name: trimmed.slice(cut + 1), parent: trimmed.slice(0, Math.max(cut, 0)) };
}

function renderProjectPicker() {
  const list = document.getElementById('projectPickerList');
  const q = document.getElementById('projectPickerInput').value.trim().toLowerCase();
  const current = document.getElementById('projectBtn').title;
  const recent = getRecentProjects();
  pickerRows = q ? recent.filter((p) => p.toLowerCase().includes(q)) : recent;
  if (!pickerRows.length) {
    pickerIdx = -1;
    const msg = recent.length ? 'No projects match' : 'No recent projects — add one below';
    list.innerHTML = `<div class="picker-empty">${msg}</div>`;
    return;
  }
  list.innerHTML = pickerRows
    .map((p, i) => {
      const { name, parent } = splitProjectPath(p);
      const cur = p === current;
      return `<div class="picker-row${cur ? ' current' : ''}" onclick="pickProject(${i})" title="${esc(p)}">
        <span class="picker-name">${esc(name)}</span>
        <span class="picker-parent">${esc(parent)}</span>
        ${cur ? '<span class="picker-tag">current</span>' : ''}
        <button class="picker-remove" onclick="removeRecentProject(${i}, event)" title="Remove">&#10005;</button>
      </div>`;
    })
    .join('');
  // Opens on the first row that would actually change something.
  setPickerCursor(pickerRows.findIndex((p) => p !== current));
}

function setPickerCursor(idx) {
  const list = document.getElementById('projectPickerList');
  list.children[pickerIdx]?.classList.remove('selected');
  pickerIdx = Math.min(Math.max(idx, 0), pickerRows.length - 1);
  const row = list.children[pickerIdx];
  row?.classList.add('selected');
  row?.scrollIntoView({ block: 'nearest' });
}

function pickProject(idx) {
  const p = pickerRows[idx];
  if (!p) return;
  document.getElementById('projectPathInput').value = p;
  submitProjectPicker();
}

function removeRecentProject(idx, e) {
  e.stopPropagation();
  const target = pickerRows[idx];
  if (!target) return;
  localStorage.setItem(recentsKey(), JSON.stringify(getRecentProjects().filter((p) => p !== target)));
  renderProjectPicker();
}

function initProjectPicker() {
  document.getElementById('projectPickerAdd').addEventListener('click', () => setPickerMode(true));
  document.getElementById('projectPickerBack').addEventListener('click', () => setPickerMode(false));
  const filter = document.getElementById('projectPickerInput');
  filter.addEventListener('input', renderProjectPicker);
  // Bound on the inputs because the global handler returns early on INPUT targets.
  filter.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal('projectPickerModal');
    else if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) setPickerCursor(pickerIdx + 1);
    else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) setPickerCursor(pickerIdx - 1);
    else if (e.key === 'Enter') pickProject(pickerIdx);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.getElementById('projectPathInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitProjectPicker();
    // Escape steps back to the list rather than closing — the list is where you came from.
    else if (e.key === 'Escape') setPickerMode(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const modal = document.getElementById('projectPickerModal');
  onEscapeBlur(filter, modal, () => closeModal('projectPickerModal'));
  onEscapeBlur(document.getElementById('projectPathInput'), modal, () => setPickerMode(false));
}

async function submitProjectPicker() {
  const dirPath = document.getElementById('projectPathInput').value.trim();
  if (!dirPath) return;
  const btn = document.getElementById('projectPickerSubmit');
  btn.disabled = true;
  btn.textContent = 'Switching...';
  try {
    lastAppliedProject = await putProject(dirPath);
    closeModal('projectPickerModal');
    renderProjectPath(lastAppliedProject);
    await loadData();
    toast('Project switched', 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Switch';
  }
}

// --- Render Tree ---

function renderTree() {
  const container = document.getElementById('treeContainer');
  const scopeSel = document.getElementById('scopeFilter');
  scopeSel.disabled = isGlobalSearch();
  scopeSel.title = scopeSel.disabled ? 'Search covers every scope' : '';
  if (!marketplaces.length) {
    container.innerHTML = '<div class="loading">No marketplaces found</div>';
    return;
  }

  const allIds = marketplaces.map((m) => `m_${safeId(m.name)}`);
  const allExpanded = allIds.length > 0 && allIds.every((id) => expandedNodes.has(id));
  let html = `<div class="tree-expand-toggle" id="toggleExpandBtn" onclick="toggleExpandAll()">${allExpanded ? 'Collapse All' : 'Expand All'}</div>`;

  let mktTotals = null;
  let mktLogMax = 1;
  if (heatmapMode) {
    if (!_heatScale) computeHeatScale();
    updateHeatLegend();
    mktTotals = new Map();
    for (const m of marketplaces) {
      mktTotals.set(
        m.name,
        filterPlugins(m.plugins).reduce((sum, p) => sum + pluginUsage(p).total, 0),
      );
    }
    mktLogMax = Math.log(Math.max(1, ...mktTotals.values()) + 1) || 1;
  }

  for (const m of marketplaces) {
    const mid = safeId(m.name);
    const plugins = filterPlugins(m.plugins);
    if (plugins.length === 0 && (searchFilter || scopeFilter !== 'all')) continue;

    const srcBadge = m.isVirtual ? '' : sourceBadge(m.source.type);
    const updateBadge =
      m.updateCount > 0
        ? `<span class="update-badge">${m.updateCount} update${m.updateCount !== 1 ? 's' : ''}</span>`
        : '';
    const pluginCount = m.isVirtual
      ? ''
      : `<span class="badge-count">${plugins.length} plugin${plugins.length !== 1 ? 's' : ''}</span>`;

    const mExpanded = expandedNodes.has(`m_${mid}`) || !!searchFilter;
    const mIcon = m.isVirtual ? ICONS.gear : ICONS.marketplace;
    const kebabBtn =
      m.isVirtual || m.isManaged
        ? ''
        : `<button class="mkt-info-btn" onclick="event.stopPropagation(); showMarketplaceDetail('${escAttrJs(m.name)}')" title="Marketplace info">${ICONS.kebab}</button>`;

    let mktHeat = '';
    if (heatmapMode) {
      const total = mktTotals.get(m.name) || 0;
      const t = Math.log(total + 1) / mktLogMax;
      const pill = total ? heatPill('mkt', t, fmtCount(total)) : '<span class="heat-pill mkt dim">0</span>';
      mktHeat = heatUnderlay(t) + pill;
    }

    html += `<div class="tree-row marketplace-row${m.isVirtual ? ' virtual' : ''}" data-row-type="marketplace" data-row-id="m_${mid}" onclick="toggleChildren('m_${mid}')">
      ${mktHeat}
      <span class="tree-chevron${mExpanded ? ' expanded' : ''}" id="chev_m_${mid}">\u25B6</span>
      <span class="tree-icon">${mIcon}</span>
      <span class="tree-label"><span class="mkt-name">${esc(m.name)}</span> ${m.version ? `<span class="version">v${esc(m.version)}</span>` : ''}</span>
      ${srcBadge}
      ${pluginCount}
      ${updateBadge}
      ${kebabBtn}
    </div>`;

    html += `<div class="tree-children${mExpanded ? ' open' : ''}" id="children_m_${mid}">`;
    let category = null;
    for (const p of plugins) {
      const own = p.metadata?.category || 'Other';
      if (m.isBuiltin && own !== category) {
        category = own;
        html += `<div class="tree-category">${esc(category)}</div>`;
      }
      html += renderPluginRow(p);
    }
    if (m.isBuiltin && !searchFilter) {
      html += '<div class="tree-note">Some built-ins show only in /plugin, in a Claude Code session</div>';
    }
    html += `</div>`;
  }

  const scrollTop = container.scrollTop;
  container.innerHTML = html;
  container.scrollTop = scrollTop;
  updateUrl();
  if (focusedRowId) {
    const row = container.querySelector(`.tree-row[data-row-id="${CSS.escape(focusedRowId)}"]`);
    if (row && row.offsetParent !== null) {
      _focusedRowEl = row;
      row.classList.add('focused');
    } else {
      focusedRowId = null;
      _focusedRowEl = null;
    }
  }
}

function renderPluginRow(p) {
  const selected = selectedPluginId === p.fullId ? ' selected' : '';
  const scopes = p.isVirtual ? '' : renderScopeToggles(p);
  const summary = renderCompSummary(p);
  const ver = p.version ? `<span class="version">v${esc(p.version)}</span>` : '';
  const updateIndicator = updateArrow(p);
  const virtualCls = p.isVirtual ? ' virtual' : '';
  const icon = p.isVirtual ? ICONS.gear : ICONS.plugin;

  const desc = `<span class="tree-desc-inline">${hl(p.description)}</span>`;
  const heat = heatmapMode ? renderHeatBits(p) : { underlay: '', pill: '', title: '' };

  const html = `<div class="tree-row${selected}${virtualCls}" data-row-type="plugin" data-row-id="${esc(p.fullId)}"${heat.title} onclick="showDetail('${escAttrJs(p.fullId)}')">
    ${heat.underlay}
    ${heat.pill}
    <span class="tree-indent" style="width:40px"></span>
    <span class="tree-icon">${icon}</span>
    <span class="tree-label">${hl(p.displayName || p.name)} ${ver} ${updateIndicator}</span>
    ${desc}
    ${summary}
    ${scopes}
  </div>`;

  return html;
}

// --- Usage Heatmap ---

let _heatScale = null;

function computeHeatScale() {
  let maxSkill = 0;
  const totals = {};
  for (const [key, u] of Object.entries(skillUsage)) {
    if (u.usageCount > maxSkill) maxSkill = u.usageCount;
    const group = key.includes(':') ? key.slice(0, key.indexOf(':')) : key;
    totals[group] = (totals[group] || 0) + u.usageCount;
  }
  const maxTotal = Math.max(
    1,
    ...Object.values(totals),
    ...(heatSkillsOnly ? [] : Object.values(pluginUsageData).map((u) => u.usageCount)),
  );
  _heatScale = { logSkill: Math.log(maxSkill + 1) || 1, logTotal: Math.log(maxTotal + 1) || 1, maxSkill, maxTotal };
}

function pluginUsage(p) {
  const prefix = `${p.name}:`;
  const bareNames = p.isVirtual
    ? new Set(
        ['skills', 'commands'].flatMap((k) =>
          (Array.isArray(p.components?.[k]) ? p.components[k] : []).map((n) => n.replace(/\.md$/, '')),
        ),
      )
    : null;
  const skills = [];
  let total = 0;
  for (const [key, u] of Object.entries(skillUsage)) {
    let skillName = null;
    if (key.startsWith(prefix)) skillName = key.slice(prefix.length);
    else if (bareNames && !key.includes(':') && bareNames.has(key)) skillName = key;
    if (skillName) {
      skills.push({ name: skillName, count: u.usageCount, lastUsedAt: u.lastUsedAt });
      total += u.usageCount;
    }
  }
  skills.sort((a, b) => b.count - a.count);
  // pluginUsage tracks activations directly (keyed `name@marketplace` = fullId), covering plugins with no skills (MCP/LSP/hooks)
  const direct = p.isVirtual || heatSkillsOnly ? null : pluginUsageData[p.fullId];
  return { total: Math.max(total, direct?.usageCount || 0), skills, direct };
}

// hybrid ramp: lower half tints the accent into the surface (theme-coherent, subtle),
// upper half shifts the hue past the accent toward crimson so hot steps stay discernible
function heatColor(t) {
  return t < 0.5
    ? `color-mix(in oklch, var(--accent) ${Math.round(15 + t * 2 * 85)}%, var(--bg-elevated))`
    : `color-mix(in oklch, #b3123c ${Math.round((t - 0.5) * 2 * 85)}%, var(--accent))`;
}

function skillHeatT(count) {
  if (!_heatScale) computeHeatScale();
  return Math.log(count + 1) / _heatScale.logSkill;
}

function relUsedDate(ts) {
  const days = Math.max(0, (Date.now() - ts) / 86400000);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 30) return `${Math.round(days)}d ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}

function fmtCount(n) {
  if (n < 1000) return `${n}`;
  if (n < 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${Math.round(n / 1000)}k`;
}

function heatInk(t) {
  return t > 0.45 ? '#fff' : 'var(--text-primary)';
}

function heatPill(cls, t, text) {
  return `<span class="heat-pill ${esc(cls)}" style="background:${heatColor(t)};color:${heatInk(t)}">${text}</span>`;
}

function heatUnderlay(t) {
  return `<span class="heat-underlay" style="width:calc(${Math.max(3, Math.round(t * 100))}% - 24px);background:${heatColor(t)};opacity:.75"></span>`;
}

function updateHeatLegend() {
  if (!_heatScale) computeHeatScale();
  const ramp = [0, 0.25, 0.5, 0.75, 1].map((t) => `<i style="background:${heatColor(t)}"></i>`).join('');
  document.getElementById('heatLegend').innerHTML =
    `usage heat <span class="ramp">${ramp}</span> plugins up to ${fmtCount(_heatScale.maxTotal)} · skills up to ${fmtCount(_heatScale.maxSkill)} (log scale)`;
}

// all heat elements are absolutely positioned overlays so toggling the mode never shifts the layout
function renderHeatBits(p) {
  if (!_heatScale) computeHeatScale();
  const { total, skills, direct } = pluginUsage(p);
  if (!total) return { underlay: '', pill: '<span class="heat-pill row dim">0</span>', title: '' };
  const t = Math.log(total + 1) / _heatScale.logTotal;
  const pill = heatPill('row', t, fmtCount(total));
  const top = skills
    .slice(0, 5)
    .map((s) => `${s.name}: ${s.count}`)
    .join(', ');
  const parts = [];
  if (skills.length) {
    parts.push(`${skills.length} skill${skills.length === 1 ? '' : 's'} used${top ? ` — ${top}` : ''}`);
  }
  if (direct) parts.push(`activated ${direct.usageCount}×, last used ${relUsedDate(direct.lastUsedAt)}`);
  const title = ` title="${esc(`${total} uses · ${parts.join(' · ')}`)}"`;
  return { underlay: heatUnderlay(t), pill, title };
}

function heatBadgeFor(pluginId, type, name) {
  if (!heatmapMode || (type !== 'skills' && type !== 'commands')) return '';
  const plugin = findPlugin(pluginId);
  if (!plugin) return '';
  const key = type === 'commands' ? name.replace(/\.md$/, '') : name;
  const u = plugin.isVirtual ? skillUsage[key] : skillUsage[`${plugin.name}:${key}`];
  if (!u) return '';
  return heatPill('detail', skillHeatT(u.usageCount), `${u.usageCount} · ${relUsedDate(u.lastUsedAt)}`);
}

function refreshHeatViews() {
  renderTree();
  if (selectedPluginId) showDetail(selectedPluginId);
}

function toggleHeatmap() {
  heatmapMode = !heatmapMode;
  localStorage.setItem('heatmap-mode', heatmapMode ? '1' : '0');
  document.body.classList.toggle('heatmap', heatmapMode);
  document.getElementById('heatmapBtn').classList.toggle('heat-active', heatmapMode);
  refreshHeatViews();
}

function lockText(plugin) {
  return plugin.isEnabled ? 'Required by your organization' : 'Turned off by your organization';
}

function renderScopeToggles(plugin) {
  if (plugin.isLocked) {
    return `<div class="scope-toggles"><div class="scope-toggle locked" title="${esc(lockText(plugin))}">${ICONS.lock}</div></div>`;
  }
  const scopes = Object.keys(plugin.scopeDetails);
  const toggles = scopes
    .map((s) => {
      const detail = plugin.scopeDetails[s];
      let cls = `scope-toggle ${s}`;
      let title;
      if (detail.installed && detail.enabled) {
        cls += ' active';
        title = `${s}: enabled (v${detail.version || '?'})`;
      } else if (detail.installed && !detail.enabled) {
        cls += ' disabled';
        title = `${s}: disabled (v${detail.version || '?'})`;
      } else {
        title = `${s}: not installed`;
      }
      return `<div class="${cls}" title="${title}" onclick="event.stopPropagation(); scopeAction('${escAttrJs(plugin.fullId)}', '${s}')">${s[0].toUpperCase()}</div>`;
    })
    .join('');
  return `<div class="scope-toggles">${toggles}</div>`;
}

function renderCompSummary(plugin) {
  if (!plugin.components) return '';
  const parts = [];
  for (const [k, v] of Object.entries(plugin.components)) {
    if (k === 'settings' || k.startsWith('_')) continue;
    const count = Array.isArray(v) ? v.length : v;
    if (count > 0) parts.push(`${count} ${COMP_LABELS[k]?.toLowerCase() || k}`);
  }
  return parts.length ? `<span class="tree-meta">${parts.join(' \u00B7 ')}</span>` : '';
}

// Takes the label the panel renders, not the raw name: compItemLabel rewrites
// claudeMd/agentsMd names, so matching the name would flag rows whose visible
// text has no match in it. Callers gate on isGlobalSearch.
function compMatchesSearch(label) {
  return String(label).replace(/\.md$/, '').toLowerCase().includes(searchFilter);
}

// --- Detail Panel ---

async function showDetail(pluginId) {
  selectedPluginId = pluginId;
  updateUrl();
  const plugin = findPlugin(pluginId);
  if (!plugin) return;

  // Highlight in tree
  document.querySelectorAll('.tree-row.selected').forEach((r) => r.classList.remove('selected'));
  const row = document.querySelector(`.tree-row[data-row-id="${CSS.escape(pluginId)}"]`);
  if (row) row.classList.add('selected');

  const panel = document.getElementById('detailPanel');
  const marketplace = findMarketplaceOf(pluginId);
  const mName = marketplace?.name || '?';
  const isVirtual = plugin.isVirtual;

  const componentsHtml = '<div style="color:var(--text-dim);font-size:12px">Loading components...</div>';
  const headerIcon = isVirtual ? ICONS.gear : ICONS.plugin;

  const updateBanner = plugin.hasUpdate
    ? `<div class="update-banner">
        <span>Update available: <strong>v${esc(plugin.version)}</strong> \u2192 <strong>v${esc(plugin.availableVersion)}</strong></span>
        ${updateButtons(plugin)}
      </div>`
    : '';

  const scopeSection = isVirtual
    ? `<div class="detail-section">
        <span class="badge badge-virtual">Custom</span>
        <span class="detail-meta-item" style="margin-left:8px">${esc(plugin.installedScopes?.[0] || '')} scope</span>
      </div>`
    : `<div class="detail-section">
        <h4>Scope Installation</h4>
        ${renderScopeMatrix(plugin)}
      </div>`;

  const metaRow = isVirtual
    ? `<div class="detail-meta-row">
        <span class="detail-meta-item">${esc(shortenPath(plugin._pluginDir || ''))}</span>
      </div>`
    : `<div class="detail-meta-row">
        <span class="detail-meta-item">from ${esc(mName)}</span>
        ${sourceBadge(marketplace?.source?.type)}
        ${plugin.isBuiltin ? `<span class="detail-meta-item">Ships with Claude Code</span><span class="detail-meta-item">${hl(plugin.name)}</span>` : plugin.isManaged ? '<span class="detail-meta-item">Managed by your organization</span>' : ''}
      </div>
      ${plugin.shadowedBy ? `<div class="detail-meta-row"><span class="detail-meta-item">Not loaded: ${esc(plugin.shadowedBy)} has the same name and takes precedence</span></div>` : ''}`;

  panel.innerHTML = `
    <div class="detail-header">
      <h3>${headerIcon} <span class="hl-fit">${hl(plugin.displayName || plugin.name)}</span> ${plugin.version ? `<span class="version">v${esc(plugin.version)}</span>` : ''}</h3>
      <div class="detail-header-actions">
        ${detailHeaderBtns(plugin._pluginDir, plugin._originDir, { pluginId: plugin.fullId })}
        <button class="detail-close" onclick="closeDetail()">\u2715</button>
      </div>
    </div>
    <div class="detail-body">
      ${updateBanner}
      <div class="detail-section">
        <p class="detail-desc" id="detailDesc">${plugin.description ? hl(plugin.description) : 'No description'}</p>
        ${metaRow}
        ${renderPluginMetadata(plugin)}
      </div>
      ${scopeSection}
      <div class="detail-section">
        <h4>Components</h4>
        <div id="detailComponents">${componentsHtml}</div>
      </div>
    </div>
  `;

  const comps = (await fetchComponents(pluginId)) || plugin.components || {};
  if (selectedPluginId !== pluginId) return;
  const desc = document.getElementById('detailDesc');
  if (desc && comps._description) desc.innerHTML = hl(comps._description);
  const hasDirAccess = !!comps._pluginDir;
  const el = document.getElementById('detailComponents');
  if (el) {
    el.innerHTML = renderDetailComponents(pluginId, comps, hasDirAccess);
    el.querySelector('.detail-comp-item.search-hit')?.scrollIntoView({ block: 'center' });
  }
}

// `claude plugin update` updates one install record and defaults to --scope
// user, so a plugin installed only at project/local scope fails without an
// explicit scope. One button per stale scope, since scopes can hold different
// versions.
function updateButtons(plugin) {
  const stale = (plugin.installedScopes || []).filter(
    (s) => plugin.scopeDetails?.[s]?.version !== plugin.availableVersion,
  );
  if (!stale.length) return '';
  const label = stale.length === 1 ? 'Update Plugin' : null;
  return stale
    .map(
      (s) =>
        `<button class="action-btn primary" onclick="runAction('update', '${escAttrJs(plugin.fullId)}', '${escAttrJs(s)}')">${label || `Update (${esc(s)})`}</button>`,
    )
    .join(' ');
}

function renderScopeMatrix(plugin) {
  const scopes = Object.keys(plugin.scopeDetails);
  return `<div class="scope-matrix">${scopes
    .map((s) => {
      const d = plugin.scopeDetails[s];
      let status, actions;
      // The CLI can only enable or disable an org plugin.
      const remove = plugin.isManaged
        ? ''
        : `<button class="action-btn danger" onclick="runAction('uninstall', '${escAttrJs(plugin.fullId)}', '${s}')">Remove</button>`;

      if (plugin.isLocked) {
        status = `${d.enabled ? 'Enabled' : 'Disabled'} \u00B7 ${lockText(plugin)}`;
        actions = '';
      } else if (d.installed && d.enabled) {
        status = `Enabled${d.version ? ` \u00B7 v${esc(d.version)}` : ''}`;
        actions = `
        <button class="action-btn" onclick="runAction('disable', '${escAttrJs(plugin.fullId)}', '${s}')">Disable</button>
        ${remove}
      `;
      } else if (d.installed && !d.enabled) {
        status = `Disabled${d.version ? ` \u00B7 v${esc(d.version)}` : ''}`;
        actions = `
        <button class="action-btn primary" onclick="runAction('enable', '${escAttrJs(plugin.fullId)}', '${s}')">Enable</button>
        ${remove}
      `;
      } else {
        status = 'Not installed';
        actions = `<button class="action-btn primary" onclick="runAction('install', '${escAttrJs(plugin.fullId)}', '${s}')">Install</button>`;
      }

      return `<div class="scope-matrix-row">
      <span class="scope-matrix-label ${s}">${s}</span>
      <span class="scope-matrix-status">${status}</span>
      <div class="scope-matrix-actions">${actions}</div>
    </div>`;
    })
    .join('')}</div>`;
}

function shortUrl(url) {
  return url
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/\.git$/, '')
    .replace(/\/$/, '');
}

function renderPluginMetadata(plugin) {
  const meta = plugin.metadata || {};
  const chips = [];
  if (meta.category) chips.push(`<span class="meta-tag">${hl(meta.category)}</span>`);
  if (meta.author) {
    const name = typeof meta.author === 'object' ? meta.author.name : meta.author;
    if (name) chips.push(`<span class="meta-chip">${esc(name)}</span>`);
  }
  if (meta.tags?.length) {
    for (const t of meta.tags) chips.push(`<span class="meta-tag">${hl(t)}</span>`);
  }
  const links = [];
  if (meta.homepage) {
    links.push(
      `<a class="meta-link" href="${esc(meta.homepage)}" target="_blank" rel="noopener">${esc(shortUrl(meta.homepage))}</a>`,
    );
  }
  if (plugin.source && typeof plugin.source === 'string' && plugin.source.startsWith('http')) {
    const href = plugin.source.replace(/\.git$/, '');
    if (!meta.homepage || !plugin.source.includes(meta.homepage)) {
      links.push(
        `<a class="meta-link" href="${esc(href)}" target="_blank" rel="noopener">${esc(shortUrl(plugin.source))}</a>`,
      );
    }
  }
  if (!chips.length && !links.length) return '';
  return `<div class="plugin-meta-bar">${chips.join('')}${links.join('')}</div>`;
}

function modEventTags(mod) {
  if (!mod?.events?.length) return '';
  return `<span class="mod-events">${mod.events.map((e) => `<span class="meta-tag">${esc(e)}</span>`).join('')}</span>`;
}

function renderDetailComponents(pluginId, comps, hasDirAccess) {
  const configFiles = comps._configFiles || {};
  const compHits = isGlobalSearch();
  const entries = Object.entries(comps).filter(
    ([k, v]) => !k.startsWith('_') && (Array.isArray(v) ? v.length > 0 : v > 0),
  );
  if (!entries.length && !comps._readmePath)
    return '<div style="color:var(--text-dim);font-size:12px">No components found</div>';

  let readmeHtml = '';
  if (comps._readmePath && hasDirAccess) {
    readmeHtml = `<div class="readme-comp-item" onclick="openContentModal('${escAttrJs(pluginId)}', '${escAttrJs(comps._readmePath)}', 'readme')">
      <span class="icon">${ICONS.readme}</span> ${esc(comps._readmePath)}
    </div>`;
  }

  return (
    readmeHtml +
    entries
      .map(([type, items]) => {
        const names = Array.isArray(items) ? items : [];
        const count = names.length || items;
        const groupCls = type === 'agentSkills' || type === 'agentsMd' ? ' view-only' : '';
        let html = `<div class="detail-comp-group${groupCls}">
      <div class="detail-comp-header">
        <span class="comp-icon">${ICONS[type] || ''}</span>
        ${COMP_LABELS[type] || type}
        <span class="count">${count}</span>
      </div>`;

        if (names.length) {
          const configFile = configFiles[type];
          const dir = COMP_DIR_MAP[type] || null;
          html += '<div class="detail-comp-items">';
          for (const name of names) {
            const mod = type === 'mods' ? comps._mods?.[name] : null;
            const synced = type === 'syncedSkills' ? comps._syncedSkills?.[name] : null;
            const clickPath = mod?.path || synced || configFile || (dir ? `${dir}/${name}` : name);
            const cls = hasDirAccess ? '' : ' disabled';
            const click = hasDirAccess
              ? ` onclick="openContentModal('${escAttrJs(pluginId)}', '${escAttrJs(clickPath)}', '${escAttrJs(type)}')"`
              : '';
            const isFolder = type === 'skills' || type === 'agentSkills' || type === 'syncedSkills';
            const label = compItemLabel(type, name, names.length);
            const hit = compHits && compMatchesSearch(label) ? ' search-hit' : '';
            html += `<div class="detail-comp-item${cls}${hit}"${click}>
            <span class="icon">${isFolder ? ICONS.folder : ICONS.file}</span>
            <span class="hl-fit">${hl(label)}</span>
            ${modEventTags(mod)}
            ${heatBadgeFor(pluginId, type, name)}
          </div>`;
          }
          html += '</div>';
        }

        html += '</div>';
        return html;
      })
      .join('')
  );
}

const EXT_TO_LANG = {
  md: 'markdown',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  sh: 'bash',
  bash: 'bash',
  css: 'css',
  html: 'xml',
  xml: 'xml',
  toml: 'ini',
};

const PREFERRED_FILE = 'SKILL.MD';
let _contentCodeEl = null;
let _contentPluginId = null;
let _contentPluginDir = null;

function highlightSource(text, fileName) {
  const ext = (fileName || '').split('.').pop().toLowerCase();
  const lang = EXT_TO_LANG[ext];
  if (typeof hljs === 'undefined' || !lang) return esc(text);
  try {
    if (lang === 'markdown') {
      const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
      if (fm) {
        const fmHtml = hljs.highlight(fm[1], { language: 'yaml' }).value;
        const bodyHtml = hljs.highlight(fm[2], { language: 'markdown' }).value;
        return `<span class="hl-frontmatter">---</span>\n${fmHtml}\n<span class="hl-frontmatter">---</span>\n${bodyHtml}`;
      }
    }
    return hljs.highlight(text, { language: lang }).value;
  } catch {}
  return esc(text);
}

function getContentCodeEl() {
  if (!_contentCodeEl) {
    const pre = document.getElementById('contentViewerCode');
    _contentCodeEl = pre.querySelector('code') || pre;
  }
  return _contentCodeEl;
}

async function postAndFlash(endpoint, data, btn) {
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (btn) flashButton(btn);
  } catch {}
}

async function openInEditor(event) {
  if (!_contentPluginId) return;
  const relativePath = getContentRelativePath();
  await postAndFlash('/api/open-in-editor', { pluginId: _contentPluginId, relativePath }, event?.currentTarget);
}

const CHECKMARK_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';

function flashButton(btn) {
  if (btn._flashTimeout) clearTimeout(btn._flashTimeout);
  if (!btn._flashOrig) btn._flashOrig = btn.innerHTML;
  btn.innerHTML = CHECKMARK_SVG;
  btn.classList.add('copy-success');
  btn._flashTimeout = setTimeout(() => {
    btn.innerHTML = btn._flashOrig;
    btn.classList.remove('copy-success');
    btn._flashOrig = null;
    btn._flashTimeout = null;
  }, 1000);
}

async function copyToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
  if (btn) flashButton(btn);
}

async function copyContentPath(event) {
  if (!_contentPluginDir) return;
  const relativePath = getContentRelativePath();
  const parentDir = _contentPluginDir.replace(/\/[^/]+\/?$/, '');
  let full;
  if (relativePath.startsWith(VIRTUAL_ROOT_PREFIX)) {
    full = `${parentDir}/${relativePath.slice(VIRTUAL_ROOT_PREFIX.length)}`;
  } else if (relativePath.startsWith(VIRTUAL_AGENTS_PREFIX)) {
    full = `${parentDir}/.agents/skills/${relativePath.slice(VIRTUAL_AGENTS_PREFIX.length)}`;
  } else {
    full = relativePath ? `${_contentPluginDir}/${relativePath}` : _contentPluginDir;
  }
  await copyToClipboard(full, event?.currentTarget);
}

function samePath(a, b) {
  return !!a && !!b && a.split('\\').join('/') === b.split('\\').join('/');
}

function copyBtn(text, title, icon) {
  if (!text) return '';
  return `<button class="modal-action-btn" title="${esc(title)}" data-copy="${esc(text)}">${icon}</button>`;
}

function detailHeaderBtns(dir, source, openTarget) {
  const [openKey, openVal] = Object.entries(openTarget)[0];
  const editBtn = dir
    ? `<button class="modal-action-btn" title="Open in VS Code" data-open-key="${esc(openKey)}" data-open-val="${esc(openVal)}">${ICONS.openEditor}</button>`
    : '';
  return (
    copyBtn(dir, dir, ICONS.copyPath) +
    copyBtn(samePath(source, dir) ? '' : source, `Copy source: ${source}`, ICONS.copySource) +
    editBtn
  );
}

// Delegated so the header buttons carry data, not inline onclick source strings.
function initDetailHeaderActions() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.detail-header-actions .modal-action-btn');
    if (!btn) return;
    if (btn.dataset.copy) copyToClipboard(btn.dataset.copy, btn);
    else if (btn.dataset.openKey) {
      postAndFlash('/api/open-folder-in-editor', { [btn.dataset.openKey]: btn.dataset.openVal }, btn);
    }
  });
}

async function openFolderInEditor({ pluginId, marketplaceName, event } = {}) {
  if (!pluginId && !marketplaceName) return;
  await postAndFlash('/api/open-folder-in-editor', { pluginId, marketplaceName }, event?.currentTarget);
}

async function openReadmeModal(title, fetchUrl) {
  _contentPluginId = null;
  _contentPluginDir = null;
  document.getElementById('contentModalTitle').textContent = `${title} \u2014 README`;
  const tree = document.getElementById('contentTree');
  const codeEl = getContentCodeEl();
  const pathEl = document.getElementById('contentViewerPath');
  tree.innerHTML = '';
  pathEl.textContent = 'README.md';
  codeEl.innerHTML = '<span style="color:var(--text-dim)">Loading...</span>';
  document.getElementById('contentModal').classList.add('open');
  try {
    const res = await fetch(fetchUrl);
    if (!res.ok) throw new Error('Not found');
    const data = await res.json();
    codeEl.innerHTML = highlightSource(data.content || '', data.name || 'README.md');
  } catch {
    codeEl.innerHTML = '<span style="color:var(--error)">Failed to load README</span>';
  }
}

async function openContentModal(pluginId, initialPath, componentType) {
  _contentPluginId = pluginId;
  const comps = await fetchComponents(pluginId);
  _contentPluginDir = comps?._pluginDir || null;
  const plugin = findPlugin(pluginId);
  const label = COMP_LABELS[componentType] || componentType;
  document.getElementById('contentModalTitle').textContent = `${plugin?.name || pluginId} \u2014 ${label}`;

  const tree = document.getElementById('contentTree');
  const codeEl = getContentCodeEl();
  const pathEl = document.getElementById('contentViewerPath');
  tree.innerHTML = '';
  codeEl.innerHTML = '';
  pathEl.textContent = '';

  document.getElementById('contentModal').classList.add('open');
  await loadContentTree(pluginId, initialPath, tree, 0, true);
}

async function loadContentTree(pluginId, treePath, container, depth, autoSelect) {
  try {
    const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/preview/${encodePathSegments(treePath)}`);
    if (!res.ok) throw new Error('Not found');
    const data = await res.json();

    if (data.type === 'directory') {
      if (!data.entries.length) {
        container.innerHTML =
          '<div style="color:var(--text-dim);font-size:11px;padding:8px 12px">(empty directory)</div>';
        if (autoSelect) {
          const codeEl = getContentCodeEl();
          codeEl.innerHTML = '<span style="color:var(--text-dim)">No files in this directory</span>';
        }
        return;
      }
      let firstFile = null;
      let preferredFile = null;
      for (const entry of data.entries) {
        const subPath = `${treePath}/${entry.name}`;
        const item = document.createElement('div');
        item.className = 'content-tree-item';
        item.style.paddingLeft = `${12 + depth * 14}px`;
        item.dataset.path = subPath;
        item.innerHTML = `<span class="icon">${entry.isDirectory ? ICONS.folder : ICONS.file}</span>${esc(entry.name)}`;

        if (entry.isDirectory) {
          let expanded = false;
          const childContainer = document.createElement('div');
          childContainer.className = 'content-tree-children';
          childContainer.style.display = 'none';
          item.addEventListener('click', async () => {
            expanded = !expanded;
            if (expanded && !childContainer.children.length) {
              await loadContentTree(pluginId, subPath, childContainer, depth + 1, false);
            }
            childContainer.style.display = expanded ? 'block' : 'none';
          });
          container.appendChild(item);
          container.appendChild(childContainer);
        } else {
          if (!firstFile) firstFile = subPath;
          if (entry.name.toUpperCase() === PREFERRED_FILE) preferredFile = subPath;
          item.addEventListener('click', () => loadContentFile(pluginId, subPath));
          container.appendChild(item);
        }
      }
      if (autoSelect && (preferredFile || firstFile)) {
        await loadContentFile(pluginId, preferredFile || firstFile);
      }
    } else {
      await loadContentFile(pluginId, treePath);
    }
  } catch {
    container.innerHTML = '<div style="color:var(--error);font-size:11px;padding:8px 12px">Failed to load</div>';
  }
}

async function loadContentFile(pluginId, filePath) {
  const codeEl = getContentCodeEl();
  const pathEl = document.getElementById('contentViewerPath');
  pathEl.textContent = filePath.startsWith(VIRTUAL_ROOT_PREFIX)
    ? filePath.slice(VIRTUAL_ROOT_PREFIX.length)
    : filePath.startsWith(VIRTUAL_AGENTS_PREFIX)
      ? `.agents/skills/${filePath.slice(VIRTUAL_AGENTS_PREFIX.length)}`
      : filePath;
  pathEl.dataset.rawPath = filePath;
  codeEl.innerHTML = '<span style="color:var(--text-dim)">Loading...</span>';

  document.querySelectorAll('#contentTree .content-tree-item.active').forEach((el) => el.classList.remove('active'));
  const activeItem = document.querySelector(`#contentTree .content-tree-item[data-path="${CSS.escape(filePath)}"]`);
  if (activeItem) activeItem.classList.add('active');

  try {
    const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/preview/${encodePathSegments(filePath)}`);
    if (!res.ok) throw new Error('Not found');
    const data = await res.json();

    if (data.type === 'directory') {
      codeEl.innerHTML = `<span style="color:var(--text-dim)">(directory with ${data.entries.length} entries)</span>`;
      return;
    }

    if (!data.content) {
      codeEl.innerHTML = '<span style="color:var(--text-dim)">(empty file)</span>';
      return;
    }

    if (data.content.length > 100000) {
      codeEl.innerHTML = `${highlightSource(data.content.slice(0, 100000), data.name)}\n\n--- truncated (100KB limit) ---`;
      return;
    }

    codeEl.innerHTML = highlightSource(data.content, data.name);
  } catch {
    codeEl.innerHTML = '<span style="color:var(--error)">Failed to load file</span>';
  }
}

function showMarketplaceDetail(name) {
  selectedPluginId = null;
  updateUrl();
  document.querySelectorAll('.tree-row.selected').forEach((r) => r.classList.remove('selected'));

  const m = marketplaces.find((m) => m.name === name);
  if (!m) return;

  const panel = document.getElementById('detailPanel');
  const installed = m.plugins.filter((p) => p.isInstalled).length;
  const total = m.plugins.length;
  const srcType = m.source.type || 'unknown';
  const srcDetail = sourceDetail(m);
  const updated = m.lastUpdated ? timeAgo(new Date(m.lastUpdated)) : 'unknown';

  panel.innerHTML = `
    <div class="detail-header">
      <h3>${ICONS.marketplace} ${esc(m.name)} ${m.version ? `<span class="version">v${esc(m.version)}</span>` : ''}</h3>
      <div class="detail-header-actions">
        ${detailHeaderBtns(m.installLocation, srcDetail, { marketplaceName: m.name })}
        <button class="detail-close" onclick="closeDetail()">\u2715</button>
      </div>
    </div>
    <div class="detail-body">
      <div class="detail-section">
        <div class="detail-meta-grid">
          <span class="meta-label">Source</span>
          <span class="meta-value">${sourceBadge(srcType)} ${esc(srcDetail)}</span>
          ${m.version ? `<span class="meta-label">Version</span><span class="meta-value">v${esc(m.version)}</span>` : ''}
          ${m.owner?.name ? `<span class="meta-label">Owner</span><span class="meta-value">${esc(m.owner.name)}${m.owner.email ? ` &lt;${esc(m.owner.email)}&gt;` : ''}${m.owner.url ? ` \u00B7 ${esc(m.owner.url)}` : ''}</span>` : ''}
          ${m.description ? `<span class="meta-label">Description</span><span class="meta-value">${esc(m.description)}</span>` : ''}
          <span class="meta-label">Location</span>
          <span class="meta-value" style="word-break:break-all;font-size:11px">${esc(m.installLocation || '?')}</span>
          <span class="meta-label">Last updated</span>
          <span class="meta-value">${esc(updated)}</span>
          <span class="meta-label">Plugins</span>
          <span class="meta-value">${installed} installed / ${total} total</span>
        </div>
      </div>
      ${m.readmeFile ? `<div class="detail-section"><h4>Documentation</h4><div class="readme-comp-item" onclick="openReadmeModal('${escAttrJs(m.name)}', '/api/marketplaces/${encodeURIComponent(m.name)}/readme')">${ICONS.readme} ${esc(m.readmeFile)}</div></div>` : ''}
      <div class="detail-section">
        <h4>Actions</h4>
        <div class="mkt-actions">
          <button class="action-btn primary" onclick="runMarketplaceAction('update', '${escAttrJs(m.name)}')">Update</button>
          <button class="action-btn danger" onclick="runMarketplaceAction('remove', '${escAttrJs(m.name)}')">Remove</button>
        </div>
      </div>
      <div class="detail-section">
        <h4>Plugins</h4>
        ${m.plugins
          .map((p) => {
            const status = p.isInstalled
              ? p.isEnabled
                ? '<span style="color:var(--success)">enabled</span>'
                : '<span style="color:var(--warning)">disabled</span>'
              : '<span style="color:var(--text-muted)">not installed</span>';
            const updateTag = updateArrow(p);
            return `<div class="mkt-plugin-item" onclick="if(detailHistory.length<20)detailHistory.push({type:'marketplace',name:'${escAttrJs(m.name)}'}); showDetail('${escAttrJs(p.fullId)}')">${esc(p.name)} ${status}${updateTag}</div>`;
          })
          .join('')}
      </div>
    </div>
  `;
}

async function runMarketplaceAction(action, name) {
  await postAndReload(`/api/marketplace/${action}`, { name }, action);
}

function closeDetail() {
  const prev = detailHistory.pop();
  if (prev) {
    if (prev.type === 'marketplace') {
      showMarketplaceDetail(prev.name);
      return;
    }
  }
  clearDetail();
}

// The empty panel without closeDetail's detailHistory pop, for callers that are
// not going back a step.
function clearDetail() {
  selectedPluginId = null;
  updateUrl();
  document.querySelectorAll('.tree-row.selected').forEach((r) => r.classList.remove('selected'));
  document.getElementById('detailPanel').innerHTML = `
    <div class="detail-empty">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" opacity="0.3"><path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/></svg>
      <span>Select a plugin to view details</span>
    </div>`;
}

// --- Actions ---

async function scopeAction(pluginId, scope) {
  const plugin = findPlugin(pluginId);
  if (!plugin) return;

  const detail = plugin.scopeDetails[scope];
  if (!detail.installed) {
    await runAction('install', pluginId, scope);
  } else if (detail.enabled) {
    await runAction('disable', pluginId, scope);
  } else {
    await runAction('enable', pluginId, scope);
  }
}

async function runAction(action, pluginId, scope) {
  await postAndReload(`/api/plugins/${action}`, { pluginId, scope }, action);
}

async function postAndReload(url, body, label) {
  toast(`Running ${label}...`, 'info');
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await readJsonOrThrow(res);
    if (!res.ok) {
      toast(data.error || 'Action failed', 'error');
      return;
    }
    toast(data.output || `${label} successful`, 'success');
    await loadData();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// --- URL State ---

function updateUrl() {
  const params = new URLSearchParams();
  if (searchFilter) params.set('q', searchFilter);
  if (scopeFilter !== 'installed') params.set('scope', scopeFilter);
  if (selectedPluginId) params.set('plugin', selectedPluginId);
  const qs = params.toString();
  const url = qs ? `?${qs}` : window.location.pathname;
  history.replaceState(null, '', url);
}

function restoreAppState() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('q')) {
    // every matcher compares against a lowercased searchFilter, as the input handler guarantees
    searchFilter = params.get('q').toLowerCase();
    document.getElementById('searchInput').value = searchFilter;
  }
  if (params.has('scope')) {
    scopeFilter = params.get('scope');
    const sel = document.getElementById('scopeFilter');
    if (sel) sel.value = scopeFilter;
  }
  if (params.has('plugin')) {
    selectedPluginId = params.get('plugin');
  }
  try {
    const saved = JSON.parse(localStorage.getItem('expandedNodes') || '[]');
    saved.forEach((n) => expandedNodes.add(n));
  } catch {}
}

// Without a --project flag the server falls back to its own cwd, which under the hub is the hub's
// directory and not anything the user picked. Resolve the intended scope before the first load.
async function initProjectScope() {
  const fromUrl = new URLSearchParams(window.location.search).get('project');
  let { path: current, explicit } = await projectInfoPromise;
  // A hub-pushed project outranks the stored recent: the hub posts right after hello, so
  // project.changed can land before or during this block.
  const desired = fromUrl || hubProjectPath || (explicit ? null : getRecentProjects()[0]);
  if (desired && desired !== current) {
    try {
      current = await putProject(desired);
    } catch (err) {
      if (fromUrl) toast(err.message, 'error');
    }
  }
  // A push that arrived while the PUT above was in flight must still win.
  if (hubProjectPath && hubProjectPath !== current) {
    try {
      current = await putProject(hubProjectPath);
    } catch {}
  }
  // Tells the hub shim the server already holds this project, so its post-load re-post doesn't
  // repeat the switch and the full reload that follows it.
  lastAppliedProject = current;
  if (fromUrl) updateUrl();
  renderProjectPath(current);
  await loadData();
}

async function fetchComponents(pluginId) {
  if (componentCache[pluginId]) return componentCache[pluginId];
  try {
    const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/components`);
    if (res.ok) {
      componentCache[pluginId] = await res.json();
      return componentCache[pluginId];
    }
  } catch {}
  return null;
}

// --- Helpers ---

function toggleChildren(id) {
  const el = document.getElementById(`children_${id}`);
  const ch = document.getElementById(`chev_${id}`);
  if (el) {
    const isOpen = el.classList.toggle('open');
    ch?.classList.toggle('expanded', isOpen);
    if (isOpen) expandedNodes.add(id);
    else expandedNodes.delete(id);
    saveExpandedNodes();
  }
}

function toggleExpandAll() {
  const allIds = marketplaces.map((m) => `m_${safeId(m.name)}`);
  const collapse = allIds.length > 0 && allIds.every((id) => expandedNodes.has(id));
  for (const id of allIds) {
    if (collapse) expandedNodes.delete(id);
    else expandedNodes.add(id);
  }
  saveExpandedNodes();
  renderTree();
}

function findPlugin(id) {
  for (const m of marketplaces) {
    const p = m.plugins.find((p) => p.fullId === id);
    if (p) return p;
  }
  return null;
}

function findMarketplaceOf(id) {
  return marketplaces.find((m) => m.plugins.some((p) => p.fullId === id)) || null;
}

// A short query stays inside the selected scope and matches only the plugin's own
// fields. At or above this length the search goes global: every scope, and
// component names too. Keeps a one- or two-letter query from opening everything.
const GLOBAL_SEARCH_MIN = 3;

function isGlobalSearch() {
  return searchFilter.length >= GLOBAL_SEARCH_MIN;
}

function filterPlugins(plugins) {
  let result = plugins;
  if (!isGlobalSearch()) {
    if (scopeFilter === 'installed') {
      result = result.filter((p) => p.isInstalled);
    } else if (scopeFilter !== 'all') {
      result = result.filter((p) => p.scopeDetails[scopeFilter]?.installed);
    }
  }
  if (searchFilter) {
    result = result.filter(matchesSearch);
  }
  return result;
}

function applySearch() {
  renderTree();
  syncSearchSelection();
}

// Renders a keystroke the debounce still owes us, without the selection sync:
// an arrow key means the user is steering, so the first hit must not be reopened.
function flushSearchRender() {
  if (searchTimer === undefined) return;
  clearTimeout(searchTimer);
  searchTimer = undefined;
  renderTree();
}

function snapshotPreSearch() {
  if (isGlobalSearch() && preSearchSelection === undefined) preSearchSelection = selectedPluginId;
}

// Arrow/Ctrl-N keys while the caret is still in the search box, so a query can be
// walked without reaching for the mouse. Wraps at both ends.
function stepSearchMatch(delta) {
  flushSearchRender();
  snapshotPreSearch();
  const all = getVisibleRows();
  const rows = all.filter((r) => r.dataset.rowType === 'plugin');
  if (!rows.length) return;
  const current = rows.findIndex((r) => r.dataset.rowId === selectedPluginId);
  const next = current < 0 ? (delta > 0 ? 0 : rows.length - 1) : (current + delta + rows.length) % rows.length;
  const row = rows[next];
  setFocusedRow(all.indexOf(row), all);
  showDetail(row.dataset.rowId);
}

// Enter ends the search but keeps the hit the user walked to: the query is
// dropped, the plugin stays open and holds tree focus, and any filter that would
// hide it again is relaxed so the next arrow key continues from that row.
function commitSearchMatch() {
  flushSearchRender();
  const id = selectedPluginId || firstSearchRow()?.dataset.rowId;
  const input = document.getElementById('searchInput');
  input.value = '';
  input.blur();
  searchFilter = '';
  // The row the user walked to becomes the restore target, so the shared
  // below-threshold path in syncSearchSelection reopens it.
  preSearchSelection = id;
  if (id) {
    const m = findMarketplaceOf(id);
    if (m) {
      expandedNodes.add(`m_${safeId(m.name)}`);
      saveExpandedNodes();
      const plugin = m.plugins.find((p) => p.fullId === id);
      if (plugin && !filterPlugins([plugin]).length) {
        scopeFilter = 'all';
        document.getElementById('scopeFilter').value = 'all';
      }
    }
    focusedRowId = id;
  }
  applySearch();
  if (_focusedRowEl) scrollRowIntoView(_focusedRowEl);
}

function handleSearchNav(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    commitSearchMatch();
    return;
  }
  const down = e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey);
  const up = e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey);
  if (!down && !up) return;
  e.preventDefault();
  e.stopPropagation();
  stepSearchMatch(down ? 1 : -1);
}

// The rendered tree is the authority on match order, so read the first hit off it
// rather than filtering every plugin a second time and hoping the two orderings
// stay in agreement.
function firstSearchRow() {
  return getVisibleRows().find((r) => r.dataset.rowType === 'plugin') || null;
}

// Opens the first hit so its highlighted component is visible without a click,
// and puts the panel back the way the user left it once the query drops below
// GLOBAL_SEARCH_MIN. Re-renders even when the target is unchanged, so stale
// highlights don't linger.
function syncSearchSelection() {
  if (isGlobalSearch()) {
    snapshotPreSearch();
    const row = firstSearchRow();
    if (row) {
      showDetail(row.dataset.rowId);
      scrollRowIntoView(row);
    } else if (selectedPluginId) {
      clearDetail();
    }
    return;
  }
  // No snapshot means the query came from the URL, so there is nothing to go back
  // to — but the open panel still carries highlights and has to be re-rendered.
  const prev = preSearchSelection === undefined ? selectedPluginId : preSearchSelection;
  preSearchSelection = undefined;
  if (prev && findPlugin(prev)) showDetail(prev);
  else if (selectedPluginId) clearDetail();
}

function matchesSearch(p) {
  return (
    p.name.toLowerCase().includes(searchFilter) ||
    (p.displayName || '').toLowerCase().includes(searchFilter) ||
    (p.description || '').toLowerCase().includes(searchFilter) ||
    (p.metadata?.category || '').toLowerCase().includes(searchFilter) ||
    (p.metadata?.tags || []).some((t) => t.toLowerCase().includes(searchFilter)) ||
    hasCompMatch(p)
  );
}

// Mirrors what renderDetailComponents lists, label rewrites included, so a plugin
// matched here always has a highlighted row waiting in the detail panel.
function hasCompMatch(p) {
  if (!isGlobalSearch() || !p.components) return false;
  return Object.entries(p.components).some(
    ([key, value]) =>
      !key.startsWith('_') &&
      Array.isArray(value) &&
      value.some((name) => compMatchesSearch(compItemLabel(key, name, value.length))),
  );
}

function sourceDetail(m) {
  return m.source?.repo || m.source?.path || m.source?.url || '';
}

function sourceBadge(type) {
  if (type === 'github') return '<span class="badge badge-github">GitHub</span>';
  if (type === 'directory') return '<span class="badge badge-directory">Local</span>';
  if (type === 'git') return '<span class="badge badge-git">Git</span>';
  if (type === 'org') return '<span class="badge badge-org">Org</span>';
  if (type === 'builtin') return '<span class="badge badge-org">Built-in</span>';
  return `<span class="badge" style="background:var(--accent-dim);color:var(--accent)">${esc(type || '?')}</span>`;
}

function timeAgo(date) {
  const s = Math.floor((Date.now() - date.getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return date.toLocaleDateString();
}

function saveExpandedNodes() {
  localStorage.setItem('expandedNodes', JSON.stringify([...expandedNodes]));
}

function safeId(str) {
  return str.replace(/[^a-zA-Z0-9_-]/g, '_');
}

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

function esc(str) {
  if (str == null) return '';
  return String(str).replace(/[&<>"'`]/g, (c) => HTML_ESCAPES[c]);
}

// Escapes each slice around the matches rather than escaping the whole string first,
// so a query containing & < > still lines up with the text it matched.
function hl(str) {
  const raw = str == null ? '' : String(str);
  if (!searchFilter) return esc(raw);
  const lower = raw.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    const at = lower.indexOf(searchFilter, from);
    if (at === -1) break;
    const stop = at + searchFilter.length;
    out += `${esc(raw.slice(from, at))}<mark class="tree-hl">${esc(raw.slice(at, stop))}</mark>`;
    from = stop;
  }
  return out + esc(raw.slice(from));
}

// For a value landing inside a quoted JS string inside an HTML attribute —
// onclick="fn('${escAttrJs(x)}')". The browser HTML-decodes the attribute before
// the JS parser sees it, so the JS escape must happen first and be escaped in turn.
function escAttrJs(value) {
  const js = String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return esc(js);
}

function shortenPath(p) {
  if (!p) return '';
  const home = '~';
  return p
    .replace(/\\/g, '/')
    .replace(/^[A-Z]:\//i, '/')
    .replace(/^\/Users\/[^/]+/i, home)
    .replace(/^\/home\/[^/]+/i, home);
}

function toast(msg, type = 'info') {
  const container = document.getElementById('toast');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

// Vimium eats Escape inside a text input and only blurs it, so the page never sees the key.
// A blur that no click in the modal caused, while the window keeps focus and the input is
// still shown, and that sends focus nowhere inside the modal (Tab does), is that Escape.
function onEscapeBlur(input, modal, handler) {
  let pointerDown = false;
  modal.addEventListener('mousedown', () => {
    pointerDown = true;
  });
  document.addEventListener('mouseup', () => {
    pointerDown = false;
  });
  input.addEventListener('blur', (e) => {
    if (modal.contains(e.relatedTarget)) return;
    if (!pointerDown && document.hasFocus() && input.checkVisibility()) handler();
  });
}

function openAddMarketplace() {
  document.getElementById('marketplaceSource').value = '';
  setAddMarketplaceStatus('');
  renderMarketplaceList();
  document.getElementById('addMarketplaceModal').classList.add('open');
  setTimeout(() => document.getElementById('marketplaceSource').focus(), 100);
}

function renderMarketplaceList() {
  const container = document.getElementById('marketplaceList');
  const real = marketplaces.filter((m) => !m.isVirtual && !m.isManaged);
  if (!real.length) {
    container.innerHTML = '<div class="mkt-list-empty">No marketplaces registered</div>';
    return;
  }
  container.innerHTML = real
    .map((m) => {
      const src = sourceDetail(m);
      const installed = m.plugins.filter((p) => p.isInstalled).length;
      return `<div class="mkt-list-item" onclick="openMarketplaceFromList('${escAttrJs(m.name)}')">
        <span class="tree-icon">${ICONS.marketplace}</span>
        <div class="mkt-list-info">
          <div class="mkt-list-name">${esc(m.name)} ${m.version ? `<span class="version">v${esc(m.version)}</span>` : ''}</div>
          <div class="mkt-list-src" title="${esc(src)}">${esc(src)}</div>
        </div>
        ${sourceBadge(m.source?.type)}
        <span class="mkt-list-count" title="${installed} installed of ${m.plugins.length} plugins">${installed}/${m.plugins.length}</span>
        <button class="modal-action-btn mkt-list-remove" title="Remove marketplace" onclick="event.stopPropagation(); removeMarketplace('${escAttrJs(m.name)}', this)">${ICONS.trash}</button>
      </div>`;
    })
    .join('');
}

function openMarketplaceFromList(name) {
  closeModal('addMarketplaceModal');
  showMarketplaceDetail(name);
}

async function removeMarketplace(name, btn) {
  if (!confirm(`Remove marketplace "${name}"?`)) return;
  btn.disabled = true;
  await postAndReload('/api/marketplace/remove', { name }, 'remove');
  btn.disabled = false;
}

function setAddMarketplaceStatus(msg, type = 'info') {
  const el = document.getElementById('marketplaceAddStatus');
  el.textContent = msg;
  el.className = `mkt-add-status mkt-add-status-${type}`;
}

async function readJsonOrThrow(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${res.status} ${res.statusText}: ${text.slice(0, 200)}`);
  }
}

async function submitAddMarketplace() {
  const source = document.getElementById('marketplaceSource').value.trim();
  if (!source) return;
  const btn = document.getElementById('addMarketplaceSubmit');
  btn.disabled = true;
  btn.textContent = 'Adding...';
  setAddMarketplaceStatus('Adding...');
  try {
    const res = await fetch('/api/marketplace/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    const data = await readJsonOrThrow(res);
    if (!res.ok) {
      setAddMarketplaceStatus(data.error || 'Failed to add marketplace', 'error');
      return;
    }
    if (data.added) {
      setAddMarketplaceStatus(data.output || `Added "${data.added}"`, 'success');
    } else if (data.repointed) {
      // The name comes from the source's marketplace.json, so a directory that
      // declares an already-registered name overwrites that entry instead of
      // adding one. The CLI still reports plain success.
      const { name, from, to } = data.repointed;
      setAddMarketplaceStatus(`"${name}" already existed and now points at ${to} (was ${from})`, 'warn');
    } else {
      // Nothing changed in the registry, so the CLI's own message is the only
      // thing that explains why.
      const msg = data.output || 'Nothing was added — the CLI reported no change';
      setAddMarketplaceStatus(`${msg}\nRegistry unchanged: ${claudeConfigDir}`, 'warn');
      return;
    }
    document.getElementById('marketplaceSource').value = '';
    await loadData();
  } catch (err) {
    setAddMarketplaceStatus(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Add';
  }
}

// --- Keyboard Navigation ---

function getVisibleRows() {
  return [...treeContainer.querySelectorAll('.tree-row')].filter((r) => r.offsetParent !== null);
}

function scrollRowIntoView(row) {
  const rowTop = row.getBoundingClientRect().top - treeContainer.getBoundingClientRect().top + treeContainer.scrollTop;
  const rowBottom = rowTop + row.offsetHeight;
  const cTop = treeContainer.scrollTop;
  const cBottom = cTop + treeContainer.clientHeight;
  if (rowTop < cTop) {
    treeContainer.scrollTop = rowTop;
  } else if (rowBottom > cBottom) {
    treeContainer.scrollTop = rowBottom - treeContainer.clientHeight;
  }
}

function setFocusedRow(index, rows) {
  rows = rows || getVisibleRows();
  if (_focusedRowEl) _focusedRowEl.classList.remove('focused');
  if (!rows.length) {
    focusedRowId = null;
    _focusedRowEl = null;
    return;
  }
  index = Math.max(0, Math.min(index, rows.length - 1));
  const row = rows[index];
  row.classList.add('focused');
  scrollRowIntoView(row);
  focusedRowId = row.dataset.rowId;
  _focusedRowEl = row;
}

function getFocusedPluginId() {
  if (_focusedRowEl?.dataset.rowType === 'plugin') return _focusedRowEl.dataset.rowId;
  return null;
}

function getFocusedIndex(rows) {
  if (!focusedRowId) return -1;
  return rows.findIndex((r) => r.dataset.rowId === focusedRowId);
}

function handleKeydown(e) {
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (e.key === 'Escape') {
      e.target.blur();
      e.preventDefault();
      return;
    }
    return;
  }
  if ((tag === 'BUTTON' || tag === 'A') && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('#treeContainer'))
    return;

  const openModal = document.querySelector('.modal-overlay.open');
  if (openModal) {
    if (e.key === 'Escape' || (e.key === '?' && openModal.id === 'helpModal')) {
      openModal.classList.remove('open');
      e.preventDefault();
    }
    return;
  }

  if (e.key === '?' || (e.key === '/' && e.shiftKey)) {
    e.preventDefault();
    showHelpModal();
    return;
  }

  if (e.key === '/') {
    e.preventDefault();
    document.getElementById('searchInput').focus();
    return;
  }

  if (matchKey(e, 'Escape')) {
    e.preventDefault();
    if (selectedPluginId) closeDetail();
    return;
  }

  if (matchKey(e, 's')) {
    e.preventDefault();
    document.getElementById('scopeFilter').focus();
    return;
  }

  if (matchKey(e, 'e')) {
    e.preventDefault();
    const id = selectedPluginId || getFocusedPluginId();
    if (id) {
      openFolderInEditor({ pluginId: id });
      toast('Opening in editor…', 'info');
    } else {
      toast('Select a plugin first', 'info');
    }
    return;
  }

  if (matchKey(e, 'r')) {
    e.preventDefault();
    refresh();
    return;
  }

  if (matchKey(e, 't')) {
    e.preventDefault();
    toggleTheme();
    return;
  }

  // Shift-modified on purpose: plain u/p collide with Vimium-style extension bindings.
  if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.key === 'U') {
      e.preventDefault();
      openCustomClaudeMd('user');
      return;
    }
    // Shift+P is the project switcher across the hub apps; matches memory.
    if (e.key === 'P') {
      e.preventDefault();
      changeProject();
      return;
    }
  }

  const rows = getVisibleRows();
  const idx = getFocusedIndex(rows);

  if (matchKey(e, 'ArrowDown', 'j')) {
    e.preventDefault();
    if (idx < 0) {
      const selIdx = selectedPluginId ? rows.findIndex((r) => r.dataset.rowId === selectedPluginId) : -1;
      setFocusedRow(Math.max(selIdx, 0), rows);
    } else {
      setFocusedRow(idx + 1, rows);
    }
    return;
  }

  if (matchKey(e, 'ArrowUp', 'k')) {
    e.preventDefault();
    if (idx < 0) {
      const selIdx = selectedPluginId ? rows.findIndex((r) => r.dataset.rowId === selectedPluginId) : -1;
      setFocusedRow(Math.max(selIdx, 0), rows);
    } else {
      setFocusedRow(idx - 1, rows);
    }
    return;
  }

  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (idx < 0) return;
    const row = rows[idx];
    if (row.dataset.rowType === 'marketplace') toggleChildren(row.dataset.rowId);
    else if (row.dataset.rowType === 'plugin') showDetail(row.dataset.rowId);
    return;
  }

  if (matchKey(e, 'ArrowRight', 'l')) {
    e.preventDefault();
    if (idx < 0) return;
    const row = rows[idx];
    if (row.dataset.rowType === 'marketplace' && !expandedNodes.has(row.dataset.rowId)) {
      toggleChildren(row.dataset.rowId);
    }
    return;
  }

  if (matchKey(e, 'ArrowLeft', 'h')) {
    e.preventDefault();
    if (idx < 0) return;
    const row = rows[idx];
    if (row.dataset.rowType === 'marketplace' && expandedNodes.has(row.dataset.rowId)) {
      toggleChildren(row.dataset.rowId);
    } else if (row.dataset.rowType === 'plugin') {
      for (let i = idx - 1; i >= 0; i--) {
        if (rows[i].dataset.rowType === 'marketplace') {
          setFocusedRow(i, rows);
          break;
        }
      }
    }
    return;
  }
}

async function openCustomClaudeMd(scope) {
  const pluginId = `_custom/${scope}`;
  const plugin = findPlugin(pluginId);
  if (!plugin) return;
  const comps = (await fetchComponents(pluginId)) || {};
  const files = comps.claudeMd;
  if (!files?.length) return;
  // prefer the root CLAUDE.md over the .claude/ one
  const file = files.find((f) => !f.startsWith('~root/')) || files[0];
  showDetail(pluginId);
  openContentModal(pluginId, file, 'claudeMd');
}

// Each entry pairs a left and a right group onto the same grid rows, so their
// headings sit level and the shorter group just leaves empty rows.
// `combo` joins the keys with a plus (a chord) instead of listing them as
// alternatives; `hub` marks rows that only work inside Claude Code Hub.
const SHORTCUT_PAIRS = [
  [
    {
      title: 'Navigate',
      rows: [
        { keys: ['J', '↓'], label: 'Next row' },
        { keys: ['K', '↑'], label: 'Previous row' },
        { keys: ['L', '→'], label: 'Expand marketplace' },
        { keys: ['H', '←'], label: 'Collapse / go to parent' },
        { keys: ['Enter', 'Space'], label: 'Select / toggle' },
        { keys: ['Esc'], label: 'Close panel / blur input' },
      ],
    },
    {
      title: 'Find',
      rows: [
        { keys: ['/'], label: 'Focus search' },
        { keys: ['↓', '↑'], label: 'Next / previous match, while typing' },
        { keys: ['Ctrl', 'N'], label: 'Next match, while typing', combo: true },
        { keys: ['Ctrl', 'P'], label: 'Previous match, while typing', combo: true },
        { keys: ['Enter'], label: 'Clear search, keep the match focused' },
        { keys: ['S'], label: 'Focus scope filter' },
      ],
    },
  ],
  [
    {
      title: 'Open',
      rows: [
        { keys: ['E'], label: 'Open plugin in editor' },
        { keys: ['Shift', 'U'], combo: true, label: 'Open user CLAUDE.md' },
        { keys: ['Shift', 'P'], combo: true, label: 'Switch project' },
      ],
    },
    {
      title: 'View',
      rows: [
        { keys: ['R'], label: 'Refresh data' },
        { keys: ['T'], label: 'Toggle theme' },
        { keys: ['?'], label: 'Show this help' },
      ],
    },
  ],
  [
    {
      title: 'Hub',
      hub: true,
      rows: [
        {
          keys: ['Ctrl', 'Alt', '←/→'],
          action: ['hub.prevApp', 'hub.nextApp'],
          combo: true,
          hubMod: true,
          label: 'Previous / next hub app',
        },
        {
          keys: ['Alt', '1…9'],
          action: 'hub.appByNumber',
          combo: true,
          hubMod: true,
          label: 'Jump to hub app by number',
        },
        { keys: ['Ctrl', 'Alt', 'P'], action: 'hub.projectPicker', combo: true, hubMod: true, label: 'Project picker' },
        {
          keys: ['Ctrl', 'Alt', 'W'],
          action: 'hub.configDirPicker',
          combo: true,
          hubMod: true,
          label: 'Config dir picker',
        },
        { keys: ['Ctrl', 'Alt', 'A'], action: 'hub.appLauncher', combo: true, hubMod: true, label: 'App launcher' },
      ],
    },
  ],
];

const EMPTY_GROUP = { title: '', rows: [] };

// macOS names Control, Option and Shift by their symbols.
const IS_MAC = /^Mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const MAC_KEYS = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };

// The keys of a help row as they read on this system. The hub's modifier is Ctrl+Alt, and on
// macOS Control+Option for the tab numbers too (Windows and Linux use bare Alt for those). A hub
// row shows the keys the hub reports, which the user can change; row.keys until it answers.
function helpKeys(row, mac = IS_MAC, keyLabel = hub.keyLabel) {
  const live = row.action && keyLabel(row.action);
  if (live) return live;
  if (!mac) return row.keys;
  if (row.hubMod) return ['⌃', '⌥', ...row.keys.filter((k) => k !== 'Ctrl' && k !== 'Alt')];
  return row.keys.map((k) => MAC_KEYS[k] || k);
}

// Interleaves each pair's rows left-then-right so CSS grid auto-placement lands
// them on shared row tracks (see .shortcuts in style.css).
function buildHelpShortcuts() {
  const cells = [];
  SHORTCUT_PAIRS.forEach(([left, right = EMPTY_GROUP], pair) => {
    const first = pair === 0 ? ' sc-first' : '';
    const sides = [
      [left, 'sc-l'],
      [right, 'sc-r'],
    ];
    const head = (g, side) =>
      g.title ? `<div class="${esc(`sc-group ${side}${first}${g.hub ? ' sc-hub' : ''}`)}">${g.title}</div>` : '';
    cells.push(sides.map(([g, side]) => head(g, side)).join(''));
    for (let i = 0; i < Math.max(left.rows.length, right.rows.length); i++) {
      for (const [group, side] of sides) {
        const row = group.rows[i];
        const parts = row && helpKeys(row);
        if (!parts?.length) continue;
        const sep = row.combo ? '<span class="sc-plus">+</span>' : '<span class="sc-or">/</span>';
        const keys = parts.map((k) => `<kbd>${esc(k)}</kbd>`).join(sep);
        const cls = side + (group.hub ? ' sc-hub' : '');
        cells.push(`<dt class="${esc(cls)}">${keys}</dt><dd class="${esc(cls)}">${esc(row.label)}</dd>`);
      }
    }
  });
  return cells.join('');
}

function showHelpModal() {
  const list = document.getElementById('helpShortcuts');
  if (!list.childElementCount) list.innerHTML = buildHelpShortcuts();
  list.classList.toggle('sc-standalone', hub.status === 'standalone');
  document.getElementById('helpModal').classList.add('open');
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}

function initSidebarResize() {
  const handle = document.getElementById('resizeHandle');
  const treePanel = document.getElementById('treePanel');
  const STORAGE_KEY = 'marketplace-sidebar-width';

  const saved = parseInt(localStorage.getItem(STORAGE_KEY), 10);
  if (saved) document.documentElement.style.setProperty('--sidebar-w', `${saved}px`);

  let dragging = false;
  let startX, startW, maxW, currentW;

  handle.addEventListener('mousedown', (e) => {
    dragging = true;
    startX = e.clientX;
    startW = treePanel.getBoundingClientRect().width;
    currentW = startW;
    const detailMinW = parseInt(getComputedStyle(document.getElementById('detailPanel')).minWidth, 10);
    maxW = treePanel.parentElement.clientWidth - detailMinW - handle.offsetWidth;
    handle.classList.add('is-dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    currentW = Math.max(200, Math.min(maxW, startW + e.clientX - startX));
    document.documentElement.style.setProperty('--sidebar-w', `${currentW}px`);
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    localStorage.setItem(STORAGE_KEY, currentW);
  });
}

// #region HUB_INTEGRATION
const hub = ClaudeHub.connect();

document.getElementById('helpDocs')?.addEventListener('click', (e) => {
  e.preventDefault();
  hub.openExternal(e.currentTarget.href);
});

(function initHubTheme() {
  const getTheme = () => (document.body.classList.contains('light') ? 'light' : 'dark');
  const getColorTheme = () => document.body.dataset.colorTheme || 'ember';
  const report = hub.bindTheme({
    get: () => ({ theme: getTheme(), colorTheme: getColorTheme() }),
    set: ({ theme, colorTheme }) => {
      if (colorTheme !== getColorTheme()) setColorTheme(colorTheme);
      if (theme !== getTheme()) window.toggleTheme();
    },
  });
  new MutationObserver(report).observe(document.body, {
    attributes: true,
    attributeFilter: ['class', 'data-color-theme'],
  });
})();

// Under the hub the picker lists the hub's themes, which include the user's own (protocol section 6, rule 5).
hub.onThemes((themes) => {
  renderThemeMenu(themes.map((t) => [t.id, t.label]));
  syncColorThemeMenu(document.body.dataset.colorTheme);
});

// Set synchronously when the hub pushes a project, so the boot restore in initProjectScope can't
// let a stale localStorage recent win the race against the hub's choice.
let hubProjectPath = null;
// Shared with initProjectScope so a boot restore and a hub push never apply the same project twice.
let lastAppliedProject = null;

async function applyProject(dirPath) {
  // Dedupes against the last applied value, not just an in-flight one: the hub re-posts on
  // every iframe load, so without this each load would PUT and reload twice.
  if (lastAppliedProject === dirPath) return;
  lastAppliedProject = dirPath;
  try {
    renderProjectPath(await putProject(dirPath));
    await loadData();
  } catch (err) {
    lastAppliedProject = null;
    throw err;
  }
}

hub.subscribe('project.changed', (p) => {
  const dirPath = typeof p?.project === 'string' && p.project ? p.project : null;
  if (!dirPath) return;
  hubProjectPath = dirPath;
  applyProject(dirPath).catch((err) => console.warn('project.changed failed:', err.message));
});

// A link moves this app off the hub's project, and applyProject records that, so the next
// project.changed still applies. Like the action's URL, a call opens that project's customizations
// among the installed plugins.
const PROJECT_CUSTOM_ID = '_custom/project';
hub.handle('project.plugins', async (p) => {
  if (!p.project) return;
  scopeFilter = 'installed';
  document.getElementById('scopeFilter').value = 'installed';
  selectedPluginId = PROJECT_CUSTOM_ID;
  renderTree();
  try {
    await applyProject(p.project);
    showDetail(PROJECT_CUSTOM_ID);
  } catch (err) {
    toast(err.message, 'error');
  }
});
// #endregion HUB_INTEGRATION
