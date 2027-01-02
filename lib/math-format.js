/**
 * 公式/角标格式 lint：找出“计算机/文字写法”的数学（没有写成 $...$ LaTeX 的写法）。
 *
 * 只做确定性字符串检查，不判断数学对错。规则与 00_总控/_tools/check_doc.py 的符号红线同源：
 * 全角斜杠当分数、ASCII 斜杠当分数线（含带字母和根号内的）、÷、Unicode 上标字符（m/s²）、
 * 单字符分数（½）、文字根号 √(…)、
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

const ASCII_SLASH_LABEL = 'ASCII 斜杠 / 当分数线（分式必须用 \\frac{}{}；单位请写进 \\text{}）';

/** 去掉 $$...$$ 与 $...$ 公式段，剩下的就是“普通文字”。 */
export function stripMathSpans(text) {
  return String(text || '')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$(?:\\\$|[^$])+\$/g, ' ');
}

/* ------------------------------------------------------------------ *
 *  ASCII 斜杠 / 分数识别
 *
 *  背景：模型常在公式里写 $v=s/t$、$a=v^2/r$、$\omega=2\pi/T$、
 *  $v=\sqrt{2h/g}$。这些带字母或根号的斜杠写法在“数学模式”排版里
 *  会被当成普通线性文字（看起来像单位），不会变成上下分式。
 *  旧版 lint 只拦全角“／”，漏掉了公式里的 ASCII “/”。
 *
 *  这里只把“真正的单位”放行：
 *   - 已经写在 \text{...} / \mathrm{...} 等单位文本组里的斜杠；
 *   - 形如 m/s、m/s^2、km/h、kg/m^3、J/(kg·℃) 的单位链，
 *     且前面有以空格/控制间隔分开的数值（如 10 m/s），或是常见独立单位；
 *   - 根号参数内的斜杠一律视为分数（\sqrt{2h/g} 必须写 \sqrt{\frac{2h}{g}}）。
 * ------------------------------------------------------------------ */

const TEXT_GROUP_COMMANDS = new Set([
  'text', 'mathrm', 'textup', 'textrm', 'textbf', 'textit', 'mathsf', 'mathtt',
  'operatorname', 'mbox', 'unit', 'si', 'pu',
]);

const SPACE_COMMANDS = new Set(['quad', 'qquad', 'enspace', 'thinspace', 'negthinspace', 'space']);

const MATH_SYMBOL_COMMANDS = {
  cdot: '·', cdots: '…', ldots: '…', times: '×', div: '÷', pm: '±', mp: '∓',
  pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ',
  lambda: 'λ', mu: 'μ', nu: 'ν', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ',
  omega: 'ω', Omega: 'Ω', eta: 'η', kappa: 'κ', zeta: 'ζ', psi: 'ψ', xi: 'ξ',
  epsilon: 'ε', varepsilon: 'ε', circ: '°', degree: '°', prime: '′',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
  infty: '∞', propto: '∝', sim: '∽', angle: '∠', perp: '⊥', parallel: '∥',
};

const UNIT_PREFIXES = ['da', 'k', 'M', 'G', 'm', 'μ', 'u', 'n', 'p', 'f', 'c', 'd', 'h'];

// 只收录物理/化学常见单位；刻意不收录单独的 M（避免把 GM/r 之类的变量式当成“兆摩尔”）。
const UNIT_BASE_SYMBOLS = new Set([
  'm', 'g', 's', 'A', 'K', 'mol', 'cd', 'N', 'J', 'W', 'Pa', 'Hz', 'V', 'Ω', 'ohm',
  'F', 'T', 'Wb', 'H', 'lm', 'lx', 'Bq', 'Gy', 'Sv', 'kat', 'L', 'l', 'min', 'h', 'd',
  't', 'rad', 'sr', 'eV', 'atm', 'mmHg', 'bar', 'cal', '℃', '°C', '°', '%', '‰', 'r', 'dB',
]);

// 两边都是单字母时容易和 s/t、N/m 这类变量分数混淆；只放行最常见的独立单位写法。
const COMMON_UNIT_CHAINS = new Set([
  'm/s', 'm/s^2', 'm/s^-2', 'm/s²', 'm/s^-1', 'm·s^-1', 'm·s^-2',
  'N/m', 'J/s', 'V/A', 'C/s', 'J/C', 'W/A', 'A/V', 'N/C', 'N/kg', 'J/kg',
  'rad/s', 'rad/s^2', 'km/h', 'm/min', 'm/h', 'cm/s', 'mm/s', 'mm/h',
  'kg/m^3', 'kg/m³', 'g/cm^3', 'g/cm³', 'mol/L', 'g/mol', 'J/mol', 'J/(kg·℃)',
  'J/(kg·K)', 'kW·h', 'N·m', 'r/min', 'r/s', 'm^3/s', 'L/s', 'L/min',
]);

