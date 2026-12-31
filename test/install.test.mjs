import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { corelatexPromptText, tools } from '../corelatex-mcp.mjs';
import { install } from '../install.mjs';
import manifest from '../package.json' with { type: 'json' };

const source = join(import.meta.dirname, '..', 'corelatex-mcp.mjs');
const installer = join(import.meta.dirname, '..', 'install.mjs');
const read = path => readFileSync(path, 'utf8');
const secret = 'private-test-credential';
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const backups = path => readdirSync(dirname(path)).filter(name => name.endsWith('.bak')).map(name => join(dirname(path), name));

function fixture(t) {
  const temp = realpathSync(tmpdir());
  const root = mkdtempSync(join(temp, 'corelatex-install-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(root)), temp);
    assert.match(basename(root), /^corelatex-install-[a-z0-9]+$/i);
    rmSync(root, { recursive: true, force: true });
  });
  const env = {
    USERPROFILE: join(root, '测试 用户'), LOCALAPPDATA: join(root, 'local data'), APPDATA: join(root, 'roaming'),
    CORELATEX_MCP_TOKEN: secret,
  };
  const profile = join(env.LOCALAPPDATA, 'CoreLatex', 'MCP');
  const plugin = join(env.LOCALAPPDATA, 'CoreLatex-MCP', 'corelatex-mcp.mjs');
  const codex = join(env.USERPROFILE, '.codex', 'config.toml');
  const cursor = join(env.USERPROFILE, '.cursor', 'mcp.json');
  const claude = join(env.APPDATA, 'Claude', 'claude_desktop_config.json');
  const entry = {
    command: process.execPath, args: [plugin],
    env: { CORELATEX_MCP_PROFILE: 'active', CORELATEX_MCP_PROFILE_DIR: profile },
  };
  return { root, env, plugin, profile, entry, codex, cursor, claude };
}

test('Codex registers only the active profile and updates only the installed file on upgrade', t => {
  const { env, plugin, profile, entry, codex, claude, cursor } = fixture(t);
  assert.deepEqual(install('codex', env), { copied: true, registered: true, backup: false, shortcut: 'installed' });
  const config = read(codex);
  assert.ok(config.includes('[mcp_servers.corelatex_active]'));
  assert.ok(config.includes('command = ' + JSON.stringify(entry.command)));
  assert.ok(config.includes('args = ' + JSON.stringify(entry.args)));
  assert.ok(config.includes('CORELATEX_MCP_PROFILE = "active"'));
  assert.ok(config.includes('CORELATEX_MCP_PROFILE_DIR = ' + JSON.stringify(profile)));
  assert.ok(!config.includes(secret) && !config.includes('TOKEN'));
  assert.equal(read(plugin), read(source));
  assert.deepEqual(install('codex', env), { copied: false, registered: false, backup: false, shortcut: 'current' });
  write(plugin, read(source) + '\n// previous release');
  assert.deepEqual(install('codex', env), { copied: true, registered: false, backup: false, shortcut: 'current' });
  assert.equal(read(plugin), read(source));
  assert.equal(read(codex), config);
  assert.deepEqual(backups(codex), []);
  for (const path of [profile, cursor, claude]) assert.equal(existsSync(path), false);
});

const skillFile = home => join(home, 'skills', 'corelatex', 'SKILL.md');

test('Codex, Cursor and Claude Code install a client shortcut using the public prompt without credentials', t => {
  const { env, codex, cursor, entry, claude } = fixture(t);
  for (const [client, home] of [['codex', dirname(codex)], ['cursor', dirname(cursor)], ['claude-code', join(env.USERPROFILE, '.claude')]]) {
    const file = skillFile(home);
    assert.ok(!existsSync(file));
    assert.equal(install(client, env).shortcut, 'installed');
    const content = read(file);
    assert.match(content, /^---\nname: corelatex\ndescription: [^\n]+\n---\n/);
    assert.ok(content.includes(corelatexPromptText()));
    for (const marker of ['$corelatex', '自然语言', '支持时的 /corelatex', 'list_projects', 'download_pdf']) {
      assert.ok(content.includes(marker), marker);
    }
    assert.ok(content.indexOf('list_projects') < content.indexOf('connect_task'));
    assert.ok(!content.includes(secret) && !content.includes(env.USERPROFILE));
    assert.equal(install(client, env).shortcut, 'current');
  }
  assert.ok(!existsSync(claude));
  assert.deepEqual(JSON.parse(read(join(env.USERPROFILE, '.claude.json'))).mcpServers.corelatex_active, { type: 'stdio', ...entry });
});

