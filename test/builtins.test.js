const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('fs');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const { parseList, parseDetails, isBuiltinId, createBuiltinRegistry } = require('../lib/builtins');

const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');

describe('isBuiltinId', () => {
  it('accepts <name>@builtin only', () => {
    assert.equal(isBuiltinId('cc-plugin-diff@builtin'), true);
    assert.equal(isBuiltinId('@builtin'), false);
    assert.equal(isBuiltinId('x@y@builtin'), false);
    assert.equal(isBuiltinId('x@market'), false);
    assert.equal(isBuiltinId(null), false);
  });
});

describe('parseList', () => {
  it('keeps built-ins only and tolerates missing fields', () => {
    const list = parseList(JSON.stringify([{ id: 'a@market' }, null, { id: 'b@builtin' }]));
    assert.deepEqual([...list.keys()], ['b']);
    assert.equal(list.get('b').displayName, 'b');
    assert.equal(list.get('b').defaultEnabled, true);
    assert.equal(list.get('b').locked, false);
  });

  it('throws on output that is not a list', () => {
    assert.throws(() => parseList('{}'));
    assert.throws(() => parseList('not json'));
  });
});

describe('parseDetails', () => {
  it('falls back to the count when the names do not add up', () => {
    const { components } = parseDetails('  Skills (3)  one, two\n  Agents (1)  a\n  Gadgets (1)  x\n');
    assert.deepEqual(components, { skills: 3, agents: ['a'] });
  });

  it('gives an empty answer for unknown text', () => {
    assert.deepEqual(parseDetails('nothing here'), { description: '', components: {} });
  });
});

describe('createBuiltinRegistry', () => {
  it('keeps the last list when a refresh fails', async () => {
    let fail = false;
    const run = async () => {
      if (fail) throw new Error('no claude');
      return JSON.stringify([{ id: 'b@builtin' }]);
    };
    const reg = createBuiltinRegistry({ run });
    await reg.refresh();
    fail = true;
    await reg.refresh();
    assert.deepEqual(reg.names(), ['b']);
    assert.equal(reg.pending(), null);
  });

  it('runs details once per built-in, and again after a failure or a refresh', async () => {
    const calls = [];
    let fail = true;
    const run = async (args) => {
      calls.push(args.join(' '));
      if (args[0] === 'list') return '[]';
      if (fail) throw new Error('failed');
      return '  Description: Text\n';
    };
    const reg = createBuiltinRegistry({ run });
    await assert.rejects(reg.details('b'));
    fail = false;
    await reg.details('b');
    assert.equal((await reg.details('b')).description, 'Text');
    assert.equal(calls.length, 2);
    await reg.refresh();
    await reg.details('b');
    assert.deepEqual(calls.slice(2), ['list --json', 'details b@builtin']);
  });
});

function startServer(dir) {
  const env = { ...process.env, CCM_CLAUDE_SCRIPT: FAKE, FAKE_CLAUDE_DELAY: '500' };
  delete env.HUB_SDK_SERVER;
  delete env.CLAUDE_CONFIG_DIR;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--dir', dir, '--port', '0'], {
    cwd: dir,
    env,
  });
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      const m = out.match(/localhost:(\d+)/);
      if (m) resolve({ child, base: `http://localhost:${m[1]}` });
    });
    child.on('exit', (code) => reject(new Error(`server exited ${code}: ${out}`)));
  });
}

describe('built-in marketplace', () => {
  let dir, server, group, firstPending;

  before(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'ccm-builtin-srv-'));
    mkdirSync(path.join(dir, 'plugins'), { recursive: true });
    writeFileSync(path.join(dir, 'plugins', 'known_marketplaces.json'), '{}');
    writeFileSync(
      path.join(dir, 'settings.json'),
      JSON.stringify({
        enabledPlugins: {
          'cc-plugin-beta@builtin': false,
          'cc-plugin-locked@builtin': false,
          'cc-plugin-interactive@builtin': false,
        },
      }),
    );
    server = await startServer(dir);
    firstPending = (await fetch(`${server.base}/api/marketplaces`)).headers.get('x-builtins-pending');
    [group] = await (await fetch(`${server.base}/api/builtins`)).json();
  });

  after(async () => {
    if (server && server.child.exitCode === null) {
      const exited = new Promise((resolve) => server.child.once('exit', resolve));
      server.child.kill();
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('marks the list as pending until the CLI answers', async () => {
    assert.equal(firstPending, '1');
    const res = await fetch(`${server.base}/api/marketplaces`);
    assert.equal(res.headers.get('x-builtins-pending'), null);
    assert.deepEqual(
      (await res.json()).find((m) => m.isBuiltin),
      group,
    );
  });

  it('orders by category and takes the state from the lock, the settings, then the default', () => {
    assert.deepEqual(
      group.plugins.map((p) => [p.name, p.displayName, p.metadata.category, p.isEnabled, p.isLocked]),
      [
        ['cc-plugin-alpha', 'Alpha', 'Interface', true, false],
        ['cc-plugin-beta', 'Beta', 'Security', false, false],
        ['cc-plugin-locked', 'Locked', 'Security', true, true],
        ['cc-plugin-quiet', 'Quiet', 'new-kind', false, false],
        ['cc-plugin-interactive', 'cc-plugin-interactive', undefined, false, false],
      ],
    );
  });

  it('answers the description and components of one built-in', async () => {
    const get = (name) => fetch(`${server.base}/api/plugins/${name}%40builtin/components`);
    assert.deepEqual(await (await get('cc-plugin-alpha')).json(), {
      skills: ['one', 'two'],
      mcpServers: ['alpha-mcp'],
      _description: 'Alpha: the full text',
    });
    assert.deepEqual(await (await get('cc-plugin-interactive')).json(), {});
    assert.equal((await get('cc-plugin-beta')).status, 500);
  });

  it('refuses other verbs, unknown built-ins and locked ones', async () => {
    const post = (verb, pluginId) =>
      fetch(`${server.base}/api/plugins/${verb}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pluginId }),
      });
    for (const verb of ['install', 'uninstall', 'update']) {
      const res = await post(verb, 'cc-plugin-alpha@builtin');
      assert.equal(res.status, 400, verb);
    }
    const unknown = await post('disable', 'cc-plugin-nope@builtin');
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /Unknown built-in/);
    const locked = await post('disable', 'cc-plugin-locked@builtin');
    assert.equal(locked.status, 400);
    assert.match((await locked.json()).error, /organization/);
  });
});