function skipBalanced(s, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return s.length;
}

function isAsciiLetter(ch) {
  return /[A-Za-z]/.test(ch);
}

/** 把公式整理成便于查斜杠的普通记号：单位文本组清空，命令换成符号/分隔。 */
function normalizeForSlashScan(input) {
  const s = String(input || '');
  let out = '';
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === '\\') {
      if (i + 1 >= s.length) { out += ' '; i += 1; continue; }
      const nx = s[i + 1];
      if (nx === ' ' || nx === ',' || nx === ';' || nx === ':' || nx === '!' || nx === '>') {
        out += ' ';
        i += 2;
        continue;
      }
      if (!isAsciiLetter(nx)) {
        out += ` ${nx} `;
        i += 2;
        continue;
      }
      let j = i + 1;
      while (j < s.length && isAsciiLetter(s[j])) j += 1;
      const cmd = s.slice(i + 1, j);
      if (TEXT_GROUP_COMMANDS.has(cmd)) {
        let k = j;
        while (k < s.length && /\s/.test(s[k])) k += 1;
        if (s[k] === '{') {
          out += ' \u0001 ';
          i = skipBalanced(s, k);
          continue;
        }
      }
      if (SPACE_COMMANDS.has(cmd)) { out += ' '; i = j; continue; }
      if (cmd === 'left' || cmd === 'right') { out += ' '; i = j; continue; }
      if (Object.prototype.hasOwnProperty.call(MATH_SYMBOL_COMMANDS, cmd)) {
        out += MATH_SYMBOL_COMMANDS[cmd];
        i = j;
        continue;
      }
      // \frac、\sqrt 以及未知命令都当作分隔符，保留后面的 {...} 内容继续检查。
      out += ' \u0002 ';
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  // 简单指数花括号：^{-2} / ^{2} -> ^-2 / ^2，便于把 m·s^{-1} 识别为单位。
  return out.replace(/\^\{\s*([+-]?\d+)\s*\}/g, '^$1');
}

/** 取出斜杠所在的一段“无空格/无运算符”片段，如 v^2/r、m/s^2、2h/g。 */
function chunkAroundSlash(s, pos) {
  const boundary = /[\s=+;,，；、:：!?！？<>≤≥≈±×÷\u0001\u0002{}|]/;
  let a = pos;
  while (a > 0 && !boundary.test(s[a - 1])) a -= 1;
  let b = pos + 1;
  while (b < s.length && !boundary.test(s[b])) b += 1;
  return { text: s.slice(a, b), start: a, end: b };
}

function isUnitSymbol(symbol) {
  if (!symbol) return false;
  if (UNIT_BASE_SYMBOLS.has(symbol)) return true;
  for (const prefix of UNIT_PREFIXES) {
    if (symbol.length > prefix.length && symbol.startsWith(prefix)) {
      const rest = symbol.slice(prefix.length);
      if (UNIT_BASE_SYMBOLS.has(rest)) return true;
    }
  }
  return false;
}

