import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, duplexPair } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assetFormats, corelatexPrompt, corelatexPromptText, desktopExecutable, matchesAssetFormat, projectTools, serve, tools, usesExtendedArguments, validateToolArguments,
} from '../corelatex-mcp.mjs';
import manifest from '../package.json' with { type: 'json' };

const token = randomBytes(32).toString('hex');
const version = '2025-11-25';
const metadata = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};
const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
const initialize = (protocolVersion = version) => request(0, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' },
});
const call = (id, name, args, _meta) => request(id, 'tools/call', { name, arguments: args, _meta });
const wire = (id, tool, args) => ({ id, tool, args, ...(tool === 'connect_task' && { contextPaging: true }) });
const getPrompt = (id, args, _meta) => request(id, 'prompts/get', { name: 'corelatex', arguments: args, _meta });
const goal = { intent: 'repair', goal: '修复编译错误' };
const originalTools = [
  'connect_task', 'get_task_context', 'list_files', 'read_file', 'edit_draft', 'inspect_runtime_resources',
  'compile_and_preview', 'search_tex_packages', 'install_tex_packages', 'finish_task', 'task_status', 'discard_task',
];
const hash = 'e'.repeat(64);
const asset = { localPath: path.join(os.tmpdir(), 'private.pdf'), sha256: hash, targetPath: 'figures/chart.pdf' };
const editorOptions = { includeSelection: true, contextLines: 3, maxChars: 2048 };
const selectedEdit = { selectionId: 'current-selection', replace: '替换此处' };
const directoryPage = { directory: '_workspace/uploads', offset: 0, limit: 100 };
const section = (id, startLine) => ({
  id, label: '核对第 ' + startLine + ' 行', task: '核对术语', scope: [{ path: 'main.tex', startLine, endLine: startLine + 1 }],
});
const branches = [section('a', 1), section('b', 3)];
const edit = { path: 'main.tex', search: '旧词', replace: '新词' };
const graph = {
  scenario: 'edit', summary: '先核对来源再修改', needsSources: true, sourcePaths: ['_workspace/uploads/source.txt'],
  tasks: [
    { taskId: 'source', archetype: 'researcher', objective: '核对来源', readScope: ['_workspace/uploads/source.txt'] },
    { taskId: 'review', archetype: 'reviewer', objective: '核对术语', readScope: ['main.tex'],
      dependsOn: [{ taskId: 'source', requires: 'usable_report' }] },
  ],
};
const extendedCalls = [
  ['get_document_context', {}], ['get_editor_context', editorOptions], ['edit_selection', selectedEdit],
  ['inspect_file', { path: 'figures/chart.pdf', view: 'project' }], ['read_workspace', {}],
  ['list_files', directoryPage],
  ['read_file', { path: 'main.tex', view: 'project', purpose: 'source', offset: 1, limit: 20, find: '术语' }],
  ['view_image', { path: 'figures/chart.pdf', page: 2 }], ['view_image', { path: '_workspace/img.webp' }],
  ['write_file', { path: '_workspace/plot.py', content: 'print("图")' }],
  ['write_file', { path: 'main.tex', content: '保留作者修改', rebase: { projectHash: hash, draftHash: 'd'.repeat(64) } }],
  ['edit_file', { ...edit, baseHash: hash, fixAppliedFor: 'F-1' }],
  ['delete_file', { path: 'figures/old.pdf' }],
  ['copy_to_project', { workspacePath: '_workspace/new.pdf', targetPath: 'figures/new.pdf' }],
  ['import_asset', { ...asset, overwrite: true }],
  ['run_parallel_edits', { tasks: branches }],
  ['run_parallel_edits', { tasks: branches.map((b, i) => ({ ...b, edits: [{ ...edit, search: '旧词' + i }] })) }],
  ['run_in_workspace', { command: 'python plot.py' }], ['run_in_workspace', { workspaceTex: 'check.tex' }],
  ['install_tex_runtime', { version: '2024' }], ['search_tex_packages', {}],
  ['search_tex_packages', { query: 'blindtext.sty', version: 'system' }],
  ['install_tex_packages', { packages: ['blindtext'], version: '2024' }],
  ['install_python_packages', { packages: ['seaborn==0.13.2', 'numpy'] }],
  ['read_skill', { name: 'writer', file: 'style.md, shared/, ../other/core/use.md' }],
  ['run_skill_script', { skill: 'writer', script: 'scripts/check.py', args: '--help' }],
  ['web_search', { query: 'LaTeX', max_results: 5 }], ['web_fetch', { url: 'https://example.org/paper' }],
  ['read_project_memory', { category: 'terminology', query: '核对' }],
  ['save_project_memory', { category: 'fact', title: '结论', content: '已确认内容', pinned: false }],
  ['save_project_memory', { action: 'upsert', id: 1, pinned: true }],
  ['save_project_memory', { action: 'delete', id: 1 }],
  ['plan_task_graph', { scenario: 'diagnose', summary: '检查诊断', agents: ['analyst'], assignments: { analyst: '查看首个错误' } }],
  ['plan_task_graph', graph], ['run_agent_graph', { phase: 'analysis' }],
  ['report_progress', { summary: '正在核对编译结果' }], ['ask_user', { question: '使用哪个术语？', options: ['甲', '乙'] }],
  ['compile_and_preview', { pages: 'all', pagesPerSheet: 6, overviewFrom: 7 }],
  ['compile_and_preview', { pages: 'overview' }], ['compile_and_preview', { overviewFrom: 13 }],
];
const taskNames = [...new Set([...originalTools, ...extendedCalls.map(([name]) => name)])];
const allNames = [...projectTools, ...taskNames];
const fullContext = { taskId: 'task-1', permissions: {
  mode: 'repair', extended: true, tools: taskNames, assetFormats, filePaging: true,
} };
const encode = message => JSON.stringify(message) + '\n';
const failure = reply => {
  assert.equal(reply.result.isError, true);
  return JSON.parse(reply.result.content[0].text).code;
};

function reader(stream) {
  const lines = createInterface({ input: stream })[Symbol.asyncIterator]();
  return async () => {
    const { value } = await lines.next();
    assert.equal(value.includes(token), false, 'credential leaked on stream');
    return JSON.parse(value);
  };
}

function runStdio(frames, env = {}) {
  const vars = { ...process.env, CORELATEX_MCP_AUTOSTART: '0' };
  delete vars.CORELATEX_MCP_TOKEN;
  delete vars.CORELATEX_MCP_PROFILE;
  delete vars.CORELATEX_MCP_PROFILE_DIR;
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('../corelatex-mcp.mjs', import.meta.url))], {
    env: { ...vars, ...env }, input: frames.map(encode).join(''), encoding: 'utf8', timeout: 5000,
  });
  assert.ok(!(child.stdout + child.stderr).includes(token), 'credential leaked on stdio');
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  return child.stdout.trimEnd().split('\n').map(line => JSON.parse(line));
}

// Both halves are streams. The mock has to prove possession of the actual
// test token, exactly like Desktop, before it can read any tool requests.
function client(t, credential = token, options = {}) {
  const input = new PassThrough(), output = new PassThrough(), pipes = [];
  const next = reader(output);
  const stop = serve({
    input, output, token: credential,
    dial(path) {
      options.beforeDial?.();
      const hash = createHash('sha256').update(token).digest('hex').slice(0, 32);
      assert.equal(path, '\\\\.\\pipe\\CoreLatex-MCP-' + hash);
      const [socket, peer] = duplexPair();
      pipes.push({ socket, peer, read: reader(peer), send: value => peer.write(encode(value)) });
      return socket;
    },
    ...options,
  });
  t.after(() => {
    stop();
    output.destroy();
    for (const { peer } of pipes) peer.destroy();
  });
  const send = (...frames) => input.write(frames.map(encode).join(''));
  async function init(revision) {
    send(initialize(revision), request(undefined, 'notifications/initialized'));
    return (await next()).result;
  }
  return { input, output, next, send, init, pipes };
}

async function authenticate(c, capabilities) {
  const pipe = c.pipes.at(-1);
  const hello = await pipe.read();
  assert.deepEqual(hello, { hello: 1, nonce: hello.nonce });
  assert.match(hello.nonce, /^[a-f0-9]{64}$/);
  const nonce = randomBytes(32).toString('hex');
  const mac = role => createHmac('sha256', token).update([role, hello.nonce, nonce].join(':')).digest('hex');
  pipe.send({ nonce, proof: mac('server') });
  assert.deepEqual(await pipe.read(), { proof: mac('client') });
  pipe.send({ ready: true, ...capabilities });
  return pipe;
}

async function handshake(c, id = 1, meta, args = goal, result = { taskId: 'task-1' }, capabilities) {
  c.send(call(id, 'connect_task', args, meta));
  const pipe = await authenticate(c, capabilities);
  const first = await pipe.read();
  assert.deepEqual(first, wire(first.id, 'connect_task', args));
  pipe.send({ id: first.id, result });
  const response = await c.next();
  assert.equal(response.id, id);
  if ((args.projectName && args.projectName !== result.project?.name) || (args.projectId && args.projectId !== result.project?.publicId) ||
      (result.intent !== undefined && result.intent !== args.intent)) assert.equal(failure(response), 'PROJECT_SCOPE');
  else assert.deepEqual(response.result.structuredContent, result);
  return pipe;
}

test('an older desktop cannot silently use another project when the user explicitly named one', async t => {
  const c = client(t);
  await c.init();
  const args = { ...goal, projectName: '指定稿件' };
  const first = await handshake(c, 1, undefined, args, { project: { name: '另一篇' } });
  assert.ok(first.socket.destroyed);
  await handshake(c, 2, undefined, args, { project: { name: args.projectName } });
});

const projectsEnabled = { projectTools: true };
const projectChanges = ['rename_project', 'archive_project', 'unarchive_project', 'delete_project', 'restore_project'];
const paper = { projectId: 'paper-1', name: '论文' };
const other = { projectId: 'paper-2', name: '论文' };
const catalogue = {
  scope: 'follow', workspaceReady: true, extended: false, manageProjects: true,
  projects: [paper, other].map(p => ({ ...p, open: false, active: false })), total: 2, nextOffset: null,
};
const pinned = { ...fullContext, project: { publicId: paper.projectId, name: paper.name }, scope: 'follow', intent: 'repair',
  permissions: { ...fullContext.permissions, tools: allNames, manageProjects: true } };
const receipt = { ...paper, source: 'published', path: 'Downloads/论文.pdf', fileName: '论文.pdf', bytes: 40 };
const zip = { ...receipt, fileName: '论文.zip', path: 'Downloads/论文.zip', source: 'project', includeWorkspace: false };
const details = { ...paper, archived: false, deleted: false };

