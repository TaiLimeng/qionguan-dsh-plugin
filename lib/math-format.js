/**
 * 公式/角标格式 lint：找出“计算机/文字写法”的数学（没有写成 $...$ LaTeX 的写法）。
 *
 * 只做确定性字符串检查，不判断数学对错。规则与 00_总控/_tools/check_doc.py 的符号红线同源：
 * 全角斜杠当分数、÷、Unicode 上标字符（m/s²）、单字符分数（½）、文字根号 √(…)、
 * “的…次方”文字幂、程序式 sqrt()/frac()、以及留在 $...$ 外面的 ^ 与 _。
 *
 * 返回问题列表；空数组表示通过。
 */

const RULES = [
  { key: 'fullwidth-slash', label: '全角斜杠当分数线（应用 \\frac{}{}）', re: /[0-9A-Za-z)）\]］]\s*／\s*[0-9A-Za-z(（\[［√]/ },
  { key: 'division-sign', label: '除号 ÷（应用 \\frac{}{} 或 \\div）', re: /÷/ },
  { key: 'unicode-sup', label: 'Unicode 上标字符（应用 ^{...}）', re: /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/ },
  { key: 'half-fraction', label: '单字符分数（应用 \\frac{}{}）', re: /[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/ },
  { key: 'radical', label: '文字根号 √（应用 \\sqrt{}）', re: /√/ },
  { key: 'power-word', label: '“的…次方”文字幂（应用 ^{...}）', re: /的\s*[0-9A-Za-zα-ωΑ-Ω]\s*次方/ },
  { key: 'proc-func', label: '程序式 sqrt()/frac() 写法（应用 \\sqrt{}、\\frac{}{}）', re: /\b(?:sqrt|frac)\s*\(/i, plainOnly: true },
  // 连续下划线（填空横线 ____）不算；只抓单个 _ 或 ^ 留在普通文字里。
  { key: 'bare-script', label: '^ 或 _ 上下标没放进 $...$ 公式', re: /\^|(?<!_)_(?!_)/, plainOnly: true },
];

/** 去掉 $$...$$ 与 $...$ 公式段，剩下的就是“普通文字”。 */
export function stripMathSpans(text) {
  return String(text || '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$(?:\\\$|[^$])+\$/g, ' ');
}

/** 检查一段文字里的数学写法。返回 [{ key, label, match }]。 */
export function lintMathText(text) {
  const s = String(text || '');
  const issues = [];
  const dollars = (s.match(/\$/g) || []).length;
  if (dollars % 2 === 1) {
    issues.push({ key: 'unbalanced-dollar', label: '公式 $ 不成对（$ 数量为奇数）', match: '$' });
  }
  const plain = stripMathSpans(s);
  for (const rule of RULES) {
    const m = rule.re.exec(rule.plainOnly ? plain : s);
    if (m) issues.push({ key: rule.key, label: rule.label, match: m[0].slice(0, 24) });
  }
  return issues;
}

/** 检查一整组题（stem/options/answer/analysis）。返回 [{ number, field, key, label, match }]。 */
export function lintQuestionMath(questions) {
  const out = [];
  (questions || []).forEach((q, i) => {
    const fields = [];
    for (const f of ['stem', 'answer', 'analysis']) fields.push([f, q?.[f]]);
    (q?.options || []).forEach((o, k) => fields.push([`options[${k + 1}]`, o]));
    for (const [field, value] of fields) {
      if (typeof value !== 'string') continue;
      for (const issue of lintMathText(value)) {
        out.push({ number: i + 1, field, ...issue });
      }
    }
  });
  return out;
}

/** 把问题列表压成一句话（用于反馈给模型 / 显示给用户）。 */
export function describeMathIssues(issues, max = 12) {
  const list = (issues || []).slice(0, max).map(it => `第 ${it.number} 题 ${it.field}：${it.label}（“${it.match}”）`);
  if (issues && issues.length > max) list.push(`……等共 ${issues.length} 处`);
  return list.join('；');
}
