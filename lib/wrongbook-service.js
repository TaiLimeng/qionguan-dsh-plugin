import { QgError, clampInt } from './subjects.js';
import { ensureQgBridge, evaluateQg, probeQtBridge, qgBridgeStatus, sleep } from './qg-bridge.js';
import { readPluginState } from './qg-paths.js';
import {
  MASTERY_KEY,
  WRONGBOOK_KEY,
  normalizeWrongQuestion,
  applyWrongbookAdd,
  applyWrongbookReview,
  applyWrongbookRemove,
  wrongbookSummary,
  publicWrongItem,
} from './wrongbook-core.js';

const READ_WRONGBOOK_EXPR = `new Promise(function (resolve, reject) {
  var tries = 0;
  function attempt() {
    try {
      var keys = Object.keys(localStorage).filter(function (k) { return /^qg_wrong_v[0-9]+$/.test(k); });
      keys.sort(function (a, b) {
        var na = parseInt(a.replace('qg_wrong_v', ''), 10) || 0;
        var nb = parseInt(b.replace('qg_wrong_v', ''), 10) || 0;
        return na - nb;
      });
      var key = keys.length ? keys[keys.length - 1] : 'qg_wrong_v1';
      var items = [];
      try { var v = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(v)) items = v; } catch (e) {}
      var mastery = {};
      try { var m = JSON.parse(localStorage.getItem('qg_mastery_v1') || '{}'); if (m && typeof m === 'object' && !Array.isArray(m)) mastery = m; } catch (e) {}
      resolve({ key: key, items: items, mastery: mastery, keys: keys });
    } catch (e) {
      if (tries++ < 30) setTimeout(attempt, 200);
      else reject(e);
    }
  }
  attempt();
})`;