test('project operations validate selectors, bounds and closed schemas before authenticating', async t => {
  const c = client(t);
  await c.init();
  const invalid = [
    ['list_projects', { query: 'x'.repeat(121) }], ['list_projects', { limit: 0 }], ['list_projects', { limit: 101 }],
    ['list_projects', { view: 'deleted' }], ['create_project', { name: ' ' }], ['create_project', { name: 'x'.repeat(121) }],
    ['create_project', { name: 'x', projectId: 'y' }], ['rename_project', { projectId: 'x' }], ['rename_project', { newName: 'x' }],
    ['list_projects', { offset: -1 }], ['list_projects', { offset: 0.5 }], ['list_projects', { projectId: 'x' }],
    ['export_project', { includeWorkspace: 1 }], ['export_project', { path: token }],
    ['download_pdf', { source: 'draft' }], ['download_pdf', { includeWorkspace: true }],
    ['open_project', { manageProjects: true }], ['close_project', { force: true }],
  ];
  for (const name of ['connect_task', ...projectTools.filter(n => !['list_projects', 'create_project'].includes(n))]) {
    const required = name === 'connect_task' ? goal : name === 'rename_project' ? { newName: '改名' } : {};
    for (const args of [{ projectId: 2 }, { projectId: ' ' }, { projectId: 'x'.repeat(129) },
      { projectName: ' ' }, { projectName: 'x'.repeat(121) }, { projectId: 'x', projectName: token }])
      invalid.push([name, { ...required, ...args }]);
    if (projectChanges.includes(name)) invalid.push([name, required]);
    else assert.equal(validateToolArguments(name, required), undefined);
    for (const args of [{ projectId: 'x'.repeat(128) }, { projectName: 'x'.repeat(120) }])
      assert.equal(validateToolArguments(name, { ...required, ...args }), undefined);
  }
  assert.equal(validateToolArguments('list_projects', { query: 'x'.repeat(120), limit: 100, offset: 0 }), undefined);
  for (const [name, args] of invalid) {
    c.send(call(1, name, args));
    assert.equal(failure(await c.next()), 'INVALID_ARGUMENTS', name);
  }
  assert.equal(c.pipes.length, 0);
});

test('each project tool can authenticate first, without binding a task or replaying calls', async t => {
  const steps = [
    ['list_projects', { query: '论文', offset: 0, limit: 2, view: 'all' }, catalogue],
    ['get_project', { projectId: paper.projectId }, details],
    ['create_project', { name: paper.name }, details],
    ['rename_project', { projectName: '旧标题', newName: ' 论文 ' }, details],
    ['archive_project', { projectId: paper.projectId }, { ...details, archived: true }],
    ['unarchive_project', { projectId: paper.projectId }, details],
    ['delete_project', { projectId: paper.projectId }, { ...details, deleted: true, archived: true }],
    ['restore_project', { projectId: paper.projectId }, { ...details, archived: true }],
    ['open_project', { projectId: paper.projectId }, { ...paper, active: true, open: true, changed: true }],
    ['close_project', { projectName: '唯一项目' }, { ...paper, name: '唯一项目', active: false, open: false, changed: true }],
    ['export_project', { includeWorkspace: true }, { ...zip, includeWorkspace: true }],
    ['download_pdf', {}, receipt],
  ];
  for (const _meta of [undefined, metadata]) for (const [name, args, result] of steps) {
    const c = client(t);
    if (!_meta) await c.init();
    c.send(call('operation', name, args, _meta));
    const p = await authenticate(c, projectsEnabled);
    assert.deepEqual(await p.read(), wire(1, name, args));
    p.send({ id: 1, result });
    const response = await c.next();
    assert.equal(response.id, 'operation');
    assert.equal(response.result.resultType, _meta ? 'complete' : undefined);
    assert.equal(response.result.isError, false);
    assert.deepEqual(response.result.structuredContent, result);
    assert.deepEqual(response.result.content, [{ type: 'text', text: JSON.stringify(result) }]);
    for (const [tool, input] of [['get_task_context'], ['task_status'], ['list_files'], ['edit_selection', selectedEdit]]) {
      c.send(call('unbound', tool, input, _meta));
      assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
    }
    c.send(call('denied', 'export_project', {}, _meta));
    assert.deepEqual(await p.read(), wire(2, 'export_project', {}));
    p.send({ id: 2, error: { code: 'PROJECT_MANAGEMENT_REQUIRED', message: '无管理权限' } });
    const denied = await c.next();
    assert.equal(denied.result.resultType, _meta ? 'complete' : undefined);
    assert.equal(failure(denied), 'PROJECT_MANAGEMENT_REQUIRED');
    assert.equal(c.pipes.length, 1);
  }
});

test('no active tab can be recovered by discovery and explicit ID on the same authenticated connection', async t => {
  const c = client(t);
  await c.init();
  c.send(call(1, 'connect_task', goal), call(2, 'export_project'), call(3, 'list_projects'));
  const p = await authenticate(c, projectsEnabled);
  assert.deepEqual(await p.read(), wire(1, 'connect_task', goal));
  p.send({ id: 1, error: { code: 'NO_ACTIVE_PROJECT', message: '未选中项目' } });
  assert.equal(failure(await c.next()), 'NO_ACTIVE_PROJECT');
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.deepEqual(await p.read(), wire(2, 'list_projects', {}));
  p.send({ id: 2, result: catalogue });
  assert.deepEqual((await c.next()).result.structuredContent, catalogue);
  const target = { projectId: paper.projectId };
  for (const [id, name, args, result, sent = args] of [
    [3, 'open_project', target, { ...paper, active: true, open: true, changed: true }],
    [4, 'export_project', {}, zip],
    [5, 'connect_task', { ...goal, ...target }, pinned],
    [6, 'open_project', { projectId: other.projectId }, { ...other, open: true, active: true, changed: true }],
    [7, 'list_projects', {}, { ...catalogue, permissions: { tools: [] } }],
    [8, 'download_pdf', { source: 'preview' }, { ...receipt, source: 'preview' }, { ...target, source: 'preview' }],
    [9, 'download_pdf', { source: 'published' }, receipt, { ...target, source: 'published' }],
    [10, 'export_project', {}, zip, target],
    [11, 'export_project', { projectId: other.projectId }, { ...zip, ...other }],
    [12, 'edit_selection', selectedEdit, { staged: true }],
    [13, 'get_task_context', {}, pinned],
    [14, 'finish_task', { summary: '核对完成' }, { state: 'completed' }],
    [15, 'download_pdf', {}, { ...receipt, ...other }],
    [16, 'export_project', {}, { ...zip, ...other }],
    [17, 'task_status', {}, { taskId: pinned.taskId, state: 'completed' }],
  ]) {
    c.send(call('request-' + id, name, args));
    assert.deepEqual(await p.read(), wire(id, name, sent));
    p.send({ id, result });
    assert.deepEqual((await c.next()).result.structuredContent, result);
  }
  assert.equal(c.pipes.length, 1);
});

test('legacy acknowledgements never receive a new selector or project operation and still allow legacy calls', async t => {
  const c = client(t);
  await c.init();
  c.send(call(1, 'list_projects'));
  const p = await authenticate(c);
  assert.equal(failure(await c.next()), 'DESKTOP_UPDATE_REQUIRED');
  for (const name of projectTools.slice(1)) {
    const args = name === 'create_project' ? { name: '项目' } : { projectId: paper.projectId, ...(name === 'rename_project' && { newName: '项目' }) };
    c.send(call(2, name, args));
    assert.equal(failure(await c.next()), 'DESKTOP_UPDATE_REQUIRED');
  }
  c.send(call(3, 'connect_task', { ...goal, projectId: paper.projectId }), call(4, 'list_files'), call(5, 'connect_task', goal));
  assert.equal(failure(await c.next()), 'DESKTOP_UPDATE_REQUIRED');
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.deepEqual(await p.read(), wire(1, 'connect_task', goal));
  p.send({ id: 1, result: fullContext });
  assert.deepEqual((await c.next()).result.structuredContent, fullContext);
  assert.equal(c.pipes.length, 1);
});

test('a read task retains its restrictions and project state receipts must match the requested transition', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, { ...goal, intent: 'read' }, {
    ...pinned, intent: 'read', permissions: { ...pinned.permissions, mode: 'read' },
  }, projectsEnabled);
  const target = { projectId: paper.projectId };
  c.send(call(2, 'delete_project', target), call(3, 'finish_task', { summary: '已核对' }));
  assert.equal(failure(await c.next()), 'READ_ONLY');
  assert.equal((await p.read()).tool, 'finish_task');
  p.send({ id: 2, result: { state: 'completed' } });
  assert.equal((await c.next()).result.isError, false);
  for (const [id, name, args, code] of [
    [3, 'rename_project', { ...target, newName: '新名' }, 'PROJECT_SCOPE'],
    [4, 'archive_project', target, 'INVALID_RESPONSE'],
    [5, 'delete_project', target, 'INVALID_RESPONSE'],
  ]) {
    c.send(call('change-' + id, name, args));
    assert.deepEqual(await p.read(), wire(id, name, args));
    p.send({ id, result: details });
    assert.equal(failure(await c.next()), code);
  }
});

test('wrong project identity, source or response ID cannot produce a successful receipt', async t => {
  const c = client(t);
  await c.init();
  const wrong = await handshake(c, 1, undefined, { ...goal, projectId: other.projectId }, pinned, projectsEnabled);
  assert.ok(wrong.socket.destroyed);
  const p = await handshake(c, 2, undefined, goal, pinned, projectsEnabled);
  for (const [id, name, args, result] of [
    [3, 'download_pdf', { source: 'preview' }, receipt],
    [4, 'download_pdf', {}, { ...receipt, ...other }],
    [5, 'open_project', { projectId: other.projectId }, paper],
    [6, 'list_projects', {}, { ...catalogue, scope: 'project' }],
  ]) {
    c.send(call(id, name, args));
    assert.deepEqual(await p.read(), wire(id, name, name === 'download_pdf' ? { ...args, projectId: paper.projectId } : args));
    p.send({ id, result });
    assert.equal(failure(await c.next()), 'PROJECT_SCOPE');
    assert.equal(p.socket.destroyed, false);
  }
  c.send(call(7, 'export_project'), call(8, 'edit_selection', selectedEdit));
  assert.deepEqual(await p.read(), wire(7, 'export_project', { projectId: paper.projectId }));
  p.send({ id: 8, result: receipt });
  assert.equal(failure(await c.next()), 'CONNECTION_LOST');
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.equal(p.socket.destroyed, true);
});

test('cancelling a project operation drains its receipt without discarding a draft', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, pinned, projectsEnabled);
  c.send(call(2, 'open_project', { projectId: other.projectId }), call(3, 'get_task_context'));
  assert.deepEqual(await p.read(), wire(2, 'open_project', { projectId: other.projectId }));
  c.send(request(undefined, 'notifications/cancelled', { requestId: 2 }));
  assert.equal(p.socket.destroyed, false);
  p.send({ id: 2, result: { ...other, active: true, open: true, changed: true } });
  assert.deepEqual(await p.read(), wire(3, 'get_task_context', {}));
  p.send({ id: 3, result: pinned });
  assert.deepEqual((await c.next()).result.structuredContent, pinned);
  assert.equal(c.pipes.length, 1);
});

test('Windows discovery accepts only an installed layout or the host of the embedded runtime', () => {
  const local = 'C:\\Users\\user\\AppData\\Local';
  const bundled = 'D:\\便携版\\CoreLatex';
  const installed = 'E:\\安装 目录\\CoreLatex';
  const runtime = bundled + '\\runtime\\node\\node.exe';
  const external = 'C:\\Program Files\\nodejs\\node.exe';
  const regular = name => !name.endsWith('.corelatex-install') || !name.startsWith(bundled);
  const find = (root, localAppData, node = external) => desktopExecutable(root, localAppData, node, regular);
  assert.equal(find(installed, local, runtime), installed + '\\CoreLatex.exe');
  assert.equal(find(undefined, local, runtime), bundled + '\\CoreLatex.exe');
  assert.equal(find(undefined, local), local + '\\Programs\\CoreLatex\\CoreLatex.exe');
  assert.equal(find(bundled), undefined); // No installation marker and not our runtime.
  for (const root of ['relative', 'Z:', '\\\\server\\share', 'C:\\x\\..\\bad', 'C:\\root.\\bad', 'C:\\x:alternate', 'C:\\x\nbad']) {
    assert.equal(find(root), undefined, root);
  }
  assert.equal(desktopExecutable(installed, undefined, external, file => !file.endsWith('desktop.mjs')), undefined);
  assert.equal(desktopExecutable(installed, undefined, external, file => !file.endsWith('CoreLatex.exe')), undefined);
});

