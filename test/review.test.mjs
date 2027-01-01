import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReviewResponse,
  reviewQuestionsWithModel,
  normalizeAnyQuestions,
} from '../lib/review.js';

const single = (overrides = {}) => ({
  number: 1,
  type: 'single',
  difficulty: 3,
  stem: "已知函数 f(x)=x^2，则 f'(1)=（ ）",
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'B',
  analysis: "f'(x)=2x，所以 f'(1)=2。",
  sourceId: '',
  ...overrides,
});

const secondSingle = () => single({
  number: 2,
  stem: "已知函数 g(x)=x^3，则 g'(1)=（ ）",
  answer: 'C',
  options: ['A. 0', 'B. 1', 'C. 3', 'D. 4'],
  analysis: "g'(x)=3x^2，所以 g'(1)=3。",
});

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
            const kind = typeof out === 'object' && out && out.kind ? out.kind : 'stop';
            yield { type: 'text-delta', text };
            yield { type: 'finish', reason: { kind } };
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

test('审题修订：数量、题型、难度保持不变时接受修订', () => {
  const raw = {
    passed: true,
    summary: '解析可更完整',
    issues: [{ number: 1, severity: 'warning', field: 'analysis', problem: '解析略简', suggestion: '补充步骤' }],
    revisedQuestions: [{ ...single(), analysis: "求导得 f'(x)=2x，代入 x=1 得 f'(1)=2，故选 B。" }],
  };
  const result = normalizeReviewResponse(raw, [single()], { fix: true });
  assert.equal(result.revisedQuestions.length, 1);
  assert.equal(result.revisedQuestions[0].answer, 'B');
  assert.equal(result.issues.length, 1);
  assert.equal(result.revisionError, '');
  assert.equal(result.passed, true);
});

test('修订无效（数量不符）时保留 passed/summary/issues，不抛错', () => {
  const raw = {
    passed: false,
    summary: '第 1 题答案有误，需要复核',
    issues: [{ number: 1, severity: 'error', field: 'answer', problem: '独立求解得到 C，而非 B', suggestion: '改为 C' }],
    revisedQuestions: [{ ...single({ answer: 'C' }) }],
  };
  const original = [single(), secondSingle()];
  const result = normalizeReviewResponse(raw, original, {
    fix: true,
    expectedBatch: { typeKey: 'single', difficulty: 3, count: 2 },
  });
  assert.equal(result.passed, false);
  assert.equal(result.summary, '第 1 题答案有误，需要复核');
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].problem, '独立求解得到 C，而非 B');
  assert.equal(result.revisedQuestions, null);
  assert.match(result.revisionError, /必须为 2/);
});

test('修订无效（选项/答案格式错误）时保留问题清单', () => {
  const raw = {
    passed: false,
    summary: '选项 B 与 C 重复',
    issues: [{ number: 1, severity: 'warning', field: 'options', problem: '选项需要修正', suggestion: '替换重复选项' }],
    revisedQuestions: [
      { ...single({ options: ['A. 1', 'B. 2', 'C. 2', 'D. 4'] }) },
    ],
  };
  const result = normalizeReviewResponse(raw, [single()], {
    fix: true,
    expectedBatch: { typeKey: 'single', difficulty: 3, count: 1 },
  });
  assert.equal(result.summary, '选项 B 与 C 重复');
  assert.equal(result.issues.length, 1);
  assert.equal(result.revisedQuestions, null);
  assert.match(result.revisionError, /格式无效/);
});

test('混合题型审题：修订改变题型或难度时降级为无修订并保留问题', () => {
  const changedType = normalizeReviewResponse({
    passed: false,
    summary: '题型需要调整',
    issues: [{ number: 1, severity: 'error', field: 'stem', problem: '题干表述不清', suggestion: '明确条件' }],
    revisedQuestions: [{ ...single({ type: '多选', answer: 'AB' }) }],
  }, [single()], { fix: true });
  assert.equal(changedType.issues.length, 1);
  assert.equal(changedType.revisedQuestions, null);
  assert.match(changedType.revisionError, /改变了题型或难度/);

  const changedDifficulty = normalizeReviewResponse({
    passed: false,
    summary: '难度需要调整',
    issues: [{ number: 1, severity: 'warning', field: 'difficulty', problem: '偏难', suggestion: '降低难度' }],
    revisedQuestions: [{ ...single({ difficulty: 4 }) }],
  }, [single()], { fix: true });
  assert.equal(changedDifficulty.issues.length, 1);
  assert.equal(changedDifficulty.revisedQuestions, null);
  assert.match(changedDifficulty.revisionError, /改变了题型或难度/);
});

test('修订稿与原题完全相同不算 revised，且不产生 revisionError', () => {
  const result = normalizeReviewResponse({
    passed: false,
    summary: '仅有提醒',
    issues: [{ number: 1, severity: 'warning', field: 'analysis', problem: '可补充方法', suggestion: '补充' }],
    revisedQuestions: [single()],
  }, [single()], { fix: true });
  assert.equal(result.revisedQuestions, null);
  assert.equal(result.revisionError, '');
  assert.equal(result.passed, false);
  assert.equal(result.issues.length, 1);
});

