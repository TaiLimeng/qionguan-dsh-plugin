import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { QgError } from './subjects.js';
import { pluginStateFile } from './qg-paths.js';

/**
 * 本对话内的学习日程存储。
 *
 * 数据保存在 DSH 插件状态目录的 study-schedule.json 中，按 sessionId 隔离：
 * - enabled 只会在用户明确要求启用时由 qg_schedule action=enable 置为 true；
 * - 一旦启用就保存在该对话名下，不随页面刷新丢失；
 * - 每个对话最多 200 条，所有写入先写临时文件再重命名，避免半写状态。
 *
 * 这是插件自己的本地文件，不写入 DSH 会话日志，也不修改穷观学习的数据。
 */
export const STUDY_SCHEDULE_VERSION = 1;
export const DEFAULT_MAX_SCHEDULE_EVENTS = 200;

const TITLE_MAX = 80;
const SUBJECT_MAX = 40;
const NOTE_MAX = 500;
const DATE_MIN_YEAR = 1900;
const DATE_MAX_YEAR = 2200;

function fail(code, message) {
  throw new QgError(code, message);
}

function textLength(value) {
  return [...String(value)].length;
}

function normalizeSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function studyScheduleFile() {
  return path.join(path.dirname(pluginStateFile()), 'study-schedule.json');
}

function normalizeSessionId(sessionId) {
  const id = String(sessionId ?? '').trim();
  if (!id) fail('SCHEDULE_SESSION_REQUIRED', '无法确定当前对话，未执行学习日程操作。');
  return id;
}

export function validateScheduleTitle(value) {
  const title = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!title) fail('SCHEDULE_TITLE_REQUIRED', '请填写学习日程内容。');
  if (textLength(title) > TITLE_MAX) fail('SCHEDULE_TITLE_TOO_LONG', `学习日程内容不能超过 ${TITLE_MAX} 个字符。`);
  return title;
}

export function validateScheduleDate(value) {
  const date = String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) fail('SCHEDULE_DATE_INVALID', '日期格式应为 YYYY-MM-DD。');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < DATE_MIN_YEAR || year > DATE_MAX_YEAR) fail('SCHEDULE_DATE_INVALID', '日期超出支持范围。');
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    fail('SCHEDULE_DATE_INVALID', '日期无效，请填写真实存在的日期。');
  }
  return date;
}

export function validateScheduleTime(value, label = '时间') {
  const time = String(value ?? '').trim();
  if (!time) return '';
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) fail('SCHEDULE_TIME_INVALID', `${label}格式应为 HH:mm。`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) fail('SCHEDULE_TIME_INVALID', `${label}必须在 00:00 到 23:59 之间。`);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function validateSubject(value) {
  const subject = normalizeSpaces(value);
  if (textLength(subject) > SUBJECT_MAX) fail('SCHEDULE_SUBJECT_TOO_LONG', `科目/分类不能超过 ${SUBJECT_MAX} 个字符。`);
  return subject;
}

function validateNote(value) {
  const note = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (textLength(note) > NOTE_MAX) fail('SCHEDULE_NOTE_TOO_LONG', `备注不能超过 ${NOTE_MAX} 个字符。`);
  return note;
}

function hasField(input, key) {
  return !!input && typeof input === 'object' && Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined;
}

/** 校验并合并一条日程的输入；partial=true 时只处理显式提供的字段。 */
function normalizeEventInput(raw, existing = null) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const partial = !!existing;
  const out = partial ? { ...existing } : {
    title: '',
    date: '',
    startTime: '',
    endTime: '',
    subject: '',
    note: '',
    done: false,
  };
  if (!partial || hasField(source, 'title')) out.title = validateScheduleTitle(source.title);
  if (!partial || hasField(source, 'date')) out.date = validateScheduleDate(source.date);
  if (!partial || hasField(source, 'startTime')) out.startTime = validateScheduleTime(source.startTime, '开始时间');
  if (!partial || hasField(source, 'endTime')) out.endTime = validateScheduleTime(source.endTime, '结束时间');
  if (!partial || hasField(source, 'subject')) out.subject = validateSubject(source.subject);
  if (!partial || hasField(source, 'note')) out.note = validateNote(source.note);
  if (hasField(source, 'done')) {
    if (typeof source.done !== 'boolean') fail('SCHEDULE_DONE_INVALID', 'done 必须是 true 或 false。');
    out.done = source.done;
  }
  if (out.endTime) {
    if (!out.startTime) fail('SCHEDULE_TIME_ORDER', '填写结束时间前请先填写开始时间。');
    if (out.endTime <= out.startTime) fail('SCHEDULE_TIME_ORDER', '结束时间必须晚于开始时间。');
  }
  return out;
}