const follow = { token: undefined, env: { CORELATEX_MCP_PROFILE: 'active' } };
const absent = () => { throw Object.assign(new Error('no such pipe'), { code: 'ENOENT' }); };

test('a follow profile refuses a mismatched fixed grant before sending the first management request', async t => {
  const c = client(t, token, { ...follow, readProfile: () => token });
  await c.init();
  c.send(call(1, 'delete_project', { projectId: paper.projectId }));
  const p = await authenticate(c, { ...projectsEnabled, scope: 'project' });
  assert.equal(failure(await c.next()), 'PROJECT_SCOPE');
  assert.ok(p.socket.destroyed);
});

test('discovery, prompts, validation errors and unbound task calls cannot launch Desktop', async t => {
  let probes = 0;
  const c = client(t, token, { ...follow, readProfile: () => { probes++; }, startDesktop: () => { probes++; } });
  await c.init();
  c.send(request(1, 'tools/list'), request(2, 'prompts/list'), getPrompt(3),
    request(4, 'server/discover', { _meta: metadata }), call(5, 'open_project', { exe: token }),
    call(6, 'list_files'), call(7, 'connect_task', { ...goal, projectId: ' ' }));
  for (let i = 1; i <= 4; i++) assert.equal((await c.next()).id, i);
  const errors = [await c.next(), await c.next(), await c.next()];
  assert.deepEqual(Object.fromEntries(errors.map(r => [r.id, failure(r)])),
    { 5: 'INVALID_ARGUMENTS', 6: 'CONNECT_REQUIRED', 7: 'INVALID_ARGUMENTS' });
  assert.equal(probes, 0);
  assert.equal(c.pipes.length, 0);
});

test('cold startup re-reads the active profile and waits for the window before sending one operation', { timeout: 4000 }, async t => {
  let starts = 0, reads = 0, dials = 0;
  const ready = Promise.withResolvers();
  const c = client(t, token, {
    ...follow, readProfile() { if (++reads > 1) return token; },
    startDesktop() { starts++; return 'started'; },
    beforeDial() { if (++dials === 2) ready.resolve(); },
  });
  await c.init();
  c.send(call(1, 'create_project', { name: paper.name }), call(2, 'list_projects'));
  await setImmediate();
  const waiting = await authenticate(c, { ...projectsEnabled, workspaceReady: false });
  await ready.promise;
  assert.ok(waiting.socket.destroyed);
  const p = await authenticate(c, { ...projectsEnabled, workspaceReady: true });
  assert.deepEqual(await p.read(), wire(1, 'create_project', { name: paper.name }));
  p.send({ id: 1, result: details });
  assert.deepEqual((await c.next()).result.structuredContent, details);
  assert.deepEqual(await p.read(), wire(2, 'list_projects', {}));
  p.send({ id: 2, result: catalogue });
  assert.deepEqual((await c.next()).result.structuredContent, catalogue);
  assert.equal(starts, 1);
  assert.equal(reads, 3);
});

test('a fixed token waits for a missing pipe, never reads a follow credential and never replays a lost tool', async t => {
  let starts = 0, dials = 0, reads = 0;
  const c = client(t, token, {
    env: follow.env, readProfile() { reads++; }, beforeDial() { if (++dials === 1) absent(); },
    startDesktop() { starts++; return 'started'; },
  });
  await c.init();
  c.send(call(1, 'connect_task', goal));
  await setImmediate();
  const p = await authenticate(c, projectsEnabled);
  assert.deepEqual(await p.read(), wire(1, 'connect_task', goal));
  p.send({ id: 1, result: { ...pinned, scope: 'project' } });
  assert.equal((await c.next()).result.isError, false);
  c.send(call(2, 'rename_project', { projectId: paper.projectId, newName: '新版' }));
  assert.equal((await p.read()).tool, 'rename_project');
  p.peer.end();
  assert.equal(failure(await c.next()), 'CONNECTION_LOST');
  assert.deepEqual({ starts, dials, reads }, { starts: 1, dials: 2, reads: 0 });
});

test('a running app without a grant, failed startup and revoked tokens never cause a launch loop', async t => {
  for (const [state, code] of [['running', 'PROFILE_UNAVAILABLE'], ['missing', 'DESKTOP_NOT_FOUND'],
    ['error', 'DESKTOP_START_FAILED'], ['started', 'DESKTOP_START_TIMEOUT']]) {
    let probes = 0;
    const c = client(t, token, {
      ...follow, startupTimeout: 5, readProfile: () => state === 'started' ? token : undefined,
      beforeDial: absent, startDesktop() { probes++; if (state === 'error') throw new Error(token); return state; },
    });
    await c.init();
    c.send(call(1, 'list_projects'), call(2, 'list_projects'));
    assert.equal(failure(await c.next()), code);
    assert.equal(failure(await c.next()), state === 'started' ? 'CONNECTION_FAILED' : 'PROFILE_UNAVAILABLE');
    assert.equal(probes, 1);
    assert.equal(c.pipes.length, 0);
  }
});

test('startup is skipped for an invalid credential, a failed proof and an explicit opt-out', async t => {
  let starts = 0;
  const startDesktop = () => { starts++; return 'missing'; };
  const invalid = client(t, 'bad', { startDesktop, env: follow.env });
  invalid.send(call(1, 'list_projects', {}, metadata));
  assert.equal(failure(await invalid.next()), 'INVALID_TOKEN');
  const disabled = client(t, token, { env: { CORELATEX_MCP_AUTOSTART: '0' }, beforeDial: absent, startDesktop });
  disabled.send(call(2, 'list_projects', {}, metadata));
  assert.equal(failure(await disabled.next()), 'CONNECTION_FAILED');
  const bad = client(t, token, { env: {}, startDesktop });
  bad.send(call(3, 'get_project', {}, metadata));
  const p = bad.pipes[0];
  assert.equal((await p.read()).hello, 1);
  p.send({ nonce: hash, proof: hash });
  assert.equal(failure(await bad.next()), 'CONNECTION_FAILED');
  assert.ok(p.socket.destroyed);
  assert.equal(starts, 0);
});

test('cancelling during startup prevents the queued tool from reaching any pipe', async t => {
  let aborted = false;
  const c = client(t, token, { ...follow, readProfile: () => undefined, startDesktop(signal) {
    return new Promise(resolve => signal.addEventListener('abort', () => { aborted = true; resolve('started'); }));
  } });
  await c.init();
  c.send(call(1, 'create_project', { name: paper.name }),
    request(undefined, 'notifications/cancelled', { requestId: 1 }), call(2, 'task_status'));
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.ok(aborted);
  assert.equal(c.pipes.length, 0);
});

test('profile discovery requires opt-in and never overrides an explicit credential', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corelatex-discovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const frames = [initialize(), call(1, 'connect_task', goal)];
  const error = env => failure(runStdio(frames, { CORELATEX_MCP_PROFILE_DIR: dir, ...env }).at(-1));
  const auto = { CORELATEX_MCP_PROFILE: 'active' };
  const file = path.join(dir, 'active.json');
  assert.equal(error(auto), 'PROFILE_UNAVAILABLE');
  fs.writeFileSync(file, JSON.stringify({ version: 2, token }));
  assert.equal(error(auto), 'PROFILE_UNAVAILABLE');
  fs.writeFileSync(file, JSON.stringify({ version: 1, token }));
  assert.equal(error({}), 'INVALID_TOKEN');
  assert.equal(error({ ...auto, CORELATEX_MCP_TOKEN: 'bad' }), 'INVALID_TOKEN');
});

test('the standalone file negotiates legacy stdio and exits on EOF, with no non-protocol output', () => {
  const frames = [initialize(), request(undefined, 'notifications/initialized'), request('tools', 'tools/list'),
    request(2, 'ping'), call(3, 'connect_task', goal)];
  const responses = runStdio(frames, { CORELATEX_MCP_TOKEN: '' });
  assert.deepEqual(responses.map(r => r.id), [0, 'tools', 2, 3]);
  const [init, list, ping, error] = responses;
  assert.equal(init.result.protocolVersion, version);
  assert.equal(init.result.serverInfo.version, manifest.version);
  assert.deepEqual(init.result.capabilities, { tools: {}, prompts: {} });
  for (const marker of ['/corelatex', '自然语言', 'permissions', 'get_task_context', 'contextPages', '压缩', 'compile_and_preview', 'missingFiles', 'finish_task', 'review_ready', '逐条',
    'run_agent_graph', 'ask_user', 'import_asset', 'Get-FileHash', 'ToLowerInvariant', 'Base64',
    'get_editor_context', 'edit_selection', 'inspect_file', 'permissions.assetFormats']) {
    assert.ok(init.result.instructions.includes(marker), marker);
  }
  assert.deepEqual(ping.result, {});
  assert.equal(failure(error), 'INVALID_TOKEN');
  assert.equal(manifest.version, '0.7.0');
  assert.deepEqual(projectTools, ['list_projects', 'get_project', 'create_project', ...projectChanges, 'open_project', 'close_project', 'export_project', 'download_pdf']);
  assert.equal(allNames.length, 49);
  assert.deepEqual(list.result.tools.map(t => t.name), allNames);
  assert.ok(list.result.tools.every(t => t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false));
});

test('only modern discovery and list responses carry the required catalogue cache policy', () => {
  for (const _meta of [undefined, metadata]) {
    const replies = runStdio([
      _meta ? request(1, 'server/discover', { _meta }) : initialize(),
      request(2, 'tools/list', { _meta }), request(3, 'prompts/list', { _meta }),
      getPrompt(4, { task: 'Private' }, _meta),
    ]);
    assert.equal(replies.length, 4);
    for (const { id, result } of replies) {
      const catalogue = !!_meta && id !== 4;
      assert.equal(result.ttlMs, catalogue ? 0 : undefined);
      assert.equal(result.cacheScope, catalogue ? 'private' : undefined);
    }
  }
});

test('modern stdio prompt discovery and rendering are independent of credentials and active projects', () => {
  const args = { task: '只检查交叉引用', projectName: '指定稿件' };
  const frames = [request(1, 'server/discover', { _meta: metadata }), request(2, 'prompts/list', { _meta: metadata }),
    getPrompt(3, args, metadata), getPrompt(4, undefined, metadata)];
  const replies = runStdio(frames);
  assert.deepEqual(replies.map(r => r.id), [1, 2, 3, 4]);
  const [discovery, list, named, empty] = replies.map(r => r.result);
  assert.equal(discovery._meta['io.modelcontextprotocol/serverInfo'].version, manifest.version);
  assert.deepEqual(discovery.capabilities.prompts, {});
  assert.deepEqual(list.prompts, [corelatexPrompt]);
  assert.equal(named.messages[0].content.text, corelatexPromptText(args));
  assert.equal(empty.messages[0].content.text, corelatexPromptText());
  assert.deepEqual(runStdio(frames, { CORELATEX_MCP_TOKEN: token }), replies);
  const dir = path.join(os.tmpdir(), 'corelatex-absent-' + randomBytes(8).toString('hex'));
  assert.deepEqual(runStdio(frames, { CORELATEX_MCP_PROFILE: 'active', CORELATEX_MCP_PROFILE_DIR: dir }), replies);
  assert.ok(!fs.existsSync(dir));
});

test('modern metadata works without initialize and is checked on every request', async t => {
  const c = client(t);
  c.send(request(1, 'server/discover', { _meta: metadata }),
    request(2, 'tools/list', { _meta: { ...metadata, 'io.modelcontextprotocol/protocolVersion': 'unknown' } }),
    request(3, 'server/discover'), request(4, 'tools/list', { _meta: metadata }));
  const result = (await c.next()).result;
  assert.equal(result.resultType, 'complete');
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, manifest.name);
  assert.deepEqual(result.capabilities, { tools: {}, prompts: {} });
  assert.ok(result.supportedVersions.includes(metadata['io.modelcontextprotocol/protocolVersion']));
  assert.equal((await c.next()).error.code, -32022);
  assert.equal((await c.next()).error.code, -32602);
  assert.deepEqual((await c.next()).result.tools.map(t => t.name), allNames);
  assert.equal(c.pipes.length, 0);
  await handshake(c, 5, metadata);
});