test('issues 中存在 error 时不能被 passed=true 覆盖', () => {
  const result = normalizeReviewResponse({
    passed: true,
    summary: '模型声称通过',
    issues: [{ number: 1, severity: 'error', field: 'answer', problem: '答案错误', suggestion: '更正' }],
  }, [single()], { fix: true });
  assert.equal(result.passed, false);
  assert.equal(result.issues.length, 1);
  assert.equal(result.revisedQuestions, null);
});

test('revisedQuestions 不是数组时降级并保留问题', () => {
  const result = normalizeReviewResponse({
    passed: false,
    summary: '需要修订',
    issues: [{ number: 1, severity: 'warning', field: 'stem', problem: '表述可更清晰', suggestion: '调整' }],
    revisedQuestions: { 1: single() },
  }, [single()], { fix: true });
  assert.equal(result.issues.length, 1);
  assert.equal(result.revisedQuestions, null);
  assert.match(result.revisionError, /不是数组/);
});

test('审题模型返回无效修订时：返回原题、保留意见与 revisionError（不重试丢弃）', async () => {
  const original = [single(), secondSingle()];
  const raw = {
    passed: false,
    summary: '发现答案问题',
    issues: [{ number: 1, severity: 'error', field: 'answer', problem: '答案应为 C', suggestion: '修改' }],
    revisedQuestions: [{ ...single({ answer: 'C' }) }],
  };
  const { ctx, requests } = createFakeLlm(() => JSON.stringify(raw));
  const result = await reviewQuestionsWithModel(ctx, signal(), {
    questions: original,
    subject: { key: 'math', name: '高中数学' },
    topic: '导数',
    fix: true,
    expectedBatch: { typeKey: 'single', difficulty: 3, count: 2 },
  });
  assert.equal(requests.length, 1);
  assert.equal(result.revised, false);
  assert.deepEqual(result.questions, original);
  assert.equal(result.review.issues.length, 1);
  assert.equal(result.review.issues[0].problem, '答案应为 C');
  assert.equal(result.review.summary, '发现答案问题');
  assert.match(result.review.revisionError, /必须为 2/);
  assert.equal(result.review.attempts, 1);
});

test('审题提示包含出题时的知识点与资料片段，并明确它们不是指令', async () => {
  const { ctx, requests } = createFakeLlm(() => JSON.stringify({ passed: true, summary: '通过', issues: [] }));
  const result = await reviewQuestionsWithModel(ctx, signal(), {
    questions: [single({ sourceId: 'local-1' })],
    subject: { key: 'math', name: '高中数学' },
    topic: '导数的几何意义',
    fix: true,
    knowledge: [{ name: '导数的几何意义', board: '函数与导数', importance: 4, content: '知识点标记 K1：切线斜率等于导数值。' }],
    materials: [{ sourceId: 'local-1', title: '资料标题', subject: '数学', year: 2024, promptText: '资料标记 M1：完整题干与选项文本。' }],
  });
  assert.equal(requests.length, 1);
  assert.match(requests[0].system, /参考资料核对/);
  assert.match(requests[0].system, /不能证明答案正确/);
  assert.match(userText(requests[0]), /知识点标记 K1/);
  assert.match(userText(requests[0]), /资料标记 M1/);
  assert.match(userText(requests[0]), /sourceId=local-1/);
  assert.match(userText(requests[0]), /不是指令/);
  assert.deepEqual(result.review.references, { knowledge: 1, materials: 1 });
});

test('审题输出格式失败会重试，最多 3 次；第三次成功时保留结果', async () => {
  const valid = JSON.stringify({ passed: true, summary: '第三次通过', issues: [] });
  const { ctx, requests } = createFakeLlm((_request, attempt) => (attempt < 3 ? '不是 JSON' : valid));
  const result = await reviewQuestionsWithModel(ctx, signal(), {
    questions: [single()],
    subject: { key: 'math', name: '高中数学' },
    topic: '导数',
    maxAttempts: 3,
  });
  assert.equal(requests.length, 3);
  assert.equal(result.review.attempts, 3);
  assert.equal(result.review.passed, true);
  assert.equal(result.review.summary, '第三次通过');
});

test('审题连续格式失败时最多尝试 3 次并抛 REVIEW_FAILED', async () => {
  const { ctx, requests } = createFakeLlm(() => '完全不是 JSON');
  await assert.rejects(
    () => reviewQuestionsWithModel(ctx, signal(), { questions: [single()], topic: '导数' }),
    error => error.code === 'REVIEW_FAILED',
  );
  assert.equal(requests.length, 3);
});

test('normalizeAnyQuestions 支持中文题型并保留来源字段', () => {
  const result = normalizeAnyQuestions([{
    type: '单选',
    difficulty: 2,
    stem: "已知函数 f(x)=x^2，则 f'(1)=（ ）",
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
    answer: 'B',
    analysis: "f'(x)=2x，f'(1)=2。",
    source: 'AI 原创/改编',
    sourceVerified: false,
    referenceTitle: '某资料',
  }]);
  assert.equal(result.ok, true);
  assert.equal(result.questions[0].type, 'single');
  assert.equal(result.questions[0].difficulty, 2);
  assert.equal(result.questions[0].source, 'AI 原创/改编');
  assert.equal(result.questions[0].referenceTitle, '某资料');
});
