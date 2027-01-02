import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectStudyPlan, extractStudyPlanText } from '../lib/study-plan-detect.js';
import { createDefaultStudyScheduleStore } from '../lib/study-schedule.js';
import { attachStudyPlanAutoEnable, apply } from '../index.js';

function assistantEvent(text, extraBlocks = []) {
  return {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text }, ...extraBlocks] } },
  };
}

test('学习规划检测：表格、阶段规划、打卡清单与作息表都能识别', () => {
  const positives = [
    '## 一周学习计划\n| 日期 | 学习任务 |\n|---|---|\n| 1月2日 | 数学函数复习 |\n| 1月3日 | 物理圆周运动 |',
    '这是你这周的复习规划：\n- 周一 19:00-20:00 数学复习\n- 周二 19:00-20:00 物理复习\n- 周三 19:00-20:00 英语背诵',
    '## 期末复习计划\n第一阶段：回归课本\n第二阶段：专题训练\n第三阶段：套卷模拟',
    '学习计划：\n1. 每天背单词\n2. 每天做两篇阅读\n3. 周末整理错题',
    '2026年1月2日学习任务\n08:00-09:00 数学函数\n09:10-10:10 物理圆周运动\n10:20-11:20 英语阅读',
    'Study Plan\n| Day | Task |\n|---|---|\n| Mon | Math review |\n| Tue | Physics practice |',
  ];
  for (const text of positives) {
    const hit = detectStudyPlan(text);
    assert.ok(hit && hit.ok, `应识别为学习规划：${text.slice(0, 40)}`);
  }
});

test('学习规划检测：普通提到“计划”的问答与数学式子不误报', () => {
  const negatives = [
    '今天天气不错，计划去公园玩。',
    '你的学习计划是什么？',
    '如何制定学习计划？\n1. 明确目标\n2. 安排时间\n3. 定期复盘',
    '制定学习计划可以这样做：\n1. 明确目标\n2. 分解任务\n3. 固定时间',
    '我们计划下周考试，请大家好好复习。',
    '这是一段普通对话，讨论数学题 $v=s/t$ 的写法。',
  ];
  for (const text of negatives) {
    assert.equal(detectStudyPlan(text), null, `不应误报：${text.slice(0, 40)}`);
  }
});

test('学习规划检测：只读可见文本与工具参数，忽略 reasoning', () => {
  const event = {
    type: 'assistant/message',
    data: {
      message: {
        content: [
          { type: 'reasoning', text: '## 学习计划\n- 周一 数学复习\n- 周二 物理复习' },
          { type: 'text', text: '好的，我来帮你看看。' },
        ],
      },
    },
  };
  assert.equal(detectStudyPlan(extractStudyPlanText(event)), null);
  assert.ok(detectStudyPlan(extractStudyPlanText(assistantEvent('## 学习计划\n- 周一 数学复习\n- 周二 物理复习'))));
});

test('attachStudyPlanAutoEnable：对话出现规划文档后自动开启且不重复开启', () => {
  let handler = null;
  const ctx = {
    on(name, fn) {
      assert.equal(name, 'session/event');
      handler = fn;
    },
    logger: { info() {}, warn() {} },
  };
  const calls = [];
  const store = {
    enable(sessionId) {
      calls.push(sessionId);
      return { alreadyEnabled: calls.filter(id => id === sessionId).length > 1, events: [], counts: {} };
    },
  };
  assert.equal(attachStudyPlanAutoEnable(ctx, store), true);
  assert.equal(typeof handler, 'function');
  handler({ id: 'sess-a', header: {} }, assistantEvent('## 一周学习计划\n| 日期 | 任务 |\n|---|---|\n| 1月2日 | 数学函数 |\n| 1月3日 | 物理圆周 |'));
  handler({ id: 'sess-a', header: {} }, assistantEvent('## 一周学习计划\n- 周一 数学复习\n- 周二 物理复习'));
  handler({ id: 'sess-b', header: {} }, assistantEvent('普通问答：$v=\\frac{s}{t}$ 怎么写？'));
  handler({ id: 'sess-c', header: { origin: 'subagent' } }, assistantEvent('## 学习计划\n- 周一 数学复习\n- 周二 物理复习'));
  assert.deepEqual(calls, ['sess-a']);
});

test('apply：session/event 触发后学习日历状态文件真的开启', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-plan-auto-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = tmp;
  try {
    let handler = null;
    const tools = {};
    const ctx = {
      tools: { register(tool) { tools[tool.name] = tool; return () => {}; } },
      on(name, fn) { if (name === 'session/event') handler = fn; },
      get() { return undefined; },
      logger: { info() {}, warn() {} },
    };
    apply(ctx);
    assert.equal(typeof handler, 'function');
    handler(
      { id: 'sess-real', header: {} },
      assistantEvent('## 复习规划\n- 周一 19:00-20:00 数学函数复习\n- 周二 19:00-20:00 物理圆周运动'),
    );
    const store = createDefaultStudyScheduleStore();
    assert.equal(store.snapshot('sess-real').enabled, true);
    assert.equal(tools.qg_schedule.description.includes('自动开启'), true);
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
