// MIT License, Copyright (c) 2026 the respective CoreLatex copyright holders
import { spawnSync } from 'node:child_process';
import { hash, randomUUID } from 'node:crypto';
import {
  closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { corelatexPrompt, corelatexPromptText } from './corelatex-mcp.mjs';

const clients = ['codex', 'claude-desktop', 'claude-code', 'cursor'];
const usage = '请运行 node install.mjs --client ' + clients.join('|') + ' [--command-only]';
const server = 'corelatex_active';
const filename = 'corelatex-mcp.mjs';
const marker = '# CoreLatex MCP (install.mjs)';
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const newline = text => text.includes('\r\n') ? '\r\n' : '\n';

// Never print raw errors. JSON.parse and filesystem errors may include private
// config fragments, environment values or paths.
class InstallError extends Error {}
function requireSafe(condition, message = '客户端配置格式不受支持，已停止安装。') {
  if (!condition) throw new InstallError(message);
}
function checkOwnership(condition) {
  requireSafe(condition, '已存在其他或经过修改的 corelatex_active 配置，未覆盖。');
}
function parse(text) {
  try { return JSON.parse(text); }
  catch { throw new InstallError('无法解析客户端配置，已停止安装。'); }
}

function directory(path) {
  requireSafe(path && isAbsolute(path) && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(path)),
    '缺少当前用户的本地绝对路径，已停止安装。');
  return resolve(path);
}
function clientLayout(client, env) {
  const userPath = name => join(directory(env.USERPROFILE), name);
  switch (client) {
    case 'codex': {
      const home = env.CODEX_HOME ? directory(env.CODEX_HOME) : userPath('.codex');
      return { home, config: join(home, 'config.toml'), format: codexConfig };
    }
    case 'cursor': {
      const home = userPath('.cursor');
      return { home, config: join(home, 'mcp.json'), format: jsonConfig, type: 'stdio' };
    }
    case 'claude-code': {
      const home = env.CLAUDE_CONFIG_DIR ? directory(env.CLAUDE_CONFIG_DIR) : userPath('.claude');
      const config = env.CLAUDE_CONFIG_DIR ? join(home, '.claude.json') : userPath('.claude.json');
      return { home, config, format: jsonConfig, type: 'stdio' };
    }
    case 'claude-desktop':
      return { config: join(directory(env.APPDATA), 'Claude', 'claude_desktop_config.json'), format: jsonConfig };
    default: throw new InstallError(usage);
  }
}

// Only operate on regular, unlinked files. Check directory components as
// well, so an existing junction cannot redirect an installation.
function checkDirectory(path) {
  const parent = dirname(path);
  if (parent !== path) checkDirectory(parent);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  requireSafe(!stat || stat.isDirectory(), '安装路径包含链接或非目录，已停止安装。');
}
function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  requireSafe(stat.isFile() && stat.nlink === 1, '文件不是独立的普通文件，已停止安装。');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

function createFile(path, text) {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } catch (error) {
    unlinkSync(path);
    throw error;
  } finally {
    closeSync(fd);
  }
}

