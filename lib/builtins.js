'use strict';

// Built-in plugins ship inside the Claude Code binary, so the CLI is the only
// source: `claude plugin list --json` lists them and `claude plugin details <id>`
// gives one's full description and components. The CLI leaves out the built-ins that
// only an interactive session has (btw, Diff, ...). Verified against Claude Code
// 2.1.358; an older one lists no built-ins.

const BUILTIN_SUFFIX = '@builtin';

const CATEGORY_LABELS = {
  interface: 'Interface',
  commands: 'Commands',
  'model-input': 'What Claude sees',
  'skills-and-agents': 'Skills and agents',
  notices: 'Notices',
  background: 'Background',
  security: 'Security',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS);

const DETAIL_COMPONENTS = {
  Skills: 'skills',
  Agents: 'agents',
  Hooks: 'hooks',
  'MCP servers': 'mcpServers',
  'LSP servers': 'lspServers',
};

function isBuiltinId(id) {
  return (
    typeof id === 'string' &&
    id.length > BUILTIN_SUFFIX.length &&
    id.endsWith(BUILTIN_SUFFIX) &&
    id.indexOf('@') === id.length - BUILTIN_SUFFIX.length
  );
}

const builtinName = (id) => id.slice(0, -BUILTIN_SUFFIX.length);
const builtinId = (name) => `${name}${BUILTIN_SUFFIX}`;
const text = (value) => (typeof value === 'string' ? value : '');

function categoryRank(key) {
  const i = CATEGORY_ORDER.indexOf(key);
  if (i >= 0) return i;
  return key ? CATEGORY_ORDER.length : CATEGORY_ORDER.length + 1;
}

// In display order: by category, then by name.
function parseList(stdout) {
  const all = JSON.parse(stdout);
  if (!Array.isArray(all)) throw new Error('unexpected plugin list');
  const entries = [];
  for (const p of all) {
    if (!isBuiltinId(p?.id)) continue;
    const category = text(p.category);
    const name = builtinName(p.id);
    const info = {
      displayName: text(p.displayName) || name,
      summary: text(p.summary),
      category: CATEGORY_LABELS[category] || category,
      enabled: p.enabled !== false,
      defaultEnabled: p.defaultEnabled !== false,
      locked: Boolean(p.lock),
    };
    entries.push({ name, info, rank: categoryRank(category) });
  }
  entries.sort((a, b) => a.rank - b.rank || a.info.displayName.localeCompare(b.info.displayName));
  return new Map(entries.map(({ name, info }) => [name, info]));
}

// `details` has no --json. A line that does not parse only loses that component.
function parseDetails(stdout) {
  const components = {};
  for (const m of stdout.matchAll(/^ +([A-Z][A-Za-z ]*) \((\d+)\)(?: +(\S.*?))?\s*$/gm)) {
    const key = DETAIL_COMPONENTS[m[1]];
    const count = Number(m[2]);
    if (!key || !count) continue;
    const names = (m[3] || '').split(', ').filter(Boolean);
    components[key] = names.length === count ? names : count;
  }
  return { description: stdout.match(/^ +Description: (.+?)\s*$/m)?.[1] || '', components };
}

/**
 * Keeps the built-in plugins of one config dir in memory.
 * @param {{run: (args: string[]) => Promise<string>, onChange?: () => void, log?: (msg: string) => void}} opts
 *   `run` runs `claude plugin <args>` and resolves with its stdout.
 */
function createBuiltinRegistry({ run, onChange, log = () => {} }) {
  let byName = new Map();
  let details = new Map();
  let inFlight = null;

  function refresh() {
    if (inFlight) return inFlight;
    details = new Map();
    inFlight = run(['list', '--json'])
      .then((stdout) => {
        byName = parseList(stdout);
        onChange?.();
      })
      .catch((err) => log(`built-in plugins: claude plugin list failed: ${err.message}`))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  function loadDetails(name) {
    const cache = details;
    if (!cache.has(name)) {
      const loading = run(['details', builtinId(name)]).then(parseDetails);
      cache.set(name, loading);
      loading.catch(() => cache.delete(name));
    }
    return cache.get(name);
  }

  return {
    names: () => [...byName.keys()],
    get: (name) => byName.get(name) || null,
    details: loadDetails,
    refresh,
    pending: () => inFlight,
  };
}

module.exports = { createBuiltinRegistry, parseList, parseDetails, isBuiltinId, builtinName, builtinId };
