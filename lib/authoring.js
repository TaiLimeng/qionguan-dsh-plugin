import { QgError, subjectByKey, inferSubjectFromText, clampInt } from './subjects.js';
import { parseSubjectInput } from './library.js';
import { getKnowledgeSubject, searchKnowledgePoints } from './knowledge.js';
import { parseLooseJsonObject } from './practice.js';
import { streamModelText } from './model.js';

function resolveBoard(subjectInfo, input) {
  if (!subjectInfo || input == null) return null;
  const needle = String(input).trim().toLowerCase();
  if (!needle) return null;
  const board = (subjectInfo.boards || []).find(b => String(b.id).toLowerCase() === needle || String(b.name).toLowerCase() === needle);
  return board || null;
}

function normalizeKeywords(value) {
  let list;
  if (Array.isArray(value)) list = value.map(v => String(v).trim());
  else list = String(value ?? '').split(/[、,，;；\n]+/).map(v => v.trim());
  const out = [];
  for (const k of list) {
    const v = k.replace(/^#+/, '').trim();
    if (v && v.length <= 40 && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 12);
}

export function validateKnowledgePoint(raw, subject, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '知识点必须是 JSON 对象。' };
  const subjectInfo = subject ? (subject.boards ? subject : getKnowledgeSubject(subject.key)) : null;
  if (!subjectInfo) return { ok: false, error: '缺少有效的学科，无法校验知识点的板块。' };
  const name = String(raw.name ?? options.name ?? options.topic ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (name.length < 2) return { ok: false, error: '知识点 name 太短或为空。' };
  const keywords = normalizeKeywords(raw.keywords);
  if (keywords.length < 2) return { ok: false, error: 'keywords 至少需要 2 个（数组或顿号分隔字符串）。' };
  const rawBoard = raw.board ?? raw.boardName;
  const board = resolveBoard(subjectInfo, rawBoard);
  if (!board) {
    const choices = (subjectInfo.boards || []).map(b => `${b.id}（${b.name}）`).join('、');
    return { ok: false, error: `board 必须是本科目已有板块之一：${choices}` };
  }
  const importance = Number(raw.importance);
  if (!Number.isInteger(importance) || importance < 1 || importance > 5) return { ok: false, error: 'importance 必须是 1~5 的整数。' };
  let content = String(raw.content ?? '').replace(/\r\n?/g, '\n').trim();
  if (content.length < 120) return { ok: false, error: 'content 太短（至少 120 个字符）；应包含完整定义、公式、方法、考法与易错点。' };
  if (content.length > 8000) content = content.slice(0, 8000);
  if (/待人工校对/.test(content)) return { ok: false, error: 'content 包含“待人工校对”，不能作为已审定的知识点。' };
  const sections = [
    { name: '定义/概念', re: /定义|概念/ },
    { name: '公式/性质/规律', re: /公式|性质|规律|原理/ },
    { name: '方法/思路', re: /方法|思路|步骤/ },
    { name: '题型/考法', re: /题型|考法|常考|应用/ },
    { name: '易错提示', re: /易错|注意|误区/ },
  ];
  const missing = sections.filter(s => !s.re.test(content)).map(s => s.name);
  if (missing.length > 2) return { ok: false, error: `content 缺少穷观知识点必需的结构小节：${missing.join('、')}。` };
  return {
    ok: true,
    knowledge: {
      name,
      subjectKey: subjectInfo.key,
      subjectName: subjectInfo.subjectName || subject?.name || subjectInfo.key,
      subjectShort: subjectInfo.short || subject?.short || '',
      board: board.id,
      boardName: board.name,
      importance,
      keywords,
      content,
    },
  };
}

function referenceBlock(refs) {
  if (!refs.length) return '（没有相近的已有知识点；请按结构要求直接编写。）';
  return refs.map((p, i) => [
    `— 参考知识点${i + 1}：${p.name} ｜ 板块：${p.boardName || p.board} ｜ 重要度：${p.importance}/5 ｜ 关键词：${(p.keywords || []).join('、')} —`,
    String(p.content || '').replace(/\$\$/g, '$').slice(0, 900),
  ].join('\n')).join('\n\n');
}

function boardList(subjectInfo) {
  return (subjectInfo.boards || []).map(b => `${b.id}（${b.name}）`).join('、');
}

function buildDraftPrompt({ topic, subject, subjectInfo, boardHint, nameHint, instructions, refs }) {
  const system = [
    '你是穷观学习 V2.5.2 知识云的知识点编写专家。请编写一个科学准确、结构完整、适合中国高中学生使用的知识点。',
    '只输出一个 JSON 对象，不要代码块或多余解释。格式：',
    '{"name":"知识点名称","board":"板块id","importance":3,"keywords":["关键词1","关键词2"],"content":"**定义**:…\\n**核心公式与性质**:…\\n**方法/思路**:…\\n**常考题型与考法**:…\\n**易错提示**:…"}',
    '硬性要求：',
    `1) board 必须从本科目板块中选择：${boardList(subjectInfo)}。`,
    '2) content 必须包含五个清晰小节：**定义**、**核心公式与性质**、**方法/思路**、**常考题型与考法**、**易错提示**（可按学科术语微调标题，但五类信息都要有）。用简洁自然的中文，约 500~1600 字；可用基础 LaTeX。',
    '3) 以教材与课标为准：概念表述、公式条件、定义域/适用范围、单位、符号、反应条件等必须准确；不要编造年份、真题、统计数字或来源；不要出现“待人工校对”。',
    '4) keywords 提供 3~8 个用于检索的短词；importance 1~5 表示重要程度（5 为最核心）。',
    '5) 参考知识点只用于把握穷观的知识风格、术语和深度，不得照抄大段文字。',
  ].join('\n');
  const lines = [
    `科目：${subjectInfo.subjectName || subject.name}`,
    `主题 / 知识点名称：${nameHint || topic}`,
    `命题范围与要求：${topic}`,
    `建议板块：${boardHint ? boardHint : '由你按主题选择最合适板块'}`,
  ];
  if (instructions) lines.push(`用户补充要求：${instructions}`);
  lines.push('', '【穷观知识云中主题相近的已有知识点（仅作风格与深度参考）】', referenceBlock(refs));
  lines.push('', '请返回一个完整知识点的 JSON 对象。');
  return { system, user: lines.join('\n') };
}

function buildReviewPrompt({ draft, subjectInfo, refs, feedback }) {
  const system = [
    '你是穷观学习知识云的独立审稿人，不是原编写者。请严格审查下面这份知识点，不能因为文字流畅就轻易通过。',
    '审稿标准：',
    '1) 结构：是否覆盖定义/概念、核心公式或性质、方法/思路、常考题型与考法、易错提示；内容是否达到高中学生可自学的完整度。',
    '2) 正确性：逐条核验概念、公式、条件、定义域、单位、符号与学科表述；发现错误、含混、相互矛盾或可能误导的内容必须指出并改正。',
    '3) 边界：是否与课标/教材口径一致；是否包含无依据的年份、真题、数据或来源；是否出现“待人工校对”。',
    '4) 质量：keywords 是否便于检索、board 与 importance 是否合适；不要大段照抄参考知识点。',
    `5) board 必须是本科目已有板块之一：${boardList(subjectInfo)}；importance 为 1~5 的整数。`,
    '只返回 JSON 对象，不要代码块：{"passed":true|false,"summary":"总体评价","issues":[{"severity":"error"|"warning","field":"name"|"board"|"importance"|"keywords"|"content"|"other","problem":"具体问题","suggestion":"修改建议"}],"knowledge":{"name":"…","board":"…","importance":3,"keywords":["…"],"content":"…"}}',
    'knowledge 必须是你审阅后可直接采用的完整修订版（即使通过也应原样返回该对象；如有问题必须真正修正，而不是只列问题）。',
  ].join('\n');
  const lines = ['请独立审阅以下穷观风格知识点。', '', JSON.stringify(draft, null, 2)];
  if (feedback) lines.push('', `【上一次审稿结果未通过系统校验，请修正后重试】${feedback}`);
  if (refs.length) lines.push('', '【可对照的穷观已有知识点（只读参考）】', referenceBlock(refs.slice(0, 2)));
  return { system, user: lines.join('\n') };
}

function knowledgeFingerprint(k) {
  return JSON.stringify({
    name: String(k.name ?? '').trim(),
    board: String(k.board ?? '').trim(),
    importance: Number(k.importance),
    keywords: (Array.isArray(k.keywords) ? k.keywords : []).map(v => String(v).trim()),
    content: String(k.content ?? '').replace(/\r\n?/g, '\n').trim(),
  });
}

function normalizeReviewObject(raw, subject, original) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new QgError('KNOWLEDGE_REVIEW_BAD_JSON', '知识点审稿结果不是 JSON 对象。');
  const rawIssues = Array.isArray(raw.issues) ? raw.issues : [];
  const issues = rawIssues.map(item => {
    if (!item || typeof item !== 'object') return null;
    const severity = item.severity === 'error' ? 'error' : 'warning';
    const problem = String(item.problem ?? item.message ?? '').trim();
    if (!problem) return null;
    return {
      severity,
      field: ['name', 'board', 'importance', 'keywords', 'content', 'other'].includes(item.field) ? item.field : 'other',
      problem: problem.slice(0, 1200),
      suggestion: String(item.suggestion ?? '').trim().slice(0, 1200),
    };
  }).filter(Boolean).slice(0, 30);
  const hasError = issues.some(i => i.severity === 'error');
  const declaredPass = raw.passed === true || (typeof raw.passed !== 'boolean' && !hasError);
  const provided = !!raw.knowledge && typeof raw.knowledge === 'object' && !Array.isArray(raw.knowledge);
  const checked = validateKnowledgePoint(provided ? raw.knowledge : original, subject, {});
  if (!checked.ok) throw new QgError('KNOWLEDGE_REVIEW_BAD_REVISION', '审稿返回的 knowledge 格式无效：' + checked.error);
  const revised = provided && knowledgeFingerprint(checked.knowledge) !== knowledgeFingerprint(original);
  return {
    passed: declaredPass && !hasError,
    summary: String(raw.summary ?? '').trim().slice(0, 2000) || (declaredPass ? '审稿通过。' : '审稿发现需要处理的问题。'),
    issues,
    revised,
    knowledge: checked.knowledge,
  };
}

async function runReviewLoop(ctx, exec, { subject, subjectInfo, draft, refs }) {
  let feedback = '';
  let lastError = '';
  let maxTokens = 7000;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = buildReviewPrompt({ draft, subjectInfo, refs, feedback });
    const result = await streamModelText(ctx, exec, { system: prompt.system, user: prompt.user, maxTokens, temperature: 0.15 });
    if (result.finishKind === 'max-tokens') {
      lastError = '知识点审稿输出被长度上限截断。';
      feedback = '上一次输出被截断，请精简 issues 与 summary，并保留完整的 knowledge.content。';
      maxTokens = Math.min(11000, maxTokens + 2000);
      continue;
    }
    try {
      const raw = parseLooseJsonObject(result.text);
      const reviewed = normalizeReviewObject(raw, subject, draft);
      return { ...reviewed, knowledge: { ...reviewed.knowledge, subjectKey: subject.key, subjectName: subjectInfo.subjectName, subjectShort: subjectInfo.short }, provider: result.provider, model: result.model, attempts: attempt };
    } catch (error) {
      lastError = error?.message || String(error);
      if (error?.code === 'ABORTED') throw error;
      feedback = lastError + ' 请按规定 JSON 重新输出，knowledge 必须完整且符合 board 与结构要求。';
    }
  }
  throw new QgError('KNOWLEDGE_REVIEW_FAILED', lastError || '知识点审稿模型未返回有效结果。');
}

