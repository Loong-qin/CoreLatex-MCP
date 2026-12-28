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
import { serve } from '../corelatex-mcp.mjs';
import manifest from '../package.json' with { type: 'json' };

const token = randomBytes(32).toString('hex');
const version = '2025-11-25';
const metadata = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};
const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
const initialize = (protocolVersion = version) => request(0, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' },
});
const call = (id, name, args, _meta) => request(id, 'tools/call', { name, arguments: args, _meta });
const goal = { intent: 'repair', goal: '修复编译错误' };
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

// Both halves are streams. The mock has to prove possession of the actual
// test token, exactly like Desktop, before it can read any tool requests.
function client(t, credential = token) {
  const input = new PassThrough(), output = new PassThrough(), pipes = [];
  const next = reader(output);
  const stop = serve({
    input, output, token: credential,
    dial(path) {
      const hash = createHash('sha256').update(token).digest('hex').slice(0, 32);
      assert.equal(path, '\\\\.\\pipe\\CoreLatex-MCP-' + hash);
      const [socket, peer] = duplexPair();
      pipes.push({ socket, peer, read: reader(peer), send: value => peer.write(encode(value)) });
      return socket;
    },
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

async function handshake(c, id = 1, meta, args = goal, result = { taskId: 'task-1' }) {
  c.send(call(id, 'connect_task', args, meta));
  const pipe = c.pipes.at(-1);
  const hello = await pipe.read();
  assert.deepEqual(hello, { hello: 1, nonce: hello.nonce });
  assert.match(hello.nonce, /^[a-f0-9]{64}$/);
  const nonce = randomBytes(32).toString('hex');
  const mac = role => createHmac('sha256', token).update([role, hello.nonce, nonce].join(':')).digest('hex');
  pipe.send({ nonce, proof: mac('server') });
  assert.deepEqual(await pipe.read(), { proof: mac('client') });
  pipe.send({ ready: true });
  const first = await pipe.read();
  assert.deepEqual(first, { id: first.id, tool: 'connect_task', args });
  pipe.send({ id: first.id, result });
  const response = await c.next();
  assert.equal(response.id, id);
  if (args.projectName && args.projectName !== result.project?.name) assert.equal(failure(response), 'PROJECT_SCOPE');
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

test('profile discovery requires opt-in and never overrides an explicit credential', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'corelatex-discovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL('../corelatex-mcp.mjs', import.meta.url));
  const request = [initialize(), call(1, 'connect_task', goal)].map(encode).join('');
  const error = env => {
    const vars = { ...process.env, CORELATEX_MCP_PROFILE_DIR: dir };
    delete vars.CORELATEX_MCP_TOKEN;
    delete vars.CORELATEX_MCP_PROFILE;
    const p = spawnSync(process.execPath, [entry], { encoding: 'utf8', env: { ...vars, ...env }, input: request, timeout: 5000 });
    assert.equal(p.status, 0);
    assert.ok(!(p.stdout + p.stderr).includes(token));
    return failure(JSON.parse(p.stdout.trim().split('\n').at(-1)));
  };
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
  const child = spawnSync(process.execPath, [fileURLToPath(new URL('../corelatex-mcp.mjs', import.meta.url))], {
    env: { ...process.env, CORELATEX_MCP_TOKEN: '' }, input: frames.map(encode).join(''), encoding: 'utf8', timeout: 5000,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, '');
  const responses = child.stdout.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(responses.map(r => r.id), [0, 'tools', 2, 3]);
  const [init, list, ping, error] = responses;
  assert.equal(init.result.protocolVersion, version);
  assert.equal(init.result.serverInfo.version, manifest.version);
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.match(init.result.instructions, /finish_task/);
  assert.deepEqual(ping.result, {});
  assert.equal(failure(error), 'INVALID_TOKEN');
  assert.deepEqual(list.result.tools.map(t => t.name), [
    'connect_task', 'get_task_context', 'list_files', 'read_file', 'edit_draft', 'inspect_runtime_resources',
    'compile_and_preview', 'search_tex_packages', 'install_tex_packages', 'finish_task', 'task_status', 'discard_task',
  ]);
  assert.ok(list.result.tools.every(t => t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false));
});

test('modern metadata works without initialize and is checked on every request', async t => {
  const c = client(t);
  c.send(request(1, 'server/discover', { _meta: metadata }),
    request(2, 'tools/list', { _meta: { ...metadata, 'io.modelcontextprotocol/protocolVersion': 'unknown' } }),
    request(3, 'server/discover'), request(4, 'tools/list', { _meta: metadata }));
  const result = (await c.next()).result;
  assert.equal(result.resultType, 'complete');
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, manifest.name);
  assert.ok(result.supportedVersions.includes(metadata['io.modelcontextprotocol/protocolVersion']));
  assert.equal((await c.next()).error.code, -32022);
  assert.equal((await c.next()).error.code, -32602);
  assert.equal((await c.next()).result.tools.length, 12);
  assert.equal(c.pipes.length, 0);
  await handshake(c, 5, metadata);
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
    ['compile_and_preview', { dpi: 200 }], ['compile_and_preview', { pages: 'all' }],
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

test('legacy March 2025 batches contain replies only for requests', async t => {
  const c = client(t);
  assert.equal((await c.init('2025-03-26')).protocolVersion, '2025-03-26');
  c.send([request(undefined, 'notifications/ignored'), call(2, 'list_files'), request(3, 'ping')]);
  assert.deepEqual((await c.next()).map(r => r.id).sort(), [2, 3]);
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
    assert.deepEqual(await p.read(), { id: i + 2, tool, args });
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