function tryLink(from, to) {
  try {
    linkSync(from, to);
    return true;
  } catch (error) {
    if (['EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) return false;
    throw error;
  }
}

function replaceFile(path, before, after, backup = false) {
  if (before === after) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const id = path + '.corelatex-' + randomUUID();
  const temporary = id + '.tmp', snapshot = id + '.bak';
  let staged = true, saved = false;
  createFile(temporary, after);
  try {
    requireSafe(read(path) === before, '安装时文件发生变化，请稍后重试。');
    if (before === undefined) {
      // Never replace a file another process just created. Some Windows
      // sandboxes disable hard links, so fall back to exclusive creation.
      if (!tryLink(temporary, path)) createFile(path, after);
    } else {
      // A link to the original preserves its ACL and becomes an independent
      // backup on rename. Keep the fallback in the same private directory.
      if (backup) {
        if (!tryLink(path, snapshot)) {
          createFile(snapshot + '.tmp', before);
          try { renameSync(snapshot + '.tmp', snapshot); }
          catch (error) { unlinkSync(snapshot + '.tmp'); throw error; }
        }
        saved = true;
      }
      renameSync(temporary, path);
      staged = false;
    }
  } catch (error) {
    if (saved) unlinkSync(snapshot);
    throw error;
  } finally {
    if (staged) unlinkSync(temporary);
  }
  return true;
}

// Only inspect the structure needed for appending a table. Ignore comments
// and string contents, except for quoted versions of the two reserved keys.
// Reject unfinished strings and containers, ambiguous keys and inline maps.
function checkToml(text) {
  const strings = /#[^\r\n]*|"""(?:\\[\s\S]|[^"\\]|"(?!""))*"{3,5}|'''(?:[^']|'(?!''))*'{3,5}|"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'|["']/g;
  const flat = text.replace(strings, token => {
    if (token.startsWith('#')) return '';
    requireSafe(token.length > 1);
    if (token.startsWith('"""') || token.startsWith("'''")) return '_';
    const word = token.slice(1, -1).replace(/\\(?:u00|U000000|x)([\da-fA-F]{2})/g,
      (_, code) => String.fromCharCode(parseInt(code, 16)));
    return word === 'mcp_servers' || word === server ? word : '_';
  });
  const stack = [];
  for (const raw of flat.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!stack.length) {
      const header = /^\[([^[\]]+)\]$|^\[\[([^[\]]+)\]\]$/.exec(line);
      const key = header ? header[1] ?? header[2] : /^([^=]+)=.+$/.exec(line)?.[1];
      requireSafe(key && /^[\w-]+(?:\s*\.\s*[\w-]+)*$/.test(key.trim()));
      const path = key.split('.').map(part => part.trim());
      requireSafe(header || path.at(-1) !== 'mcp_servers');
      checkOwnership(!path.includes(server));
    }
    for (const char of line) {
      if (char === '{' || char === '[') stack.push(char === '{' ? '}' : ']');
      if (char === '}' || char === ']') requireSafe(stack.pop() === char);
    }
  }
  requireSafe(!stack.length);
}

// An upgrade can change only the Node path in our exact, marked block.
function codexConfig(text, entry) {
  const eol = newline(text);
  const block = command => [
    marker, '[mcp_servers.' + server + ']', 'command = ' + JSON.stringify(command),
    'args = ' + JSON.stringify(entry.args),
    'env = { ' + Object.entries(entry.env).map(([key, value]) => key + ' = ' + JSON.stringify(value)).join(', ') + ' }',
  ].join(eol);
  const current = /^# CoreLatex MCP \(install\.mjs\)\r?\n\[mcp_servers\.corelatex_active\]\r?\ncommand = (.+)\r?\nargs = .+\r?\nenv = .+$/m.exec(text);
  checkToml(current ? text.slice(0, current.index) : text);
  if (!current) return text + (text ? eol : '') + block(entry.command) + eol;
  checkToml(text.slice(current.index + current[0].length));
  const previous = parse(current[1]);
  checkOwnership(isNode(previous) && current[0] === block(previous));
  return text.slice(0, current.index) + block(entry.command) + text.slice(current.index + current[0].length);
}

// JSON.parse validates the whole file first. Locate members in the original
// text so large numbers, escapes and whitespace in unrelated settings survive
// byte-for-byte. Duplicate keys in the objects we touch are ambiguous.
function members(text, start) {
  const tokens = /("(?:[^"\\]|\\.)*")(\s*:\s*)?|[{}]/g;
  tokens.lastIndex = start;
  const result = new Map();
  let depth = 0, token;
  while ((token = tokens.exec(text))) {
    if (token[0] === '{') depth++;
    if (token[0] === '}' && --depth === 0) return result;
    if (depth === 1 && token[2]) {
      const key = parse(token[1]);
      requireSafe(!result.has(key));
      result.set(key, tokens.lastIndex);
    }
  }
  throw new InstallError('无法读取 JSON 配置，已停止安装。');
}

function jsonConfig(text, entry) {
  if (!text) text = '{}\n';
  const config = parse(text);
  requireSafe(isObject(config));
  const root = members(text, 0);
  const hasMap = root.has('mcpServers');
  if (hasMap) requireSafe(isObject(config.mcpServers));
  const start = hasMap ? root.get('mcpServers') : text.indexOf('{');
  const map = hasMap ? members(text, start) : root;
  if (hasMap && map.has(server)) {
    const existing = config.mcpServers[server];
    checkOwnership(isObject(existing) && isNode(existing.command)
      && isDeepStrictEqual({ ...existing, command: entry.command }, entry));
    const fields = members(text, map.get(server));
    members(text, fields.get('env'));
    if (existing.command === entry.command) return text;
    const index = fields.get('command');
    const previous = /^"(?:[^"\\]|\\.)*"/.exec(text.slice(index))[0];
    return text.slice(0, index) + JSON.stringify(entry.command) + text.slice(index + previous.length);
  }
  const add = { [server]: entry };
  const eol = newline(text);
  const indent = hasMap ? '  ' : '';
  const content = JSON.stringify(hasMap ? add : { mcpServers: add }, null, 2)
    .slice(1, -2).replaceAll('\n', eol + indent);
  const rest = text.slice(start + 1);
  return text.slice(0, start + 1) + content + (map.size ? ',' : '')
    + (/^\s*\n/.test(rest) ? '' : eol + indent + (map.size ? '  ' : '')) + rest;
}

