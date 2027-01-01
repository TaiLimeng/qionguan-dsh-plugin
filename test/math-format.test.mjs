import test from 'node:test';
import assert from 'node:assert/strict';
import { lintMathText, lintQuestionMath, describeMathIssues, stripMathSpans } from '../lib/math-format.js';

const keys = text => lintMathText(text).map(issue => issue.key);

test('公式格式：合规的 $...$ LaTeX 通过', () => {
  const okTexts = [
    '已知函数 $f(x)=\\frac{1}{x}$，则 $f\'(1)=$（ ）',
    '物体以 $v_0=10\\ \\text{m/s}$ 的速度运动，加速度 $a=2\\ \\text{m/s}^2$',
    '合外力 $F_{\\text{合}}=ma$，斜面倾角 $37^\\circ$，支持力 $N=\\sqrt{3}\\,\\text{N}$',
    '若 $\\theta\\in(0,\\frac{\\pi}{2})$，则 $\\sin\\theta$ 的取值范围是（ ）',
    '一列火车长 $200\\ \\text{m}$，以 $20\\ \\text{m/s}$ 匀速通过隧道。',
  ];
  for (const text of okTexts) assert.deepEqual(keys(text), [], text);
  // 填空横线与普通英文下划线不误报
  assert.deepEqual(keys('已知 ____ ，求 $x$ 的值。'), []);
  assert.deepEqual(keys('填空：水的化学式是 ____。'), []);
});

test('公式格式：逐条规则识别文字/计算机写法', () => {
  const cases = [
    ['fullwidth-slash', '化简 $f(x)=1／x$ 的表达式'],
    ['fullwidth-slash', '计算 1／2 的值'],
    ['division-sign', '计算 6÷2 的结果'],
    ['unicode-sup', '加速度 $a=3\\ \\text{m/s²}$'],
    ['unicode-sup', '化简 x²+y²'],
    ['half-fraction', '求 ½ + ¼ 的值'],
    ['radical', '函数 f(x)=√(3-x) 的定义域是（ ）'],
    ['radical', '化简 $\\sqrt{3}$ 与 √3'],
    ['power-word', '幂函数 y=x 的 α 次方'],
    ['power-word', '求 x 的 2 次方的导数'],
    ['proc-func', '求 sqrt(3) 的近似值'],
    ['proc-func', '化简 frac(1)(x)'],
    ['bare-script', '已知函数 f(x)=x^2，求 f\'(1)'],
    ['bare-script', '物体初速度 v_0=10 m/s'],
    ['unbalanced-dollar', '已知 $f(x)=x^2 求 f(1)'],
  ];
  for (const [key, text] of cases) {
    assert.ok(keys(text).includes(key), `期望 ${key}，实际 ${JSON.stringify(keys(text))}：${text}`);
  }
});

test('公式格式：$...$ 内的 ^ 与 _ 不算违例，但 Unicode 上标/全角斜杠在公式内也要报', () => {
  assert.ok(!keys('$x^{2}+y_{1}$').includes('bare-script'));
  assert.ok(keys('$x²$').includes('unicode-sup'));
  assert.ok(keys('$1／x$').includes('fullwidth-slash'));
  assert.ok(keys('$x 的 2 次方$').includes('power-word'));
});

test('公式格式：stripMathSpans 能剥离 $$ 与 $ 公式段', () => {
  const plain = stripMathSpans('速度 $v=20\\ \\text{m/s}$，能量 $$E=mc^2$$ 结束');
  assert.ok(!plain.includes('m/s'));
  assert.ok(!plain.includes('mc^2'));
  assert.match(plain, /速度/);
});

test('lintQuestionMath 定位到题号与字段，describeMathIssues 可读', () => {
  const issues = lintQuestionMath([
    {
      stem: '计算 $\\frac{1}{2}+\\frac{1}{3}$',
      options: ['A. $\\frac{5}{6}$', 'B. 1／6', 'C. ½', 'D. 1'],
      answer: 'A',
      analysis: '通分得 $\\frac{5}{6}$。',
    },
    {
      stem: '物体速度 v_0=20 m/s',
      options: [],
      answer: '20',
      analysis: '由 v²=2ax 得。',
    },
  ]);
  assert.ok(issues.length >= 4);
  assert.deepEqual(
    [...new Set(issues.map(issue => `${issue.number}:${issue.field}`))],
    ['1:options[2]', '1:options[3]', '2:stem', '2:analysis'],
  );
  const text = describeMathIssues(issues);
  assert.match(text, /第 1 题 options\[2\]/);
  assert.match(text, /第 2 题 stem/);
  assert.match(describeMathIssues(issues, 1), /等共 \d+ 处/);
  assert.equal(describeMathIssues([]), '');
});