test('legacy and modern clients can use the same optional /corelatex prompt without a desktop connection', async t => {
  const task = '  只检查表格里的 \\ref{tab:one}。\n  不要改稿。  ';
  const projectName = '论文 "A"\n第二稿';
  for (const _meta of [undefined, metadata]) {
    const c = client(t);
    if (!_meta) await c.init();
    c.send(request(1, 'prompts/list', { _meta }), getPrompt(2, undefined, _meta),
      getPrompt(3, { task: ' \n', projectName: '' }, _meta), getPrompt(4, { task, projectName }, _meta),
      getPrompt(5, { projectName }, _meta));
    const list = (await c.next()).result;
    assert.deepEqual(list.prompts, [corelatexPrompt]);
    assert.equal(list.nextCursor, undefined);
    const [prompt] = list.prompts;
    assert.equal(prompt.name, 'corelatex');
    assert.deepEqual(prompt.arguments.map(a => [a.name, a.required]), [['task', false], ['projectName', false], ['projectId', false]]);
    const empty = (await c.next()).result;
    assert.equal(empty.description, prompt.description);
    assert.deepEqual(empty.messages, [{ role: 'user', content: { type: 'text', text: corelatexPromptText() } }]);
    for (const marker of ['$corelatex', '/corelatex', '自然语言', '询问', '安装', 'connect_task', 'goal', 'read', 'repair', '省略 projectName',
      ...projectTools, 'projectId', 'manageProjects', 'includeWorkspace', 'published', 'preview',
      'project.name', 'scope', 'taskId', 'permissions.tools', 'finish_task', 'review_ready']) {
      assert.ok(empty.messages[0].content.text.includes(marker), marker);
    }
    const guide = empty.messages[0].content.text;
    for (const name of projectTools) assert.ok(guide.indexOf(name) < guide.indexOf('connect_task'), name);
    assert.deepEqual((await c.next()).result, empty);
    const filled = (await c.next()).result;
    for (const result of [list, empty, filled]) {
      assert.equal(result.resultType, _meta ? 'complete' : undefined);
      assert.equal(result._meta?.['io.modelcontextprotocol/serverInfo'].name, _meta ? manifest.name : undefined);
    }
    const named = (await c.next()).result.messages[0].content.text;
    assert.ok(named.startsWith(corelatexPromptText()));
    assert.ok(named.includes(JSON.stringify(projectName)));
    assert.ok(!named.includes(projectName));
    assert.ok(filled.messages[0].content.text.startsWith(named));
    assert.ok(filled.messages[0].content.text.endsWith('\n' + task));
    assert.equal(c.pipes.length, 0);
  }
});

test('prompt validation uses JSON-RPC errors without reflecting private values or accepting tool parameters', async t => {
  const c = client(t);
  c.send(getPrompt(1));
  assert.equal((await c.next()).error.code, -32600);
  await c.init();
  const invalid = [null, [], { task: 1 }, { task: '\0' }, { task: '\ud800' }, { task: 'a'.repeat(8001) },
    { projectName: [] }, { projectName: 'a'.repeat(121) }, { projectId: 1 }, { projectId: 'a'.repeat(129) },
    { projectName: token, projectId: 'x' }, { intent: 'repair' }, { [token]: 'private' }, { token }];
  const requests = [request(2, 'prompts/get', { name: token }), request(3, 'prompts/list', { cursor: token }),
    ...invalid.map((args, i) => getPrompt(i + 4, args))];
  c.send(...requests);
  for (const { id } of requests) {
    const reply = await c.next();
    assert.equal(reply.id, id);
    assert.equal(reply.error.code, -32602);
  }
  c.send(getPrompt('valid', { task: 'a'.repeat(8000), projectName: 'b'.repeat(120) }));
  assert.ok((await c.next()).result.messages[0].content.text.endsWith('a'.repeat(8000)));
  c.send(getPrompt('by-id', { projectName: ' ', projectId: 'c'.repeat(128) }));
  assert.ok((await c.next()).result.messages[0].content.text.includes(JSON.stringify('c'.repeat(128))));
  assert.equal(c.pipes.length, 0);
});

test('getting a prompt for another project neither waits for a tool nor changes the current task', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, fullContext);
  c.send(call(2, 'list_files'), getPrompt(3, { task: '检查引用', projectName: '另一篇论文' }), call(4, 'get_document_context'));
  assert.deepEqual(await p.read(), { id: 2, tool: 'list_files', args: {} });
  const prompt = await c.next();
  assert.equal(prompt.id, 3);
  assert.ok(prompt.result.messages[0].content.text.endsWith('检查引用'));
  p.send({ id: 2, result: { files: [] } });
  assert.equal((await c.next()).id, 2);
  assert.deepEqual(await p.read(), { id: 3, tool: 'get_document_context', args: {} });
  p.send({ id: 3, result: { path: 'main.tex' } });
  assert.equal((await c.next()).result.structuredContent.path, 'main.tex');
  assert.equal(c.pipes.length, 1);
});

test('rejects malformed requests and unsupported actions without opening a pipe', async t => {
  const c = client(t);
  c.input.write('{\n[]\n');
  c.send(call(1, 'connect_task', goal));
  for (const code of [-32700, -32600, -32600]) assert.equal((await c.next()).error.code, code);
  assert.equal((await c.init('unsupported')).protocolVersion, version);
  c.send(request(undefined, 'tools/call', { name: 'connect_task', arguments: goal }),
    request(2, 'shell'), call(3, 'approve_changes'), call(4, 'connect_task', null));
  for (const code of [-32601, -32602, -32602]) assert.equal((await c.next()).error.code, code);
  const invalid = [
    ['connect_task', { ...goal, projectName: '   ' }], ['connect_task', { ...goal, projectName: 'a'.repeat(121) }],
    ['connect_task', { ...goal, token }], ['connect_task', { intent: 'admin', goal: 'test' }],
    ['connect_task', { ...goal, goal: 'a'.repeat(8001) }], ['read_file', { path: '../main.tex' }],
    ['read_file', { path: 'main.tex', startLine: 7, endLine: 5 }], ['read_file', { path: 'main.tex', startLine: 0 }],
    ['edit_draft', { path: 'a.tex', search: 'a', replace: 'b' }],
    ['edit_draft', { path: 'a.tex', search: 'a', replace: 'b', version: 'new' }],
    ['install_tex_packages', { packages: [] }], ['install_tex_packages', { packages: [null] }],
    ['install_tex_packages', { packages: Array(31).fill('a') }], ['compile_and_preview', { pages: '1'.repeat(201) }],
    ['compile_and_preview', { dpi: 200 }], ['compile_and_preview', { pages: 'invalid' }],
    ['finish_task', { summary: '   ' }], ['task_status', { projectId: 'other' }],
  ];
  for (const [name, args] of invalid) {
    c.send(call(5, name, args));
    assert.equal(failure(await c.next()), 'INVALID_ARGUMENTS');
  }
  c.send(call(6, 'list_files'));
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.equal(c.pipes.length, 0);
});

test('tools/list declares closed input schemas, matching every tested argument and role', async t => {
  const c = client(t);
  await c.init();
  c.send(request(1, 'tools/list'));
  const list = (await c.next()).result.tools;
  assert.deepEqual(list, tools);
  const check = schema => {
    if (schema.type === 'array') return check(schema.items);
    if (schema.type !== 'object') return;
    assert.equal(schema.additionalProperties, false);
    assert.ok(schema.required.every(k => Object.hasOwn(schema.properties, k)));
    Object.values(schema.properties).forEach(check);
  };
  const originals = {
    list_projects: ['query', 'offset', 'limit', 'view'], get_project: ['projectId', 'projectName'], create_project: ['name'],
    ...Object.fromEntries(projectChanges.map(name => [name, ['projectId', 'projectName']])),
    rename_project: ['projectId', 'projectName', 'newName'], open_project: ['projectId', 'projectName'], close_project: ['projectId', 'projectName'],
    export_project: ['projectId', 'projectName', 'includeWorkspace'], download_pdf: ['projectId', 'projectName', 'source'],
    connect_task: ['intent', 'goal', 'projectName', 'projectId'], get_task_context: ['cursor'], read_file: ['path', 'startLine', 'endLine'],
    edit_draft: ['path', 'search', 'replace', 'version'], compile_and_preview: ['pages', 'dpi'],
    search_tex_packages: ['query'], install_tex_packages: ['packages'], finish_task: ['summary'], task_status: ['taskId'],
  };
  for (const { name, inputSchema, description } of list) {
    const parameters = new Set(originals[name] ?? []);
    for (const [tool, args] of extendedCalls) if (tool === name) Object.keys(args).forEach(key => parameters.add(key));
    assert.deepEqual(new Set(Object.keys(inputSchema.properties)), parameters, name);
    assert.ok(description.trim().length > 0);
    check(inputSchema);
  }
  const fields = name => list.find(t => t.name === name).inputSchema.properties;
  for (const name of projectTools) {
    const { inputSchema, annotations } = list.find(t => t.name === name);
    assert.deepEqual(inputSchema.required, name === 'create_project' ? ['name'] : name === 'rename_project' ? ['newName'] : []);
    assert.deepEqual(annotations, { readOnlyHint: ['list_projects', 'get_project'].includes(name), openWorldHint: false });
  }
  assert.equal(fields('export_project').includeWorkspace.default, false);
  assert.equal(fields('list_projects').view.default, 'active');
  assert.deepEqual(fields('list_projects').view.enum, ['active', 'archived', 'trash', 'all']);
  assert.equal(fields('download_pdf').source.default, 'published');
  assert.deepEqual(fields('download_pdf').source.enum, ['published', 'preview']);
  const plan = fields('plan_task_graph');
  assert.deepEqual(Object.keys(plan.assignments.properties), ['analyst', 'researcher', 'reviewer', 'verifier']);
  assert.deepEqual(Object.keys(plan.tasks.items.properties), ['taskId', 'archetype', 'objective', 'readScope', 'dependsOn']);
  assert.deepEqual(plan.tasks.items.properties.dependsOn.items.required, ['taskId', 'requires']);
  const parallel = fields('run_parallel_edits').tasks.items;
  assert.deepEqual(parallel.required, ['id', 'task', 'scope']);
  assert.deepEqual(parallel.properties.edits.items.required, ['path', 'search', 'replace']);
  assert.deepEqual(fields('write_file').rebase.required, ['projectHash', 'draftHash']);
  const upload = list.find(t => t.name === 'import_asset');
  assert.deepEqual(upload.inputSchema.required, ['localPath', 'sha256', 'targetPath']);
  assert.equal(upload.annotations.readOnlyHint, false);
  assert.ok(!list.some(t => t.name === 'import_asset_chunk'));
  for (const name of ['get_editor_context', 'inspect_file', 'list_files', 'edit_selection']) {
    const { inputSchema, annotations } = list.find(tool => tool.name === name);
    assert.equal(annotations.readOnlyHint, name !== 'edit_selection');
    assert.equal(annotations.openWorldHint, false);
    assert.deepEqual(inputSchema.required, name === 'edit_selection' ? ['selectionId', 'replace'] : name === 'inspect_file' ? ['path'] : []);
  }
  const context = fields('get_editor_context');
  assert.equal(context.includeSelection.default, true);
  assert.equal(context.contextLines.default, 0);
  assert.equal(context.maxChars.default, 16000);
  assert.equal(c.pipes.length, 0);
});

