## Project

Claude Code Marketplace — a web dashboard for browsing, installing, and managing Claude Code plugins across multiple marketplaces. Vanilla JS SPA frontend + Express.js backend.

## Commands

```bash
npm start                # Start server at http://localhost:3542
npm run dev              # Start with auto-open browser
npm run lint             # Check with Biome
npm run lint:fix         # Auto-fix linting issues
npm test                 # node --test test/*.test.js
```

CLI flags: `--port <number>`, `--project <path>`, `--open`

## Architecture

**Two main files** compose the entire app:

- **`server.js`** — Express backend. Reads plugin registry from `~/.claude/plugins/`, scans filesystem for components, delegates install/uninstall/enable/disable to `claude plugin` CLI commands. All API routes under `/api/`.
- **`public/app.js`** — SPA client. Tree view (left panel) shows marketplaces→plugins hierarchy. Detail panel (right) shows plugin info, components, file browser. State managed via globals (`marketplaces`, `selectedPluginId`, `searchFilter`, `scopeFilter`).
- **`public/style.css`** — Dark/light theme via CSS custom properties.
- **`public/index.html`** — HTML shell with modals.

No build step. No framework. Static files served directly by Express.

## Key Concepts

**Plugin Scopes**: user (`~/.claude/plugins/`), project (`./<project>/.claude/`), local (`.claude/settings.local.json`). Each scope has independent install/enable state.

**Components**: scanned by `countComponents` in `lib/components.js`, driven by two tables — `DIR_COMPONENTS` (skills `skills/`, commands `commands/`, agents `agents/`) and `JSON_COMPONENTS` (MCP servers `.mcp.json`, hooks `hooks/hooks.json`, LSP servers `.lsp.json`, monitors `monitors/monitors.json`). Mods are the files a hooks file names in its `modules` array, resolved against that file's folder and containment-checked; `modules` is never a hook event. Mods are derived, not declared, so they stay out of `COMPONENT_KEYS`.

Resolution follows the [plugin manifest schema](https://www.schemastore.org/claude-code-plugin-manifest.json): a key is declared by the marketplace entry, else the plugin manifest's top level, else its `experimental` block (the older spelling for `monitors`). A declaration takes an inline value, a `./x.json` path, or an array mixing both, and is **additive** to the conventional file or directory rather than replacing it. Declared paths are containment-checked; the table's own defaults are literals and are not. A component declared inline gets `INLINE_PREFIX` in `_configFiles` so the preview route renders the declared block instead of opening a file.

**Virtual Marketplaces**: User and project customizations shown as synthetic marketplace entries from local filesystem. User customizations also list `skills/synced/<org>_<user>/<name>/` (skills synced from the claude.ai account) as `syncedSkills`; `_syncedSkills` maps each name to its relative path for the preview.

**Built-in plugins** (`<name>@builtin`) ship inside the Claude Code binary, so `lib/builtins.js` asks the CLI. `claude plugin list --json` gives each one's display name, summary, category, default state and lock. It runs once in the background after listen, from `os.tmpdir()` (about 1 s), and again on `POST /api/refresh`, which does not wait for it. The result stays in memory only. While the list is loading, `GET /api/marketplaces` sends `X-Builtins-Pending`, and the page then calls `GET /api/builtins`, which waits for the list. `claude plugin details <id>` gives the full description and the components; it runs when the user opens a built-in, and its text is parsed because it has no `--json`. So search and the tree do not know a built-in's components. The CLI leaves out the built-ins that only an interactive session has (btw, Diff, ...); one of those shows only when user `enabledPlugins` has its key. The enabled state comes from `enabledPlugins`, else the default state, so a toggle needs no new list call; a lock (set by the organization) overrules both. The CLI can only enable or disable a built-in, and reports success for any `<name>@builtin`, so the plugin routes accept only enable and disable of a listed, unlocked built-in. Tests set `CCM_CLAUDE_SCRIPT` (a node script run in place of `claude`, `test/fixtures/fake-claude.js`).

**Caching**: In-memory marketplace cache invalidated on plugin operations.

## Linting

Biome 2.4.7 — enforced via Husky pre-commit hook on the files in `biome.json` (`public/app.js`, `public/style.css`, `server.js`, `lib/`). Config: 2-space indent, 120 char width, single quotes. The server files are lint-only: the formatter is off for them. `package.json` sets `"type": "commonjs"` so Biome parses `.js` as script and does not flag `'use strict'`.
