import { QgError, TYPES, canonicalType, clampInt, subjectByKey } from './subjects.js';
import { parseSubjectInput } from './library.js';
import { findKnowledgePoint } from './knowledge.js';

export const WRONGBOOK_KEY = 'qg_wrong_v1';
export const MASTERY_KEY = 'qg_mastery_v1';
export const WRONGBOOK_DAYS = Object.freeze([1, 2, 4, 7, 15, 30]);
export const WRONGBOOK_DAY_MS = 86400000;
export const WRONGBOOK_MAX_ITEMS = 300;

/** 与穷观 wrongbook.js 完全相同的题目指纹：djb2 变体，按 subject|stem 计算。 */
export function wrongbookFingerprint(subject, stem) {
  const s = String(subject || '') + '|' + String(stem || '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'w' + (h >>> 0).toString(36);
}

export function normalizeWrongQuestion(raw, defaults = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new QgError('WRONG_ITEM_INVALID', '错题条目必须是对象。');
  const subject = parseSubjectInput(raw.subject ?? defaults.subject);
  if (!subject) throw new QgError('SUBJECT_REQUIRED', '每道错题都需要学科（subject）；无法从题目安全推断时不写入错题本。');
  const typeKey = canonicalType(raw.type ?? raw.typeLabel ?? defaults.type ?? 'single');
  if (!typeKey) throw new QgError('WRONG_ITEM_INVALID', '错题的 type 无法识别，应为 single/multi/blank/essay 或单选/多选/填空/解答。');
  const difficulty = clampInt(raw.difficulty ?? defaults.difficulty, 1, 5, 3);
  const stem = String(raw.stem ?? raw.question ?? '').trim();
  if (stem.length < 4) throw new QgError('WRONG_ITEM_INVALID', '错题缺少题干（stem）。');
  const answer = String(raw.answer ?? '').trim();
  if (!answer) throw new QgError('WRONG_ITEM_INVALID', '错题缺少答案（answer）。');
  const analysis = String(raw.analysis ?? raw.explanation ?? '').trim();
  const options = (Array.isArray(raw.options) ? raw.options : []).map(v => String(v).trim()).filter(Boolean).slice(0, 8);
  let point = String(raw.point ?? raw.knowledgePoint ?? defaults.point ?? '').trim();
  let pointId = String(raw.pointId ?? defaults.pointId ?? '').trim();
  if (!pointId && point) {
    const found = findKnowledgePoint(subject.key, point);
    if (found) pointId = found.id;
  }
  if (!point && pointId) {
    const found = findKnowledgePoint(subject.key, pointId);
    if (found) point = found.name;
  }
  return {
    subjectKey: subject.key,
    subjectName: subject.name,
    type: TYPES[typeKey].jsonType,
    difficulty,
    stem,
    options,
    answer,
    analysis,
    point: point.slice(0, 120),
    pointId: pointId.slice(0, 120),
  };
}

function enforceLimit(items) {
  while (items.length > WRONGBOOK_MAX_ITEMS) {
    let removeAt = items.findIndex(it => it && it.mastered);
    if (removeAt < 0) removeAt = 0;
    items.splice(removeAt, 1);
  }
}

function cloneState(state) {
  return {
    key: state.key || WRONGBOOK_KEY,
    items: Array.isArray(state.items) ? state.items.map(it => ({ ...it })) : [],
    mastery: state.mastery && typeof state.mastery === 'object' && !Array.isArray(state.mastery) ? { ...state.mastery } : {},
    masteryKey: state.masteryKey || MASTERY_KEY,
  };
}

function logMastery(mastery, item, right, now) {
  if (!item.subject || !item.pointId) return;
  const k = `${item.subject}|${item.pointId}`;
  const e = mastery[k] && typeof mastery[k] === 'object' ? { ...mastery[k] } : { r: 0, w: 0, t: 0, name: item.point || '' };
  if (right) e.r = (e.r || 0) + 1; else e.w = (e.w || 0) + 1;
  e.t = now;
  e.name = item.point || e.name || '';
  mastery[k] = e;
}

/** 纯函数：按穷观 wrongbook.js 的 addWrong + logMastery 逻辑更新状态。 */
export function applyWrongbookAdd(state, normalizedItems, now = Date.now()) {
  const next = cloneState(state);
  const added = [];
  const updated = [];
  for (const q of normalizedItems) {
    const id = wrongbookFingerprint(q.subjectKey, q.stem);
    let it = next.items.find(x => x.id === id);
    if (!it) {
      it = {
        id,
        subject: q.subjectKey,
        subjectName: q.subjectName || '',
        point: q.point || '',
        pointId: q.pointId || '',
        type: q.type || '',
        difficulty: q.difficulty || '',
        stem: q.stem || '',
        options: (q.options || []).slice(0, 8),
        answer: q.answer || '',
        analysis: q.analysis || '',
        added: now,
        reviews: 0,
        box: 0,
        mastered: false,
        due: now + WRONGBOOK_DAYS[0] * WRONGBOOK_DAY_MS,
        wrongs: 0,
      };
      next.items.push(it);
      added.push(id);
    } else {
      updated.push(id);
    }
    it.box = 0;
    it.mastered = false;
    it.due = now + WRONGBOOK_DAYS[0] * WRONGBOOK_DAY_MS;
    it.wrongs = (it.wrongs || 0) + 1;
    logMastery(next.mastery, { subject: it.subject, pointId: it.pointId, point: it.point }, false, now);
  }
  enforceLimit(next.items);
  return { ...next, addedIds: added, updatedIds: updated };
}

/** 纯函数：模拟穷观 review() 的“这次会了 / 还是不会”逻辑。 */
export function applyWrongbookReview(state, id, correct, now = Date.now()) {
  const next = cloneState(state);
  const it = next.items.find(x => x.id === id);
  if (!it) throw new QgError('WRONG_NOT_FOUND', `错题本中没有 id 为「${id}」的条目。`);
  const before = { ...it };
  it.reviews = (it.reviews || 0) + 1;
  it.last = now;
  if (correct) {
    if (it.box >= WRONGBOOK_DAYS.length - 1) it.mastered = true;
    else {
      it.box = (Number.isInteger(it.box) ? it.box : 0) + 1;
      it.due = now + WRONGBOOK_DAYS[it.box] * WRONGBOOK_DAY_MS;
    }
  } else {
    it.box = 0;
    it.due = now + WRONGBOOK_DAYS[0] * WRONGBOOK_DAY_MS;
    it.wrongs = (it.wrongs || 0) + 1;
  }
  logMastery(next.mastery, { subject: it.subject, pointId: it.pointId, point: it.point }, correct, now);
  enforceLimit(next.items);
  return { ...next, item: it, before };
}

export function applyWrongbookRemove(state, id) {
  const next = cloneState(state);
  const had = next.items.some(x => x.id === id);
  if (!had) throw new QgError('WRONG_NOT_FOUND', `错题本中没有 id 为「${id}」的条目。`);
  next.items = next.items.filter(x => x.id !== id);
  return next;
}

export function wrongbookSummary(state, now = Date.now()) {
  const items = state.items || [];
  return {
    key: state.key || WRONGBOOK_KEY,
    total: items.length,
    due: items.filter(it => !it.mastered && Number(it.due) <= now).length,
    mastered: items.filter(it => !!it.mastered).length,
  };
}

export function publicWrongItem(it) {
  return {
    id: it.id,
    subject: subjectByKey(it.subject)?.name || it.subjectName || it.subject || '',
    subjectKey: it.subject || '',
    subjectName: it.subjectName || '',
    type: it.type || '',
    difficulty: it.difficulty ?? null,
    point: it.point || '',
    pointId: it.pointId || '',
    stem: it.stem || '',
    options: Array.isArray(it.options) ? it.options : [],
    answer: it.answer || '',
    analysis: it.analysis || '',
    box: Number.isInteger(it.box) ? it.box : 0,
    mastered: !!it.mastered,
    wrongs: it.wrongs || 1,
    reviews: it.reviews || 0,
    due: it.due || null,
    added: it.added || null,
    last: it.last || null,
  };
}