test('forwards extended desktop tools and preserves permissions, workflow and native images', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, {
    taskId: 'task-1', workflow: ['先读后改', '编译验证', '逐条审核'],
    permissions: { mode: 'repair', extended: true, tools: allNames, web: true, scripts: true, filePaging: true },
  });
  const images = [
    { mediaType: 'image/webp', imageBase64: 'UklGRg==' }, { mediaType: 'image/gif', imageBase64: 'R0lGODlh' },
    { mediaType: 'image/png', imageBase64: 'iVBORw0KGgo=' }, { mediaType: 'image/jpeg', imageBase64: '/9j/2Q==' },
  ];
  for (const [index, [name, args]] of extendedCalls.filter(([name]) => name !== 'import_asset').entries()) {
    const id = index + 2;
    assert.equal(validateToolArguments(name, args), undefined, name);
    c.send(call(id, name, args));
    assert.deepEqual(await p.read(), { id, tool: name, args });
    const preview = name === 'view_image' || name === 'compile_and_preview';
    const result = name === 'compile_and_preview' ? { overview: { nextPage: 17 } } : { tool: name };
    p.send({ id, result, images: preview ? images : undefined });
    const r = (await c.next()).result;
    assert.equal(r.isError, false);
    assert.deepEqual(r.structuredContent, result);
    assert.deepEqual(JSON.parse(r.content[0].text), result);
    assert.deepEqual(r.content.slice(1), preview ? images.map(i => ({ type: 'image', mimeType: i.mediaType, data: i.imageBase64 })) : []);
  }
  assert.equal(c.pipes.length, 1);
});

test('prevents silent loss of expanded arguments on older desktops and refreshes on the next task', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c);
  for (const [name, args] of extendedCalls.filter(([name]) => originalTools.includes(name))) {
    c.send(call(2, name, args));
    assert.equal(failure(await c.next()), 'DESKTOP_UPDATE_REQUIRED');
  }
  const read = { path: 'main.tex', startLine: 1, endLine: 2 };
  for (const [id, tool, args, result] of [
    [2, 'read_file', read, { version: hash }],
    [3, 'finish_task', { summary: '完成' }, { state: 'completed' }],
    [4, 'connect_task', goal, { permissions: { extended: true } }],
    [5, 'read_file', { path: 'main.tex', view: 'project' }, { version: hash }],
  ]) {
    c.send(call(id, tool, args));
    assert.deepEqual(await p.read(), wire(id, tool, args));
    p.send({ id, result });
    assert.deepEqual((await c.next()).result.structuredContent, result);
  }
});

test('returns editor positions, selected text, stale-selection failures and attachment metadata verbatim', async t => {
  const c = client(t);
  const p = await handshake(c, 1, metadata, goal, fullContext);
  const selection = { from: 0, to: 4, start: { line: 1, column: 1 }, end: { line: 1, column: 5 },
    text: '甲🧪乙', truncated: false };
  const context = { activeFile: 'main.tex', selection, selectionId: selectedEdit.selectionId,
    cursor: selection.end, visibleRange: { startLine: 1, endLine: 18 }, unsaved: false };
  const file = { path: '_workspace/uploads/数据.bin', scope: 'workspace', view: 'effective',
    exists: true, type: 'binary', size: 240, sha256: hash, staged: false, deletionPending: false };
  const steps = [
    ['get_editor_context', {}, { result: context }],
    ['edit_selection', { ...selectedEdit, replace: '' }, { result: { path: context.activeFile, staged: true } }],
    ['edit_selection', selectedEdit, { error: { code: 'SELECTION_STALE', message: '选区已过期。' } }],
    ['get_editor_context', { includeSelection: false, contextLines: 0, maxChars: 1 },
      { result: { activeFile: 'main.tex', selection: null, cursor: selection.start, unsaved: true } }],
    ['get_editor_context', { contextLines: 100, maxChars: 65536 }, { result: { selection: null, pdfPage: 7 } }],
    ['inspect_file', { path: file.path }, { result: file }],
  ];
  for (const [i, [tool, args, reply]] of steps.entries()) {
    const id = i + 2;
    c.send(call(id, tool, args, metadata));
    assert.deepEqual(await p.read(), { id, tool, args });
    p.send({ id, ...reply });
    const response = await c.next();
    if (reply.error) assert.equal(failure(response), reply.error.code);
    else {
      assert.deepEqual(response.result.structuredContent, reply.result);
      assert.deepEqual(JSON.parse(response.result.content[0].text), reply.result);
    }
  }
});

test('only explicit directory options opt in to paging, including root and workspace pages', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, fullContext);
  assert.equal(usesExtendedArguments('list_files', {}), false);
  let id = 2;
  for (const args of [{ directory: '' }, { offset: 0 }, { limit: 500 }, { directory: '_workspace' }, directoryPage]) {
    assert.equal(usesExtendedArguments('list_files', args), true);
    c.send(call(id, 'list_files', args));
    assert.deepEqual(await p.read(), { id, tool: 'list_files', args });
    const result = { directory: args.directory ?? '', offset: 0, limit: args.limit ?? 100,
      files: [{ path: 'figures', type: 'directory' }], total: 1, nextOffset: null };
    p.send({ id: id++, result });
    assert.deepEqual((await c.next()).result.structuredContent, result);
  }
});

test('requires negotiated features before forwarding new requests and refreshes permissions per task', async t => {
  const c = client(t);
  await c.init();
  const old = { ...fullContext, permissions: { extended: true, mode: 'repair',
    tools: allNames.filter(name => !['get_editor_context', 'inspect_file', 'edit_selection'].includes(name)) } };
  const p = await handshake(c, 1, undefined, goal, old);
  const calls = [
    ['get_editor_context', {}], ['edit_selection', selectedEdit], ['inspect_file', { path: 'file.pdf' }],
    ['list_files', directoryPage], ...['gif', 'webp'].map(type => ['import_asset',
      { ...asset, localPath: asset.localPath + '.' + type, targetPath: 'fig.' + type }]),
  ];
  c.send(...calls.map(([name, args], i) => call(i + 2, name, args)), call('files', 'list_files'));
  assert.deepEqual(await p.read(), { id: 2, tool: 'list_files', args: {} });
  p.send({ id: 2, result: { files: [] } });
  for (const [name] of calls) {
    const denial = await c.next();
    assert.equal(failure(denial), 'DESKTOP_UPDATE_REQUIRED', name);
    assert.match(denial.result.content[0].text, /1\.5\.3/);
  }
  assert.equal((await c.next()).id, 'files');
  const refresh = async (id, permissions) => {
    c.send(call(id, 'get_task_context'));
    assert.deepEqual(await p.read(), { id, tool: 'get_task_context', args: {} });
    p.send({ id, result: { taskId: old.taskId, permissions } });
    assert.equal((await c.next()).id, id);
  };
  await refresh(3, { ...fullContext.permissions, mode: 'read' });
  c.send(call('denied', 'edit_selection', selectedEdit), call(4, 'get_editor_context'));
  assert.deepEqual(await p.read(), { id: 4, tool: 'get_editor_context', args: {} });
  p.send({ id: 4, result: { selection: null } });
  assert.equal(failure(await c.next()), 'READ_ONLY');
  assert.deepEqual((await c.next()).result.structuredContent, { selection: null });
  await refresh(5, { ...fullContext.permissions, extended: false });
  for (const [name, args] of calls) {
    c.send(call(6, name, args));
    assert.equal(failure(await c.next()), 'EXTENDED_REQUIRED', name);
  }
});

test('rejects undeclared nested fields, unsafe paths and ambiguous requests before opening the desktop', async t => {
  const c = client(t);
  await c.init();
  const [a, b] = branches;
  const invalid = [
    ['get_editor_context', { path: 'a.tex' }], ['get_editor_context', { includeSelection: 1 }],
    ['get_editor_context', { contextLines: -1 }], ['get_editor_context', { contextLines: 101 }],
    ['get_editor_context', { maxChars: 0 }], ['get_editor_context', { maxChars: 65537 }],
    ['edit_selection', { ...selectedEdit, path: 'a.tex' }], ['edit_selection', { ...selectedEdit, selectionId: ' ' }],
    ['edit_selection', { selectionId: 'old' }], ['edit_selection', { ...selectedEdit, replace: null }],
    ['inspect_file', { path: '../outside' }], ['inspect_file', { path: 'D:/outside' }],
    ['inspect_file', { path: 'image.jpg', view: 'disk' }], ['inspect_file', {}],
    ['list_files', { directory: '../outside' }], ['list_files', { directory: 'D:/outside' }],
    ['list_files', { directory: '.' }], ['list_files', { directory: '_workspace//uploads' }],
    ['list_files', { offset: -1 }], ['list_files', { limit: 0 }], ['list_files', { limit: 501 }],
    ['read_file', { path: 'main.tex', find: 'a\nb' }], ['read_file', { path: 'main.tex', view: 'unchecked' }],
    ['read_file', { path: 'main.tex', offset: 3, endLine: 4 }], ['read_file', { path: 'main.tex', limit: 0 }],
    ['write_file', { path: 'a.tex', content: '', rebase: { draftHash: hash } }],
    ['write_file', { path: 'a.tex', content: '', rebase: { draftHash: hash, projectHash: hash, grant: 'admin' } }],
    ['write_file', { path: 'a.tex', content: '', rebase: { draftHash: 'x', projectHash: hash } }],
    ['write_file', { path: '_workspace/a.tex', content: '', rebase: { draftHash: hash, projectHash: hash } }],
    ['edit_file', { ...edit, search: '' }], ['edit_file', { ...edit, fixAppliedFor: 'F1' }],
    ['edit_file', { ...edit, replace: '\ud800' }], ['delete_file', { path: 'figures/NUL.pdf' }],
    ['copy_to_project', { workspacePath: '../main.tex', targetPath: 'a.tex' }],
    ['copy_to_project', { workspacePath: 'a.pdf', targetPath: 'folder/.hidden/a.pdf' }],
    ['run_in_workspace', {}], ['run_in_workspace', { command: 'cmd.exe' }],
    ['run_in_workspace', { command: 'python plot.py', workspaceTex: 'a.tex' }],
    ['run_in_workspace', { workspaceTex: '../a.tex' }], ['run_in_workspace', { workspaceTex: 'a.txt' }],
    ['view_image', { path: 'a.pdf', page: 0 }], ['view_image', { path: 'a.pdf', page: 2147483648 }],
    ['install_python_packages', { packages: ['https://example.org/pkg.whl'] }],
    ['install_python_packages', { packages: ['pypi>=1'] }], ['install_tex_packages', { packages: ['a b'] }],
    ['install_tex_runtime', { version: '2099' }], ['search_tex_packages', { version: '2025/..' }],
    ['run_skill_script', { skill: '../other', script: 'helper.py' }],
    ['run_skill_script', { skill: 'ok', script: '../helper.py' }], ['run_skill_script', { skill: 'ok', script: 'run.cmd' }],
    ['read_skill', { name: 'ok', file: 'a.md,../../x/y.md' }], ['read_skill', { name: 'ok', file: '../other/../x' }],
    ['web_fetch', { url: 'file:///etc/' }], ['web_fetch', { url: 'https://user:pass@example.org/' }],
    ['web_search', { query: 'x', max_results: 11 }], ['save_project_memory', { action: 'delete' }],
    ['save_project_memory', { action: 'delete', id: 1, pinned: false }], ['save_project_memory', { id: 1 }],
    ['save_project_memory', { title: 'only' }], ['save_project_memory', { id: 3, pinned: 'true' }],
    ['save_project_memory', { id: 0, content: 'x' }], ['save_project_memory', { id: 1, content: 'x'.repeat(2001) }],
    ['compile_and_preview', { pages: '1-2', overviewFrom: 2 }], ['compile_and_preview', { pagesPerSheet: 1 }],
    ['compile_and_preview', { pagesPerSheet: 33 }], ['compile_and_preview', { pages: 'all', overviewFrom: 0 }],
    ['run_agent_graph', { phase: 'edit' }], ['report_progress', { summary: '' }],
    ['ask_user', { question: '选择', options: Array(11).fill('x') }], ['ask_user', { question: '选择', options: [{}] }],
    ...[
      [a], [a, a], [a, { ...b, id: ' b ' }], [a, { ...b, edits: [edit] }],
      [a, { ...b, scope: [{ path: '_workspace/note.tex' }] }],
      [a, { ...b, scope: [{ path: 'MAIN.TEX', startLine: 2, endLine: 3 }] }],
      [a, { ...b, scope: [{ path: 'main.tex', startLine: 3 }] }],
      [a, { ...b, scope: [{ path: 'b.tex', ['__proto__']: {} }] }],
      [a, { ...b, scope: [{ path: '../b.tex' }] }],
      [{ ...a, edits: [edit] }, { ...b, edits: [{ ...edit, path: 'other.tex' }] }],
      [{ ...a, edits: [edit] }, { ...b, edits: [{ ...edit, grant: true }] }],
      [{ ...a, edits: [edit] }, { ...b, edits: [{ ...edit, search: '' }] }],
    ].map(tasks => ['run_parallel_edits', { tasks }]),
    ...[
      { agents: ['analyst', 'analyst'] }, { assignments: { writer: 'x' } }, { needsSources: 1 },
      { tasks: graph.tasks, agents: [] }, { tasks: graph.tasks, assignments: {} },
      { sourcePaths: ['../a.tex'] }, { tasks: [{ ...graph.tasks[0], writeScope: ['a.tex'] }] },
      { tasks: [{ ...graph.tasks[0], readScope: ['C:/outside'] }] }, { tasks: [graph.tasks[1]] },
      { tasks: [{ ...graph.tasks[0], dependsOn: [{ taskId: 'review', requires: 'pass' }] }, graph.tasks[1]] },
      { tasks: [graph.tasks[0], { ...graph.tasks[1], dependsOn: [{ taskId: 'source', requires: 'pass', token }] }] },
    ].map(args => ['plan_task_graph', { scenario: 'edit', summary: '核对', ...args }]),
  ];
  for (const [name, args] of invalid) {
    c.send(call(1, name, args));
    assert.equal(failure(await c.next()), 'INVALID_ARGUMENTS', name);
  }
  for (const name of ['install_font', 'apply_changes', 'mcp__other__tool', 'import_asset_chunk']) {
    c.send(call(1, name, {}));
    assert.equal((await c.next()).error.code, -32602);
  }
  assert.equal(c.pipes.length, 0);
});

