/**
 * Browser half of the Qionguan Learning bundle.
 *
 * The pack has a host-only CLI that needs no browser half for its other tools;
 * this file only adds the opt-in, per-conversation study calendar to the Web
 * conversation header. No imports, JSX, or build step: the DSH module loader
 * executes this factory and injects the shared React / ReactDOM baseline.
 */
window.__ModuleLoader__.load({
  id: '@local/qionguan-learning',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const { useEffect, useId, useMemo, useRef, useState } = React;
    const createPortal = ReactDOM.createPortal;

    const NS = 'qgStudyCalendar';
    const WEEKDAY_REFERENCE = new Date(2027, 0, 4); // Monday, local time.

    const zh = {
      'trigger.aria': '学习日程',
      'trigger.ariaCount': '学习日程，{count} 项未完成',
      'panel.title': '学习日程',
      'panel.subtitle': '仅本对话',
      'panel.close': '关闭',
      'panel.refresh': '刷新日程',
      'panel.prevMonth': '上个月',
      'panel.nextMonth': '下个月',
      'panel.today': '今天',
      'panel.retry': '重试',
      'panel.footer': '仅保存于本对话 · 也可在对话中让助手记录',
      'day.aria': '选择 {date}',
      'day.ariaCount': '选择 {date}，{count} 项日程',
      'list.empty': '这一天还没有安排。',
      'list.add': '添加日程',
      'event.allDay': '全天',
      'event.doneToggle': '标记“{title}”为已完成',
      'event.undoneToggle': '标记“{title}”为未完成',
      'event.edit': '编辑“{title}”',
      'form.addTitle': '添加学习日程',
      'form.editTitle': '编辑学习日程',
      'form.title': '学习内容',
      'form.titlePlaceholder': '例如：复习函数的单调性',
      'form.date': '日期',
      'form.start': '开始时间',
      'form.end': '结束时间',
      'form.subject': '科目（可选）',
      'form.subjectPlaceholder': '例如：数学',
      'form.note': '备注（可选）',
      'form.notePlaceholder': '要做什么、准备什么材料…',
      'form.saveAdd': '添加',
      'form.saveEdit': '保存',
      'form.cancel': '取消',
      'form.delete': '删除日程',
      'form.deletePrompt': '删除后无法恢复，确认删除这条日程吗？',
      'form.confirmDelete': '确认删除',
      'form.keep': '保留',
      'form.saving': '正在保存…',
      'form.titleRequired': '请填写学习内容。',
      'form.titleTooLong': '学习内容不能超过 80 个字符。',
      'form.dateInvalid': '请填写有效日期（YYYY-MM-DD）。',
      'form.timeInvalid': '时间格式应为 HH:mm。',
      'form.timeOrder': '结束时间必须晚于开始时间。',
      'form.endWithoutStart': '填写结束时间前请先填写开始时间。',
      'form.subjectTooLong': '科目/分类不能超过 40 个字符。',
      'form.noteTooLong': '备注不能超过 500 个字符。',
      'notice.added': '已添加日程。',
      'notice.updated': '已保存修改。',
      'notice.deleted': '已删除日程。',
      'error.generic': '日程操作失败，请重试。',
      'error.notEnabled': '本对话尚未开启学习日程。',
      'error.notFound': '这条日程可能已被删除，请刷新后重试。',
      'error.limit': '本对话的日程数量已达上限（200 条）。',
      'error.storage': '无法读取或保存本机日程，请检查存储后重试。',
      'error.connection': '无法连接到日程服务，请稍后重试。',
    };
    const en = {
      'trigger.aria': 'Study calendar',
      'trigger.ariaCount': 'Study calendar, {count} unfinished',
      'panel.title': 'Study calendar',
      'panel.subtitle': 'This conversation only',
      'panel.close': 'Close',
      'panel.refresh': 'Refresh schedule',
      'panel.prevMonth': 'Previous month',
      'panel.nextMonth': 'Next month',
      'panel.today': 'Today',
      'panel.retry': 'Retry',
      'panel.footer': 'Saved to this conversation only · You can also ask the assistant to add events',
      'day.aria': 'Select {date}',
      'day.ariaCount': 'Select {date}, {count} events',
      'list.empty': 'Nothing scheduled for this day.',
      'list.add': 'Add event',
      'event.allDay': 'All day',
      'event.doneToggle': 'Mark "{title}" as done',
      'event.undoneToggle': 'Mark "{title}" as not done',
      'event.edit': 'Edit "{title}"',
      'form.addTitle': 'Add study event',
      'form.editTitle': 'Edit study event',
      'form.title': 'Title',
      'form.titlePlaceholder': 'e.g. Review function monotonicity',
      'form.date': 'Date',
      'form.start': 'Start time',
      'form.end': 'End time',
      'form.subject': 'Subject (optional)',
      'form.subjectPlaceholder': 'e.g. Mathematics',
      'form.note': 'Notes (optional)',
      'form.notePlaceholder': 'What to do, materials to prepare…',
      'form.saveAdd': 'Add',
      'form.saveEdit': 'Save',
      'form.cancel': 'Cancel',
      'form.delete': 'Delete event',
      'form.deletePrompt': 'This cannot be undone. Delete this event?',
      'form.confirmDelete': 'Confirm delete',
      'form.keep': 'Keep',
      'form.saving': 'Saving…',
      'form.titleRequired': 'Enter a title.',
      'form.titleTooLong': 'Title must be 80 characters or fewer.',
      'form.dateInvalid': 'Enter a valid date (YYYY-MM-DD).',
      'form.timeInvalid': 'Enter times as HH:mm.',
      'form.timeOrder': 'End time must be after start time.',
      'form.endWithoutStart': 'Enter a start time before an end time.',
      'form.subjectTooLong': 'Subject must be 40 characters or fewer.',
      'form.noteTooLong': 'Notes must be 500 characters or fewer.',
      'notice.added': 'Event added.',
      'notice.updated': 'Changes saved.',
      'notice.deleted': 'Event deleted.',
      'error.generic': 'Schedule operation failed. Please try again.',
      'error.notEnabled': 'Study calendar is not enabled in this conversation.',
      'error.notFound': 'This event may have been deleted. Refresh and try again.',
      'error.limit': 'This conversation has reached the limit of 200 events.',
      'error.storage': 'Could not read or save the local schedule. Check storage and try again.',
      'error.connection': 'Could not reach the schedule service. Please try again.',
    };

    const ERROR_KEYS = {
      SCHEDULE_NOT_ENABLED: 'error.notEnabled',
      SCHEDULE_EVENT_NOT_FOUND: 'error.notFound',
      SCHEDULE_LIMIT: 'error.limit',
      SCHEDULE_STORAGE_ERROR: 'error.storage',
      SCHEDULE_STORE_INVALID: 'error.storage',
      SCHEDULE_STORE_VERSION: 'error.storage',
      SCHEDULE_TRANSPORT: 'error.connection',
      SCHEDULE_BAD_RESPONSE: 'error.connection',
      SCHEDULE_TITLE_REQUIRED: 'form.titleRequired',
      SCHEDULE_TITLE_TOO_LONG: 'form.titleTooLong',
      SCHEDULE_DATE_INVALID: 'form.dateInvalid',
      SCHEDULE_TIME_INVALID: 'form.timeInvalid',
      SCHEDULE_TIME_ORDER: 'form.timeOrder',
      SCHEDULE_SUBJECT_TOO_LONG: 'form.subjectTooLong',
      SCHEDULE_NOTE_TOO_LONG: 'form.noteTooLong',
    };

    function pad2(value) {
      return String(value).padStart(2, '0');
    }

    function dateKeyOf(year, monthIndex, day) {
      return `${String(year).padStart(4, '0')}-${pad2(monthIndex + 1)}-${pad2(day)}`;
    }

    function toDateKey(date) {
      const d = date instanceof Date ? date : new Date(date);
      if (Number.isNaN(d.getTime())) return '';
      return dateKeyOf(d.getFullYear(), d.getMonth(), d.getDate());
    }

    function todayKey(now = new Date()) {
      return toDateKey(now);
    }

    function parseDateKey(key) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key ?? ''));
      if (!match) return null;
      const year = Number(match[1]);
      const monthIndex = Number(match[2]) - 1;
      const day = Number(match[3]);
      const d = new Date(Date.UTC(year, monthIndex, day));
      if (d.getUTCFullYear() !== year || d.getUTCMonth() !== monthIndex || d.getUTCDate() !== day) return null;
      return { year, monthIndex, day };
    }

    function isValidClockTime(value) {
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? ''));
    }

    function buildMonthGrid(year, monthIndex) {
      const first = new Date(Date.UTC(year, monthIndex, 1));
      const offset = (first.getUTCDay() + 6) % 7; // Monday-first.
      const start = new Date(Date.UTC(year, monthIndex, 1 - offset));
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const current = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i));
        const y = current.getUTCFullYear();
        const m = current.getUTCMonth();
        const day = current.getUTCDate();
        cells.push({
          dateKey: dateKeyOf(y, m, day),
          year: y,
          monthIndex: m,
          day,
          inMonth: y === year && m === monthIndex,
          weekdayIndex: i % 7,
        });
      }
      return cells;
    }

    function shiftMonth(year, monthIndex, delta) {
      const total = year * 12 + monthIndex + delta;
      return { year: Math.floor(total / 12), monthIndex: ((total % 12) + 12) % 12 };
    }

    function weekdayLabels(localeId) {
      try {
        const formatter = new Intl.DateTimeFormat(localeId || undefined, { weekday: 'short' });
        return Array.from({ length: 7 }, (_, index) => formatter.format(new Date(
          WEEKDAY_REFERENCE.getFullYear(), WEEKDAY_REFERENCE.getMonth(), WEEKDAY_REFERENCE.getDate() + index,
        )));
      } catch {
        return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      }
    }

    function formatMonthTitle(year, monthIndex, localeId) {
      try {
        return new Intl.DateTimeFormat(localeId || undefined, { year: 'numeric', month: 'long' })
          .format(new Date(year, monthIndex, 1));
      } catch {
        return `${year}-${pad2(monthIndex + 1)}`;
      }
    }

    function formatDateHeading(year, monthIndex, day, localeId, withYear = false) {
      const options = { weekday: 'short', month: 'short', day: 'numeric' };
      if (withYear) options.year = 'numeric';
      try {
        return new Intl.DateTimeFormat(localeId || undefined, options)
          .format(new Date(year, monthIndex, day));
      } catch {
        return dateKeyOf(year, monthIndex, day);
      }
    }

    function useActiveLocaleId(localeService) {
      const read = () => {
        try {
          const active = String(localeService?.getLocale?.().active || 'en').toLowerCase();
          return active.startsWith('zh') ? 'zh' : 'en';
        } catch {
          return 'en';
        }
      };
      const [localeId, setLocaleId] = useState(read);
      useEffect(() => {
        if (!localeService || typeof localeService.subscribe !== 'function') return undefined;
        return localeService.subscribe(() => setLocaleId(read()));
      }, [localeService]);
      return localeId;
    }

    function makeTranslator(dict) {
      return (key, params) => {
        let text = dict[key] ?? key;
        if (params) {
          for (const [name, value] of Object.entries(params)) text = text.split(`{${name}}`).join(String(value));
        }
        return text;
      };
    }

    function scheduleError(code, message) {
      const error = new Error(message || code);
      error.code = code;
      return error;
    }

    function decodeScheduleResponse(rpcResult) {
      if (!rpcResult || rpcResult.ok !== true) {
        const errorInfo = rpcResult && typeof rpcResult.error === 'object' ? rpcResult.error : {};
        throw scheduleError(errorInfo.code || 'SCHEDULE_TRANSPORT', errorInfo.message || '日程服务调用失败。');
      }
      const data = rpcResult.value;
      if (!data || data.ok !== true) {
        const errorInfo = data && typeof data.error === 'object' ? data.error : {};
        throw scheduleError(errorInfo.code || 'SCHEDULE_BAD_RESPONSE', errorInfo.message || '日程服务返回了无法解析的数据。');
      }
      return data;
    }

    async function invokeSchedule(controller, sessionId, payload) {
      let response;
      try {
        response = await controller.call(sessionId, payload);
      } catch (error) {
        throw scheduleError('SCHEDULE_TRANSPORT', error?.message || String(error));
      }
      return decodeScheduleResponse(response);
    }

    function editableDraftFields(draft) {
      return {
        title: String(draft?.title ?? ''),
        date: String(draft?.date ?? ''),
        startTime: String(draft?.startTime ?? ''),
        endTime: String(draft?.endTime ?? ''),
        subject: String(draft?.subject ?? ''),
        note: String(draft?.note ?? ''),
      };
    }

    function buildAddPayload(draft) {
      return { action: 'add', ...editableDraftFields(draft) };
    }

    function buildUpdatePayload(id, draft) {
      return { action: 'update', id, ...editableDraftFields(draft) };
    }

    function buildDonePayload(event) {
      return { action: 'update', id: event.id, done: !event.done };
    }

    function buildRemovePayload(id) {
      return { action: 'remove', id };
    }

    function validateScheduleDraft(draft) {
      const title = String(draft?.title ?? '').trim();
      if (!title) return 'form.titleRequired';
      if ([...title].length > 80) return 'form.titleTooLong';
      const date = String(draft?.date ?? '').trim();
      const parts = parseDateKey(date);
      if (!parts || parts.year < 1900 || parts.year > 2200) return 'form.dateInvalid';
      const startTime = String(draft?.startTime ?? '').trim();
      const endTime = String(draft?.endTime ?? '').trim();
      if (startTime && !isValidClockTime(startTime)) return 'form.timeInvalid';
      if (endTime && !isValidClockTime(endTime)) return 'form.timeInvalid';
      if (endTime && !startTime) return 'form.endWithoutStart';
      if (startTime && endTime && endTime <= startTime) return 'form.timeOrder';
      if ([...String(draft?.subject ?? '').trim()].length > 40) return 'form.subjectTooLong';
      if ([...String(draft?.note ?? '').trim()].length > 500) return 'form.noteTooLong';
      return null;
    }

    function localizeScheduleError(t, error) {
      const key = ERROR_KEYS[error?.code];
      if (key) return t(key);
      return error?.message || t('error.generic');
    }

    function sortScheduleEvents(events) {
      return [...(events || [])].sort((a, b) => (
        String(a?.date ?? '').localeCompare(String(b?.date ?? ''))
        || String(a?.startTime ?? '').localeCompare(String(b?.startTime ?? ''))
        || String(a?.createdAt ?? '').localeCompare(String(b?.createdAt ?? ''))
        || String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
      ));
    }

    function groupEventsByDate(events) {
      const map = new Map();
      for (const event of Array.isArray(events) ? events : []) {
        if (!event || typeof event.date !== 'string') continue;
        if (!map.has(event.date)) map.set(event.date, []);
        map.get(event.date).push(event);
      }
      for (const [date, list] of map.entries()) map.set(date, sortScheduleEvents(list));
      return map;
    }

    function formatEventTime(event, allDayLabel) {
      if (!event?.startTime) return allDayLabel;
      return event.endTime ? `${event.startTime}–${event.endTime}` : event.startTime;
    }

    function CalendarGlyph({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('rect', { x: 1.8, y: 2.8, width: 12.4, height: 11.2, rx: 2.2 }),
        h('path', { d: 'M5 1.5v2.5M11 1.5v2.5M2 6.2h12' }),
        h('path', { d: 'M5 9.1h2.2M9 9.1h2.2M5 11.7h2.2' }),
      );
    }

    /** 旧版内部命令仅用于开发期验证；保留一个空视图，隐藏已有会话日志中的旧命令行。 */
    function LegacyStudyCommandView() {
      return null;
    }

    const STYLES = `
.qgcal-root { display: inline-flex; align-items: center; position: relative; }
.qgcal-trigger { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 28px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.qgcal-trigger:hover, .qgcal-trigger[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.qgcal-trigger:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.qgcal-trigger svg { flex: none; }
.qgcal-badge { position: absolute; top: 0; right: 0; box-sizing: border-box; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-size: 9px; line-height: 14px; font-weight: 600; text-align: center; }
.qgcal-backdrop { position: fixed; inset: 0; z-index: 1000; background: transparent; touch-action: none; overscroll-behavior: contain; }
.qgcal-panel { position: fixed; z-index: 1001; box-sizing: border-box; display: flex; flex-direction: column; gap: 10px; padding: 14px; overflow: auto; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1); border-radius: 16px; box-shadow: 0 14px 40px color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); font-size: 13px; line-height: 1.4; outline: none; overscroll-behavior: contain; }
.qgcal-head { display: flex; align-items: flex-start; gap: 8px; }
.qgcal-head-main { flex: 1; min-width: 0; }
.qgcal-title { font-size: 15px; font-weight: 600; line-height: 1.3; }
.qgcal-subtitle { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.qgcal-icon-btn { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 17px; line-height: 1; cursor: pointer; }
.qgcal-icon-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.qgcal-icon-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-icon-btn:disabled { opacity: 0.5; cursor: default; }
.qgcal-monthbar { display: flex; align-items: center; gap: 4px; }
.qgcal-month-title { flex: 1; min-width: 0; text-align: center; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.qgcal-nav-btn { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 19px; line-height: 1; cursor: pointer; }
.qgcal-nav-btn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.qgcal-nav-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-weekdays, .qgcal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; }
.qgcal-weekday { padding: 2px 0; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.qgcal-day { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-height: 38px; padding: 2px 0; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; cursor: pointer; }
.qgcal-day:hover { background: var(--dsw-alias-bg-layer-2); }
.qgcal-day:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-day-out { color: var(--dsw-alias-label-secondary); opacity: 0.6; }
.qgcal-day-today { border-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.qgcal-day-selected, .qgcal-day-selected:hover { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); font-weight: 600; }
.qgcal-dots { display: flex; align-items: center; justify-content: center; gap: 2px; height: 5px; }
.qgcal-dot { width: 4px; height: 4px; border-radius: 50%; background: var(--dsw-alias-brand-primary); }
.qgcal-dot-done { opacity: 0.45; }
.qgcal-dots-more { color: var(--dsw-alias-label-secondary); font-size: 9px; line-height: 5px; }
.qgcal-day-selected .qgcal-dot, .qgcal-day-selected .qgcal-dots-more { background: currentColor; color: inherit; }
.qgcal-day-selected .qgcal-dots-more { background: transparent; }
.qgcal-day-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.qgcal-day-title { font-size: 13px; font-weight: 600; }
.qgcal-events { list-style: none; display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; }
.qgcal-event { display: flex; align-items: flex-start; gap: 8px; padding: 7px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.qgcal-event-done { opacity: 0.65; }
.qgcal-check { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; margin-top: 0; padding: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: var(--dsw-alias-bg-base); font: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.qgcal-check:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-check-done { border-color: var(--dsw-alias-state-success-primary); background: var(--dsw-alias-state-success-primary); }
.qgcal-check:disabled { opacity: 0.5; cursor: default; }
.qgcal-event-main { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.qgcal-event-main:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 4px; }
.qgcal-event-title { font-weight: 500; overflow-wrap: anywhere; }
.qgcal-event-done .qgcal-event-title { text-decoration: line-through; }
.qgcal-event-meta { color: var(--dsw-alias-label-secondary); font-size: 11px; overflow-wrap: anywhere; }
.qgcal-empty { padding: 12px 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; text-align: center; }
.qgcal-btn { display: inline-flex; align-items: center; justify-content: center; padding: 6px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 1.2; cursor: pointer; }
.qgcal-btn:hover { background: var(--dsw-alias-bg-layer-2); }
.qgcal-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-btn:disabled { opacity: 0.6; cursor: default; }
.qgcal-btn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.qgcal-btn-primary:hover { background: var(--dsw-alias-brand-primary); }
.qgcal-btn-danger { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.qgcal-notice { padding: 6px 9px; border: 1px solid var(--dsw-alias-state-success-primary); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-success-primary); font-size: 12px; }
.qgcal-alert { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 9px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-error-primary); font-size: 12px; }
.qgcal-form { display: flex; flex-direction: column; gap: 9px; }
.qgcal-form-title { font-size: 13px; font-weight: 600; }
.qgcal-field { display: flex; flex-direction: column; gap: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.qgcal-field input, .qgcal-field textarea { box-sizing: border-box; width: 100%; padding: 7px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.35; }
.qgcal-field textarea { min-height: 56px; resize: vertical; }
.qgcal-field input:focus-visible, .qgcal-field textarea:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.qgcal-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
.qgcal-form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.qgcal-spacer { flex: 1; }
.qgcal-confirm { display: flex; flex-direction: column; gap: 6px; padding: 8px 9px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; }
.qgcal-confirm-actions { display: flex; gap: 8px; }
.qgcal-footer { padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 11px; }
.qgcal-link-btn { padding: 0; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.qgcal-link-btn:hover { color: var(--dsw-alias-label-primary); }
.qgcal-link-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 3px; }
@media (max-width: 480px) {
  .qgcal-panel { padding: 12px; gap: 8px; }
  .qgcal-day { min-height: 36px; }
}
@media (max-width: 380px) {
  .qgcal-row { grid-template-columns: minmax(0, 1fr); }
}
`;

    function StudyCalendarUtility(props) {
      const { sessionId, controller } = props;
      const localeService = controller?.localeService;
      const localeId = useActiveLocaleId(localeService);
      const t = typeof props.t === 'function' ? props.t : makeTranslator(localeId === 'zh' ? zh : en);
      const running = typeof props.useSession === 'function'
        ? props.useSession(snapshot => snapshot && snapshot.running === true)
        : false;
      const formUid = useId();

      const today = todayKey();
      const todayParts = parseDateKey(today) || {
        year: new Date().getFullYear(), monthIndex: new Date().getMonth(), day: new Date().getDate(),
      };

      const initialCache = controller.cache.get(sessionId);
      const [state, setState] = useState(() => initialCache || { enabled: false, events: [] });
      const stateRef = useRef(state);
      stateRef.current = state;
      const sessionRef = useRef(sessionId);
      sessionRef.current = sessionId;

      const [open, setOpen] = useState(false);
      const [loadError, setLoadError] = useState('');
      const [actionError, setActionError] = useState('');
      const [refreshing, setRefreshing] = useState(false);
      const [viewYear, setViewYear] = useState(() => todayParts.year);
      const [viewMonthIndex, setViewMonthIndex] = useState(() => todayParts.monthIndex);
      const [selectedDate, setSelectedDate] = useState(today);
      const [mode, setMode] = useState('overview');
      const [editingId, setEditingId] = useState('');
      const [draft, setDraft] = useState(null);
      const [formError, setFormError] = useState('');
      const [saving, setSaving] = useState(false);
      const [pendingDelete, setPendingDelete] = useState(false);
      const [busyId, setBusyId] = useState('');
      const [notice, setNotice] = useState('');
      const [panelPosition, setPanelPosition] = useState({ top: 64, right: 16, width: 360, maxHeight: 520 });
      const triggerRef = useRef(null);
      const panelRef = useRef(null);
      const mountedRef = useRef(true);
      const genRef = useRef(0);
      const inflightRef = useRef(null);
      const prevRunningRef = useRef(running);
      const retryTimerRef = useRef(null);
      const retryDelayRef = useRef(2000);
      const noticeTimerRef = useRef(null);
      const pendingScrollRef = useRef('');
      const rowRefsRef = useRef(null);
      if (rowRefsRef.current === null) rowRefsRef.current = new Map();
      const deleteButtonRef = useRef(null);
      const deleteKeepRef = useRef(null);
      const restoreDeleteFocusRef = useRef(false);

      const eventsByDate = useMemo(() => groupEventsByDate(state.events), [state.events]);
      const cells = useMemo(() => buildMonthGrid(viewYear, viewMonthIndex), [viewYear, viewMonthIndex]);
      const weekdayNames = useMemo(() => weekdayLabels(localeId), [localeId]);
      const pendingCount = useMemo(
        () => (Array.isArray(state.events) ? state.events.filter(event => event && !event.done).length : 0),
        [state.events],
      );

      async function refresh(force) {
        const sid = sessionRef.current;
        if (!sid) return;
        const meta = controller.meta.get(sid);
        if (!force && meta && Date.now() - meta.at < 1500) return;
        if (inflightRef.current === sid) return;
        inflightRef.current = sid;
        const gen = ++genRef.current;
        setRefreshing(true);
        try {
          const data = await invokeSchedule(controller, sid, { action: 'snapshot' });
          if (gen !== genRef.current || sessionRef.current !== sid || !mountedRef.current) return;
          const nextState = {
            enabled: data.enabled === true,
            events: Array.isArray(data.events) ? data.events : [],
          };
          controller.cache.set(sid, nextState);
          controller.meta.set(sid, { at: Date.now() });
          clearRetry();
          retryDelayRef.current = 2000;
          stateRef.current = nextState;
          setState(nextState);
          setLoadError('');
        } catch (error) {
          if (gen !== genRef.current || sessionRef.current !== sid || !mountedRef.current) return;
          controller.meta.set(sid, { at: Date.now() });
          if (stateRef.current.enabled) {
            clearRetry();
            setLoadError(localizeScheduleError(t, error));
          } else {
            // 首载失败时保持入口隐藏，但按退避策略重试，避免一次瞬断让日历永久消失。
            scheduleRetry();
          }
        } finally {
          if (inflightRef.current === sid) inflightRef.current = null;
          if (mountedRef.current && gen === genRef.current) setRefreshing(false);
        }
      }

      function clearRetry() {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
      }

      function scheduleRetry() {
        if (retryTimerRef.current !== null || !mountedRef.current) return;
        const delay = retryDelayRef.current;
        retryDelayRef.current = Math.min(delay * 2, 120000);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          if (!mountedRef.current || stateRef.current.enabled) return;
          void refresh(true);
        }, delay);
      }

      function clearNotice() {
        if (noticeTimerRef.current !== null) {
          window.clearTimeout(noticeTimerRef.current);
          noticeTimerRef.current = null;
        }
        setNotice('');
      }

      function showNotice(key) {
        if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
        setNotice(t(key));
        noticeTimerRef.current = window.setTimeout(() => {
          noticeTimerRef.current = null;
          if (mountedRef.current) setNotice('');
        }, 2600);
      }

      useEffect(() => {
        mountedRef.current = true;
        sessionRef.current = sessionId;
        genRef.current += 1;
        inflightRef.current = null;
        clearRetry();
        retryDelayRef.current = 2000;
        clearNotice();
        pendingScrollRef.current = '';
        const cached = controller.cache.get(sessionId);
        const nextState = cached || { enabled: false, events: [] };
        stateRef.current = nextState;
        setState(nextState);
        setOpen(false);
        setLoadError('');
        setActionError('');
        setMode('overview');
        setEditingId('');
        setDraft(null);
        setFormError('');
        setPendingDelete(false);
        setSaving(false);
        setBusyId('');
        const parts = parseDateKey(todayKey()) || todayParts;
        setViewYear(parts.year);
        setViewMonthIndex(parts.monthIndex);
        setSelectedDate(todayKey());
        void refresh(true);
        return () => {
          mountedRef.current = false;
          genRef.current += 1;
          clearRetry();
          if (noticeTimerRef.current !== null) {
            window.clearTimeout(noticeTimerRef.current);
            noticeTimerRef.current = null;
          }
        };
      }, [sessionId]);

      useEffect(() => {
        const wasRunning = prevRunningRef.current;
        prevRunningRef.current = running;
        if (wasRunning === true && running === false) void refresh(true);
      }, [running, sessionId]);

      useEffect(() => {
        const onWake = () => {
          if (document.visibilityState === 'visible') void refresh(false);
        };
        window.addEventListener('focus', onWake);
        document.addEventListener('visibilitychange', onWake);
        return () => {
          window.removeEventListener('focus', onWake);
          document.removeEventListener('visibilitychange', onWake);
        };
      }, [sessionId]);

      function closePanel(restoreFocus) {
        setOpen(false);
        setMode('overview');
        setEditingId('');
        setDraft(null);
        setFormError('');
        setPendingDelete(false);
        setActionError('');
        pendingScrollRef.current = '';
        clearNotice();
        if (restoreFocus) {
          const trigger = triggerRef.current;
          if (trigger && typeof trigger.focus === 'function') trigger.focus();
        }
      }

      function updatePanelPosition() {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const margin = 12;
        const width = Math.min(392, Math.max(220, window.innerWidth - margin * 2));
        const idealRight = window.innerWidth - rect.right;
        const maxRight = Math.max(margin, window.innerWidth - width - margin);
        const right = Math.min(Math.max(idealRight, margin), maxRight);
        const top = Math.min(Math.max(rect.bottom + 8, 8), Math.max(8, window.innerHeight - 220));
        const maxHeight = Math.max(160, window.innerHeight - top - margin);
        setPanelPosition(previous => (
          previous.top === top && previous.right === right && previous.width === width && previous.maxHeight === maxHeight
            ? previous
            : { top, right, width, maxHeight }
        ));
      }

      useEffect(() => {
        if (!open) return undefined;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        updatePanelPosition();
        const focusTimer = window.setTimeout(() => {
          const panel = panelRef.current;
          if (!panel) return;
          const target = panel.querySelector('[data-qgcal-autofocus="true"]') || panel;
          if (target && typeof target.focus === 'function') target.focus();
        }, 0);
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closePanel(true);
            return;
          }
          if (event.key !== 'Tab') return;
          const panel = panelRef.current;
          if (!panel) return;
          const focusable = Array.from(panel.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          )).filter(element => element.offsetParent !== null || element === document.activeElement);
          if (!focusable.length) {
            event.preventDefault();
            if (typeof panel.focus === 'function') panel.focus();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement;
          const inside = active === panel || (active !== null && panel.contains(active));
          if (!inside) {
            // 焦点在面板外（例如刚被卸载的按钮）时，Tab 仍应回到弹层内。
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && (active === first || active === panel)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        };
        const onViewportChange = () => updatePanelPosition();
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('scroll', onViewportChange, true);
        return () => {
          document.body.style.overflow = previousOverflow;
          window.clearTimeout(focusTimer);
          document.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('resize', onViewportChange);
          window.removeEventListener('scroll', onViewportChange, true);
        };
      }, [open]);

      useEffect(() => {
        if (!open || (mode !== 'add' && mode !== 'edit')) return undefined;
        const timer = window.setTimeout(() => {
          const input = panelRef.current?.querySelector('[data-qgcal-title-input="true"]');
          if (input && typeof input.focus === 'function') input.focus();
        }, 0);
        return () => window.clearTimeout(timer);
      }, [open, mode, editingId]);

      useEffect(() => {
        if (!open || mode !== 'overview' || pendingScrollRef.current) return undefined;
        const timer = window.setTimeout(() => {
          if (document.activeElement !== document.body) return;
          const panel = panelRef.current;
          if (!panel) return;
          const selected = panel.querySelector('.qgcal-day-selected') || panel.querySelector('.qgcal-day');
          if (selected && typeof selected.focus === 'function') selected.focus();
        }, 0);
        return () => window.clearTimeout(timer);
      }, [open, mode]);

      useEffect(() => {
        if (!open || mode !== 'edit' || !pendingDelete) return undefined;
        const timer = window.setTimeout(() => {
          const keep = deleteKeepRef.current;
          if (keep && typeof keep.focus === 'function') keep.focus();
        }, 0);
        return () => window.clearTimeout(timer);
      }, [open, mode, pendingDelete]);

      useEffect(() => {
        if (!open || mode !== 'edit' || pendingDelete || !restoreDeleteFocusRef.current) return undefined;
        restoreDeleteFocusRef.current = false;
        const timer = window.setTimeout(() => {
          const button = deleteButtonRef.current;
          if (button && typeof button.focus === 'function') button.focus();
        }, 0);
        return () => window.clearTimeout(timer);
      }, [open, mode, pendingDelete]);

      useEffect(() => {
        if (!open || mode !== 'overview' || !pendingScrollRef.current) return undefined;
        const id = pendingScrollRef.current;
        const timer = window.setTimeout(() => {
          if (!mountedRef.current || pendingScrollRef.current !== id) return;
          pendingScrollRef.current = '';
          const row = rowRefsRef.current.get(id);
          if (!row) return;
          const target = row.querySelector('.qgcal-event-main') || row;
          if (typeof row.scrollIntoView === 'function') {
            try {
              row.scrollIntoView({ block: 'nearest' });
            } catch {
              row.scrollIntoView();
            }
          }
          if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
        }, 0);
        return () => window.clearTimeout(timer);
      }, [open, mode, state.events]);

      function togglePanel() {
        if (open) {
          closePanel(true);
          return;
        }
        setActionError('');
        setMode('overview');
        setEditingId('');
        setDraft(null);
        setFormError('');
        setPendingDelete(false);
        pendingScrollRef.current = '';
        clearNotice();
        updatePanelPosition();
        setOpen(true);
        void refresh(true);
      }

      function commitEvents(nextEvents, targetSessionId) {
        if (sessionRef.current !== targetSessionId) return;
        const nextState = { enabled: true, events: sortScheduleEvents(nextEvents) };
        controller.cache.set(targetSessionId, nextState);
        controller.meta.set(targetSessionId, { at: Date.now() });
        if (mountedRef.current) {
          stateRef.current = nextState;
          setState(nextState);
        }
      }

      function changeMonth(delta) {
        const next = shiftMonth(viewYear, viewMonthIndex, delta);
        setViewYear(next.year);
        setViewMonthIndex(next.monthIndex);
        setSelectedDate(next.year === todayParts.year && next.monthIndex === todayParts.monthIndex
          ? today
          : dateKeyOf(next.year, next.monthIndex, 1));
        setMode('overview');
        setActionError('');
        setPendingDelete(false);
      }

      function goToday() {
        setViewYear(todayParts.year);
        setViewMonthIndex(todayParts.monthIndex);
        setSelectedDate(today);
        setMode('overview');
        setActionError('');
        setPendingDelete(false);
      }

      function selectDay(cell) {
        setSelectedDate(cell.dateKey);
        if (!cell.inMonth) {
          setViewYear(cell.year);
          setViewMonthIndex(cell.monthIndex);
        }
        setMode('overview');
        setActionError('');
        setPendingDelete(false);
      }

      function openAddForm() {
        setDraft({ title: '', date: selectedDate, startTime: '', endTime: '', subject: '', note: '' });
        setEditingId('');
        setMode('add');
        setFormError('');
        setPendingDelete(false);
        setActionError('');
        pendingScrollRef.current = '';
        clearNotice();
      }

      function openEditForm(event) {
        setDraft({
          title: String(event.title || ''),
          date: String(event.date || selectedDate),
          startTime: String(event.startTime || ''),
          endTime: String(event.endTime || ''),
          subject: String(event.subject || ''),
          note: String(event.note || ''),
        });
        const parts = parseDateKey(event.date);
        if (parts) {
          setSelectedDate(event.date);
          setViewYear(parts.year);
          setViewMonthIndex(parts.monthIndex);
        }
        setEditingId(event.id);
        setMode('edit');
        setFormError('');
        setPendingDelete(false);
        setActionError('');
        pendingScrollRef.current = '';
        clearNotice();
      }

      function closeForm() {
        setMode('overview');
        setEditingId('');
        setDraft(null);
        setFormError('');
        setPendingDelete(false);
        pendingScrollRef.current = '';
      }

      function updateDraftField(field, value) {
        setDraft(previous => ({ ...(previous || {}), [field]: value }));
      }

      async function saveForm(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (saving || !draft) return;
        const errorKey = validateScheduleDraft(draft);
        if (errorKey) {
          setFormError(t(errorKey));
          return;
        }
        const sid = sessionRef.current;
        const payload = mode === 'add' ? buildAddPayload(draft) : buildUpdatePayload(editingId, draft);
        setSaving(true);
        setFormError('');
        try {
          const data = await invokeSchedule(controller, sid, payload);
          if (sessionRef.current !== sid) return;
          if (!data.event) throw scheduleError('SCHEDULE_BAD_RESPONSE', '日程服务没有返回保存结果。');
          const existing = stateRef.current.events || [];
          const nextEvents = payload.action === 'add'
            ? [...existing.filter(item => item.id !== data.event.id), data.event]
            : existing.map(item => (item.id === data.event.id ? data.event : item));
          pendingScrollRef.current = data.event.id;
          showNotice(payload.action === 'add' ? 'notice.added' : 'notice.updated');
          commitEvents(nextEvents, sid);
          const parts = parseDateKey(data.event.date);
          if (parts) {
            setSelectedDate(data.event.date);
            setViewYear(parts.year);
            setViewMonthIndex(parts.monthIndex);
          }
          setMode('overview');
          setEditingId('');
          setDraft(null);
          setPendingDelete(false);
          setLoadError('');
        } catch (error) {
          if (sessionRef.current === sid && mountedRef.current) setFormError(localizeScheduleError(t, error));
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      }

      async function toggleDone(event) {
        if (busyId) return;
        const sid = sessionRef.current;
        setBusyId(event.id);
        setActionError('');
        try {
          const data = await invokeSchedule(controller, sid, buildDonePayload(event));
          if (sessionRef.current !== sid) return;
          if (!data.event) throw scheduleError('SCHEDULE_BAD_RESPONSE', '日程服务没有返回更新结果。');
          const nextEvents = (stateRef.current.events || []).map(item => (item.id === data.event.id ? data.event : item));
          commitEvents(nextEvents, sid);
          setLoadError('');
        } catch (error) {
          if (sessionRef.current === sid && mountedRef.current) setActionError(localizeScheduleError(t, error));
        } finally {
          if (mountedRef.current) setBusyId('');
        }
      }

      async function deleteEditing() {
        if (saving || !editingId) return;
        const sid = sessionRef.current;
        const id = editingId;
        setSaving(true);
        setFormError('');
        try {
          const data = await invokeSchedule(controller, sid, buildRemovePayload(id));
          if (sessionRef.current !== sid) return;
          const removedId = data.removedId || id;
          pendingScrollRef.current = '';
          showNotice('notice.deleted');
          commitEvents((stateRef.current.events || []).filter(item => item.id !== removedId), sid);
          setMode('overview');
          setEditingId('');
          setDraft(null);
          setPendingDelete(false);
          setLoadError('');
        } catch (error) {
          if (sessionRef.current === sid && mountedRef.current) setFormError(localizeScheduleError(t, error));
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      }

      if (!state.enabled) return null;

      const triggerLabel = pendingCount > 0
        ? t('trigger.ariaCount', { count: pendingCount })
        : t('trigger.aria');
      const trigger = h('button', {
        ref: triggerRef,
        type: 'button',
        className: 'qgcal-trigger',
        title: triggerLabel,
        'aria-label': triggerLabel,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        onClick: togglePanel,
      },
        h(CalendarGlyph, { size: 16 }),
        pendingCount > 0
          ? h('span', { className: 'qgcal-badge', 'aria-hidden': 'true' }, pendingCount > 99 ? '99+' : String(pendingCount))
          : null,
      );

      let panelContent = null;
      if (open) {
        const selectedParts = parseDateKey(selectedDate) || todayParts;
        const selectedEvents = eventsByDate.get(selectedDate) || [];
        const monthTitle = formatMonthTitle(viewYear, viewMonthIndex, localeId);
        const header = h('div', { className: 'qgcal-head' },
          h('div', { className: 'qgcal-head-main' },
            h('div', { className: 'qgcal-title' }, t('panel.title')),
            h('div', { className: 'qgcal-subtitle' }, t('panel.subtitle')),
          ),
          h('button', {
            type: 'button', className: 'qgcal-icon-btn', title: t('panel.refresh'), 'aria-label': t('panel.refresh'),
            disabled: refreshing || saving, 'aria-busy': refreshing,
            onClick: () => { setActionError(''); void refresh(true); },
          }, refreshing ? '…' : '↻'),
          h('button', {
            type: 'button', className: 'qgcal-icon-btn', title: t('panel.close'), 'aria-label': t('panel.close'),
            onClick: () => closePanel(true),
          }, '×'),
        );

        const loadAlert = loadError
          ? h('div', { className: 'qgcal-alert', role: 'alert' },
            h('span', null, loadError),
            h('button', { type: 'button', className: 'qgcal-btn', onClick: () => void refresh(true) }, t('panel.retry')),
          )
          : null;
        const noticeNode = notice
          ? h('div', { className: 'qgcal-notice', role: 'status' }, notice)
          : null;

        if (mode === 'add' || mode === 'edit') {
          const fieldId = name => `qgcal-${formUid}-${name}`;
          const formTitle = mode === 'add' ? t('form.addTitle') : t('form.editTitle');
          const form = h('form', { className: 'qgcal-form', onSubmit: saveForm, noValidate: true },
            h('div', { className: 'qgcal-form-title' }, formTitle),
            formError ? h('div', { className: 'qgcal-alert', role: 'alert' }, h('span', null, formError)) : null,
            h('label', { className: 'qgcal-field', htmlFor: fieldId('title') },
              h('span', null, t('form.title')),
              h('input', {
                id: fieldId('title'), type: 'text', value: draft?.title || '', maxLength: 80,
                placeholder: t('form.titlePlaceholder'), autoComplete: 'off',
                'data-qgcal-title-input': 'true',
                onChange: event => updateDraftField('title', event.target.value),
              }),
            ),
            h('div', { className: 'qgcal-row' },
              h('label', { className: 'qgcal-field', htmlFor: fieldId('date') },
                h('span', null, t('form.date')),
                h('input', {
                  id: fieldId('date'), type: 'date', value: draft?.date || '',
                  onChange: event => updateDraftField('date', event.target.value),
                }),
              ),
              h('label', { className: 'qgcal-field', htmlFor: fieldId('subject') },
                h('span', null, t('form.subject')),
                h('input', {
                  id: fieldId('subject'), type: 'text', value: draft?.subject || '', maxLength: 40,
                  placeholder: t('form.subjectPlaceholder'), autoComplete: 'off',
                  onChange: event => updateDraftField('subject', event.target.value),
                }),
              ),
            ),
            h('div', { className: 'qgcal-row' },
              h('label', { className: 'qgcal-field', htmlFor: fieldId('start') },
                h('span', null, t('form.start')),
                h('input', {
                  id: fieldId('start'), type: 'time', value: draft?.startTime || '', step: 60,
                  onChange: event => updateDraftField('startTime', event.target.value),
                }),
              ),
              h('label', { className: 'qgcal-field', htmlFor: fieldId('end') },
                h('span', null, t('form.end')),
                h('input', {
                  id: fieldId('end'), type: 'time', value: draft?.endTime || '', step: 60,
                  onChange: event => updateDraftField('endTime', event.target.value),
                }),
              ),
            ),
            h('label', { className: 'qgcal-field', htmlFor: fieldId('note') },
              h('span', null, t('form.note')),
              h('textarea', {
                id: fieldId('note'), value: draft?.note || '', maxLength: 500, rows: 2,
                placeholder: t('form.notePlaceholder'),
                onChange: event => updateDraftField('note', event.target.value),
              }),
            ),
            mode === 'edit' && pendingDelete
              ? h('div', { className: 'qgcal-confirm' },
                h('span', { role: 'alert' }, t('form.deletePrompt')),
                h('div', { className: 'qgcal-confirm-actions' },
                  h('button', {
                    type: 'button', className: 'qgcal-btn qgcal-btn-danger', disabled: saving,
                    onClick: () => void deleteEditing(),
                  }, t('form.confirmDelete')),
                  h('button', {
                    ref: deleteKeepRef,
                    type: 'button', className: 'qgcal-btn', disabled: saving,
                    onClick: () => {
                      restoreDeleteFocusRef.current = true;
                      setPendingDelete(false);
                    },
                  }, t('form.keep')),
                ),
              )
              : null,
            h('div', { className: 'qgcal-form-actions' },
              mode === 'edit' && !pendingDelete
                ? h('button', {
                  ref: deleteButtonRef,
                  type: 'button', className: 'qgcal-btn qgcal-btn-danger', disabled: saving,
                  onClick: () => setPendingDelete(true),
                }, t('form.delete'))
                : null,
              h('span', { className: 'qgcal-spacer' }),
              h('button', { type: 'button', className: 'qgcal-btn', disabled: saving, onClick: closeForm }, t('form.cancel')),
              h('button', { type: 'submit', className: 'qgcal-btn qgcal-btn-primary', disabled: saving },
                saving ? t('form.saving') : t(mode === 'add' ? 'form.saveAdd' : 'form.saveEdit')),
            ),
          );
          panelContent = h(React.Fragment, null, header, loadAlert, noticeNode, form);
        } else {
          const monthBar = h('div', { className: 'qgcal-monthbar' },
            h('button', {
              type: 'button', className: 'qgcal-nav-btn', title: t('panel.prevMonth'), 'aria-label': t('panel.prevMonth'),
              onClick: () => changeMonth(-1),
            }, '‹'),
            h('div', { className: 'qgcal-month-title', 'aria-live': 'polite' }, monthTitle),
            h('button', {
              type: 'button', className: 'qgcal-nav-btn', title: t('panel.nextMonth'), 'aria-label': t('panel.nextMonth'),
              onClick: () => changeMonth(1),
            }, '›'),
            h('button', { type: 'button', className: 'qgcal-btn', onClick: goToday }, t('panel.today')),
          );
          const weekdays = h('div', { className: 'qgcal-weekdays', 'aria-hidden': 'true' },
            weekdayNames.map((name, index) => h('div', { key: index, className: 'qgcal-weekday' }, name)),
          );
          const grid = h('div', { className: 'qgcal-grid', role: 'group', 'aria-label': monthTitle },
            cells.map(cell => {
              const dayEvents = eventsByDate.get(cell.dateKey) || [];
              const isToday = cell.dateKey === today;
              const isSelected = cell.dateKey === selectedDate;
              const classes = ['qgcal-day'];
              if (!cell.inMonth) classes.push('qgcal-day-out');
              if (isToday) classes.push('qgcal-day-today');
              if (isSelected) classes.push('qgcal-day-selected');
              const fullDate = formatDateHeading(cell.year, cell.monthIndex, cell.day, localeId, true);
              const dayLabel = dayEvents.length
                ? t('day.ariaCount', { date: fullDate, count: dayEvents.length })
                : t('day.aria', { date: fullDate });
              const dots = h('span', { className: 'qgcal-dots', 'aria-hidden': 'true' },
                dayEvents.slice(0, 3).map((event, index) => h('span', {
                  key: event.id || index,
                  className: event.done ? 'qgcal-dot qgcal-dot-done' : 'qgcal-dot',
                })),
                dayEvents.length > 3 ? h('span', { className: 'qgcal-dots-more' }, '+') : null,
              );
              return h('button', {
                key: cell.dateKey,
                type: 'button',
                className: classes.join(' '),
                'aria-label': dayLabel,
                'aria-pressed': isSelected,
                'aria-current': isToday ? 'date' : undefined,
                'data-qgcal-autofocus': isSelected ? 'true' : undefined,
                onClick: () => selectDay(cell),
              },
                h('span', { 'aria-hidden': 'true' }, String(cell.day)),
                dots,
              );
            }),
          );
          const dayList = selectedEvents.length
            ? h('ul', { className: 'qgcal-events' },
              selectedEvents.map(event => h('li', {
                key: event.id,
                ref: node => {
                  if (node) rowRefsRef.current.set(event.id, node);
                  else rowRefsRef.current.delete(event.id);
                },
                className: event.done ? 'qgcal-event qgcal-event-done' : 'qgcal-event',
              },
                h('button', {
                  type: 'button',
                  role: 'checkbox',
                  'aria-checked': !!event.done,
                  className: event.done ? 'qgcal-check qgcal-check-done' : 'qgcal-check',
                  'aria-label': t(event.done ? 'event.undoneToggle' : 'event.doneToggle', { title: event.title || '' }),
                  disabled: busyId === event.id,
                  onClick: () => void toggleDone(event),
                }, event.done ? '✓' : null),
                h('button', {
                  type: 'button',
                  className: 'qgcal-event-main',
                  'aria-label': t('event.edit', { title: event.title || '' }),
                  onClick: () => openEditForm(event),
                },
                  h('span', { className: 'qgcal-event-title' }, event.title || ''),
                  h('span', { className: 'qgcal-event-meta' },
                    [formatEventTime(event, t('event.allDay')), event.subject || ''].filter(Boolean).join(' · ')),
                ),
              ))
            )
            : h('div', { className: 'qgcal-empty' }, t('list.empty'));

          panelContent = h(React.Fragment, null,
            header,
            loadAlert,
            noticeNode,
            actionError ? h('div', { className: 'qgcal-alert', role: 'alert' }, h('span', null, actionError)) : null,
            monthBar,
            weekdays,
            grid,
            h('div', { className: 'qgcal-day-head' },
              h('div', { className: 'qgcal-day-title' },
                formatDateHeading(selectedParts.year, selectedParts.monthIndex, selectedParts.day, localeId)),
              h('button', { type: 'button', className: 'qgcal-btn qgcal-btn-primary', onClick: openAddForm }, t('list.add')),
            ),
            dayList,
            h('div', { className: 'qgcal-footer' }, t('panel.footer')),
          );
        }
      }

      const panelStyle = {
        top: `${panelPosition.top}px`,
        right: `${panelPosition.right}px`,
        width: `${panelPosition.width}px`,
        maxHeight: `${panelPosition.maxHeight}px`,
      };

      return h(React.Fragment, null,
        createPortal(h('style', { 'data-qg-study-calendar': 'true' }, STYLES), document.head),
        h('span', { className: 'qgcal-root' }, trigger),
        open ? createPortal(
          h(React.Fragment, null,
            h('div', {
              className: 'qgcal-backdrop',
              onClick: event => {
                if (event.target === event.currentTarget) closePanel(true);
              },
            }),
            h('div', {
              ref: panelRef,
              className: 'qgcal-panel',
              style: panelStyle,
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('panel.title'),
              tabIndex: -1,
            }, panelContent),
          ),
          document.body,
        ) : null,
      );
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'qionguan: study calendar zh');
      ctx.effect(() => ctx.locale.register(NS, 'en', en), 'qionguan: study calendar en');
      const controller = {
        call: (sessionId, payload) => ctx.connection.rpc.call('/qg-study', 'sync', { ...payload, sessionId }),
        localeService: ctx.locale,
        cache: new Map(),
        meta: new Map(),
      };
      ctx.effect(
        () => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'qg-study-calendar',
          order: 10,
          locale: NS,
          inject: () => ({ controller }),
        }, StudyCalendarUtility)),
        'qionguan: study calendar slot',
      );
      ctx.effect(
        () => ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
          name: 'conversation.chat.commandview',
          key: 'qg-study',
        }, LegacyStudyCommandView)),
        'qionguan: hide legacy study sync commands',
      );
    }

    const plugin = {
      inject: ['slots', 'connection', 'locale'],
      apply,
    };
    Object.defineProperty(plugin, '__qgTest', {
      value: {
        dictionaries: { zh, en },
        buildMonthGrid,
        shiftMonth,
        toDateKey,
        todayKey,
        parseDateKey,
        weekdayLabels,
        formatMonthTitle,
        formatDateHeading,
        decodeScheduleResponse,
        buildAddPayload,
        buildUpdatePayload,
        buildDonePayload,
        buildRemovePayload,
        validateScheduleDraft,
        groupEventsByDate,
        sortScheduleEvents,
        formatEventTime,
        makeTranslator,
        NS,
      },
      enumerable: false,
    });
    return plugin;
  },
});