function isNode(path) {
  return typeof path === 'string' && isAbsolute(path) && /^node(?:\.exe)?$/i.test(basename(path));
}

// Use the same instructions for the client shortcut and MCP prompts/get.
// A user may have their own skill, or have edited ours since installation.
const skillMarker = '<!-- CoreLatex MCP (install.mjs) ';
const managedSkill = body => body + skillMarker + hash('sha256', body) + ' -->\n';

function prepareCommand(home) {
  if (!home) return () => 'prompt';
  const file = join(home, 'skills', corelatexPrompt.name, 'SKILL.md');
  checkDirectory(dirname(file));
  const previous = read(file);
  if (previous !== undefined) {
    const index = previous.lastIndexOf(skillMarker);
    if (index < 0 || managedSkill(previous.slice(0, index)) !== previous) return () => 'preserved';
  }
  const next = managedSkill([
    '---', 'name: ' + corelatexPrompt.name,
    'description: ' + JSON.stringify(corelatexPrompt.description + ' 用于 /corelatex 或 $corelatex 指定的文稿任务。'),
    '---', '', corelatexPromptText(), '',
  ].join('\n'));
  return () => replaceFile(file, previous, next) ? 'installed' : 'current';
}

export function install(client, env, { commandOnly = false } = {}) {
  requireSafe(Number(process.versions.node.split('.')[0]) >= 24 && isNode(process.execPath),
    '请使用已安装的 Node.js 24 或更高版本运行。');
  const { home, config, format, type } = clientLayout(client, env);
  const installCommand = prepareCommand(home);
  if (commandOnly) {
    requireSafe(home, '该客户端通过 MCP 提示使用 corelatex，不支持单独安装斜杠命令。');
    return { shortcut: installCommand() };
  }
  const local = directory(env.LOCALAPPDATA);
  const plugin = join(local, 'CoreLatex-MCP', filename);
  checkDirectory(dirname(plugin));
  checkDirectory(dirname(config));
  const entry = {
    ...(type && { type }),
    command: process.execPath, args: [plugin],
    env: { CORELATEX_MCP_PROFILE: 'active', CORELATEX_MCP_PROFILE_DIR: join(local, 'CoreLatex', 'MCP') },
  };
  const source = read(join(import.meta.dirname, filename));
  const previous = read(plugin);
  const isPlugin = text => text?.includes("name: 'corelatex-mcp'") && text.includes('export function serve(');
  requireSafe(isPlugin(source), '安装包缺少有效的 CoreLatex MCP 入口文件。');
  requireSafe(previous === undefined || isPlugin(previous), '安装目录中已有其他文件，未覆盖。');
  const original = read(config);
  const bom = original?.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = original?.slice(bom.length) ?? '';
  const updated = format(text, entry);
  const copied = replaceFile(plugin, previous, source);
  const registered = replaceFile(config, original, bom + updated, true);
  return { copied, registered, backup: registered && original !== undefined, shortcut: installCommand() };
}