/**
 * qg_knowledge 的底层实现：生成并独立审校一个穷观风格知识点。
 */
export async function authorKnowledgePoint(ctx, exec, args = {}) {
  const action = String(args.action || 'generate').trim();
  const topic = String(args.topic ?? '').trim();
  const explicitSubject = parseSubjectInput(args.subject);
  if (action === 'review') {
    if (!args.knowledge || typeof args.knowledge !== 'object') throw new QgError('KNOWLEDGE_REQUIRED', 'action=review 需要提供 knowledge 对象。');
    const raw = args.knowledge;
    const subject = explicitSubject || subjectByKey(canonicalSubjectFrom(raw)) || null;
    if (!subject) throw new QgError('SUBJECT_REQUIRED', '审阅知识点时请在 args.subject 或 knowledge.subjectKey 中指定学科。');
    const subjectInfo = getKnowledgeSubject(subject.key);
    if (!subjectInfo) throw new QgError('KNOWLEDGE_SUBJECT_UNSUPPORTED', `穷观知识云中没有「${subject.name}」的板块定义；目前支持数学、物理、化学、生物、英语。`);
    const checked = validateKnowledgePoint(raw, subject, {});
    // 审稿输入允许不完整；把原始内容交给审稿模型来校订。若连基本 JSON 对象都不是，validate 会报错。
    const draft = checked.ok ? checked.knowledge : {
      name: String(raw.name || '未命名知识点'), board: String(raw.board || raw.boardName || ''), importance: raw.importance ?? 3,
      keywords: normalizeKeywords(raw.keywords), content: String(raw.content || ''),
    };
    const refs = topic ? searchKnowledgePoints(topic, subject.key, 2) : [];
    const reviewed = await runReviewLoop(ctx, exec, { subject, subjectInfo, draft, refs });
    return { action: 'review', subject, subjectInfo, knowledge: reviewed.knowledge, revised: reviewed.revised, review: { passed: reviewed.passed, summary: reviewed.summary, issues: reviewed.issues, attempts: reviewed.attempts, revised: reviewed.revised }, generatedBy: { provider: reviewed.provider, model: reviewed.model } };
  }
  if (action !== 'generate') throw new QgError('UNKNOWN_ACTION', 'qg_knowledge 的 action 可用 generate 或 review。');
  if (!topic) throw new QgError('TOPIC_REQUIRED', '请提供要制作的知识点主题，例如「导数的几何意义」。');
  let subject = explicitSubject;
  if (!subject) subject = inferSubjectFromText(topic);
  if (!subject) throw new QgError('SUBJECT_REQUIRED', '无法从主题推断学科，请提供 subject（数学/物理/化学/生物/英语）。');
  const subjectInfo = getKnowledgeSubject(subject.key);
  if (!subjectInfo) throw new QgError('KNOWLEDGE_SUBJECT_UNSUPPORTED', `穷观知识云中没有「${subject.name}」的板块定义；目前支持数学、物理、化学、生物、英语。`);
  const nameHint = String(args.name || topic).trim().slice(0, 80);
  const boardHint = resolveBoard(subjectInfo, args.board)?.name || (args.board ? String(args.board) : '');
  const refs = searchKnowledgePoints(topic, subject.key, 4);
  const prompt = buildDraftPrompt({ topic, subject, subjectInfo, boardHint, nameHint, instructions: String(args.instructions || '').trim(), refs });
  let feedback = '';
  let lastError = '';
  let draft = null;
  let maxTokens = 6000;
  for (let attempt = 1; attempt <= 2 && !draft; attempt++) {
    const user = prompt.user + (feedback ? `\n\n【上次生成未通过格式校验，请修正后重新输出】${feedback}` : '');
    const result = await streamModelText(ctx, exec, { system: prompt.system, user, maxTokens, temperature: 0.3 });
    if (result.finishKind === 'max-tokens') { lastError = '知识点初稿输出被长度上限截断。'; feedback = '上次输出被截断，请压缩表述并完整输出 JSON。'; maxTokens = Math.min(11000, maxTokens + 2000); continue; }
    try {
      const raw = parseLooseJsonObject(result.text);
      const checked = validateKnowledgePoint(raw, subject, { name: nameHint, topic });
      if (!checked.ok) { lastError = checked.error; feedback = checked.error; continue; }
      draft = checked.knowledge;
    } catch (error) {
      if (error?.code === 'ABORTED') throw error;
      lastError = error?.message || String(error);
      feedback = lastError + ' 请只输出合法 JSON，LaTeX 反斜杠要双写。';
    }
  }
  if (!draft) throw new QgError('KNOWLEDGE_GENERATION_FAILED', lastError || '知识点初稿生成未通过校验。');
  const reviewed = await runReviewLoop(ctx, exec, { subject, subjectInfo, draft, refs });
  return {
    action: 'generate',
    subject,
    subjectInfo,
    knowledge: reviewed.knowledge,
    revised: reviewed.revised,
    draft,
    review: { passed: reviewed.passed, summary: reviewed.summary, issues: reviewed.issues, attempts: reviewed.attempts, revised: reviewed.revised },
    generatedBy: { provider: reviewed.provider, model: reviewed.model },
  };
}

function canonicalSubjectFrom(raw) {
  const s = String(raw.subjectKey || raw.subject || raw.subjectName || '').trim().toLowerCase();
  if (!s) return null;
  if (subjectByKey(s)) return s;
  const all = { math: ['数学', '高中数学'], physics: ['物理', '高中物理'], chem: ['化学', '高中化学'], bio: ['生物', '高中生物'], eng: ['英语', 'english', '高中英语'], chinese: ['语文', '高中语文'] };
  for (const [key, names] of Object.entries(all)) if (names.some(n => s === n || s.includes(n.toLowerCase()))) return key;
  return null;
}

export function knowledgeMarkdown(k) {
  const lines = [
    `# 穷观知识点：${k.name}`,
    '',
    `- 学科：${k.subjectName}`,
    `- 板块：${k.boardName || k.board}`,
    `- 重要度：${k.importance}/5`,
    `- 关键词：${(k.keywords || []).join('、')}`,
    '',
    '---',
    '',
    k.content,
    '',
  ];
  return lines.join('\n');
}
