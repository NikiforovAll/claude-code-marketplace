#!/usr/bin/env node
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { openInEditor, execNoShell } = require('./lib/open-editor');
const { createNetGuard } = require('./lib/net-guard');
const { isContainedAny } = require('./lib/contain');
const { createBuiltinRegistry, isBuiltinId, builtinName, builtinId } = require('./lib/builtins');
const {
  countComponents,
  skillDirsIn,
  COMPONENT_KEYS,
  INLINE_PREFIX,
  findFiles,
  findReadmeFile,
  readJsonSafe,
  toUnixPath,
} = require('./lib/components');

const app = express();

// Mounted before express.json() so a rejected request never buffers a body.
const net = createNetGuard({ appName: 'Claude Code Marketplace' });
app.use(net.hostGuard);
app.use(net.frameGuard);
app.use(net.originGuard);

app.use(express.json());

// Under a hub, the hub hands over its SDK. Alone, public/vendor/claude-hub-sdk.js is a stub.
if (process.env.HUB_SDK_SERVER) require(process.env.HUB_SDK_SERVER).mount(app);

app.use(express.static(path.join(__dirname, 'public')));

const DEFAULT_CLAUDE_DIR = path.join(os.homedir(), '.claude');

function getClaudeDir() {
  const dir = getArg('dir') || process.env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_DIR;
  if (dir) return dir.startsWith('~') ? dir.replace('~', os.homedir()) : dir;
  return DEFAULT_CLAUDE_DIR;
}

const CLAUDE_DIR = getClaudeDir();
const PLUGINS_DIR = path.join(CLAUDE_DIR, 'plugins');
const KNOWN_MARKETPLACES_FILE = path.join(PLUGINS_DIR, 'known_marketplaces.json');
// Claude Code keeps .claude.json beside ~/.claude by default but inside CLAUDE_CONFIG_DIR
// when that is set, so the default dir must stay unset for the CLI rather than be spelled out.
const IS_DEFAULT_CLAUDE_DIR = path.resolve(CLAUDE_DIR) === path.resolve(DEFAULT_CLAUDE_DIR);
const CLAUDE_JSON = IS_DEFAULT_CLAUDE_DIR ? path.join(os.homedir(), '.claude.json') : path.join(CLAUDE_DIR, '.claude.json');
// `--dir ~/.claude` with CLAUDE_CONFIG_DIR pointing elsewhere in the inherited
// environment would otherwise read one registry and write the other, so the
// default dir unsets the variable instead of inheriting it.
const CLI_ENV = { ...process.env };
if (IS_DEFAULT_CLAUDE_DIR) {
  delete CLI_ENV.CLAUDE_CONFIG_DIR;
  delete CLI_ENV.CLAUDE_DIR;
} else {
  CLI_ENV.CLAUDE_CONFIG_DIR = CLAUDE_DIR;
}

let _marketplaceCache = null;
function getCachedMarketplaces() {
  if (!_marketplaceCache) _marketplaceCache = loadMarketplaces();
  return _marketplaceCache;
}
function invalidateCache() { _marketplaceCache = null; }

// Swaps the built-in group alone: a full reload scans every marketplace on disk.
function updateCachedBuiltins() {
  if (!_marketplaceCache) return;
  _marketplaceCache = [..._marketplaceCache.filter((m) => !m.isBuiltin), ...loadBuiltinMarketplace(loadRegistry())];
}

// CCM_CLAUDE_SCRIPT runs a node script in place of claude, for tests.
const builtins = createBuiltinRegistry({
  run: async (args) => {
    const script = process.env.CCM_CLAUDE_SCRIPT;
    const [cmd, prefix] = script ? ['node', [script]] : ['claude', []];
    const opts = { timeout: 15000, cwd: os.tmpdir(), env: CLI_ENV };
    return (await execNoShell(cmd, [...prefix, 'plugin', ...args], opts)).stdout;
  },
  onChange: updateCachedBuiltins,
  log: console.log,
});

function getArg(name) {
  const idx = process.argv.findIndex(a => a.startsWith(`--${name}`));
  if (idx === -1) return null;
  const arg = process.argv[idx];
  if (arg.includes('=')) return arg.split('=').slice(1).join('=');
  return process.argv[idx + 1] || null;
}

const projectArg = getArg('project');
let projectPath = projectArg || process.cwd();
if (projectPath.startsWith('~')) projectPath = projectPath.replace('~', os.homedir());
// Lets the client tell a deliberate --project from the cwd fallback: only the fallback may be
// replaced by the browser's last-used project at boot.
let projectExplicit = Boolean(projectArg);
const PORT = parseInt(getArg('port') || process.env.PORT || '3542', 10);

function readJsonKey(filePath, key) {
  const data = readJsonSafe(filePath);
  return data ? (data[key] || {}) : {};
}

const INSTALLED_PLUGINS_FILE = path.join(PLUGINS_DIR, 'installed_plugins.json');

function isProjectRecord(inst, resolvedRoot) {
  return typeof inst.projectPath === 'string' && path.resolve(inst.projectPath) === resolvedRoot;
}