export function sortScheduleEvents(events) {
  return [...(events || [])].sort((a, b) => (
    String(a?.date ?? '').localeCompare(String(b?.date ?? ''))
    || String(a?.startTime ?? '').localeCompare(String(b?.startTime ?? ''))
    || String(a?.createdAt ?? '').localeCompare(String(b?.createdAt ?? ''))
    || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
  ));
}

export function scheduleCounts(events) {
  const list = Array.isArray(events) ? events : [];
  const done = list.filter(event => event?.done === true).length;
  return { total: list.length, done, pending: list.length - done };
}

function emptyStore() {
  return { version: STUDY_SCHEDULE_VERSION, sessions: {} };
}

function storageError(action, error) {
  return new QgError('SCHEDULE_STORAGE_ERROR', `无法${action}学习日程数据：${error?.message || error}`);
}

const UPDATE_FIELDS = ['title', 'date', 'startTime', 'endTime', 'subject', 'note', 'done'];

/**
 * 创建一个可注入文件路径/时钟/ID 工厂的日程 store（便于隔离测试）。
 * @param {{file?: string, now?: () => number, idFactory?: () => string, maxEvents?: number}} options
 */
export function createStudyScheduleStore(options = {}) {
  const file = options.file || studyScheduleFile();
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const maxEvents = Number.isInteger(options.maxEvents) && options.maxEvents > 0 ? options.maxEvents : DEFAULT_MAX_SCHEDULE_EVENTS;
  const idFactory = typeof options.idFactory === 'function'
    ? options.idFactory
    : () => `ev_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

  function readStore() {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyStore();
      throw storageError('读取', error);
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      fail('SCHEDULE_STORE_INVALID', '学习日程数据文件不是有效的 JSON；为避免覆盖原数据，本次未做任何修改。');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fail('SCHEDULE_STORE_INVALID', '学习日程数据文件格式无效；为避免覆盖原数据，本次未做任何修改。');
    }
    if (parsed.version !== undefined && parsed.version !== STUDY_SCHEDULE_VERSION) {
      fail('SCHEDULE_STORE_VERSION', `学习日程数据版本（${parsed.version}）高于当前插件支持的版本（${STUDY_SCHEDULE_VERSION}），为避免写坏数据未执行操作。`);
    }
    if (!parsed.sessions || typeof parsed.sessions !== 'object' || Array.isArray(parsed.sessions)) {
      fail('SCHEDULE_STORE_INVALID', '学习日程数据文件缺少有效的 sessions 对象；为避免覆盖原数据，本次未做任何修改。');
    }
    return { ...parsed, version: STUDY_SCHEDULE_VERSION, sessions: { ...parsed.sessions } };
  }

  function writeStore(store) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, file);
    } catch (error) {
      throw storageError('保存', error);
    }
  }

  function sessionState(store, sessionId) {
    const id = normalizeSessionId(sessionId);
    const raw = store.sessions[id];
    if (raw === undefined) return { id, record: null, enabled: false, events: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('SCHEDULE_STORE_INVALID', '当前对话的学习日程记录格式无效；为避免写坏数据未执行操作。');
    }
    const rawEvents = raw.events === undefined ? [] : raw.events;
    if (!Array.isArray(rawEvents)) {
      fail('SCHEDULE_STORE_INVALID', '当前对话的学习日程记录缺少有效的 events 数组；为避免写坏数据未执行操作。');
    }
    return { id, record: raw, enabled: raw.enabled === true, events: rawEvents };
  }

  function writeSession(store, state, enabled, events) {
    const base = state.record && typeof state.record === 'object' && !Array.isArray(state.record) ? state.record : {};
    const sorted = sortScheduleEvents(events);
    store.sessions[state.id] = {
      ...base,
      enabled,
      events: sorted,
      updatedAt: new Date(now()).toISOString(),
    };
    writeStore(store);
    return sorted;
  }

  function publicSnapshot(state, enabled, events) {
    const sorted = enabled ? sortScheduleEvents(events) : [];
    return {
      enabled,
      events: sorted,
      counts: scheduleCounts(sorted),
      updatedAt: state?.record?.updatedAt || null,
    };
  }

  function snapshot(sessionId) {
    const store = readStore();
    const state = sessionState(store, sessionId);
    return publicSnapshot(state, state.enabled, state.events);
  }

  /** 开启当前对话的学习日程；已开启时保持原状，不清空已有日程。 */
  function enable(sessionId) {
    const store = readStore();
    const state = sessionState(store, sessionId);
    if (state.enabled) {
      return { alreadyEnabled: true, ...publicSnapshot(state, true, state.events) };
    }
    const events = writeSession(store, state, true, state.events);
    return { alreadyEnabled: false, ...publicSnapshot({ record: store.sessions[state.id] }, true, events) };
  }

  function add(sessionId, input) {
    const store = readStore();
    const state = sessionState(store, sessionId);
    if (!state.enabled) fail('SCHEDULE_NOT_ENABLED', '学习日程尚未在本对话开启。只有用户明确要求使用学习日程组件时，才能先调用 qg_schedule action=enable。');
    if (state.events.length >= maxEvents) fail('SCHEDULE_LIMIT', `当前对话的日程数量已达上限（${maxEvents} 条），请先删除不再需要的日程。`);
    const values = normalizeEventInput(input, null);
    let id = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = String(idFactory()).trim();
      if (candidate && !state.events.some(event => event.id === candidate)) { id = candidate; break; }
    }
    if (!id) fail('SCHEDULE_STORAGE_ERROR', '无法生成唯一的日程 id，请重试。');
    const stamp = new Date(now()).toISOString();
    const event = { id, ...values, createdAt: stamp, updatedAt: stamp };
    const events = writeSession(store, state, true, [...state.events, event]);
    return { event: events.find(item => item.id === id), counts: scheduleCounts(events) };
  }

  function update(sessionId, id, patch) {
    const store = readStore();
    const state = sessionState(store, sessionId);
    if (!state.enabled) fail('SCHEDULE_NOT_ENABLED', '学习日程尚未在本对话开启。只有用户明确要求使用学习日程组件时，才能先调用 qg_schedule action=enable。');
    const eventId = String(id ?? '').trim();
    if (!eventId) fail('SCHEDULE_EVENT_ID_REQUIRED', '请提供要修改的日程 id。');
    const index = state.events.findIndex(event => event?.id === eventId);
    if (index < 0) fail('SCHEDULE_EVENT_NOT_FOUND', '没有找到这条日程，可能已被删除；请刷新后重试。');
    if (!UPDATE_FIELDS.some(key => hasField(patch, key))) {
      fail('SCHEDULE_UPDATE_EMPTY', '请提供至少一个要修改的字段（title、date、startTime、endTime、subject、note、done）。');
    }
    const merged = normalizeEventInput(patch, state.events[index]);
    merged.updatedAt = new Date(now()).toISOString();
    const events = state.events.map((event, i) => (i === index ? merged : event));
    const sorted = writeSession(store, state, true, events);
    return { event: sorted.find(event => event.id === eventId), counts: scheduleCounts(sorted) };
  }

  function remove(sessionId, id) {
    const store = readStore();
    const state = sessionState(store, sessionId);
    if (!state.enabled) fail('SCHEDULE_NOT_ENABLED', '学习日程尚未在本对话开启。只有用户明确要求使用学习日程组件时，才能先调用 qg_schedule action=enable。');
    const eventId = String(id ?? '').trim();
    if (!eventId) fail('SCHEDULE_EVENT_ID_REQUIRED', '请提供要删除的日程 id。');
    const index = state.events.findIndex(event => event?.id === eventId);
    if (index < 0) fail('SCHEDULE_EVENT_NOT_FOUND', '没有找到这条日程，可能已被删除；请刷新后重试。');
    const removed = state.events[index];
    const events = writeSession(store, state, true, state.events.filter((_, i) => i !== index));
    return { removed, counts: scheduleCounts(events) };
  }

  return { file, readStore, snapshot, enable, add, update, remove, maxEvents };
}

/** 默认 store 是纯本地文件存储；每次调用按当前 DSH_HOME 定位文件。 */
export function createDefaultStudyScheduleStore() {
  return createStudyScheduleStore();
}
