import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { QgError } from './subjects.js';
import {
  resolveQgHomeInfo,
  readPluginState,
  writePluginState,
} from './qg-paths.js';

const APP_PAGE_RE = /^https:\/\/app\.local\//i;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function httpGetJson(port, pathname, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout: timeoutMs, headers: { Accept: 'application/json' } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { reject(error); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function chooseQgPage(targets) {
  if (!Array.isArray(targets)) return null;
  return targets.find(t => t && t.type === 'page' && typeof t.url === 'string' && APP_PAGE_RE.test(t.url) && t.webSocketDebuggerUrl) || null;
}

export async function probeQtBridge(port) {
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) return { connected: false, port: Number(port), error: 'invalid port' };
  try {
    const targets = await httpGetJson(Number(port), '/json/list', 1200);
    const page = chooseQgPage(targets);
    return page
      ? { connected: true, port: Number(port), page, targets }
      : { connected: false, port: Number(port), error: targets.length ? '端口上有调试页面，但不是穷观学习 app.local 页面' : '没有页面目标' };
  } catch (error) {
    return { connected: false, port: Number(port), error: error?.message || String(error) };
  }
}

function openWebSocket(url, timeoutMs = 5000) {
  if (typeof WebSocket !== 'function') return Promise.reject(new QgError('WEBSOCKET_UNAVAILABLE', '当前 Node/Electron 运行时没有全局 WebSocket，无法使用穷观错题本桥接。'));
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(url); } catch (error) { reject(error); return; }
    const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('连接调试页面超时')); }, timeoutMs);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')); }, { once: true });
  });
}

/** 连接到穷观页面并在 app.local 源里执行一段 JavaScript，返回按值反序列化的结果。 */
export async function evaluateQg(port, expression, timeoutMs = 6000) {
  const probe = await probeQtBridge(port);
  if (!probe.connected) throw new QgError('QG_BRIDGE_UNAVAILABLE', '无法连接穷观学习错题本桥接：' + (probe.error || '未运行桥接模式'));
  const ws = await openWebSocket(probe.page.webSocketDebuggerUrl, timeoutMs);
  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', event => {
    let msg;
    try { msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data)); } catch { return; }
    if (!msg || typeof msg.id !== 'number') return;
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} 超时`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
  });
  try {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: false });
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description || result.exceptionDetails.text || '页面脚本执行失败';
      throw new QgError('QG_PAGE_ERROR', '穷观学习页面脚本执行失败：' + String(detail).slice(0, 500));
    }
    return result?.result?.value;
  } finally {
    ws.close();
  }
}

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function bridgeEnv(port) {
  const env = { ...process.env };
  const current = env.QG_WEBVIEW_ARGS || '';
  const cleaned = current
    .replace(/--remote-debugging-port(?:=|\s+)\S+/g, '')
    .replace(/--remote-allow-origins(?:=|\s+)\S+/g, '')
    .trim();
  env.QG_WEBVIEW_ARGS = `${cleaned ? cleaned + ' ' : ''}--remote-debugging-port=${port} --remote-allow-origins=*`;
  return env;
}

function spawnQG(exe, cwd, port) {
  const errors = [];
  try {
    const child = spawn(exe, [], {
      cwd,
      env: bridgeEnv(port),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.on('error', error => errors.push(error));
    child.unref();
  } catch (error) {
    errors.push(error);
  }
  return errors;
}

function killQgProcess(exe) {
  if (process.platform !== 'win32') {
    try { execFileSync('pkill', ['-f', path.basename(exe)], { stdio: 'ignore', timeout: 5000 }); } catch { /* ignore */ }
    return;
  }
  try { execFileSync('taskkill.exe', ['/IM', path.basename(exe), '/F'], { stdio: 'ignore', timeout: 6000 }); } catch { /* 可能本来没运行 */ }
}

async function waitForBridge(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await probeQtBridge(port);
    if (last.connected) return last;
    await sleep(300);
  }
  return last || { connected: false, port };
}

/**
 * 确保存在一个可用的穷观 CDP 桥接。
 * 前提：穷观必须由设置了 QG_WEBVIEW_ARGS 的进程启动；若穷观未运行，该函数会自动以桥接模式启动它。
 * 若穷观已在普通模式运行，默认不杀进程；只有 restart=true 时才重启（会关闭正在运行的穷观窗口）。
 */
export async function ensureQgBridge(options = {}) {
  const location = resolveQgHomeInfo();
  const layout = location.layout;
  const exe = layout.exe;
  const state = readPluginState();
  let port = Number(state.bridgePort) || null;
  if (port) {
    const existing = await probeQtBridge(port);
    if (existing.connected) return { connected: true, started: false, restarted: false, port, page: existing.page };
  }
  port = await findFreePort();
  if (!exe) {
    throw new QgError('QG_EXE_NOT_FOUND', '已找到穷观学习资料库但未找到穷观学习.exe，无法启动错题本读写通道。请手动启动穷观学习后重试，或检查 qgHome 是否指向完整安装目录。');
  }
  let spawnErrors = spawnQG(exe, layout.home, port);
  let probe = await waitForBridge(port, 12000);
  if (!probe.connected) {
    if (options.restart) {
      killQgProcess(exe);
      await sleep(500);
      spawnErrors = spawnErrors.concat(spawnQG(exe, layout.home, port));
      probe = await waitForBridge(port, 12000);
    }
    if (!probe.connected) {
      const err = spawnErrors.find(Boolean);
      const detail = err ? `（启动错误：${err.message || err}）` : '';
      throw new QgError(
        'QG_BRIDGE_UNAVAILABLE',
        '无法连接穷观学习的错题本桥接通道。若穷观学习已在普通模式运行，请先退出穷观学习后重试；或在确认可以关闭当前穷观窗口后传 restart=true 让插件以桥接模式重启它。' + detail,
      );
    }
  }
  writePluginState({ bridgePort: port });
  return { connected: true, started: true, restarted: !!options.restart, port, page: probe.page };
}

export async function qgBridgeStatus(options = {}) {
  const state = readPluginState();
  const port = Number(state.bridgePort) || null;
  if (!port) return { connected: false, port: null, message: '尚未建立错题本桥接。' };
  const probe = await probeQtBridge(port);
  return probe.connected
    ? { connected: true, port, title: probe.page.title || '', url: probe.page.url || '' }
    : { connected: false, port, message: '桥接端口未连接（穷观可能已关闭或本次不是以桥接模式启动）。' };
}

export function qgBridgeLauncherHint(port) {
  return {
    port: Number(port) || null,
    note: '错题本写入需要穷观学习以本地调试端口启动。首次调用 qg_wrongbook 时，插件会在穷观未运行时自动启动桥接；若穷观已在普通模式运行，请退出后重试或传 restart=true。',
  };
}

export { sleep };