test('legacy March 2025 batches contain replies only for requests', async t => {
  const c = client(t);
  assert.equal((await c.init('2025-03-26')).protocolVersion, '2025-03-26');
  c.send([request(undefined, 'notifications/ignored'), call(2, 'list_files'), request(3, 'ping')]);
  assert.deepEqual((await c.next()).map(r => r.id).sort(), [2, 3]);
});

const uploadId = 'a'.repeat(32);
const chunkSize = 512 * 1024;
const importContext = { taskId: 'task-1', permissions: { mode: 'repair', extended: true, tools: allNames } };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const pdf = Buffer.from('%PDF-1.4\nprivate-local-data\n%%EOF\n');
const longPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(chunkSize), Buffer.from('\n%%EOF\n')]);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

function assetFolder(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'corelatex-import-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function beginImport(c, p, args, id = 2) {
  const { localPath, ...metadata } = args;
  c.send(call('import', 'import_asset', args));
  assert.deepEqual(await p.read(), { id, tool: 'import_asset', args: metadata });
  p.send({ id, result: { uploadId } });
}

test('import_asset accepts only a local absolute source, matching project destination and lowercase digest', () => {
  const issue = change => validateToolArguments('import_asset', { ...asset, ...change });
  assert.equal(issue({}), undefined);
  assert.equal(issue({ localPath: path.join(os.tmpdir(), 'A 中文.JPEG'), targetPath: 'fig/A.jpg', overwrite: false }), undefined);
  for (const localPath of ['note.pdf', '../note.pdf', 'C:note.pdf', '\\note.pdf', '\\\\host\\share\\note.pdf',
    '\\\\?\\C:\\note.pdf', '\\\\.\\pipe\\note.pdf', '//host/share/note.pdf', 'file:///note.pdf', 'https://host/note.pdf',
    ...['../note.pdf', './note.pdf', 'dir//note.pdf', 'drive:note.pdf', 'other.pdf:stream.pdf', 'aux.PDF', 'NUL .pdf',
      'CONOUT$.pdf', 'LPT¹.pdf', 'bad./note.pdf', 'bad /note.pdf', 'foo*.pdf', 'bad\n.pdf', 'a.exe', 'a.jpg']
      .map(file => os.tmpdir() + path.sep + file)]) {
    assert.ok(issue({ localPath }), localPath);
  }
  for (const targetPath of ['a.txt', 'a.png', 'sub//a.pdf', 'sub\\a.pdf', '/a.pdf', 'C:/a.pdf', '../a.pdf',
    'hidden/.file.pdf', '_workSPACE/test.pdf', 'figures/_workspace/a.pdf', 'fig /a.pdf', ' a.pdf', 'conin$.pdf',
    'AUX .pdf', 'Com².pdf', 'a.pdf:stream.pdf', '图'.repeat(85) + '.pdf']) assert.ok(issue({ targetPath }), targetPath);
  for (const change of [{ sha256: hash.toUpperCase() }, { sha256: 'f'.repeat(63) }, { sha256: '' }, { hash },
    { overwrite: 'true' }, { uploadId }, { dataBase64: 'AAAA' }, { offset: 0 }]) assert.ok(issue(change));
  for (const ext of ['svg', 'tex', 'eps', 'zip']) {
    assert.ok(issue({ localPath: asset.localPath + '.' + ext, targetPath: 'fig.' + ext }));
  }
  for (const ext of assetFormats) {
    assert.equal(issue({ localPath: asset.localPath + '.' + ext, targetPath: 'fig.' + ext.toUpperCase() }), undefined);
  }
});

test('checks image and PDF container markers on both endpoints, including RIFF lengths and padding', () => {
  assert.deepEqual(assetFormats, ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp']);
  const jpeg = Buffer.from('ffd8ff00ffd9', 'hex');
  for (const [type, bytes] of Object.entries({ png, gif, webp, pdf, jpeg, jpg: jpeg })) {
    assert.equal(matchesAssetFormat(type, bytes), true, type);
    assert.equal(matchesAssetFormat(type, Buffer.alloc(0)), false);
    assert.equal(matchesAssetFormat(type, bytes.subarray(0, -3)), false);
    assert.equal(matchesAssetFormat(type, bytes.subarray(1)), false);
    assert.equal(matchesAssetFormat('svg', bytes), false);
  }
  const changed = (source, offset, field) => {
    const bytes = Buffer.from(source);
    if (typeof field === 'number') bytes.writeUInt32LE(field, offset);
    else bytes.write(field, offset);
    return bytes;
  };
  assert.equal(matchesAssetFormat('gif', changed(gif, 0, 'GIF87a')), true);
  for (const bytes of [changed(gif, 0, 'GIF90a'), changed(gif, 6, 0), changed(gif, 8, 0), gif.subarray(0, -1)])
    assert.equal(matchesAssetFormat('gif', bytes), false);
  for (const tag of ['VP8L', 'VP8X']) assert.equal(matchesAssetFormat('webp', changed(webp, 12, tag)), true);
  for (const bytes of [changed(webp, 4, 0), changed(webp, 8, 'WAVE'), changed(webp, 12, 'junk'),
    changed(webp, 16, 0), changed(webp, 16, 0xffffffff),
    changed(changed(webp.subarray(0, -1), 4, webp.length - 9), 16, webp.length - 21)])
    assert.equal(matchesAssetFormat('webp', bytes), false);
});

test('requires Desktop support and the current repair grant before starting an upload', async t => {
  for (const [intent, permissions, code] of [
    ['repair', undefined, 'DESKTOP_UPDATE_REQUIRED'],
    ['repair', { extended: true, tools: allNames.filter(name => name !== 'import_asset') }, 'DESKTOP_UPDATE_REQUIRED'],
    ['repair', { extended: false, tools: allNames }, 'EXTENDED_REQUIRED'],
    ['repair', { mode: 'read', tools: allNames }, 'READ_ONLY'],
    ['read', { extended: true, tools: allNames }, 'READ_ONLY'],
  ]) {
    const c = client(t);
    await c.init();
    const p = await handshake(c, 1, undefined, { ...goal, intent }, permissions && { taskId: 'task-1', permissions });
    c.send(call(2, 'import_asset', asset), call(3, 'list_files'));
    const denial = await c.next();
    assert.equal(failure(denial), code);
    assert.match(denial.result.content[0].text, /1\.5\.2.*完整工具.*repair/);
    assert.deepEqual(await p.read(), { id: 2, tool: 'list_files', args: {} });
    p.send({ id: 2, result: { files: [] } });
    assert.equal((await c.next()).id, 3);
  }
});

test('never uses stale import permission after refresh, task end or a failed project switch', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, importContext);
  for (const [id, name, args, response, denial] of [
    [2, 'get_task_context', {}, { result: { taskId: 'task-1', permissions: { tools: [] } } }, 'DESKTOP_UPDATE_REQUIRED'],
    [3, 'finish_task', { summary: '结束' }, { result: { state: 'completed' } }, 'CONNECT_REQUIRED'],
    [4, 'connect_task', goal, { result: { ...importContext, taskId: 'task-2' } }],
    [5, 'connect_task', { ...goal, projectName: '其他项目' }, { error: { code: 'TASK_ACTIVE', message: '已有任务' } }, 'CONNECT_REQUIRED'],
  ]) {
    c.send(call(id, name, args));
    if (denial) c.send(call('import', 'import_asset', asset));
    assert.deepEqual(await p.read(), wire(id, name, args));
    p.send({ id, ...response });
    assert.equal((await c.next()).id, id);
    if (denial) assert.equal(failure(await c.next()), denial);
  }
});

test('a failed or cancelled switch blocks all queued project actions until the prior task is verified', async t => {
  const actions = [
    ['read_file', { path: 'main.tex' }], ['edit_file', edit], ['edit_selection', selectedEdit],
    ['get_editor_context', {}], ['inspect_file', { path: 'chart.pdf' }], ['import_asset', asset],
    ['finish_task', { summary: '送审' }], ['discard_task', {}],
    ['open_project', { projectId: 'next' }], ['close_project', { projectName: '下一篇论文' }],
    ['export_project', {}], ['download_pdf', { source: 'preview' }],
  ];
  for (const cause of ['rejected', 'cancelled', 'invalid']) {
    const c = client(t);
    await c.init();
    const p = await handshake(c, 1, undefined, goal, fullContext, projectsEnabled);
    const next = { ...goal, projectName: cause === 'invalid' ? ' ' : '下一篇论文' };
    const blocked = actions.map(([name, args], i) => call(i + 4, name, args));
    c.send(call(2, 'list_files'), call(3, 'connect_task', next), ...blocked);
    if (cause === 'cancelled') c.send(request(undefined, 'notifications/cancelled', { requestId: 3 }));
    if (cause === 'invalid') assert.equal(failure(await c.next()), 'INVALID_ARGUMENTS');
    assert.deepEqual(await p.read(), { id: 2, tool: 'list_files', args: {} });
    p.send({ id: 2, result: { files: [] } });
    assert.equal((await c.next()).id, 2);
    let id = 3;
    if (cause === 'rejected') {
      assert.deepEqual(await p.read(), wire(id, 'connect_task', next));
      p.send({ id: id++, error: { code: 'TASK_ACTIVE', message: '已有任务。' } });
      assert.equal(failure(await c.next()), 'TASK_ACTIVE');
    }
    for (const expected of blocked) {
      const response = await c.next();
      assert.equal(response.id, expected.id);
      assert.equal(failure(response), 'CONNECT_REQUIRED', cause + ' ' + expected.params.name);
    }
    // A refresh must not authorize follow-up operations already in the queue.
    c.send(call('refresh', 'get_task_context'), call('queued', 'edit_selection', selectedEdit), call('discard', 'discard_task'));
    assert.deepEqual(await p.read(), { id, tool: 'get_task_context', args: {} });
    p.send({ id: id++, result: fullContext });
    assert.deepEqual((await c.next()).result.structuredContent, fullContext);
    assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
    assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
    c.send(call('confirmed', 'get_editor_context'));
    assert.deepEqual(await p.read(), { id, tool: 'get_editor_context', args: {} });
    p.send({ id, result: { selection: null } });
    assert.equal((await c.next()).id, 'confirmed');
    assert.equal(p.socket.destroyed, false);
  }
});

