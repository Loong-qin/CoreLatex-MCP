import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { projectTools, tools } from '../corelatex-mcp.mjs';

// Standalone checkouts need no dependencies. With a Desktop checkout beside
// this one, compare the public schemas against its actual desktop-mode tools.
const server = new URL('../../CoreLatex-Desktop/server/', import.meta.url);
const source = new URL('src/services/agent/tools.js', server);
const mirror = new URL('mcp/corelatex-mcp.mjs', server);
const extras = {
  list_files: ['directory', 'offset', 'limit'],
  read_file: ['startLine', 'endLine'],
  'run_parallel_edits.tasks[]': ['edits'],
};

function compareSchema(key, actual, builtin) {
  assert.equal(actual.type, builtin.type, key);
  if (builtin.enum) assert.deepEqual(new Set(actual.enum), new Set(builtin.enum), key);
  for (const limit of ['minItems', 'maxItems', 'minimum', 'maximum', 'minLength', 'maxLength']) {
    if (builtin[limit] !== undefined) assert.equal(actual[limit], builtin[limit], key + '.' + limit);
  }
  if (builtin.type === 'array') compareSchema(key + '[]', actual.items, builtin.items);
  if (builtin.type !== 'object') return;
  assert.equal(actual.additionalProperties, false, key);
  assert.deepEqual(new Set(actual.required), new Set(builtin.required), key + '.required');
  const fields = Object.keys(builtin.properties);
  assert.deepEqual(new Set(Object.keys(actual.properties)), new Set([...fields, ...extras[key] ?? []]), key);
  for (const name of fields) compareSchema(key + '.' + name, actual.properties[name], builtin.properties[name]);
}

test('desktop-mode getToolDefinitions has full MCP coverage down to nested optional arguments', {
  skip: !fs.existsSync(source) || !fs.existsSync(new URL('node_modules/', server)),
}, async t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'corelatex-catalog-'));
  const env = { CORELATEX_DESKTOP: '1', CORELATEX_DATA_DIR: data, CORELATEX_RUNTIME_DIR: path.join(data, 'runtime') };
  for (const [key, value] of Object.entries(env)) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    process.env[key] = value;
  }
  t.after(() => {
    assert.equal(path.dirname(data), path.resolve(os.tmpdir()));
    assert.match(path.basename(data), /^corelatex-catalog-[a-z0-9]+$/i);
    fs.rmSync(data, { recursive: true, force: true });
  });
  const { getToolDefinitions } = await import(source);
  const desktop = getToolDefinitions().map(d => d.function);
  const coordinator = ['plan_task_graph', 'run_agent_graph', 'report_progress', 'ask_user'];
  const lifecycle = ['connect_task', 'get_task_context', 'edit_draft', 'finish_task', 'task_status', 'discard_task'];
  const schemas = new Map(tools.map(t => [t.name, t.inputSchema]));
  assert.ok(!schemas.has('install_font'));
  const mcpTools = ['get_editor_context', 'edit_selection', 'inspect_file', 'import_asset'];
  // The stdio client alone resolves the local source. Desktop never gets its path.
  assert.ok(!desktop.some(d => d.name === 'import_asset'));
  assert.deepEqual(new Set(schemas.keys()), new Set([...desktop.map(d => d.name), ...coordinator, ...lifecycle, ...mcpTools, ...projectTools]));
  for (const { name, parameters } of desktop) compareSchema(name, schemas.get(name), parameters);
});

test('the bundled Desktop server matches the distributable file and license byte-for-byte', {
  skip: !fs.existsSync(mirror),
}, () => {
  for (const name of ['corelatex-mcp.mjs', 'LICENSE']) {
    assert.deepEqual(fs.readFileSync(new URL(name, mirror)), fs.readFileSync(new URL('../' + name, import.meta.url)), name);
  }
});