/** 校验一段单位因子（允许 括号组、符号、指数、点乘）。 */
function isValidUnitTerm(term) {
  let s = String(term || '').trim();
  if (!s) return false;
  if (s.startsWith('(') && s.endsWith(')')) {
    // 仅当最外层括号包住整段时剥掉；若括号不配对则后续会失败
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth += 1;
      else if (s[i] === ')') {
        depth -= 1;
        if (depth === 0 && i < s.length - 1) { wraps = false; break; }
        if (depth < 0) return false;
      }
    }
    if (depth !== 0) return false;
    if (wraps) return isValidUnitTerm(s.slice(1, -1));
  }
  // 按顶层括号/点乘拆成因子
  const factors = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') { depth += 1; cur += ch; continue; }
    if (ch === ')') { depth -= 1; if (depth < 0) return false; cur += ch; continue; }
    if (depth === 0 && '·⋅*∙'.includes(ch)) {
      if (!cur) return false;
      factors.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (depth !== 0 || !cur) return false;
  factors.push(cur);
  for (const factor of factors) {
    if (factor.startsWith('(') && factor.endsWith(')')) {
      if (!isValidUnitTerm(factor.slice(1, -1))) return false;
      continue;
    }
    const match = /^([A-Za-zΩμ℃°%‰]+)(?:\^([+-]?\d+)|([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))?$/.exec(factor);
    if (!match) return false;
    if (!isUnitSymbol(match[1])) return false;
  }
  return true;
}

/** 形如 m/s、m/s^2、kg/m^3、J/(kg·℃) 的单位链。 */
function looksLikeUnitChain(chain) {
  const s = String(chain || '').trim();
  if (!s || !s.includes('/')) return false;
  if (s.startsWith('/') || s.endsWith('/') || s.includes('//')) return false;
  if (/[0-9]/.test(s.replace(/\^[+-]?\d+/g, ''))) return false;
  if (/[\\\u0001\u0002\u0003]/.test(s)) return false;
  // 按顶层括号拆 '/'，避免拆开 (kg·℃) 里的内容
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (depth < 0) return false;
    if (ch === '/' && depth === 0) {
      if (!cur) return false;
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (depth !== 0 || !cur) return false;
  parts.push(cur);
  if (parts.length < 2) return false;
  return parts.every(isValidUnitTerm);
}

/** 是否是明显的独立单位写法（无需依赖前面的数值也不会和变量分数混淆）。 */
function isObviousUnitChain(chain) {
  const norm = String(chain || '').replace(/\s+/g, '');
  if (COMMON_UNIT_CHAINS.has(norm)) return true;
  if (/[\^²³·⋅*()]/.test(norm)) return true;
  const symbols = norm.match(/[A-Za-zΩμ℃°%‰]{2,}/g) || [];
  return symbols.some(sym => isUnitSymbol(sym));
}

function hasNumberBefore(s, chunkStart) {
  let i = chunkStart - 1;
  if (i < 0 || !/\s/.test(s[i])) return false;
  while (i >= 0 && /\s/.test(s[i])) i -= 1;
  if (i < 0 || !/[0-9]/.test(s[i])) return false;
  const end = i;
  while (i >= 0 && /[0-9.]/.test(s[i])) i -= 1;
  if (i === end) return false;
  if (i < 0) return true;
  return !/[A-Za-z0-9_πθωαβγδλμρφσΩ]/.test(s[i]);
}

function findSlashChunk(s, options = {}) {
  const requireLetter = options.requireLetter === true;
  const skipUrl = options.skipUrl === true;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '/') continue;
    if (s[i - 1] === '\\') continue;
    if (skipUrl && (s[i - 1] === '/' || s[i + 1] === '/' || s[i - 1] === ':')) continue;
    const chunk = chunkAroundSlash(s, i);
    const text = chunk.text;
    if (!text || !text.includes('/')) continue;
    if (text.includes('//')) continue;
    if (requireLetter && !/[A-Za-zπθωαβγδλμρφσΩ°℃]/.test(text)) continue;
    if (looksLikeUnitChain(text)) {
      if (isObviousUnitChain(text)) continue;
      if (hasNumberBefore(s, chunk.start)) continue;
      return text;
    }
    return text;
  }
  return '';
}

/** 根号参数里（不是单位文本组里）的斜杠一律算分数线。 */
function findSqrtFractionChunk(mathContent) {
  const s = String(mathContent || '');
  const sqrtRe = /\\sqrt\s*\{/g;
  let match;
  while ((match = sqrtRe.exec(s))) {
    const open = s.indexOf('{', match.index);
    if (open < 0) continue;
    const end = skipBalanced(s, open);
    const arg = s.slice(open + 1, Math.max(open + 1, end - 1));
    const norm = normalizeForSlashScan(arg);
    if (!norm.includes('/')) continue;
    const chunk = findSlashChunk(norm, { requireLetter: false, skipUrl: false });
    if (chunk) return chunk;
    return '/';
  }
  return '';
}

function findAsciiSlashFractionIssue(text) {
  const s = String(text || '');
  // 1) 公式段：检查根号参数与普通斜杠
  const mathRe = /\$\$[\s\S]*?\$\$|\$(?:\\\$|[^$])+\$/g;
  let match;
  while ((match = mathRe.exec(s))) {
    const raw = match[0];
    const content = raw.startsWith('$$') ? raw.slice(2, -2) : raw.slice(1, -1);
    const sqrtChunk = findSqrtFractionChunk(content);
    if (sqrtChunk) return { key: 'ascii-slash-fraction', label: ASCII_SLASH_LABEL, match: sqrtChunk.slice(0, 24) };
    const norm = normalizeForSlashScan(content);
    if (!norm.includes('/')) continue;
    const chunk = findSlashChunk(norm, { requireLetter: false, skipUrl: false });
    if (chunk) return { key: 'ascii-slash-fraction', label: ASCII_SLASH_LABEL, match: chunk.slice(0, 24) };
  }
  // 2) 公式外的普通文字：只抓带字母的斜杠分数（v=s/t 这类）；m/s 等单位、日期和链接不误报
  const plain = stripMathSpans(s)
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/www\.[^\s]+/gi, ' ');
  if (plain.includes('/')) {
    const chunk = findSlashChunk(plain, { requireLetter: true, skipUrl: true });
    if (chunk) return { key: 'ascii-slash-fraction', label: ASCII_SLASH_LABEL, match: chunk.slice(0, 24) };
  }
  return null;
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
  const slashIssue = findAsciiSlashFractionIssue(s);
  if (slashIssue) issues.push(slashIssue);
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
