import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createStudyScheduleStore,
  sortScheduleEvents,
  scheduleCounts,
} from '../lib/study-schedule.js';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function makeStore(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-study-schedule-'));
  tempDirs.push(dir);
  const file = path.join(dir, 'study-schedule.json');
  let counter = 0;
  let ticks = 0;
  const store = createStudyScheduleStore({
    file,
    now: () => Date.UTC(2027, 0, 1, 10, 0, 0) + ticks++,
    idFactory: () => `ev_${++counter}`,
    ...overrides,
  });
  return { dir, file, store };
}

function expectCode(fn, code) {
  assert.throws(fn, error => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
}

const baseInput = (overrides = {}) => ({
  title: '复习函数的单调性',
  date: '2027-01-02',
  startTime: '19:00',
  endTime: '20:30',
  subject: '数学',
  note: '完成错题整理',
  ...overrides,
});

test('初始状态：未启用、没有日程', () => {
  const { store } = makeStore();
  const snap = store.snapshot('session-a');
  assert.equal(snap.enabled, false);
  assert.deepEqual(snap.events, []);
  assert.deepEqual(snap.counts, { total: 0, done: 0, pending: 0 });
});

test('未启用时拒绝 add/update/remove', () => {
  const { store } = makeStore();
  expectCode(() => store.add('session-a', baseInput()), 'SCHEDULE_NOT_ENABLED');
  expectCode(() => store.update('session-a', 'ev_1', { title: '新标题' }), 'SCHEDULE_NOT_ENABLED');
  expectCode(() => store.remove('session-a', 'ev_1'), 'SCHEDULE_NOT_ENABLED');
});

test('enable 持久化且按 sessionId 隔离', () => {
  const { file, store } = makeStore();
  const first = store.enable('session-a');
  assert.equal(first.alreadyEnabled, false);
  assert.equal(first.enabled, true);
  assert.equal(store.snapshot('session-a').enabled, true);
  assert.equal(store.snapshot('session-b').enabled, false);

  const again = store.enable('session-a');
  assert.equal(again.alreadyEnabled, true);

  const reloaded = createStudyScheduleStore({ file });
  assert.equal(reloaded.snapshot('session-a').enabled, true);
  assert.equal(reloaded.snapshot('session-b').enabled, false);
});

test('启用后另一个对话仍保持未启用', () => {
  const { store } = makeStore();
  store.enable('session-a');
  store.add('session-a', baseInput());
  assert.equal(store.snapshot('session-b').enabled, false);
  assert.deepEqual(store.snapshot('session-b').events, []);
  store.enable('session-b');
  assert.equal(store.snapshot('session-b').enabled, true);
  assert.deepEqual(store.snapshot('session-b').events, []);
  assert.equal(store.snapshot('session-a').events.length, 1);
});

test('添加日程：字段规范化、排序、计数并持久化', () => {
  const { file, store } = makeStore();
  store.enable('session-a');
  const evening = store.add('session-a', baseInput({ title: '  复习   函数单调性  ', startTime: '9:05', endTime: '10:00', note: '第一行\r\n第二行' }));
  const allDay = store.add('session-a', {
    title: '整理错题', date: '2027-01-02', subject: ' 数学 ', note: '',
  });
  const earlier = store.add('session-a', baseInput({ title: '晨读', date: '2027-01-01', startTime: '', endTime: '', subject: '' }));
  assert.equal(evening.event.title, '复习 函数单调性');
  assert.equal(evening.event.startTime, '09:05');
  assert.equal(evening.event.endTime, '10:00');
  assert.equal(evening.event.done, false);
  assert.equal(evening.event.note, '第一行\n第二行');
  assert.equal(evening.event.subject, '数学');
  assert.equal(allDay.event.startTime, '');
  assert.equal(earlier.event.date, '2027-01-01');
  assert.match(evening.event.createdAt, /^2027-01-01T10:00:00/);

  const snap = store.snapshot('session-a');
  assert.equal(snap.enabled, true);
  assert.deepEqual(snap.events.map(event => event.title), ['晨读', '整理错题', '复习 函数单调性']);
  assert.deepEqual(snap.counts, { total: 3, done: 0, pending: 3 });

  const reloaded = createStudyScheduleStore({ file });
  assert.equal(reloaded.snapshot('session-a').events.length, 3);
});

test('日期和时间校验', () => {
  const { store } = makeStore();
  store.enable('session-a');
  expectCode(() => store.add('session-a', baseInput({ date: '2027-02-30' })), 'SCHEDULE_DATE_INVALID');
  expectCode(() => store.add('session-a', baseInput({ date: '2027/01/02' })), 'SCHEDULE_DATE_INVALID');
  expectCode(() => store.add('session-a', baseInput({ title: '   ' })), 'SCHEDULE_TITLE_REQUIRED');
  expectCode(() => store.add('session-a', baseInput({ title: 'x'.repeat(81) })), 'SCHEDULE_TITLE_TOO_LONG');
  expectCode(() => store.add('session-a', baseInput({ startTime: '25:00' })), 'SCHEDULE_TIME_INVALID');
  expectCode(() => store.add('session-a', baseInput({ endTime: '18:59' })), 'SCHEDULE_TIME_ORDER');
  expectCode(() => store.add('session-a', baseInput({ startTime: '', endTime: '20:00' })), 'SCHEDULE_TIME_ORDER');
  expectCode(() => store.add('session-a', baseInput({ subject: 'x'.repeat(41) })), 'SCHEDULE_SUBJECT_TOO_LONG');
  expectCode(() => store.add('session-a', baseInput({ note: 'x'.repeat(501) })), 'SCHEDULE_NOTE_TOO_LONG');
  assert.deepEqual(store.snapshot('session-a').events, []);
});

test('更新日程：部分字段、完成状态、空修改和无效 id', () => {
  const { store } = makeStore();
  store.enable('session-a');
  const added = store.add('session-a', baseInput()).event;
  const updated = store.update('session-a', added.id, { title: '复习函数单调性（第二轮）', done: true, startTime: '', endTime: '' });
  assert.equal(updated.event.title, '复习函数单调性（第二轮）');
  assert.equal(updated.event.done, true);
  assert.equal(updated.event.startTime, '');
  assert.equal(updated.event.endTime, '');
  assert.equal(updated.event.date, '2027-01-02');
  assert.equal(updated.event.createdAt, added.createdAt);
  assert.notEqual(updated.event.updatedAt, added.updatedAt);
  assert.deepEqual(updated.counts, { total: 1, done: 1, pending: 0 });

  expectCode(() => store.update('session-a', added.id, {}), 'SCHEDULE_UPDATE_EMPTY');
  expectCode(() => store.update('session-a', 'missing', { done: true }), 'SCHEDULE_EVENT_NOT_FOUND');
  expectCode(() => store.update('session-a', added.id, { endTime: '21:00' }), 'SCHEDULE_TIME_ORDER');
  expectCode(() => store.update('session-a', added.id, { done: 'yes' }), 'SCHEDULE_DONE_INVALID');
  assert.equal(store.snapshot('session-a').events[0].title, '复习函数单调性（第二轮）');
});

test('删除日程后不可再次删除，计数同步更新', () => {
  const { store } = makeStore();
  store.enable('session-a');
  const first = store.add('session-a', baseInput()).event;
  store.add('session-a', baseInput({ title: '第二项' }));
  const result = store.remove('session-a', first.id);
  assert.equal(result.removed.id, first.id);
  assert.deepEqual(result.counts, { total: 1, done: 0, pending: 1 });
  expectCode(() => store.remove('session-a', first.id), 'SCHEDULE_EVENT_NOT_FOUND');
});

test('每个对话的日程数量有上限', () => {
  const { store } = makeStore({ maxEvents: 2 });
  store.enable('session-a');
  store.add('session-a', baseInput({ title: '一' }));
  store.add('session-a', baseInput({ title: '二' }));
  expectCode(() => store.add('session-a', baseInput({ title: '三' })), 'SCHEDULE_LIMIT');
  assert.equal(store.snapshot('session-a').events.length, 2);
});

test('损坏的数据文件不会被覆盖', () => {
  const { file, store } = makeStore();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{not json', 'utf8');
  expectCode(() => store.snapshot('session-a'), 'SCHEDULE_STORE_INVALID');
  expectCode(() => store.enable('session-a'), 'SCHEDULE_STORE_INVALID');
  assert.equal(fs.readFileSync(file, 'utf8'), '{not json');
});

test('未知的新版本数据文件拒绝写入', () => {
  const { file, store } = makeStore();
  fs.writeFileSync(file, JSON.stringify({ version: 2, sessions: { 'session-a': { enabled: true, events: [] } } }), 'utf8');
  expectCode(() => store.snapshot('session-a'), 'SCHEDULE_STORE_VERSION');
  expectCode(() => store.add('session-a', baseInput()), 'SCHEDULE_STORE_VERSION');
});

test('排序与计数辅助函数', () => {
  const events = [
    { id: 'c', date: '2027-01-02', startTime: '20:00', createdAt: '3', done: false },
    { id: 'a', date: '2027-01-02', startTime: '', createdAt: '1', done: true },
    { id: 'b', date: '2027-01-01', startTime: '09:00', createdAt: '2', done: false },
  ];
  assert.deepEqual(sortScheduleEvents(events).map(event => event.id), ['b', 'a', 'c']);
  assert.deepEqual(scheduleCounts(events), { total: 3, done: 1, pending: 2 });
});
