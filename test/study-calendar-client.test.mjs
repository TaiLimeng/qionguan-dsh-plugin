import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8');

let registration;
const sandbox = {
  Intl,
  Date,
  Map,
  Set,
  Array,
  Object,
  Number,
  String,
  RegExp,
  JSON,
  Math,
  window: { __ModuleLoader__: { load(value) { registration = value; } } },
};
vm.runInNewContext(source, sandbox, { filename: 'client.js' });

const reactStub = {
  Fragment: 'Fragment',
  createElement: (...args) => ({ type: 'element', args }),
  useEffect() {},
  useState(value) { return [value, () => {}]; },
  useMemo(factory) { return factory(); },
  useRef(value) { return { current: value }; },
  useId() { return 'form-id'; },
};
const reactDomStub = { createPortal: node => node };
const plugin = registration.factory(name => (name === 'react' ? reactStub : reactDomStub));
const hook = plugin.__qgTest;
const plain = value => JSON.parse(JSON.stringify(value));

test('client.js 注册标识、插件注入和语言字典一致', () => {
  assert.equal(registration.id, '@local/qionguan-learning');
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'connection', 'locale']);
  assert.equal(typeof plugin.apply, 'function');
  assert.ok(hook);
  assert.deepEqual(Object.keys(hook.dictionaries.zh).sort(), Object.keys(hook.dictionaries.en).sort());
  const keys = new Set(Object.keys(hook.dictionaries.zh));
  const literalKeys = new Set();
  for (const match of source.matchAll(/\bt\('([^']+)'/g)) literalKeys.add(match[1]);
  for (const [name, dict] of Object.entries(hook.dictionaries)) {
    for (const key of literalKeys) assert.ok(Object.hasOwn(dict, key), `${name} missing dictionary key ${key}`);
  }
  assert.ok(keys.size > 40);
});

test('apply 注册中文/英文词典与右侧会话工具 slot', () => {
  const calls = [];
  const fakeCtx = {
    effect(fn) {
      const dispose = fn();
      return dispose;
    },
    locale: {
      register(namespace, locale, dict) {
        calls.push({ kind: 'locale', namespace, locale, keys: Object.keys(dict).length });
        return () => {};
      },
    },
    connection: {
      rpc: {
        call: async (channel, endpoint, payload) => ({
          ok: true,
          value: { ok: true, enabled: false, events: [] },
        }),
      },
    },
    slots: {
      inject(slotName, callback) {
        const value = callback();
        calls.push({ kind: 'slotInject', slotName, value });
        return () => {};
      },
      register(options, component) {
        calls.push({ kind: 'slotRegister', options, component });
        return () => {};
      },
    },
  };
  plugin.apply(fakeCtx);
  const locales = calls.filter(call => call.kind === 'locale');
  assert.deepEqual(locales.map(call => call.locale).sort(), ['en', 'zh']);
  const slot = calls.find(call => call.kind === 'slotRegister' && call.options.name === 'conversation.session.header.utilities');
  assert.equal(slot.options.name, 'conversation.session.header.utilities');
  assert.equal(slot.options.id, 'qg-study-calendar');
  assert.equal(slot.options.order, 10);
  assert.equal(slot.options.locale, hook.NS);
  assert.equal(typeof slot.component, 'function');
  const injected = slot.options.inject('session-a');
  assert.equal(typeof injected.controller.call, 'function');
  const legacyCommandView = calls.find(call => call.kind === 'slotRegister' && call.options.name === 'conversation.chat.commandview');
  assert.equal(legacyCommandView.options.key, 'qg-study');
  assert.equal(legacyCommandView.component(), null);
});

test('月历网格：周一起始的 42 格、跨月日期与闰年二月', () => {
  const jan = hook.buildMonthGrid(2027, 0);
  assert.equal(jan.length, 42);
  assert.equal(jan[0].dateKey, '2026-12-28');
  assert.equal(jan[0].weekdayIndex, 0);
  assert.equal(jan[0].inMonth, false);
  assert.equal(jan[41].dateKey, '2027-02-07');
  assert.equal(jan[41].inMonth, false);
  assert.equal(jan.filter(cell => cell.inMonth).length, 31);
  assert.equal(jan[4].dateKey, '2027-01-01');
  assert.equal(jan[4].weekdayIndex, 4);

  const feb2028 = hook.buildMonthGrid(2028, 1);
  assert.equal(feb2028.filter(cell => cell.inMonth).length, 29);
  const feb2027 = hook.buildMonthGrid(2027, 1);
  assert.equal(feb2027.filter(cell => cell.inMonth).length, 28);
});

test('月份切换、日期键与本地化日期标题', () => {
  assert.deepEqual(plain(hook.shiftMonth(2027, 0, -1)), { year: 2026, monthIndex: 11 });
  assert.deepEqual(plain(hook.shiftMonth(2027, 11, 1)), { year: 2028, monthIndex: 0 });
  assert.deepEqual(plain(hook.shiftMonth(2027, 5, -14)), { year: 2026, monthIndex: 3 });
  assert.equal(hook.toDateKey(new Date(2027, 0, 2)), '2027-01-02');
  assert.deepEqual(plain(hook.parseDateKey('2027-01-02')), { year: 2027, monthIndex: 0, day: 2 });
  assert.equal(hook.parseDateKey('2027-02-30'), null);
  assert.equal(hook.parseDateKey('not-a-date'), null);
  assert.equal(hook.parseDateKey('2027-13-01'), null);

  const zhWeekdays = hook.weekdayLabels('zh');
  assert.equal(zhWeekdays.length, 7);
  assert.match(zhWeekdays[0], /一/);
  assert.match(zhWeekdays[6], /日/);
  assert.match(hook.formatMonthTitle(2027, 0, 'zh'), /2027年1月/);
  assert.match(hook.formatMonthTitle(2027, 0, 'en'), /January 2027/);
  assert.match(hook.formatDateHeading(2027, 0, 2, 'zh', true), /2027年1月2日/);
  assert.match(hook.formatDateHeading(2027, 0, 2, 'en'), /2027|Jan/);
});