test('an explicit discard can release an inaccessible old task after the switch refusal', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, fullContext);
  c.send(call(2, 'connect_task', goal), call(3, 'discard_task'));
  assert.equal((await p.read()).tool, 'connect_task');
  p.send({ id: 2, error: { code: 'TASK_ACTIVE', message: '已有任务。' } });
  assert.equal(failure(await c.next()), 'TASK_ACTIVE');
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  c.send(call(4, 'get_task_context'), call(5, 'discard_task'));
  assert.equal((await p.read()).tool, 'get_task_context');
  p.send({ id: 3, error: { code: 'DESKTOP_403', message: '项目不可用。' } });
  assert.equal(failure(await c.next()), 'DESKTOP_403');
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  c.send(call(6, 'finish_task', { summary: '送审' }), call(7, 'discard_task'));
  assert.deepEqual(await p.read(), { id: 4, tool: 'discard_task', args: {} });
  p.send({ id: 4, result: { state: 'discarded' } });
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.equal((await c.next()).result.structuredContent.state, 'discarded');
});

test('refresh pins the original task, project identity, grant scope and declared intent', async t => {
  const initial = { ...fullContext, project: { name: 'Paper', publicId: 'a' }, scope: 'project', intent: 'repair' };
  const mismatch = client(t);
  const refused = await handshake(mismatch, 1, metadata, { ...goal, intent: 'read' }, initial);
  assert.equal(refused.socket.destroyed, true);
  for (const change of [{ taskId: 'other' }, { project: { ...initial.project, publicId: 'b' } }, { scope: 'follow' }, { intent: 'read' }]) {
    const c = client(t);
    await c.init();
    const p = await handshake(c, 1, undefined, goal, initial);
    c.send(call(2, 'get_task_context'), call(3, 'edit_selection', selectedEdit));
    assert.deepEqual(await p.read(), { id: 2, tool: 'get_task_context', args: {} });
    p.send({ id: 2, result: { ...initial, ...change } });
    assert.equal(failure(await c.next()), 'PROJECT_SCOPE');
    assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
    assert.equal(p.socket.destroyed, true);
  }
});

test('context pages never replace task permissions or silently fall back to a full refresh', async t => {
  const cursor = 'memories:5:' + hash;
  const initial = { ...fullContext, project: { publicId: 'a' }, contextVersion: hash,
    permissions: { ...fullContext.permissions, contextPaging: true } };
  const c = client(t);
  const p = await handshake(c, 1, metadata, goal, initial);
  c.send(call('page', 'get_task_context', { cursor }, metadata), call('edit', 'edit_selection', selectedEdit, metadata));
  assert.deepEqual(await p.read(), wire(2, 'get_task_context', { cursor }));
  const page = { taskId: initial.taskId, contextVersion: hash, section: 'memories', memories: [{ id: 7 }], nextCursor: null };
  p.send({ id: 2, result: page });
  assert.deepEqual((await c.next()).result.structuredContent, page);
  assert.deepEqual(await p.read(), wire(3, 'edit_selection', selectedEdit));
  p.send({ id: 3, result: { staged: true } });
  assert.equal((await c.next()).result.isError, false);
  c.send(call(4, 'get_task_context', { cursor }, metadata));
  assert.equal((await p.read()).id, 4);
  p.send({ id: 4, result: { ...page, contextVersion: 'f'.repeat(64) } });
  assert.equal(failure(await c.next()), 'CONTEXT_REQUIRED');
  for (const value of ['invalid', 'config:0:' + hash, 'answers:-1:' + hash, cursor + 'x']) {
    assert.ok(validateToolArguments('get_task_context', { cursor: value }));
  }
  const old = client(t);
  await handshake(old, 1, metadata, goal, fullContext);
  old.send(call('old', 'get_task_context', { cursor }, metadata));
  assert.equal(failure(await old.next()), 'DESKTOP_UPDATE_REQUIRED');
});

test('changes queued before a new constraint or author answer are not applied, while reads and stable refreshes proceed', async t => {
  const c = client(t);
  await c.init();
  const initial = { ...fullContext, project: { name: 'Paper', publicId: 'a' }, contextVersion: hash };
  const p = await handshake(c, 1, undefined, goal, initial);
  const refreshed = { ...initial, project: { ...initial.project, name: 'Renamed' }, contextVersion: 'b'.repeat(64) };
  c.send(call(2, 'get_task_context'), call(3, 'edit_selection', selectedEdit), call(4, 'list_files'));
  assert.deepEqual(await p.read(), wire(2, 'get_task_context', {}));
  p.send({ id: 2, result: refreshed });
  assert.deepEqual((await c.next()).result.structuredContent, refreshed);
  assert.equal(failure(await c.next()), 'CONTEXT_REQUIRED');
  assert.deepEqual(await p.read(), wire(3, 'list_files', {}));
  p.send({ id: 3, result: { files: [] } });
  assert.equal((await c.next()).id, 4);
  c.send(call(5, 'get_task_context'), call(6, 'edit_selection', selectedEdit));
  assert.deepEqual(await p.read(), wire(4, 'get_task_context', {}));
  p.send({ id: 4, result: refreshed });
  assert.equal((await c.next()).id, 5);
  assert.deepEqual(await p.read(), wire(5, 'edit_selection', selectedEdit));
  p.send({ id: 5, result: { staged: true } });
  assert.equal((await c.next()).id, 6);
  c.send(call(7, 'ask_user', { question: '是否继续？' }), call(8, 'finish_task', { summary: '送审' }));
  assert.equal((await p.read()).tool, 'ask_user');
  p.send({ id: 6, result: { answer: '先检查附录' } });
  assert.equal((await c.next()).result.structuredContent.answer, '先检查附录');
  assert.equal(failure(await c.next()), 'CONTEXT_REQUIRED');
});

test('transfers a verified 20 MiB snapshot in ordered private chunks only after authorization', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, importContext);
  const bytes = Buffer.alloc(20 * 1024 * 1024, 65);
  bytes.write('%PDF-1.7\n');
  bytes.write('%%EOF', bytes.length - 5);
  const args = { ...asset, localPath: path.join(assetFolder(t), '私人 图稿.PDF'), sha256: digest(bytes), overwrite: true };
  c.send(call('import', 'import_asset', args), call('next', 'list_files'));
  const first = await p.read();
  assert.deepEqual(first, { id: 2, tool: 'import_asset', args: { targetPath: args.targetPath, sha256: args.sha256, overwrite: true } });
  // A pre-authorization file read would fail. Replacing it mid-transfer must
  // not change any bytes that reach Desktop.
  fs.writeFileSync(args.localPath, bytes);
  p.send({ id: 2, result: { uploadId } });
  const receipt = { path: args.targetPath, bytes: bytes.length, sha256: args.sha256, staged: true,
    changed: true, pendingFiles: 1, scope: 'project', applied: false, nextAction: 'compile_and_preview' };
  let id = 3;
  for (let offset = 0; offset < bytes.length; offset += chunkSize, id++) {
    const frame = await p.read();
    const { dataBase64, ...metadata } = frame.args;
    assert.deepEqual({ ...frame, args: metadata }, { id, tool: 'import_asset_chunk', args: { uploadId, offset, total: bytes.length } });
    assert.ok(dataBase64 === bytes.subarray(offset, offset + chunkSize).toString('base64'));
    assert.ok(Buffer.byteLength(encode(frame)) < 4 * 1024 * 1024);
    if (!offset) fs.writeFileSync(args.localPath, pdf);
    const received = offset + chunkSize;
    p.send({ id, result: received === bytes.length
      ? { ...receipt, localPath: args.localPath, dataBase64, uploadId, token, unrelatedHash: hash } : { received } });
  }
  const uploaded = await c.next();
  assert.equal(uploaded.id, 'import');
  assert.deepEqual(uploaded.result.structuredContent, receipt);
  assert.deepEqual(uploaded.result.content, [{ type: 'text', text: JSON.stringify(receipt) }]);
  assert.deepEqual(await p.read(), { id, tool: 'list_files', args: {} });
  p.send({ id, result: { files: [] } });
  assert.equal((await c.next()).id, 'next');
  assert.equal(c.pipes.length, 1);
});

test('supports PNG, JPEG aliases, GIF, WebP, a short tail and an unchanged receipt on modern stdio', async t => {
  const c = client(t);
  const p = await handshake(c, 1, metadata, goal, fullContext);
  const dir = assetFolder(t);
  let id = 2;
  for (const [ext, target, bytes] of [
    ['PNG', 'a.png', png], ['GIF', 'c.gif', gif], ['webp', 'd.WebP', webp],
    ['jpg', 'b.JPEG', Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(chunkSize), Buffer.from('ffd9', 'hex')])],
  ]) {
    const args = { localPath: path.join(dir, '私有.' + ext), targetPath: target, sha256: digest(bytes) };
    fs.writeFileSync(args.localPath, bytes);
    c.send(call('upload', 'import_asset', args, metadata));
    assert.deepEqual(await p.read(), { id, tool: 'import_asset', args: { targetPath: target, sha256: args.sha256 } });
    p.send({ id: id++, result: { uploadId } });
    const receipt = { path: target, bytes: bytes.length, sha256: args.sha256, staged: false, changed: false };
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const frame = await p.read();
      const chunk = bytes.subarray(offset, offset + chunkSize);
      assert.equal(frame.id, id);
      assert.ok(frame.args.dataBase64 === chunk.toString('base64'));
      assert.equal(frame.args.offset, offset);
      const received = offset + chunk.length;
      p.send({ id: id++, result: received === bytes.length ? receipt : { received } });
    }
    const reply = await c.next();
    assert.equal(reply.result.resultType, 'complete');
    assert.deepEqual(reply.result.structuredContent, receipt);
  }
});

