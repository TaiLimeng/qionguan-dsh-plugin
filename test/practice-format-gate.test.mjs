import test from 'node:test';
import assert from 'node:assert/strict';
import * as plugin from '../index.js';

function createFakeLlm(responses) {
  const requests = [];
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return {
          stream: async function* (request) {
            requests.push(request);
            const out = responses[requests.length - 1];
            if (out === undefined) throw new Error(`假模型被调用了第 ${requests.length} 次，但没有准备对应回答`);
            yield { type: 'text-delta', text: typeof out === 'string' ? out : JSON.stringify(out) };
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

function registerTools(ctx) {
  const tools = {};
  plugin.apply({
    tools: { register(tool) { tools[tool.name] = tool; return () => {}; } },
    get(name) { return ctx.get(name); },
  });
  return tools;
}

const args = { topic: '函数的单调性', subject: '数学', type: 'single', difficulty: 2, count: 1, review: 'off', answerCheck: 'off' };
const exec = () => ({ signal: new AbortController().signal });

// 结构完全合规，但公式是文字/计算机写法（“的 2 次方”），应被格式门禁拦截
const badQuestion = {
  type: 'single',
  difficulty: 2,
  stem: "已知函数 f(x)=x 的 2 次方，则 f'(1)=（ ）",
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'B',
  analysis: "f'(x)=2x，所以 f'(1)=2。",
};

// 合规 LaTeX 写法
const goodQuestion = {
  type: 'single',
  difficulty: 2,
  stem: "已知函数 $f(x)=x^{2}$，则 $f'(1)=$（ ）",
  options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
  answer: 'B',
  analysis: "$f'(x)=2x$，所以 $f'(1)=2$。",
};

const wrap = question => ({ questions: [question] });

test('格式门禁：首次文字写法被退回，带反馈重试后合规返回', async () => {
  const { ctx, requests } = createFakeLlm([wrap(badQuestion), wrap(goodQuestion)]);
  const tools = registerTools(ctx);
  const result = await tools.qg_practice.execute(args, exec());
  assert.equal(requests.length, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.formatCheck.ok, true);
  assert.equal(result.questions.length, 1);
  assert.match(result.questions[0].stem, /\$f\(x\)=x\^\{2\}\$/);
  const feedbackText = JSON.stringify(requests[1].messages);
  assert.match(feedbackText, /公式\/角标格式不合规/);
  assert.match(feedbackText, /“的…次方”文字幂/);
});

test('格式门禁：连续 3 次都不合规时保留题目并返回未通过的 formatCheck', async () => {
  const { ctx, requests } = createFakeLlm([wrap(badQuestion), wrap(badQuestion), wrap(badQuestion)]);
  const tools = registerTools(ctx);
  const result = await tools.qg_practice.execute(args, exec());
  assert.equal(requests.length, 3);
  assert.equal(result.attempts, 3);
  assert.equal(result.formatCheck.ok, false);
  assert.equal(result.questions.length, 1);
  assert.ok(result.formatCheck.issues.some(issue => issue.key === 'power-word' && issue.field === 'stem'));
  const rendered = tools.qg_practice.output.render(args, result).map(part => part.text).join('\n');
  assert.match(rendered, /公式格式自检：未通过/);
});

test('格式门禁：带字母/根号的 ASCII 斜杠分数被退回，改成 \\frac 后通过', async () => {
  const slashQuestion = {
    type: 'single',
    difficulty: 2,
    stem: '物体做圆周运动，速度 $v=s/t$，向心加速度 $a=v^2/r$，$v=\\sqrt{2h/g}$，则（ ）',
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
    answer: 'B',
    analysis: '由 $\\omega=2\\pi/T$ 和 $F=GMm/r^2$ 可得。',
  };
  const fixedQuestion = {
    type: 'single',
    difficulty: 2,
    stem: '物体做圆周运动，速度 $v=\\frac{s}{t}$，向心加速度 $a=\\frac{v^2}{r}$，$v=\\sqrt{\\frac{2h}{g}}$，则（ ）',
    options: ['A. 1', 'B. 2', 'C. 3', 'D. 4'],
    answer: 'B',
    analysis: '由 $\\omega=\\frac{2\\pi}{T}$ 和 $F=\\frac{GMm}{r^2}$ 可得。',
  };
  const physicsArgs = { ...args, topic: '圆周运动', subject: '物理' };
  const { ctx, requests } = createFakeLlm([wrap(slashQuestion), wrap(fixedQuestion)]);
  const tools = registerTools(ctx);
  const result = await tools.qg_practice.execute(physicsArgs, exec());
  assert.equal(requests.length, 2);
  assert.equal(result.attempts, 2);
  assert.equal(result.formatCheck.ok, true);
  const feedbackText = JSON.stringify(requests[1].messages);
  assert.match(feedbackText, /ASCII 斜杠/);
  assert.match(feedbackText, /\\frac\{\}\{\}/);
});