// Inside a git repo, `claude plugin update --scope project|local` does not pick
// the record whose projectPath equals cwd; it takes the first record of that
// scope. A worktree record (<project>/.claude/worktrees/x) listed first makes the
// CLI check that one and report "already at the latest version". Moving this
// project's record to the front makes the CLI pick it. Uninstall matches
// correctly. Verified against Claude Code 2.1.281.
function promoteProjectRecord(pluginId, scope) {
  if (scope !== 'project' && scope !== 'local') return;
  const data = readJsonSafe(INSTALLED_PLUGINS_FILE);
  const records = data?.plugins?.[pluginId];
  if (!Array.isArray(records)) return;
  const root = path.resolve(projectPath);
  const idx = records.findIndex((r) => r.scope === scope && isProjectRecord(r, root));
  const firstOfScope = records.findIndex((r) => r.scope === scope);
  if (idx <= firstOfScope) return;
  records.unshift(...records.splice(idx, 1));
  const tmp = `${INSTALLED_PLUGINS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, INSTALLED_PLUGINS_FILE);
}

// --- Data loading (ported from lazyclaude) ---

function loadRegistry() {
  const v2Data = readJsonSafe(INSTALLED_PLUGINS_FILE);
  const installed = {};
  if (v2Data?.plugins) {
    for (const [pluginId, installations] of Object.entries(v2Data.plugins)) {
      installed[pluginId] = installations.map(inst => ({
        scope: inst.scope || 'user',
        installPath: inst.installPath || '',
        version: inst.version || 'unknown',
        isLocal: inst.isLocal || false,
        projectPath: inst.projectPath || null,
      }));
    }
  }

  const userEnabled = readJsonKey(path.join(CLAUDE_DIR, 'settings.json'), 'enabledPlugins');

  const projectConfigPath = projectPath ? path.join(projectPath, '.claude') : null;
  const projectEnabled = projectConfigPath
    ? readJsonKey(path.join(projectConfigPath, 'settings.json'), 'enabledPlugins')
    : {};
  const localEnabled = projectConfigPath
    ? readJsonKey(path.join(projectConfigPath, 'settings.local.json'), 'enabledPlugins')
    : {};

  return { installed, userEnabled, projectEnabled, localEnabled };
}

function buildScopeData(registry) {
  const installedScopes = {};
  const scopeInstallPaths = {};
  const scopeVersions = {};
  const userInstalledIds = new Set();
  const projectInstalledIds = new Set();

  const resolvedRoot = projectPath ? path.resolve(projectPath) : null;

  for (const [pid, installations] of Object.entries(registry.installed)) {
    const scopes = [];
    if (!scopeInstallPaths[pid]) {
      scopeInstallPaths[pid] = {};
      scopeVersions[pid] = {};
    }
    for (const inst of installations) {
      const scope = inst.scope;
      if (scope === 'user') {
        userInstalledIds.add(pid);
        scopes.push('user');
      } else if (scope === 'project' || scope === 'local') {
        if (resolvedRoot && inst.projectPath) {
          if (!isProjectRecord(inst, resolvedRoot)) continue;
          projectInstalledIds.add(pid);
        }
        scopes.push(scope);
      }
      if (inst.installPath) {
        scopeInstallPaths[pid][scope] = inst.installPath;
        scopeVersions[pid][scope] = inst.version;
      }
    }
    if (scopes.length) {
      installedScopes[pid] = [...new Set(scopes)];
    }
  }

  const enabledIds = new Set();
  const allEnabled = { ...registry.userEnabled, ...registry.projectEnabled, ...registry.localEnabled };
  const allInstalled = new Set(Object.keys(registry.installed));
  for (const pid of allInstalled) {
    if (allEnabled[pid] === false) continue;
    enabledIds.add(pid);
  }
  for (const [pid, enabled] of Object.entries(allEnabled)) {
    if (enabled) enabledIds.add(pid);
  }

  return { installedScopes, scopeInstallPaths, scopeVersions, userInstalledIds, projectInstalledIds, enabledIds };
}

// `pd` is the plugin's marketplace entry; it narrows or adds to what the plugin dir holds.
function buildComponents(fsComps, pd = {}) {
  const components = {};
  const inlineConfig = {};
  for (const k of COMPONENT_KEYS) {
    if (fsComps && Array.isArray(fsComps[k]) && fsComps[k].length > 0) {
      if (Array.isArray(pd[k]) && pd[k].length > 0) {
        const allowed = new Set(pd[k].map(p => path.basename(typeof p === 'string' ? p : (p.name || String(p)))));
        components[k] = fsComps[k].filter(name => allowed.has(name));
      } else {
        components[k] = fsComps[k];
      }
    } else if (Array.isArray(pd[k]) && pd[k].length > 0) {
      components[k] = pd[k].map(p => typeof p === 'string' ? path.basename(p) : (p.name || String(p)));
    } else if (pd[k] && typeof pd[k] === 'object') {
      components[k] = Object.keys(pd[k]);
      inlineConfig[k] = pd[k];
    } else if (pd[k]) {
      components[k] = [String(pd[k])];
    }
  }
  if (fsComps?._configFiles) components._configFiles = fsComps._configFiles;
  if (fsComps?._readmePath) components._readmePath = fsComps._readmePath;
  if (fsComps?.mods.length) {
    components.mods = fsComps.mods;
    components._mods = fsComps._mods;
  }
  // A component the plugin's own manifest declares inline previews the same way one the
  // marketplace entry declares inline does.
  Object.assign(inlineConfig, fsComps?._inlineConfig);
  for (const k of Object.keys(inlineConfig)) {
    if (!components._configFiles) components._configFiles = {};
    if (!components._configFiles[k]) components._configFiles[k] = `${INLINE_PREFIX}${k}`;
  }
  return { components, inlineConfig };
}

// Org marketplaces from claude.ai are not in known_marketplaces.json. Claude Code syncs
// them to plugins/synced/<org>_<user>/: manifest.json lists the plugins with their
// marketplace, and each plugin has its own folder. The CLI names such a plugin
// `<name>@synced`, can only enable or disable it, and keeps that state in user
// enabledPlugins. The layout is undocumented; verified against Claude Code 2.1.x.
const SYNCED_DIR = path.join(PLUGINS_DIR, 'synced');
const SYNCED_MARKETPLACE = 'synced';

function listSyncedBuckets(root = SYNCED_DIR) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => path.join(root, e.name));
  } catch {
    return [];
  }
}

function loadOrgMarketplaces(registry) {
  const byName = new Map();
  const seen = new Set();
  for (const bucket of listSyncedBuckets()) {
    const manifest = readJsonSafe(path.join(bucket, 'manifest.json'));
    if (!Array.isArray(manifest?.plugins)) continue;
    for (const entry of manifest.plugins) {
      const name = entry?.name;
      if (!isName(name)) continue;
      const fullId = `${name}@${SYNCED_MARKETPLACE}`;
      if (seen.has(fullId)) continue;
      seen.add(fullId);
      const mName = entry.marketplaceName || 'Organization';
      if (!byName.has(mName)) byName.set(mName, { name: mName, source: { type: 'org' }, isManaged: true, plugins: [] });

      const dir = path.join(bucket, name);
      const pluginDir = fs.existsSync(dir) ? dir : null;
      const pjData = pluginDir ? readJsonSafe(path.join(pluginDir, '.claude-plugin', 'plugin.json')) : null;
      const version = pjData?.version || entry.version || null;
      const enabled = registry.userEnabled[fullId] !== false;
      const { components, inlineConfig } = buildComponents(pluginDir ? countComponents(pluginDir) : null);
      const shadowedBy = Object.keys(registry.installed)
        .find(id => id !== fullId && id.slice(0, id.lastIndexOf('@')) === name) || null;

      byName.get(mName).plugins.push({
        name,
        fullId,
        description: entry.description || pjData?.description || '',
        version,
        isInstalled: true,
        isEnabled: enabled,
        isManaged: true,
        shadowedBy,
        scopeDetails: { user: { installed: true, enabled, version } },
        components,
        _pluginDir: toUnixPath(pluginDir),
        _inlineConfig: Object.keys(inlineConfig).length ? inlineConfig : null,
        metadata: pjData?.author ? { author: pjData.author } : {},
      });
    }
  }
  return [...byName.values()];
}

const BUILTIN_MARKETPLACE = 'Built-in';

// A built-in that only an interactive session has is missing from the CLI's list, so
// it shows only when the user's enabledPlugins names it. The enabled state follows
// settings.json, so a toggle needs no new CLI call; a lock overrules the settings.
function loadBuiltinMarketplace(registry) {
  const names = new Set(builtins.names());
  for (const id of Object.keys(registry.userEnabled)) {
    if (isBuiltinId(id)) names.add(builtinName(id));
  }
  if (!names.size) return [];
  const plugins = [...names].filter(isName).map((name) => {
    const fullId = builtinId(name);
    const info = builtins.get(name);
    const enabled = info?.locked ? info.enabled : (registry.userEnabled[fullId] ?? info?.defaultEnabled ?? true) !== false;
    return {
      name,
      displayName: info?.displayName || name,
      fullId,
      description: info?.summary || '',
      version: null,
      isInstalled: true,
      isEnabled: enabled,
      isManaged: true,
      isBuiltin: true,
      isLocked: Boolean(info?.locked),
      scopeDetails: { user: { installed: true, enabled, version: null } },
      components: {},
      _pluginDir: null,
      metadata: info?.category ? { category: info.category } : {},
    };
  });
  return [{ name: BUILTIN_MARKETPLACE, source: { type: 'builtin' }, isManaged: true, isBuiltin: true, plugins }];
}

function loadMarketplaces() {
  const known = readJsonSafe(KNOWN_MARKETPLACES_FILE);
  const registry = loadRegistry();
  const builtinMarketplaces = loadBuiltinMarketplace(registry);
  const orgMarketplaces = loadOrgMarketplaces(registry);
  if (!known) return [...orgMarketplaces, ...builtinMarketplaces];

  const scope = buildScopeData(registry);

  const marketplaces = [...orgMarketplaces];
  for (const [name, entryData] of Object.entries(known)) {
    const sourceData = entryData.source || {};
    const installLocation = entryData.installLocation;
    if (!installLocation) continue;

    const marketplace = {
      name,
      source: {
        type: sourceData.source || 'unknown',
        repo: sourceData.repo || null,
        path: sourceData.path || null,
        url: sourceData.url || null,
      },
      installLocation: toUnixPath(installLocation),
      lastUpdated: entryData.lastUpdated || null,
      version: null,
      plugins: [],
      error: null,
    };

    const marketplaceJson = path.join(installLocation, '.claude-plugin', 'marketplace.json');
    const mData = readJsonSafe(marketplaceJson);
    if (!mData) {
      marketplace.error = `marketplace.json not found at ${marketplaceJson}`;
      marketplaces.push(marketplace);
      continue;
    }
    marketplace.version = mData.version || null;
    marketplace.owner = mData.owner || null;
    marketplace.description = mData.description || null;
    const mktReadme = findReadmeFile(installLocation);
    if (mktReadme) marketplace.readmeFile = mktReadme;

    for (const pd of (mData.plugins || [])) {
      if (!pd.name) continue;
      const fullId = `${pd.name}@${name}`;
      const installedScopes = scope.installedScopes[fullId] || [];
      const isInstalled = installedScopes.length > 0;
      const isEnabled = scope.enabledIds.has(fullId);

      const paths = scope.scopeInstallPaths[fullId] || {};
      const versions = scope.scopeVersions[fullId] || {};

      const scopeDetails = {};
      for (const s of ['user', 'project', 'local']) {
        if (installedScopes.includes(s)) {
          const enabledMap = s === 'user' ? registry.userEnabled
            : s === 'project' ? registry.projectEnabled
            : registry.localEnabled;
          const explicitlyDisabled = enabledMap[fullId] === false;
          scopeDetails[s] = {
            installed: true,
            enabled: !explicitlyDisabled,
            version: versions[s] || null,
            installPath: paths[s] || null,
          };
        } else {
          scopeDetails[s] = { installed: false, enabled: false, version: null, installPath: null };
        }
      }

      let source = pd.source || '';
      if (typeof source === 'object') source = source.url || JSON.stringify(source);

      const compKeys = COMPONENT_KEYS;

      // Resolve origin dir from marketplace source
      let originDir = null;
      if (installLocation) {
        const rawSource = pd.source;
        if (typeof rawSource === 'string' && rawSource) {
          const srcDir = path.resolve(installLocation, rawSource);
          if (fs.existsSync(srcDir)) originDir = srcDir;
        }
        if (!originDir && typeof rawSource === 'object' && rawSource?.path) {
          const srcDir = path.resolve(installLocation, rawSource.path);
          if (fs.existsSync(srcDir)) originDir = srcDir;
        }
        if (!originDir) {
          const pluginSubdir = path.join(installLocation, 'plugins', pd.name);
          if (fs.existsSync(pluginSubdir)) originDir = pluginSubdir;
          else if ((mData.plugins || []).length === 1) originDir = installLocation;
        }
        if (!originDir) {
          const cacheDir = path.join(PLUGINS_DIR, 'cache', name, pd.name);
          if (fs.existsSync(cacheDir)) {
            const latest = findLatestVersionDir(cacheDir);
            if (latest) originDir = latest;
          }
        }
      }

      // Resolve plugin dir for filesystem-based component counts
      let pluginDir = null;
      for (const s of ['user', 'project', 'local']) {
        const ip = scopeDetails[s]?.installPath;
        const resolved = resolveInstallPath(ip);
        if (resolved) { pluginDir = resolved; break; }
      }
      if (!pluginDir) pluginDir = originDir;

      const fsComps = pluginDir ? countComponents(pluginDir) : null;
      const { components, inlineConfig } = buildComponents(fsComps, pd);

      const installedVersion = [scopeDetails.user, scopeDetails.project, scopeDetails.local]
        .find(d => d?.version && d.version !== 'unknown')?.version || null;

      let availableVersion = pd.version || null;
      if (!availableVersion) {
        // Use originDir (source copy) for available version, not pluginDir (installed/cached copy)
        const versionDir = originDir || pluginDir;
        if (versionDir) {
          const pluginJson = path.join(versionDir, '.claude-plugin', 'plugin.json');
          const pjData = readJsonSafe(pluginJson);
          if (pjData?.version) availableVersion = pjData.version;
        }
      }
      const hasUpdate = isInstalled && semverNewer(availableVersion, installedVersion);

      marketplace.plugins.push({
        name: pd.name,
        fullId,
        description: pd.description || '',
        source,
        version: installedVersion || availableVersion,
        availableVersion,
        hasUpdate,
        isInstalled,
        isEnabled: isInstalled ? isEnabled : true,
        scopeDetails,
        installedScopes,
        components,
        _pluginDir: toUnixPath(pluginDir),
        _originDir: toUnixPath(originDir),
        _installLocation: toUnixPath(installLocation),
        _inlineConfig: Object.keys(inlineConfig).length ? inlineConfig : null,
        _fsComps: fsComps,
        metadata: Object.fromEntries(
          Object.entries(pd).filter(([k]) => !['name', 'description', 'source', 'version', ...compKeys].includes(k))
        ),
      });
    }

    marketplaces.push(marketplace);
  }

  // Virtual marketplaces for user/project customizations
  const userCustom = scanCustomizations(CLAUDE_DIR, 'user');
  if (userCustom) marketplaces.unshift(userCustom);

  if (projectPath) {
    const projectClaudeDir = path.join(projectPath, '.claude');
    if (fs.existsSync(projectClaudeDir)) {
      const projectCustom = scanCustomizations(projectClaudeDir, 'project');
      if (projectCustom) {
        const insertIdx = userCustom ? 1 : 0;
        marketplaces.splice(insertIdx, 0, projectCustom);
      }
    }
  }

  marketplaces.push(...builtinMarketplaces);
  return marketplaces;
}

const VIRTUAL_PREFIX = '_custom/';
const SCOPE_LABELS = { user: 'User Customizations', project: 'Project Customizations' };

function displayDir(dir) {
  const rel = path.relative(os.homedir(), dir);
  const shown = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel}` : dir;
  return `${toUnixPath(shown)}/`;
}
const EMPTY_SCOPE = { installed: false, enabled: false, version: null, installPath: null };