test('local failures are indistinguishable and send zero chunks', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, importContext);
  const dir = assetFolder(t);
  const local = name => path.join(dir, name + '.pdf');
  fs.writeFileSync(local('source'), pdf);
  fs.writeFileSync(local('empty'), '');
  fs.writeFileSync(local('wrong-type'), 'private-content');
  fs.mkdirSync(local('folder'));
  fs.writeFileSync(local('large'), pdf);
  fs.truncateSync(local('large'), 20 * 1024 * 1024 + 1);
  let id = 2, expected;
  async function unavailable(name, sha256 = digest(pdf)) {
    await beginImport(c, p, { ...asset, localPath: local(name), sha256 }, id++);
    const reply = await c.next();
    assert.equal(failure(reply), 'ASSET_UNAVAILABLE', name);
    expected ??= reply;
    assert.deepEqual(reply, expected);
    for (const secret of [path.basename(dir), digest(pdf), uploadId, hash, pdf.toString('base64'), 'private-content']) {
      assert.ok(!encode(reply).includes(secret));
    }
  }
  for (const name of ['missing', 'folder', 'large', 'empty']) await unavailable(name);
  await unavailable('source', hash);
  await unavailable('wrong-type', digest('private-content'));
  fs.mkdirSync(path.join(dir, 'real'));
  fs.writeFileSync(local('real/item'), pdf);
  for (const [name, makeLink] of [
    ['hard-link', () => fs.linkSync(local('source'), local('hard-link'))],
    ['file-link', () => fs.symlinkSync(local('source'), local('file-link'), 'file')],
    ['linked/item', () => fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')],
  ]) {
    await t.test(name, async t => {
      try { makeLink(); }
      catch (error) {
        if (error.code === 'EPERM') return t.skip('This environment does not allow creating this link');
        throw error;
      }
      await unavailable(name);
    });
  }
  c.send(call('done', 'list_files'));
  assert.deepEqual(await p.read(), { id, tool: 'list_files', args: {} });
  p.send({ id, result: { files: [] } });
  assert.equal((await c.next()).id, 'done');
});

test('rejects a source changed during a bounded handle read, even if the snapshot has the requested hash', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, importContext);
  const localPath = path.join(assetFolder(t), 'changing.pdf');
  fs.writeFileSync(localPath, pdf);
  const handle = await fs.promises.open(localPath);
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  const read = prototype.read;
  const hook = t.mock.method(prototype, 'read', async function (...args) {
    const snapshot = await read.apply(this, args);
    fs.appendFileSync(localPath, 'changed after snapshot');
    return snapshot;
  });
  await beginImport(c, p, { ...asset, localPath, sha256: digest(pdf) });
  assert.equal(failure(await c.next()), 'ASSET_UNAVAILABLE');
  assert.equal(hook.mock.callCount(), 1);
});

test('stops at a desktop refusal before reading or after one chunk and sanitizes its error', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c, 1, undefined, goal, importContext);
  const bytes = longPdf;
  const args = { ...asset, localPath: path.join(assetFolder(t), 'private-name.pdf'), sha256: digest(bytes) };
  const message = [args.localPath, pdf.toString('base64'), token, hash, uploadId].join(' ');
  c.send(call('denied', 'import_asset', args));
  assert.deepEqual(await p.read(), { id: 2, tool: 'import_asset', args: { sha256: args.sha256, targetPath: args.targetPath } });
  p.send({ id: 2, error: { code: 'FILE_EXISTS', message } });
  const denied = await c.next();
  assert.equal(failure(denied), 'FILE_EXISTS');
  assert.match(denied.result.content[0].text, /overwrite=true/);
  fs.writeFileSync(args.localPath, bytes);
  await beginImport(c, p, { ...args, overwrite: true }, 3);
  const first = await p.read();
  assert.equal(first.id, 4);
  assert.equal(first.tool, 'import_asset_chunk');
  p.send({ id: 4, error: { code: 'CONTEXT_REQUIRED', message } });
  const failed = await c.next();
  assert.equal(failure(failed), 'CONTEXT_REQUIRED');
  assert.match(failed.result.content[0].text, /get_task_context/);
  for (const secret of ['private-name', pdf.toString('base64'), hash, uploadId]) assert.ok(!encode([denied, failed]).includes(secret));
  c.send(call(3, 'get_task_context'));
  assert.deepEqual(await p.read(), { id: 5, tool: 'get_task_context', args: {} });
  p.send({ id: 5, result: importContext });
  await c.next();
});

test('rejects malformed import acknowledgements and never reports success or replays an uncertain upload', async t => {
  const localPath = path.join(assetFolder(t), 'source.pdf');
  for (const fault of ['uploadId', 'id', 'received', 'path', 'bytes', 'sha256', 'staged', 'applied', 'nextAction', 'pendingFiles', 'close']) {
    const c = client(t);
    await c.init();
    const p = await handshake(c, 1, undefined, goal, importContext);
    const bytes = fault === 'received' ? longPdf : pdf;
    const args = { ...asset, localPath, sha256: digest(bytes) };
    fs.writeFileSync(localPath, bytes);
    if (fault === 'uploadId') {
      c.send(call('import', 'import_asset', args));
      assert.equal((await p.read()).tool, 'import_asset');
      p.send({ id: 2, result: { uploadId: uploadId.toUpperCase() } });
    } else {
      await beginImport(c, p, args);
      assert.equal((await p.read()).tool, 'import_asset_chunk');
      const receipt = { path: args.targetPath, bytes: bytes.length, sha256: args.sha256, staged: true };
      if (fault === 'close') p.peer.end();
      else if (fault === 'received') p.send({ id: 3, result: { received: 1 } });
      else if (fault === 'id') p.send({ id: 2, result: receipt });
      else p.send({ id: 3, result: { ...receipt, [fault]: fault === 'sha256' ? hash : null } });
    }
    const failed = await c.next();
    assert.equal(failure(failed), 'CONNECTION_LOST', fault);
    assert.ok(!encode(failed).includes(hash));
    assert.ok(p.socket.destroyed);
    c.send(call('later', 'import_asset', args));
    assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
    assert.equal(c.pipes.length, 1);
  }
});

test('cancellation immediately after authorization or during transfer cannot leak into a later task', async t => {
  const bytes = longPdf;
  const args = { ...asset, localPath: path.join(assetFolder(t), 'cancel.pdf'), sha256: digest(bytes) };
  fs.writeFileSync(args.localPath, bytes);
  for (const duringChunk of [false, true]) {
    const c = client(t);
    await c.init();
    const p = await handshake(c, 1, undefined, goal, importContext);
    await beginImport(c, p, args);
    if (duringChunk) assert.equal((await p.read()).tool, 'import_asset_chunk');
    const frames = [];
    p.peer.on('data', chunk => frames.push(chunk));
    c.send(request(undefined, 'notifications/cancelled', { requestId: 'import' }), call(3, 'import_asset', args));
    const reply = await c.next();
    assert.equal(reply.id, 3);
    assert.equal(failure(reply), 'CONNECT_REQUIRED');
    assert.ok(p.socket.destroyed);
    assert.equal(frames.length, 0);
    await handshake(c, 4);
    c.send(call(5, 'import_asset', args));
    assert.equal(failure(await c.next()), 'DESKTOP_UPDATE_REQUIRED');
  }
});

test('does not expose a client proof, goal or tool arguments to an unauthenticated peer', async t => {
  const c = client(t);
  await c.init();
  c.send(call(1, 'connect_task', goal));
  const pipe = c.pipes[0];
  const hello = await pipe.read();
  assert.deepEqual(Object.keys(hello), ['hello', 'nonce']);
  const received = [];
  pipe.peer.on('data', data => received.push(data));
  pipe.send({ nonce: '1'.repeat(64), proof: '0'.repeat(64) });
  assert.equal(failure(await c.next()), 'CONNECTION_FAILED');
  assert.equal(pipe.socket.destroyed, true);
  assert.equal(received.length, 0);
});

test('serializes repair, verified package installation, recompile and review on one authenticated connection', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c);
  const actions = [
    ['get_task_context', {}], ['list_files', {}], ['inspect_runtime_resources', {}],
    ['compile_and_preview', {}], ['search_tex_packages', { query: 'blindtext.sty' }],
    ['install_tex_packages', { packages: ['blindtext'] }], ['read_file', { path: '正文.tex', startLine: 1 }],
    ['edit_draft', { path: '正文.tex', version: 'f'.repeat(64), search: '第一行\n第二行', replace: '修复' }],
    ['edit_draft', { path: 'refs.bib', version: 'new', search: '', replace: '参考文献' }],
    ['compile_and_preview', { pages: '1,3-4', dpi: 100 }], ['finish_task', { summary: '修复并编译成功' }],
    ['task_status', { taskId: 'task-1' }], ['connect_task', { intent: 'read', goal: '核对排版' }], ['discard_task', {}],
  ];
  const bytes = Buffer.from(actions.map(([name, args], i) => encode(call('req-' + i, name, args))).join(''));
  const split = bytes.indexOf('正') + 1;
  c.input.write(bytes.subarray(0, split));
  c.input.write(bytes.subarray(split));
  const images = [{ mediaType: 'image/jpeg', imageBase64: '/9j/2Q==' }, { mediaType: 'image/png', imageBase64: 'iVBORw0KGgo=' }];
  for (const [i, [tool, args]] of actions.entries()) {
    assert.deepEqual(await p.read(), wire(i + 2, tool, args));
    const result = { tool, text: '中文\n证据' };
    const response = Buffer.from(encode({ id: i + 2, result, images: args.pages ? images : undefined }));
    const end = response.indexOf('文') + 1;
    p.peer.write(response.subarray(0, end));
    p.peer.write(response.subarray(end));
    const r = await c.next();
    assert.equal(r.id, 'req-' + i);
    assert.deepEqual(r.result.structuredContent, result);
    assert.deepEqual(JSON.parse(r.result.content[0].text), result);
    if (args.pages) assert.deepEqual(r.result.content.slice(1), images.map(image => ({
      type: 'image', mimeType: image.mediaType, data: image.imageBase64,
    })));
  }
  assert.equal(c.pipes.length, 1);
  c.input.end();
  await setImmediate();
  assert.equal(p.socket.destroyed, true);
});

test('keeps desktop denials as tool errors and never replays an interrupted write', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c);
  c.send(call(2, 'install_tex_packages', { packages: ['unverified'] }), call(3, 'finish_task', { summary: '完成' }));
  assert.equal((await p.read()).tool, 'install_tex_packages');
  p.send({ id: 2, error: { code: 'NOT_MISSING', message: '未经验证的宏包' } });
  assert.equal(failure(await c.next()), 'NOT_MISSING');
  assert.equal((await p.read()).tool, 'finish_task');
  p.peer.end();
  assert.equal(failure(await c.next()), 'CONNECTION_LOST');
  c.send(call(4, 'task_status'));
  assert.equal(failure(await c.next()), 'CONNECT_REQUIRED');
  assert.equal(c.pipes.length, 1);
  await handshake(c, 5);
  assert.equal(c.pipes.length, 2);
});

test('supports ping and queued/active cancellation while a tool is running', async t => {
  const c = client(t);
  await c.init();
  const p = await handshake(c);
  const cancel = requestId => request(undefined, 'notifications/cancelled', { requestId });
  c.send(call(2, 'compile_and_preview'), call(3, 'finish_task', { summary: '撤回' }), cancel(3), request(4, 'ping'));
  assert.equal((await p.read()).tool, 'compile_and_preview');
  assert.equal((await c.next()).id, 4);
  assert.equal(p.socket.destroyed, false);
  c.send(cancel(2), call(5, 'task_status'));
  const reply = await c.next();
  assert.equal(reply.id, 5);
  assert.equal(failure(reply), 'CONNECT_REQUIRED');
  assert.equal(p.socket.destroyed, true);
});

test('bounds both directions and recovers at the next input line', async t => {
  const c = client(t);
  await c.init();
  c.input.write(Buffer.alloc(4 * 1024 * 1024 + 1, 65));
  c.input.write('\n');
  assert.equal((await c.next()).error.code, -32600);
  const p = await handshake(c);
  c.send(call(2, 'get_task_context'));
  await p.read();
  p.peer.write(Buffer.alloc(8 * 1024 * 1024 + 1, 65));
  assert.equal(failure(await c.next()), 'CONNECTION_LOST');
  assert.equal(p.socket.destroyed, true);
});