// Probe each protocol with a fresh stdio connection. Neither process
// inherits a project credential, follow profile or NODE_OPTIONS.
function verifyProtocol(env, modern) {
  const plugin = join(directory(env.LOCALAPPDATA), 'CoreLatex-MCP', filename);
  const clientInfo = { name: 'installer', version: '1' };
  const meta = 'io.modelcontextprotocol/';
  const protocolVersion = modern ? '2026-07-28' : '2025-11-25';
  const _meta = modern ? {
    [meta + 'protocolVersion']: protocolVersion, [meta + 'clientInfo']: clientInfo, [meta + 'clientCapabilities']: {},
  } : undefined;
  const requests = modern ? [{ id: 1, method: 'server/discover', params: { _meta } }] : [
    { id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo } },
    { method: 'notifications/initialized' },
  ];
  requests.push(
    { id: 2, method: 'tools/list', params: { _meta } },
    { id: 3, method: 'prompts/list', params: { _meta } },
    { id: 4, method: 'prompts/get', params: { _meta, name: corelatexPrompt.name } },
  );
  const input = requests.map(req => JSON.stringify({ jsonrpc: '2.0', ...req }) + '\n').join('');
  const child = spawnSync(process.execPath, [plugin], {
    input, env: { SystemRoot: env.SystemRoot }, encoding: 'utf8', timeout: 10_000, windowsHide: true,
  });
  const failure = 'MCP 已安装，但 ' + protocolVersion + ' stdio 自检失败。请检查 Node.js 版本和插件文件。';
  requireSafe(child.status === 0, failure);
  let replies;
  try { replies = child.stdout.trimEnd().split('\n').map(line => JSON.parse(line)); }
  catch { throw new InstallError(failure); }
  const results = new Map(replies.map(({ id, result }) => [id, result]));
  const handshake = results.get(1);
  if (modern) {
    requireSafe(handshake?.supportedVersions?.includes(protocolVersion) &&
      replies.every(r => r.result?.resultType === 'complete') &&
      [1, 2, 3].every(id => {
        const entry = results.get(id);
        return Number.isSafeInteger(entry?.ttlMs) && entry.ttlMs >= 0 && ['private', 'public'].includes(entry.cacheScope);
      }), failure);
  } else requireSafe(handshake?.protocolVersion === protocolVersion, failure);
  const info = modern ? handshake._meta?.[meta + 'serverInfo'] : handshake.serverInfo;
  const list = results.get(2)?.tools;
  requireSafe(replies.length === 4 && handshake.capabilities?.tools && handshake.capabilities.prompts &&
    handshake.instructions?.includes('get_task_context') &&
    results.get(3)?.prompts?.some(p => p.name === corelatexPrompt.name) &&
    results.get(4)?.messages?.[0]?.content?.text === corelatexPromptText() &&
    info?.name === 'corelatex-mcp' && /^\d+\.\d+\.\d+$/.test(info.version) && Array.isArray(list) &&
    list.find(t => t?.name === 'get_task_context')?.inputSchema?.properties?.cursor?.type === 'string' &&
    ['connect_task', 'get_editor_context', 'edit_selection', 'inspect_file', 'import_asset', 'compile_and_preview',
      'run_parallel_edits', 'finish_task'].every(name => list.some(t => t?.name === name)), failure);
  return { version: info.version, tools: list };
}

function verifyInstalled(env) {
  const result = verifyProtocol(env, true);
  requireSafe(isDeepStrictEqual(result, verifyProtocol(env, false)), '新旧 MCP 协议返回的插件版本或工具清单不一致。');
  return { version: result.version, count: result.tools.length };
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--help') {
      console.log(usage);
    } else {
      const commandOnly = args.length === 3 && args[2] === '--command-only';
      requireSafe((args.length === 2 || commandOnly) && args[0] === '--client' && clients.includes(args[1]), usage);
      requireSafe(process.platform === 'win32', '仅支持 Windows。');
      const { copied, registered, backup, shortcut } = install(args[1], process.env, { commandOnly });
      if (!commandOnly) {
        console.log(args[1] + ' 的 corelatex_active ' + (copied || registered ? '已安装或更新。' : '已是当前版本。'));
        if (backup) console.log('原配置已在同目录备份为 *.corelatex-*.bak，请妥善保管。');
        const { version, count } = verifyInstalled(process.env);
        console.log('CoreLatex MCP ' + version + ' verified, ' + count + ' tools (' + args[1] + ').');
        console.log('已验证新旧 MCP 协议、工具清单和提示 corelatex。');
      }
      if (shortcut === 'preserved') {
        console.warn('已有同名技能或本地修改，已保留。未安装新的 /corelatex 指令。');
        if (commandOnly) process.exitCode = 1;
      } else if (shortcut !== 'prompt') {
        console.log('已配置 /corelatex。重新加载客户端后，在斜杠菜单中选择 corelatex 并附上任务。');
      }
    }
  } catch (error) {
    console.error(error instanceof InstallError ? error.message : '安装失败，请检查文件格式、访问权限和客户端配置后重试。');
    process.exitCode = 1;
  }
}