// Claude Code syncs the skills turned on for the claude.ai account to
// skills/synced/<org>_<user>/<name>/ and loads them like user skills. The layout is
// undocumented; verified against Claude Code 2.1.x.
function scanSyncedSkills(basePath) {
  const relPaths = {};
  for (const bucket of listSyncedBuckets(path.join(basePath, 'skills', 'synced'))) {
    // Claude Code can replace a bucket while this scan runs.
    let names;
    try { names = skillDirsIn(bucket); } catch { continue; }
    for (const name of names) {
      if (!Object.hasOwn(relPaths, name)) relPaths[name] = `skills/synced/${path.basename(bucket)}/${name}`;
    }
  }
  return relPaths;
}

function rescanVirtualComponents(basePath, scope) {
  const components = countComponents(basePath);
  // Strip .md extensions from command/agent names for cleaner display
  components.commands = components.commands.map(n => n.replace(/\.md$/, ''));
  components.agents = components.agents.map(n => n.replace(/\.md$/, ''));

  // Fallback: read hooks from settings.json if hooks.json didn't have any
  if (!components.hooks.length) {
    const settings = readJsonSafe(path.join(basePath, 'settings.json'));
    if (settings?.hooks) {
      components.hooks = Object.keys(settings.hooks);
      if (components.hooks.length) {
        if (!components._configFiles) components._configFiles = {};
        components._configFiles.hooks = 'settings.json';
      }
    }
  }

  // Add settings files as browsable entries
  const settingsFiles = [];
  if (fs.existsSync(path.join(basePath, 'settings.json'))) settingsFiles.push('settings.json');
  if (fs.existsSync(path.join(basePath, 'settings.local.json'))) settingsFiles.push('settings.local.json');
  if (settingsFiles.length) components.settings = settingsFiles;

  // Add CLAUDE.md files as browsable entries
  const claudeMdFiles = [];
  if (fs.existsSync(path.join(basePath, 'CLAUDE.md'))) claudeMdFiles.push('CLAUDE.md');
  if (scope === 'project') {
    const parentClaude = path.join(basePath, '..', 'CLAUDE.md');
    if (fs.existsSync(parentClaude)) claudeMdFiles.push('~root/CLAUDE.md');
  }
  if (claudeMdFiles.length) components.claudeMd = claudeMdFiles;

  if (scope === 'project') {
    const parentAgents = path.join(basePath, '..', 'AGENTS.md');
    if (fs.existsSync(parentAgents)) components.agentsMd = ['~root/AGENTS.md'];
  }

  if (scope === 'user') {
    const synced = scanSyncedSkills(basePath);
    const names = Object.keys(synced).sort((a, b) => a.localeCompare(b));
    if (names.length) {
      components.syncedSkills = names;
      components._syncedSkills = synced;
    }
  }

  const agentSkillsDir = path.join(basePath, '..', '.agents', 'skills');
  if (fs.existsSync(agentSkillsDir) && fs.statSync(agentSkillsDir).isDirectory()) {
    try {
      const dirs = fs.readdirSync(agentSkillsDir).filter(d => {
        try {
          return fs.statSync(path.join(agentSkillsDir, d)).isDirectory()
            && fs.existsSync(path.join(agentSkillsDir, d, 'SKILL.md'));
        } catch { return false; }
      });
      if (dirs.length) components.agentSkills = dirs;
    } catch {}
  }

  return components;
}