test('command-only installation leaves MCP, grants and unrelated files untouched and keeps local edits', t => {
  const { root, env, plugin, profile, codex } = fixture(t);
  const custom = join(root, 'custom');
  const file = skillFile(custom);
  const command = () => install('codex', { CODEX_HOME: custom }, { commandOnly: true });
  assert.deepEqual(command(), { shortcut: 'installed' });
  assert.deepEqual(command(), { shortcut: 'current' });
  for (const text of [read(file).replace('connect_task', 'my custom instructions'), 'private existing skill']) {
    write(file, text);
    assert.equal(command().shortcut, 'preserved');
    assert.equal(read(file), text);
  }
  for (const path of [codex, profile, plugin, join(custom, 'config.toml')]) assert.ok(!existsSync(path));
  assert.throws(() => install('claude-desktop', env, { commandOnly: true }));
});

test('existing commands and user service settings survive normal installation', t => {
  const { env, root, cursor, claude } = fixture(t);
  const file = skillFile(dirname(cursor));
  write(file, 'user skill');
  assert.equal(install('cursor', env).shortcut, 'preserved');
  assert.equal(read(file), 'user skill');
  assert.ok(JSON.parse(read(cursor)).mcpServers.corelatex_active);
  env.CLAUDE_CONFIG_DIR = join(root, 'Claude settings');
  const config = join(env.CLAUDE_CONFIG_DIR, '.claude.json');
  write(config, '{"projects":{"x":{}},"mcpServers":{"other":{"command":"custom"}}}');
  assert.equal(install('claude-code', env).shortcut, 'installed');
  assert.ok(existsSync(skillFile(env.CLAUDE_CONFIG_DIR)));
  assert.equal(JSON.parse(read(config)).mcpServers.other.command, 'custom');
  assert.equal(existsSync(claude), false);
  assert.equal(install('claude-desktop', env).shortcut, 'prompt');
  assert.equal(existsSync(join(env.USERPROFILE, '.claude')), false);
});

test('Codex respects CODEX_HOME and preserves BOM, CRLF, project credentials and settings', t => {
  const { env, root, codex } = fixture(t);
  env.CODEX_HOME = join(root, 'custom');
  const path = join(env.CODEX_HOME, 'config.toml');
  const before = '\uFEFF# original\r\n[mcp_servers.corelatex.env]\r\nCORELATEX_MCP_TOKEN = "' + secret + '"';
  write(path, before);
  assert.equal(install('codex', env).backup, true);
  assert.ok(read(path).startsWith(before + '\r\n'));
  assert.doesNotMatch(read(path), /(?<!\r)\n/);
  assert.equal(read(backups(path)[0]), before);
  assert.equal(install('codex', env).registered, false);
  assert.equal(backups(path).length, 1);
  assert.equal(existsSync(codex), false);
  assert.ok(existsSync(skillFile(env.CODEX_HOME)));
  assert.ok(!existsSync(skillFile(dirname(codex))));
});

test('Codex distinguishes declarations from comments, strings and project paths', t => {
  const { env, codex } = fixture(t);
  const before = [
    '# corelatex_active', 'developer_instructions = """',
    'Examples [mcp_servers.corelatex_active] or mcp_servers = {}', '"""',
    "multi = '''line 1", "line 2'''", "['projects'.'C:\\用户\\paper [1]']",
    'trust_level = "trusted"', '[mcp_servers.other]', 'args = [',
    '  "corelatex_active", # mention only', '  "\\"key\\" { }",', ']',
  ].join('\n');
  write(codex, before);
  assert.equal(install('codex', env).registered, true);
  assert.ok(read(codex).startsWith(before + '\n'));
  assert.equal(install('codex', env).registered, false);
});

test('Codex leaves incomplete, escaped, inline and nested active settings untouched', t => {
  const { env, codex, plugin } = fixture(t);
  for (const block of [
    'not a config', 'unclosed = """hello\nworld', '[invalid', 'arr = [1, 2,', 'missing = ',
    '[mcp_servers.corelatex_active]\ncommand = "other"',
    '[mcp_servers . "corelatex\\u005factive".env]',
    '[mcp_servers . "\\U00000063orelatex_active".env]',
    '[mcp_servers]\ncorelatex_active = { command = "other" }',
    '"mcp_servers" = { custom = { command = "other" } }',
  ]) {
    write(codex, block);
    assert.throws(() => install('codex', env));
    assert.equal(read(codex), block);
    assert.equal(existsSync(plugin), false);
    assert.deepEqual(backups(codex), []);
  }
});

