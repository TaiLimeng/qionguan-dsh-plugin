import test from 'node:test';
import assert from 'node:assert/strict';
import * as plugin from '../index.js';

const tools = {};
plugin.apply({
  tools: { register(tool) { tools[tool.name] = tool; return () => {}; } },
  get() { return undefined; },
});

const render = (name, args, value) => tools[name].output.render(args, value).map(part => part.text).join('\n');

const question = {
  number: 1,
  type: 'single',
  typeLabel: '单选题',
  difficulty: 2,
  stem: "已知函数 f(x)=x^2，则 f'(1)=（ ）",
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'B',
  analysis: "f'(x)=2x，所以 f'(1)=2。",
  source: 'AI 原创/改编',
  sourceVerified: false,
  answerCheck: {
    status: 'inconsistent',
    checkedAnswer: 'A',
    message: '独立作答 A，与原答案 B 不一致，建议人工核对。',
  },
};

test('工具注册与 qg_practice 渲染：通过的审题提醒、审题参考和答案抽检不一致都会显示', () => {
  assert.deepEqual(Object.keys(tools).sort(), ['qg_knowledge', 'qg_library', 'qg_paper', 'qg_practice', 'qg_review', 'qg_schedule', 'qg_wrongbook']);
  const text = render('qg_practice', {}, {
    mode: 'generated',
    topic: '函数的单调性',
    subjectName: '高中数学',
    typeLabel: '单选题',
    difficulty: 2,
    difficultyLabel: '基础巩固',
    count: 1,
    materials: [],
    generatedBy: { provider: 'fake-provider', model: 'fake-model' },
    questions: [question],
    review: {
      attempted: true,
      passed: true,
      revised: false,
      summary: '题目条件完整。',
      issues: [{ number: 1, severity: 'warning', field: 'source', problem: '来源字段与所给资料不匹配', suggestion: '核实来源' }],
      references: { knowledge: 4, materials: 6 },
    },
    answerCheck: {
      attempted: true,
      status: 'inconsistent',
      summary: '已核对 1 道选择题：0 道一致，1 道不一致（建议人工核对）。',
      checked: 1, consistent: 0, inconsistent: 1, uncertain: 0, skipped: 0,
      items: [{ number: 1, status: 'inconsistent', checkedAnswer: 'A', message: '独立作答 A，与原答案 B 不一致，建议人工核对。' }],
    },
  });
  assert.match(text, /独立审题：通过（有 1 条提醒）/);
  assert.match(text, /来源字段与所给资料不匹配/);
  assert.match(text, /审题参考资料：知识点 4 个 ｜ 资料片段 6 条/);
  assert.match(text, /答案自洽抽检：已核对 1 道选择题：0 道一致，1 道不一致（建议人工核对）/);
  assert.match(text, /答案自洽抽检：不一致。独立作答 A，与原答案 B 不一致，建议人工核对。/);
  assert.match(text, /不是答案正确的证明/);
  assert.match(text, /不能消除共同盲区/);
});

test('qg_review 渲染：修订稿无效时展示原题、问题清单和 revisionError', () => {
  const text = render('qg_review', {}, {
    subjectName: '高中数学',
    topic: '导数',
    questions: [{ ...question, answerCheck: undefined }],
    revised: false,
    review: {
      passed: false,
      revised: false,
      summary: '题干需要进一步明确。',
      issues: [{ number: 1, severity: 'error', field: 'stem', problem: '题干条件不完整', suggestion: '补充条件' }],
      revisionError: '审题返回的第 1 题改变了题型或难度；审题应保持 type 与 difficulty 不变。',
      references: { knowledge: 1, materials: 0 },
    },
  });
  assert.match(text, /修订稿无效，以下为原题/);
  assert.match(text, /题干条件不完整/);
  assert.match(text, /修订稿未采用：审题返回的第 1 题改变了题型或难度/);
  assert.match(text, /审题意见已保留，以下仍为原题/);
  assert.match(text, /以上仍为原稿，审题意见尚未落实/);
  assert.doesNotMatch(text, /审阅后的题目/);
});

test('qg_practice 渲染：抽检失败保留题目并提示人工核对', () => {
  const text = render('qg_practice', {}, {
    mode: 'generated',
    topic: '函数的单调性',
    subjectName: '高中数学',
    typeLabel: '单选题',
    difficulty: 2,
    difficultyLabel: '基础巩固',
    count: 1,
    generatedBy: { provider: 'fake-provider', model: 'fake-model' },
    questions: [{
      ...question,
      analysis: '解析内容',
      answerCheck: { status: 'not-checked', checkedAnswer: '', message: '自动答案核对未完成，建议人工核对。' },
    }],
    review: { attempted: true, passed: false, revised: false, summary: '需要人工处理。', issues: [] },
    answerCheck: { attempted: true, status: 'error', error: '模拟超时', summary: '答案自洽抽检未完成', items: [] },
  });
  assert.match(text, /答案自洽抽检未完成：模拟超时/);
  assert.match(text, /请人工核对答案/);
  assert.match(text, /以下仍为原题（待处理）/);
  assert.match(text, /自动答案核对未完成，建议人工核对/);
});

test('qg_schedule 渲染：开启、未开启列表和添加结果', () => {
  const enabled = render('qg_schedule', { action: 'enable' }, {
    ok: true,
    action: 'enable',
    enabled: true,
    alreadyEnabled: false,
    events: [],
    counts: { total: 0, done: 0, pending: 0 },
  });
  assert.match(enabled, /学习日程已在本对话开启/);
  assert.match(enabled, /会一直保留在本对话/);
  assert.match(enabled, /对话右上角/);

  const disabledList = render('qg_schedule', { action: 'list' }, {
    ok: true,
    action: 'list',
    enabled: false,
    events: [],
    counts: { total: 0, done: 0, pending: 0 },
  });
  assert.match(disabledList, /尚未开启学习日程组件/);
  assert.match(disabledList, /只有在用户明确要求使用/);

  const added = render('qg_schedule', { action: 'add' }, {
    ok: true,
    action: 'add',
    enabled: true,
    event: {
      id: 'ev_1', title: '复习函数单调性', date: '2027-01-02',
      startTime: '19:00', endTime: '20:30', subject: '数学', note: '整理错题', done: false,
    },
    counts: { total: 1, done: 0, pending: 1 },
  });
  assert.match(added, /学习日程已添加/);
  assert.match(added, /2027-01-02 ｜ 周六 ｜ 19:00–20:30 ｜ 复习函数单调性/);
  assert.match(added, /id：ev_1/);
});