function scanCustomizations(basePath, scope) {
  const components = rescanVirtualComponents(basePath, scope);

  const hasAny = Object.values(components).some(v => Array.isArray(v) && v.length > 0);
  if (!hasAny) return null;

  const label = SCOPE_LABELS[scope];
  const activeScope = { installed: true, enabled: true, version: null, installPath: null };
  const scopeDetails = {
    user: scope === 'user' ? activeScope : EMPTY_SCOPE,
    project: scope === 'project' ? activeScope : EMPTY_SCOPE,
    local: EMPTY_SCOPE,
  };

  return {
    name: label,
    source: { type: 'directory', repo: null, path: basePath, url: null },
    installLocation: basePath,
    lastUpdated: null,
    isVirtual: true,
    error: null,
    plugins: [{
      name: label,
      fullId: `${VIRTUAL_PREFIX}${scope}`,
      description: `Custom skills, commands, agents, hooks, and servers from ${scope === 'user' ? displayDir(basePath) : '.claude/'}`,
      source: '',
      version: null,
      isInstalled: true,
      isEnabled: true,
      isVirtual: true,
      scopeDetails,
      installedScopes: [scope],
      components,
      _pluginDir: toUnixPath(basePath),
      _fsComps: components,
      metadata: {},
    }],
  };
}

