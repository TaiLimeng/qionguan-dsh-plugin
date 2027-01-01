import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateAndNormalizeQuestions,
  verifyQuestionSources,
  publicQuestions,
  parseLooseJsonObject,
} from '../lib/practice.js';

const single = (overrides = {}) => ({
  type: '单选',
  difficulty: 3,
  stem: "已知函数 f(x)=x^2，则 f'(1)=（ ）",
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'B',
  analysis: "f'(x)=2x，所以 f'(1)=2。",
  ...overrides,
});

test('结构校验：通过并规范单选题', () => {
  const checked = validateAndNormalizeQuestions([single({ answer: 'b' })], 'single', 3, 1);
  assert.equal(checked.ok, true);
  assert.equal(checked.questions.length, 1);
  assert.equal(checked.questions[0].type, 'single');
  assert.equal(checked.questions[0].answer, 'B');
  assert.deepEqual(checked.questions[0].options, ['A. 1', 'B. 2', 'C. 3', 'D. 4']);
  assert.equal(checked.questions[0].number, 1);
});

test('结构校验：数量、题型、难度必须与请求一致', () => {
  const count = validateAndNormalizeQuestions([single()], 'single', 3, 2);
  assert.equal(count.ok, false);
  assert.match(count.error, /恰好返回 2 道题/);

  const type = validateAndNormalizeQuestions([single({ type: '多选' })], 'single', 3, 1);
  assert.equal(type.ok, false);
  assert.match(type.error, /type/);

  const difficulty = validateAndNormalizeQuestions([single({ difficulty: 4 })], 'single', 3, 1);
  assert.equal(difficulty.ok, false);
  assert.match(difficulty.error, /difficulty 必须为 3/);

  const duplicate = validateAndNormalizeQuestions([single(), single()], 'single', 3, 2);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /题干与前面的题重复/);
});

test('结构校验：选项与答案的格式和范围', () => {
  const duplicateOptions = validateAndNormalizeQuestions([single({ options: ['A. 2', 'B. 2', 'C. 3', 'D. 4'] })], 'single', 3, 1);
  assert.equal(duplicateOptions.ok, false);
  assert.match(duplicateOptions.error, /选项为空或重复/);

  const outOfRange = validateAndNormalizeQuestions([single({ answer: 'E' })], 'single', 3, 1);
  assert.equal(outOfRange.ok, false);
  assert.match(outOfRange.error, /答案选项越界/);

  const twoLetters = validateAndNormalizeQuestions([single({ answer: 'AB' })], 'single', 3, 1);
  assert.equal(twoLetters.ok, false);
  assert.match(twoLetters.error, /单选题答案必须是一个大写选项字母/);

  const multiOneLetter = validateAndNormalizeQuestions([single({ type: '多选', answer: 'A' })], 'multi', 3, 1);
  assert.equal(multiOneLetter.ok, false);
  assert.match(multiOneLetter.error, /多选题答案必须是至少两个大写选项字母/);

  const multi = validateAndNormalizeQuestions([single({ type: '多选', answer: 'CA' })], 'multi', 3, 1);
  assert.equal(multi.ok, true);
  assert.equal(multi.questions[0].answer, 'CA');

  const blankWithOptions = validateAndNormalizeQuestions([single({ type: '填空', answer: '2' })], 'blank', 3, 1);
  assert.equal(blankWithOptions.ok, false);
  assert.match(blankWithOptions.error, /不应提供 options/);
});

test('来源核验：题干与全部选项按顺序出现在片段原文才算通过', () => {
  const material = {
    title: '函数的导数',
    fullText: "例 已知函数 f(x)=x^2，则 f'(1)=（ ）\nA. 1\nB. 2\nC. 3\nD. 4\n解析：由 f'(x)=2x 可得 f'(1)=2。",
  };
  const [verifiedQuestion] = verifyQuestionSources([
    { ...single(), sourceId: 'local-1', claimedSource: 'AI 原创' },
  ], [material]);
  assert.equal(verifiedQuestion.sourceVerified, true);
  assert.equal(verifiedQuestion.source, '资料原文·函数的导数');
  assert.equal(verifiedQuestion.referenceTitle, '函数的导数');

  const wrongOptions = validateAndNormalizeQuestions([single({
    sourceId: 'local-1',
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 5'],
  })], 'single', 3, 1).questions;
  const [notVerified] = verifyQuestionSources(wrongOptions, [material]);
  assert.equal(notVerified.sourceVerified, false);
  assert.equal(notVerified.source, 'AI 原创/改编');
});

test('来源核验边界：答案写错也不会导致 sourceVerified 变为 false', () => {
  const material = {
    title: '函数的导数',
    fullText: "例 已知函数 f(x)=x^2，则 f'(1)=（ ）\nA. 1\nB. 2\nC. 3\nD. 4",
  };
  const [wrongAnswer] = verifyQuestionSources([
    { ...single({ answer: 'C' }), sourceId: 'local-1', claimedSource: 'AI 原创' },
  ], [material]);
  assert.equal(wrongAnswer.answer, 'C');
  assert.equal(wrongAnswer.sourceVerified, true);
  assert.equal(wrongAnswer.source, '资料原文·函数的导数');
});

test('来源核验：不采信题目自称的真题来源', () => {
  const claimed = validateAndNormalizeQuestions([single({
    sourceId: 'local-9',
    source: '2024 全国甲卷真题',
  })], 'single', 3, 1).questions;
  const [result] = verifyQuestionSources(claimed, []);
  assert.equal(result.sourceVerified, false);
  assert.equal(result.source, '来源待核实（未匹配到资料原文）');
});

test('publicQuestions 保留答案自洽抽检状态', () => {
  const [question] = validateAndNormalizeQuestions([single()], 'single', 3, 1).questions;
  const [published] = publicQuestions([{
    ...question,
    source: 'AI 原创/改编',
    answerCheck: { status: 'inconsistent', checkedAnswer: 'A', message: '独立作答 A，与原答案 B 不一致，建议人工核对。' },
  }], 'math');
  assert.equal(published.answerCheck.status, 'inconsistent');
  assert.equal(published.answerCheck.checkedAnswer, 'A');
  assert.match(published.answerCheck.message, /建议人工核对/);
});

test('宽松 JSON 解析支持代码围栏与 LaTeX 反斜杠修复', () => {
  const raw = parseLooseJsonObject('```json\n{"questions":[{"stem":"求 \\\\frac{1}{2}"}]}\n```');
  assert.equal(raw.questions.length, 1);
  assert.match(raw.questions[0].stem, /\\frac\{1\}\{2\}/);
});