test('草稿校验：标题、日期、时间顺序与长度限制', () => {
  const valid = { title: '复习函数', date: '2027-01-02', startTime: '19:00', endTime: '20:00', subject: '数学', note: '' };
  assert.equal(hook.validateScheduleDraft(valid), null);
  assert.equal(hook.validateScheduleDraft({ ...valid, startTime: '', endTime: '' }), null);
  assert.equal(hook.validateScheduleDraft({ ...valid, title: '   ' }), 'form.titleRequired');
  assert.equal(hook.validateScheduleDraft({ ...valid, title: 'x'.repeat(81) }), 'form.titleTooLong');
  assert.equal(hook.validateScheduleDraft({ ...valid, date: '2027-02-30' }), 'form.dateInvalid');
  assert.equal(hook.validateScheduleDraft({ ...valid, startTime: '9:00' }), 'form.timeInvalid');
  assert.equal(hook.validateScheduleDraft({ ...valid, startTime: '', endTime: '20:00' }), 'form.endWithoutStart');
  assert.equal(hook.validateScheduleDraft({ ...valid, endTime: '19:00' }), 'form.timeOrder');
  assert.equal(hook.validateScheduleDraft({ ...valid, subject: 'x'.repeat(41) }), 'form.subjectTooLong');
  assert.equal(hook.validateScheduleDraft({ ...valid, note: 'x'.repeat(501) }), 'form.noteTooLong');
});

test('同步载荷构造与 Connection RPC 响应解码', async () => {
  const draft = { title: '复习函数', date: '2027-01-02', startTime: '19:00', endTime: '20:00', subject: '数学', note: '错题' };
  assert.deepEqual(plain(hook.buildAddPayload(draft)), { action: 'add', ...draft });
  assert.deepEqual(plain(hook.buildUpdatePayload('ev_1', draft)), { action: 'update', id: 'ev_1', ...draft });
  assert.deepEqual(plain(hook.buildDonePayload({ id: 'ev_1', done: false })), { action: 'update', id: 'ev_1', done: true });
  assert.deepEqual(plain(hook.buildDonePayload({ id: 'ev_1', done: true })), { action: 'update', id: 'ev_1', done: false });
  assert.deepEqual(plain(hook.buildRemovePayload('ev_1')), { action: 'remove', id: 'ev_1' });
  const ok = hook.decodeScheduleResponse({ ok: true, value: { ok: true, enabled: true, events: [{ id: 'ev_1' }] } });
  assert.equal(ok.enabled, true);
  assert.equal(ok.events[0].id, 'ev_1');

  assert.throws(() => hook.decodeScheduleResponse({
    ok: false, error: { code: 'SCHEDULE_NOT_ENABLED', message: '未开启', details: {} },
  }), error => error.code === 'SCHEDULE_NOT_ENABLED');

  assert.throws(() => hook.decodeScheduleResponse({
    ok: false, error: { code: 'qg-study/forbidden', message: '无权限', details: {} },
  }), error => error.code === 'qg-study/forbidden');

  assert.throws(() => hook.decodeScheduleResponse({
    ok: true, value: { enabled: true },
  }), error => error.code === 'SCHEDULE_BAD_RESPONSE');
});

test('按日期分组与排序、时间显示、兜底翻译器', () => {
  const events = [
    { id: 'c', date: '2027-01-02', startTime: '20:00', createdAt: '3', done: false, title: '晚' },
    { id: 'a', date: '2027-01-02', startTime: '', createdAt: '1', done: false, title: '全天' },
    { id: 'b', date: '2027-01-02', startTime: '08:00', createdAt: '2', done: true, title: '早' },
    { id: 'd', date: '2027-01-03', startTime: '09:00', createdAt: '0', done: false, title: '次日' },
  ];
  const grouped = hook.groupEventsByDate(events);
  assert.deepEqual(Array.from(grouped.get('2027-01-02'), event => event.id), ['a', 'b', 'c']);
  assert.deepEqual(Array.from(grouped.get('2027-01-03'), event => event.id), ['d']);
  assert.equal(hook.sortScheduleEvents(events).map(event => event.id).join(','), 'a,b,c,d');
  assert.equal(hook.formatEventTime(events[1], '全天'), '全天');
  assert.equal(hook.formatEventTime(events[1], 'All day'), 'All day');
  assert.equal(hook.formatEventTime({ startTime: '19:00', endTime: '20:30' }, '全天'), '19:00–20:30');
  assert.equal(hook.formatEventTime({ startTime: '19:00', endTime: '' }, '全天'), '19:00');

  const t = hook.makeTranslator(hook.dictionaries.zh);
  assert.equal(t('trigger.ariaCount', { count: 3 }), '学习日程，3 项未完成');
  assert.equal(t('missing.key'), 'missing.key');
  const tEn = hook.makeTranslator(hook.dictionaries.en);
  assert.equal(tEn('list.add'), 'Add event');
});