function parseVer(v) {
  const parts = String(v).split('.').map(Number);
  return parts.some(Number.isNaN) ? null : parts;
}

function semverCompare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function semverNewer(available, installed) {
  if (!available || !installed) return false;
  const a = parseVer(available), b = parseVer(installed);
  if (!a || !b) return false;
  return semverCompare(a, b) > 0;
}

function findLatestVersionDir(parentDir) {
  try {
    const subdirs = fs.readdirSync(parentDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name);
    if (!subdirs.length) return null;
    subdirs.sort((a, b) => {
      const pa = parseVer(a), pb = parseVer(b);
      if (!pa || !pb) return 0;
      return semverCompare(pb, pa);
    });
    return path.join(parentDir, subdirs[0]);
  } catch { return null; }
}

function resolveInstallPath(ip) {
  if (!ip) return null;
  if (fs.existsSync(ip)) {
    try {
      if (fs.statSync(ip).isDirectory()) return ip;
    } catch {}
  }
  // Try parent with version subdirectories (lazyclaude pattern)
  const parent = path.dirname(ip);
  if (fs.existsSync(parent)) {
    const latest = findLatestVersionDir(parent);
    if (latest) return latest;
  }
  return null;
}

function findPlugin(fullId, marketplaces) {
  for (const m of marketplaces) {
    const p = m.plugins?.find(p => p.fullId === fullId);
    if (p) return p;
  }
  return null;
}

