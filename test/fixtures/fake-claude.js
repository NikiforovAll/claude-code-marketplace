// Stands in for `claude plugin list --json` and `claude plugin details <id>`.
// FAKE_CLAUDE_DELAY holds the list back by that many ms.
const [, , , verb, id] = process.argv;

const builtin = (name, extra) => ({ id: `${name}@builtin`, version: 'unknown', scope: 'user', ...extra });
const LIST = [
  { id: 'other@market', version: '1.0.0', scope: 'user', enabled: true },
  builtin('cc-plugin-beta', { enabled: true, defaultEnabled: true, displayName: 'Beta', summary: 'An MCP server', category: 'security' }),
  builtin('cc-plugin-alpha', { enabled: true, defaultEnabled: true, displayName: 'Alpha', summary: 'Skills', category: 'interface' }),
  builtin('cc-plugin-quiet', { enabled: false, defaultEnabled: false, displayName: 'Quiet', summary: 'Off by default', category: 'new-kind' }),
  builtin('cc-plugin-locked', { enabled: true, defaultEnabled: true, displayName: 'Locked', summary: 'A policy', category: 'security', lock: 'on' }),
  { id: 'x@y@builtin', enabled: true },
];

if (verb === 'list') {
  setTimeout(() => process.stdout.write(JSON.stringify(LIST)), Number(process.env.FAKE_CLAUDE_DELAY || 0));
} else if (verb === 'details' && id === 'cc-plugin-alpha@builtin') {
  process.stdout.write(`cc-plugin-alpha
  Description: Alpha: the full text
  Source: cc-plugin-alpha@builtin

Component inventory
  Skills (2)  one, two
  Agents (0)
  Hooks (0)
  MCP servers (1)  alpha-mcp
  LSP servers (0)

Permissions
  Nothing pre-approved
`);
} else {
  process.stdout.write(`Plugin "${id}" not found.`);
  process.exitCode = 1;
}
