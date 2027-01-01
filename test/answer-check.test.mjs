import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnswerCheckPrompt,
  parseChoiceLetters,
  compareChoiceAnswer,
  normalizeAnswerCheckResponse,
  runAnswerConsistencyCheck,
  attachAnswerCheck,
} from '../lib/answer-check.js';

function createFakeLlm(handler) {
  const requests = [];
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return {
          stream: async function* (request) {
            requests.push(request);
            const out = await handler(request, requests.length);
            const text = typeof out === 'string' ? out : out.text;
            yield { type: 'text-delta', text };
            yield { type: 'finish', reason: { kind: 'stop' } };
          },
        };
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake-provider', model: 'fake-model' }) };
      return undefined;
    },
  };
  return { ctx, requests };
}

function userText(request) {
  return (request.messages || []).map(message => (
    Array.isArray(message.content)
      ? message.content.map(part => part.text || '').join('')
      : String(message.content || '')
  )).join('\n');
}

const signal = () => ({ signal: new AbortController().signal });

const singleQuestion = {
  number: 1,
  type: 'single',
  stem: '题干标记 S1：已知函数 f(x)=x^2，则 f\'(1)=（ ）',
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'SECRET_GIVEN_ANSWER_B',
  analysis: 'SECRET_ANALYSIS_TEXT',
};

const multiQuestion = {
  number: 2,
  type: 'multi',
  stem: '题干标记 S2：下列说法正确的是（ ）',
  options: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'],
  answer: 'AC',
  analysis: '多选解析标记',
};

const essayQuestion = {
  number: 3,
  type: 'essay',
  stem: '解答题标记 E1：请证明……',
  answer: '解答题原答案标记',
  analysis: '解答题解析标记',
};

test('抽检提示只给题干与选项，不给原答案、解析和非选择题', () => {
  const prompt = buildAnswerCheckPrompt({
    questions: [
      singleQuestion,
      { ...multiQuestion, analysis: '多选解析标记' },
      essayQuestion,
    ],
    subject: { name: '高中数学' },
    topic: '导数',
  });
  assert.match(prompt.user, /题干标记 S1/);
  assert.match(prompt.user, /题干标记 S2/);
  assert.match(prompt.user, /A\. 1/);
  assert.doesNotMatch(prompt.user, /SECRET_GIVEN_ANSWER_B/);
  assert.doesNotMatch(prompt.user, /SECRET_ANALYSIS_TEXT/);
  assert.doesNotMatch(prompt.user, /多选解析标记/);
  assert.doesNotMatch(prompt.user, /解答题标记 E1/);
  assert.doesNotMatch(prompt.user, /解答题原答案标记/);
  assert.match(prompt.system, /UNCERTAIN/);
  assert.match(prompt.system, /不是答案正确性的证明/);
});

test('parseChoiceLetters 只接受紧凑的选项字母，不从解释文字中抽取', () => {
  assert.equal(parseChoiceLetters('b.'), 'B');
  assert.equal(parseChoiceLetters('(C)'), 'C');
  assert.equal(parseChoiceLetters('答案：AC'), 'AC');
  assert.equal(parseChoiceLetters('C、A'), 'AC');
  assert.equal(parseChoiceLetters('AB'), 'AB');
  assert.equal(parseChoiceLetters('I think B'), null);
  assert.equal(parseChoiceLetters('B. (0,1)'), null);
  assert.equal(parseChoiceLetters('F'), null);
  assert.equal(parseChoiceLetters(''), null);
});

test('选择题答案比对：单选、多选、不一致和无法确定', () => {
  assert.equal(compareChoiceAnswer('single', 'B', 'b.').status, 'consistent');
  const inconsistent = compareChoiceAnswer('single', 'B', 'C');
  assert.equal(inconsistent.status, 'inconsistent');
  assert.equal(inconsistent.checkedAnswer, 'C');
  assert.match(inconsistent.message, /建议人工核对/);
  assert.equal(compareChoiceAnswer('multi', 'AC', 'C、A').status, 'consistent');
  assert.equal(compareChoiceAnswer('multi', 'AC', 'A').status, 'inconsistent');
  const uncertain = compareChoiceAnswer('multi', 'AC', 'UNCERTAIN');
  assert.equal(uncertain.status, 'uncertain');
  assert.match(uncertain.message, /建议人工核对/);
  assert.equal(compareChoiceAnswer('single', 'B', 'AB').status, 'uncertain');
  assert.equal(compareChoiceAnswer('single', 'B', 'I think B').status, 'uncertain');
});