function resolvePluginDir(fullId, marketplaces) {
  return findPlugin(fullId, marketplaces)?._pluginDir || null;
}

function resolveVirtualRelPath(pluginId, relPath) {
  if ((pluginId === '_custom/user' || pluginId === '_custom/project') && relPath.startsWith('~agents/')) {
    return path.join('..', '.agents', 'skills', relPath.slice('~agents/'.length));
  }
  return pluginId === '_custom/project' && relPath.startsWith('~root/')
    ? path.join('..', relPath.slice(6))
    : relPath;
}

function isPathAllowed(fullPath, pluginDir, pluginId) {
  // isContainedAny rather than a chain of isContained calls: it canonicalises
  // fullPath once instead of once per root, and this runs per preview request.
  const parent = path.resolve(pluginDir, '..');
  const roots = [pluginDir];
  // Containment rather than a string compare: the plain compare missed a path that
  // reaches the same file through a symlink or differing Windows casing.
  if (pluginId === '_custom/project') {
    roots.push(path.join(parent, 'CLAUDE.md'), path.join(parent, 'AGENTS.md'));
  }
  if (pluginId === '_custom/user' || pluginId === '_custom/project') {
    roots.push(path.join(parent, '.agents', 'skills'));
  }
  return isContainedAny(fullPath, roots);
}

// --- API Routes ---

app.get('/api/skill-usage', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const raw = fs.readFileSync(CLAUDE_JSON, 'utf-8');
    const data = JSON.parse(raw);
    res.json({ skills: data.skillUsage || {}, plugins: data.pluginUsage || {} });
  } catch {
    res.json({ skills: {}, plugins: {} });
  }
});

app.get('/api/marketplaces', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (builtins.pending()) res.setHeader('X-Builtins-Pending', '1');
    res.json(getCachedMarketplaces());
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/builtins', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await builtins.pending();
  try {
    res.json(getCachedMarketplaces().filter((m) => m.isBuiltin));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/marketplaces/:name/readme', (req, res) => {
  const mktData = getCachedMarketplaces();
  const m = mktData.find(m => m.name === req.params.name);
  if (!m?.readmeFile) return res.status(404).json({ error: 'No README found' });
  try {
    const content = fs.readFileSync(path.join(m.installLocation, m.readmeFile), 'utf-8');
    res.json({ type: 'file', content, name: m.readmeFile });
  } catch {
    res.status(404).json({ error: 'Failed to read README' });
  }
});

app.get('/api/plugins/:pluginId/components', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const pluginId = decodeURIComponent(req.params.pluginId);
  const mktData = getCachedMarketplaces();
  const plugin = findPlugin(pluginId, mktData);

  if (plugin?.isVirtual) {
    const scope = plugin.fullId.replace(VIRTUAL_PREFIX, '');
    const comps = rescanVirtualComponents(plugin._pluginDir, scope);
    comps._pluginDir = plugin._pluginDir;
    return res.json(comps);
  }
  if (!plugin) return res.status(404).json({ error: 'Plugin not found', pluginId });
  if (plugin.isBuiltin) {
    if (!builtins.get(plugin.name)) return res.json({});
    try {
      const { description, components } = await builtins.details(plugin.name);
      return res.json({ ...components, _description: description });
    } catch (err) {
      return sendError(res, err);
    }
  }
  // A plugin that is only listed, never fetched, has no local dir. Its declared
  // components are still the answer; the absent `_pluginDir` is what tells the client
  // there are no files to browse. A 404 here only reached the browser console.
  if (!plugin._pluginDir) return res.json({ ...(plugin.components || {}) });

  const comps = plugin.components || plugin._fsComps || countComponents(plugin._pluginDir, plugin.metadata);
  res.json({ ...comps, _pluginDir: plugin._pluginDir });
});