function quoteForJs(value) {
  return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

async function readState(port) {
  let value;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      value = await evaluateQg(port, READ_WRONGBOOK_EXPR, 12000);
      if (value && typeof value === 'object' && Array.isArray(value.items)) break;
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  if (!value || !Array.isArray(value.items)) {
    throw new QgError('WRONGBOOK_READ_FAILED', '无法读取穷观学习错题本：' + (lastError?.message || '页面未返回有效数据'));
  }
  return {
    key: /^qg_wrong_v\d+$/.test(value.key || '') ? value.key : WRONGBOOK_KEY,
    items: value.items.filter(it => it && typeof it === 'object'),
    mastery: value.mastery && typeof value.mastery === 'object' && !Array.isArray(value.mastery) ? value.mastery : {},
  };
}

async function writeState(port, state) {
  const keyLiteral = quoteForJs(state.key || WRONGBOOK_KEY);
  const itemsLiteral = quoteForJs(JSON.stringify(state.items || []));
  const masteryLiteral = quoteForJs(JSON.stringify(state.mastery || {}));
  const expr = `(() => {
    var key = ${keyLiteral};
    localStorage.setItem(key, ${itemsLiteral});
    localStorage.setItem('qg_mastery_v1', ${masteryLiteral});
    var stored;
    try { stored = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { stored = null; }
    return { key: key, total: Array.isArray(stored) ? stored.length : -1 };
  })()`;
  const result = await evaluateQg(port, expr);
  if (!result || result.total !== (state.items || []).length) {
    throw new QgError('WRONGBOOK_WRITE_FAILED', `错题本写入后校验失败（期望 ${(state.items || []).length} 条，页面读到 ${result?.total} 条）。`);
  }
  return result;
}

async function connectedPort(restart = false) {
  const bridge = await ensureQgBridge({ restart });
  return bridge.port;
}

/** 读取错题本并返回摘要 + 筛选、分页后的条目。 */
export async function wrongbookList(options = {}) {
  const port = readPluginState().bridgePort;
  const probe = port ? await probeQtBridge(Number(port)) : null;
  if (!probe?.connected) await connectedPort(false);
  const state = await readState(Number(readPluginState().bridgePort));
  const now = Date.now();
  const filter = ['all', 'due', 'mastered'].includes(options.filter) ? options.filter : 'all';
  const limit = clampInt(options.limit, 1, 100, 20);
  let list = state.items.slice();
  if (filter === 'due') list = list.filter(it => !it.mastered && Number(it.due) <= now);
  else if (filter === 'mastered') list = list.filter(it => !!it.mastered);
  else list = list.slice().reverse();
  const totalMatched = list.length;
  return {
    ok: true,
    key: state.key,
    summary: wrongbookSummary(state, now),
    filter,
    totalMatched,
    items: list.slice(0, limit).map(publicWrongItem),
    truncated: totalMatched > limit,
  };
}

/** 按穷观 wrongbook.js 的 addWrong + logMastery 规则把错题写入 localStorage。 */
export async function wrongbookAdd(options = {}) {
  const rawItems = Array.isArray(options.items) ? options.items : [];
  if (!rawItems.length) throw new QgError('WRONG_ITEMS_REQUIRED', '请提供至少一道错题（items 数组）。');
  const defaults = { subject: options.subject, point: options.point, pointId: options.pointId, type: options.type, difficulty: options.difficulty };
  const normalized = rawItems.map(item => normalizeWrongQuestion(item, defaults));
  const bridge = await ensureQgBridge({ restart: options.restart === true });
  const state = await readState(bridge.port);
  const now = Date.now();
  const next = applyWrongbookAdd(state, normalized, now);
  await writeState(bridge.port, next);
  const affected = next.items.filter(it => next.addedIds.includes(it.id) || next.updatedIds.includes(it.id));
  return {
    ok: true,
    key: next.key,
    summary: wrongbookSummary(next, now),
    addedIds: next.addedIds,
    updatedIds: next.updatedIds,
    added: next.addedIds.length,
    updated: next.updatedIds.length,
    items: affected.map(publicWrongItem),
    bridge: { port: bridge.port, started: bridge.started, restarted: bridge.restarted },
  };
}

export async function wrongbookReview(options = {}) {
  const id = String(options.wrongId ?? '').trim();
  if (!id) throw new QgError('WRONG_ID_REQUIRED', '请提供 wrongId。');
  if (typeof options.correct !== 'boolean') throw new QgError('CORRECT_REQUIRED', '请提供 correct（true=这次会了，false=还是不会）。');
  const bridge = await ensureQgBridge({ restart: options.restart === true });
  const state = await readState(bridge.port);
  const now = Date.now();
  const next = applyWrongbookReview(state, id, options.correct, now);
  await writeState(bridge.port, next);
  return {
    ok: true,
    key: next.key,
    summary: wrongbookSummary(next, now),
    item: publicWrongItem(next.item),
    before: publicWrongItem(next.before),
    correct: options.correct,
  };
}

export async function wrongbookRemove(options = {}) {
  const id = String(options.wrongId ?? '').trim();
  if (!id) throw new QgError('WRONG_ID_REQUIRED', '请提供 wrongId。');
  const bridge = await ensureQgBridge({ restart: options.restart === true });
  const state = await readState(bridge.port);
  const next = applyWrongbookRemove(state, id);
  await writeState(bridge.port, next);
  return { ok: true, key: next.key, summary: wrongbookSummary(next, Date.now()), removedId: id };
}

export async function wrongbookConnect(options = {}) {
  const bridge = await ensureQgBridge({ restart: options.restart === true });
  const state = await readState(bridge.port);
  const now = Date.now();
  return {
    ok: true,
    connected: true,
    port: bridge.port,
    started: bridge.started,
    restarted: bridge.restarted,
    key: state.key,
    summary: wrongbookSummary(state, now),
    pageTitle: bridge.page?.title || '穷观学习',
    note: '错题本桥接已连接。请保持穷观学习以桥接模式运行；重新启动穷观后，下次错题本操作会自动重连已保存的端口。',
  };
}

export { qgBridgeStatus };