test('Claude Desktop and Cursor retain arbitrary original JSON members and exact numeric literals', t => {
  const { env, entry, claude, cursor, codex, profile } = fixture(t);
  const project = JSON.stringify({ corelatex: { env: { CORELATEX_MCP_TOKEN: secret } } }).slice(1, -1);
  const other = '"settings":{"id":12345678901234567890,"data":["}",{"mcpServers":{}}]}';
  const original = '\uFEFF{' + other + ',"mcp\\u0053ervers":{' + project + '}}';
  write(claude, original);
  assert.equal(install('claude-desktop', env).backup, true);
  const updated = read(claude);
  assert.ok(updated.startsWith('\uFEFF') && updated.includes(other) && updated.includes(project));
  assert.deepEqual(JSON.parse(updated.slice(1)).mcpServers.corelatex_active, entry);
  assert.equal(read(backups(claude)[0]), original);
  assert.equal(install('claude-desktop', env).registered, false);
  assert.equal(backups(claude).length, 1);
  assert.equal(existsSync(cursor), false);
  write(cursor, '{' + other + '}');
  assert.equal(install('cursor', env).backup, true);
  assert.ok(read(cursor).includes(other));
  assert.deepEqual(JSON.parse(read(cursor)).mcpServers.corelatex_active, { type: 'stdio', ...entry });
  assert.equal(install('cursor', env).registered, false);
  for (const path of [profile, codex]) assert.equal(existsSync(path), false);
});

test('a moved Node installation changes only the managed command', t => {
  const { env, root, codex, cursor, claude } = fixture(t);
  const old = join(root, 'older runtime', 'node.exe');
  for (const [client, file] of [['codex', codex], ['claude-desktop', claude], ['cursor', cursor]]) {
    install(client, env);
    const expected = read(file);
    const before = expected.replace(JSON.stringify(process.execPath), JSON.stringify(old));
    write(file, before);
    assert.equal(install(client, env).registered, true);
    assert.equal(read(file), expected);
    assert.deepEqual(backups(file).map(read), [before]);
  }
});

test('invalid JSON, ambiguous duplicate keys, invalid UTF-8 and unrelated services fail before writes', t => {
  const { env, claude, plugin } = fixture(t);
  for (const text of [
    '{', 'null', '[]', '{"mcpServers":42}', '{"mcpServers":{},"mcp\\u0053ervers":{}}',
    '{"mcpServers":{"corelatex_active":null}}', '{"mcpServers":{"corelatex_active":{"command":"elsewhere"}}}',
    Buffer.from([0xff, 0xfe]),
  ]) {
    write(claude, text);
    assert.throws(() => install('claude-desktop', env));
    assert.deepEqual(readFileSync(claude), Buffer.from(text));
    assert.deepEqual(backups(claude), []);
    assert.equal(existsSync(plugin), false);
  }
});

test('refuses to replace a foreign plugin or resolve a relative client home', t => {
  const { env, plugin } = fixture(t);
  assert.throws(() => install('codex', { ...env, CODEX_HOME: '.' }));
  assert.throws(() => install('unknown', env));
  assert.equal(existsSync(plugin), false);
  write(plugin, '// unrelated script');
  assert.throws(() => install('claude-desktop', env));
  assert.equal(read(plugin), '// unrelated script');
});

test('refuses to replace a linked file or follow a directory junction', t => {
  const { root, env, codex, cursor, plugin } = fixture(t);
  write(codex, '# private');
  try {
    linkSync(codex, join(root, 'linked'));
    symlinkSync(dirname(codex), dirname(cursor), 'junction');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('This sandbox does not allow creating links');
    throw error;
  }
  assert.throws(() => install('codex', env));
  assert.throws(() => install('cursor', env));
  assert.equal(existsSync(plugin), false);
  assert.equal(read(codex), '# private');
});

test('Windows CLI accepts one explicit client only and never prints malformed settings', {
  skip: process.platform !== 'win32',
}, t => {
  const { root, env, claude, codex, cursor } = fixture(t);
  const run = (...args) => spawnSync(process.execPath, [installer, ...args], {
    cwd: root, env: { ...env, SystemRoot: process.env.SystemRoot }, timeout: 5000, encoding: 'utf8',
  });
  for (const args of [[], ['--client', 'codex', '--client', 'cursor'], ['--client', secret]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.ok(!(result.stdout + result.stderr).includes(secret));
  }
  write(claude, '{"secret":' + secret + '}');
  const failed = run('--client', 'claude-desktop');
  assert.equal(failed.status, 1);
  assert.ok(!(failed.stdout + failed.stderr).includes(secret));
  assert.equal(existsSync(codex), false);
  assert.equal(existsSync(cursor), false);
  const result = run('--client', 'cursor');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /corelatex_active/);
  assert.match(result.stdout, /新旧 MCP 协议/);
  assert.ok(result.stdout.includes('CoreLatex MCP ' + manifest.version + ' verified, ' + tools.length + ' tools (cursor)'));
  assert.match(result.stdout, /\/corelatex/);
  const command = run('--client', 'codex', '--command-only');
  assert.equal(command.status, 0, command.stderr);
  for (const marker of ['$corelatex', '自然语言', '客户端支持时', '/corelatex']) assert.ok(command.stdout.includes(marker), marker);
  assert.doesNotMatch(command.stdout, /斜杠菜单/);
  assert.ok(existsSync(skillFile(dirname(codex))));
  assert.ok(!existsSync(codex));
  assert.ok(!(result.stdout + result.stderr + read(cursor)).includes(secret));
});