app.get('/api/plugins/:pluginId/preview/*', (req, res) => {
  const pluginId = decodeURIComponent(req.params.pluginId);
  const relPath = req.params[0];
  const marketplaces = getCachedMarketplaces();

  if (relPath.startsWith(INLINE_PREFIX)) {
    const type = relPath.slice(INLINE_PREFIX.length);
    const inline = findPlugin(pluginId, marketplaces)?._inlineConfig?.[type];
    if (inline === undefined) return res.status(404).json({ error: 'Inline config not found' });
    return res.json({ type: 'file', content: JSON.stringify({ [type]: inline }, null, 2), name: `${type}.json` });
  }

  const pluginDir = resolvePluginDir(pluginId, marketplaces);
  if (!pluginDir) return res.status(404).json({ error: 'Plugin not found' });

  let fullPath = path.resolve(pluginDir, resolveVirtualRelPath(pluginId, relPath));
  if (!isPathAllowed(fullPath, pluginDir, pluginId)) {
    return res.status(403).json({ error: 'Access denied' });
  }
  if (!fs.existsSync(fullPath) && fs.existsSync(`${fullPath}.md`)) fullPath += '.md';

  try {
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(fullPath, { withFileTypes: true }).map(e => ({
        name: e.name,
        isDirectory: e.isDirectory(),
      }));
      res.json({ type: 'directory', entries });
    } else {
      const content = fs.readFileSync(fullPath, 'utf-8');
      res.json({ type: 'file', content, name: path.basename(fullPath) });
    }
  } catch {
    res.status(404).json({ error: 'Path not found' });
  }
});