test('抽检结果校验：缺题、重复题号、非数组都会报错', () => {
  assert.equal(normalizeAnswerCheckResponse({
    answers: [{ number: 1, answer: 'B' }, { number: 2, answer: 'CA' }],
  }, [{ ...singleQuestion, answer: 'B' }, multiQuestion]).ok, true);

  const missing = normalizeAnswerCheckResponse({ answers: [{ number: 1, answer: 'B' }] }, [
    { ...singleQuestion, answer: 'B' }, multiQuestion,
  ]);
  assert.equal(missing.ok, false);
  assert.match(missing.error, /缺少第 2 题/);

  const duplicate = normalizeAnswerCheckResponse({ answers: [{ number: 1, answer: 'B' }, { number: 1, answer: 'C' }] }, [{ ...singleQuestion, answer: 'B' }]);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /重复/);

  const notArray = normalizeAnswerCheckResponse({ answers: { 1: 'B' } }, [{ ...singleQuestion, answer: 'B' }]);
  assert.equal(notArray.ok, false);
  assert.match(notArray.error, /answers 数组/);

  const bad = normalizeAnswerCheckResponse('oops', [{ ...singleQuestion, answer: 'B' }]);
  assert.equal(bad.ok, false);
});

test('答案抽检：选择题独立作答不一致会标记，非选择题不发送给模型', async () => {
  const { ctx, requests } = createFakeLlm(() => JSON.stringify({ answers: [{ number: 1, answer: 'A' }] }));
  const questions = [{ ...singleQuestion, answer: 'B' }, essayQuestion];
  const result = await runAnswerConsistencyCheck(ctx, signal(), { questions, subject: { name: '高中数学' }, topic: '导数' });
  assert.equal(requests.length, 1);
  assert.doesNotMatch(userText(requests[0]), /SECRET_ANALYSIS_TEXT/);
  assert.doesNotMatch(userText(requests[0]), /解答题标记 E1/);
  assert.equal(result.attempted, true);
  assert.equal(result.status, 'inconsistent');
  assert.equal(result.checked, 1);
  assert.equal(result.inconsistent, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.items[0].checkedAnswer, 'A');
  assert.match(result.summary, /1 道不一致/);
  assert.match(result.summary, /1 道非选择题未自动比对/);
  assert.equal(result.provider, 'fake-provider');
  assert.equal(result.model, 'fake-model');
});

test('答案抽检：没有选择题时不调用模型', async () => {
  const { ctx, requests } = createFakeLlm(() => JSON.stringify({ answers: [] }));
  const result = await runAnswerConsistencyCheck(ctx, signal(), { questions: [essayQuestion] });
  assert.equal(requests.length, 0);
  assert.equal(result.attempted, false);
  assert.equal(result.status, 'skipped');
  assert.match(result.skippedReason, /没有单选题或多选题/);
});

test('答案抽检：格式失败会重试一次并成功', async () => {
  const valid = JSON.stringify({ answers: [{ number: 1, answer: 'B' }] });
  const { ctx, requests } = createFakeLlm((_request, attempt) => (attempt === 1 ? '不是 JSON' : valid));
  const result = await runAnswerConsistencyCheck(ctx, signal(), {
    questions: [{ ...singleQuestion, answer: 'B' }],
    subject: { name: '高中数学' },
  });
  assert.equal(requests.length, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.status, 'consistent');
  assert.equal(result.consistent, 1);
});

test('答案抽检：连续格式失败返回 error，不抛错', async () => {
  const { ctx, requests } = createFakeLlm(() => '不是 JSON');
  const result = await runAnswerConsistencyCheck(ctx, signal(), {
    questions: [{ ...singleQuestion, answer: 'B' }],
  });
  assert.equal(requests.length, 2);
  assert.equal(result.attempted, true);
  assert.equal(result.status, 'error');
  assert.equal(result.attempts, 2);
  assert.ok(result.error);
});

test('attachAnswerCheck 给每道题附加状态，缺失或失败标为未自动核对', () => {
  const check = {
    attempted: true,
    items: [{ number: 1, status: 'consistent', checkedAnswer: 'B', message: '独立作答 B，与原答案一致。' }],
  };
  const questions = [
    { ...singleQuestion, answer: 'B' },
    { ...multiQuestion },
    essayQuestion,
  ];
  const attached = attachAnswerCheck(questions, check);
  assert.equal(attached[0].answerCheck.status, 'consistent');
  assert.equal(attached[0].answerCheck.checkedAnswer, 'B');
  assert.equal(attached[1].answerCheck.status, 'not-checked');
  assert.equal(attached[2].answerCheck.status, 'not-checked');
  assert.match(attached[2].answerCheck.message, /非选择题未做自动答案一致性比对/);

  const failed = attachAnswerCheck([{ ...singleQuestion, answer: 'B' }], { attempted: true, items: [], error: '模拟失败' });
  assert.equal(failed[0].answerCheck.status, 'not-checked');
  assert.match(failed[0].answerCheck.message, /未完成，建议人工核对/);
});