function openVSCode(args, res) {
  try {
    openInEditor(args);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
}

app.post('/api/open-in-editor', (req, res) => {
  const { pluginId, relativePath } = req.body;
  if (!pluginId) return res.status(400).json({ error: 'pluginId required' });

  const marketplaces = getCachedMarketplaces();
  const pluginDir = resolvePluginDir(pluginId, marketplaces);
  if (!pluginDir) return res.status(404).json({ error: 'Plugin not found' });

  const args = [pluginDir];

  const pluginJson = path.join(pluginDir, '.claude-plugin', 'plugin.json');
  if (fs.existsSync(pluginJson)) args.push(pluginJson);

  if (relativePath?.startsWith(INLINE_PREFIX)) {
    const installLocation = findPlugin(pluginId, marketplaces)?._installLocation;
    if (installLocation) {
      const mktJson = path.join(installLocation, '.claude-plugin', 'marketplace.json');
      if (fs.existsSync(mktJson)) args.push(mktJson);
    }
  } else if (relativePath) {
    let fullPath = path.resolve(pluginDir, resolveVirtualRelPath(pluginId, relativePath));
    // Previously a rejected path was dropped silently and the editor still opened
    // on the plugin folder, so a traversal attempt looked like success.
    if (!isPathAllowed(fullPath, pluginDir, pluginId)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if (!fs.existsSync(fullPath) && fs.existsSync(`${fullPath}.md`)) fullPath += '.md';
    args.push(fullPath);
  }

  openVSCode(args, res);
});

app.post('/api/open-folder-in-editor', (req, res) => {
  const { pluginId, marketplaceName } = req.body;
  const marketplaces = getCachedMarketplaces();
  let folder;

  if (pluginId) {
    const plugin = findPlugin(pluginId, marketplaces);
    folder = plugin?._originDir || plugin?._pluginDir || null;
  } else if (marketplaceName) {
    const m = marketplaces.find(m => m.name === marketplaceName);
    folder = m?.installLocation || null;
  }

  if (!folder) return res.status(404).json({ error: 'Directory not found' });

  openVSCode([folder], res);
});

app.get('/api/project', (req, res) => {
  res.json({ path: projectPath, explicit: projectExplicit, configDir: CLAUDE_DIR });
});

app.put('/api/project', (req, res) => {
  const newPath = req.body.path;
  if (!newPath) return res.status(400).json({ error: 'path required' });
  const expanded = newPath.startsWith('~') ? newPath.replace('~', os.homedir()) : newPath;
  const resolved = path.resolve(expanded);
  let isDir = false;
  try { isDir = fs.statSync(resolved).isDirectory(); } catch { /* reported below */ }
  if (!isDir) return res.status(400).json({ error: 'Directory does not exist' });
  projectPath = resolved;
  projectExplicit = false;
  invalidateCache();
  res.json({ path: projectPath });
});

app.post('/api/refresh', (req, res) => {
  invalidateCache();
  builtins.refresh();
  res.json({ ok: true });
});

// Flags runClaudePlugin is allowed to forward. Enforced here rather than trusting
// each route to validate, so a future route cannot reach the CLI with an operand
// that git-style flag parsing would read as an option.
const PLUGIN_FLAGS = new Set(['--scope']);

// The CLI prints a progress line and its result on one line, joined only by a
// status glyph ("Adding marketplace…√ Marketplace 'x' already on disk"), so the
// text after the last glyph is the part worth showing.
const CLI_STATUS_GLYPH = /[✓✔√✖✗✘×]/;

function cleanCliOutput(text) {
  const tail = String(text || '').split(CLI_STATUS_GLYPH).pop();
  return tail.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).join(' ');
}

// Keyed by marketplace name, valued by where it points: the CLI derives the
// name from the source's marketplace.json, so adding a second directory that
// declares a name already registered silently repoints the existing entry.
function knownMarketplaceSources() {
  const known = readJsonSafe(KNOWN_MARKETPLACES_FILE) || {};
  return Object.fromEntries(Object.entries(known).map(([name, e]) => [name, e?.installLocation || JSON.stringify(e?.source || {})]));
}

function diffMarketplaces(before, after) {
  const added = Object.keys(after).find((n) => !(n in before)) || null;
  const name = Object.keys(after).find((n) => n in before && before[n] !== after[n]);
  return { added, repointed: name ? { name, from: before[name], to: after[name] } : null };
}

async function runClaudePlugin(args) {
  for (const arg of args) {
    if (typeof arg !== 'string' || !arg) throw badRequest('Invalid argument');
    if (arg.startsWith('-') && !PLUGIN_FLAGS.has(arg)) throw badRequest(`Unexpected option: ${arg}`);
  }
  // cwd is re-checked here rather than trusting the value PUT /api/project
  // validated earlier — the directory can be removed or replaced in between.
  const cwd = isExistingDir(projectPath) ? projectPath : undefined;
  try {
    const { stdout } = await execNoShell('claude', ['plugin', ...args], { timeout: 30000, cwd, env: CLI_ENV });
    return cleanCliOutput(stdout);
  } catch (err) {
    // The CLI's own failure text carries the same progress prefix as its
    // success text, so it is cleaned here rather than in the shared responder.
    err.message = cleanCliOutput(err.message) || err.message;
    throw err;
  }
}

const { assertPluginId, assertName, assertScope, assertSource, badRequest, isExistingDir, isName } = require('./lib/validate');

function sendError(res, err) {
  res.status(err.status || 500).json({ error: err.message });
}

function rejectVirtual(pluginId, res) {
  if (pluginId?.startsWith(VIRTUAL_PREFIX)) {
    res.status(400).json({ error: 'Cannot modify virtual customization entries' });
    return true;
  }
  return false;
}

// install/uninstall/enable/disable/update differ only by the verb, so they share
// one handler — a per-route copy is how /api/plugins/update ended up missing its
// rejectVirtual check.
for (const verb of ['install', 'uninstall', 'enable', 'disable', 'update']) {
  app.post(`/api/plugins/${verb}`, async (req, res) => {
    const { pluginId, scope } = req.body;
    if (!pluginId) return res.status(400).json({ error: 'pluginId required' });
    if (rejectVirtual(pluginId, res)) return;
    // The CLI reports success for any <name>@builtin and writes the key.
    if (isBuiltinId(pluginId)) {
      if (verb !== 'enable' && verb !== 'disable') return res.status(400).json({ error: 'A built-in plugin can only be enabled or disabled' });
      const builtin = findPlugin(pluginId, getCachedMarketplaces());
      if (!builtin?.isBuiltin) return res.status(400).json({ error: 'Unknown built-in plugin' });
      if (builtin.isLocked) return res.status(400).json({ error: 'Your organization controls this built-in plugin' });
    }
    try {
      const args = [verb, assertPluginId(pluginId)];
      const validScope = assertScope(scope);
      if (validScope) args.push('--scope', validScope);
      if (verb === 'update') promoteProjectRecord(pluginId, validScope);
      const output = await runClaudePlugin(args);
      invalidateCache();
      res.json({ ok: true, output });
    } catch (err) {
      sendError(res, err);
    }
  });
}

// add takes a source (owner/repo, git URL or local dir); remove and update take a
// marketplace name. Otherwise identical.
for (const [verb, field, assertArg] of [['add', 'source', assertSource], ['remove', 'name', assertName], ['update', 'name', assertName]]) {
  app.post(`/api/marketplace/${verb}`, async (req, res) => {
    const value = req.body[field];
    if (!value) return res.status(400).json({ error: `${field} required` });
    try {
      // `add` exits 0 and prints a message when it registers nothing (source
      // already known, no marketplace.json) and also when it repoints an
      // existing name at a different directory, so the registry is what says
      // what actually happened.
      const before = verb === 'add' ? knownMarketplaceSources() : null;
      const output = await runClaudePlugin(['marketplace', verb, assertArg(value)]);
      invalidateCache();
      const diff = before ? diffMarketplaces(before, knownMarketplaceSources()) : null;
      res.json({ ok: true, output, added: diff?.added || null, repointed: diff?.repointed || null });
    } catch (err) {
      sendError(res, err);
    }
  });
}

// --- Start ---

const onReady = (actual) => {
  console.log(`Claude Code Marketplace running at http://localhost:${actual}`);
  const warning = net.exposureWarning();
  if (warning) console.log(warning);
  if (process.argv.includes('--open')) {
    import('open').then(m => m.default(`http://localhost:${actual}`));
  }
  builtins.refresh();
};

const server = net.listenLoopback(app, PORT, onReady);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Port ${PORT} in use, trying random port...`);
    net.listenLoopback(app, 0, onReady);
  } else {
    throw err;
  }
});
