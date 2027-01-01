import { QgError } from './subjects.js';
import { parseLooseJsonObject } from './practice.js';
import { streamModelText } from './model.js';

const CHECKABLE_TYPES = new Set(['single', 'multi']);
const MAX_CHECK_ATTEMPTS = 2;

export function isChoiceQuestion(q) {
  return !!q && CHECKABLE_TYPES.has(q.type);
}

/**
 * 构造“答案自洽抽检”提示：只提供题干和选项，不提供原答案、解析。
 * 这一步是同一默认模型的第二次作答判断，不是权威验证，也不能消除共同知识盲区。
 */
export function buildAnswerCheckPrompt({ questions, subject, topic }) {
  const choiceQuestions = (questions || []).filter(isChoiceQuestion);
  const system = [
    '你是独立的答题核对员，不是出题人，也不是阅卷老师。',
    '任务：只根据每道题的题干与选项独立作答，用于与题库中给出的答案做一致性抽检。你看不到原答案和解析，不要猜测、复述或假设某个“标准答案”。',
    '规则：',
    '1) 逐题独立求解；单选题只输出一个选项字母，多选题按字母顺序输出全部正确选项字母（如 AC）。',
    '2) 若题目条件不足、选项有误、存在多个正确答案或你无法有把握地确定，answer 填 "UNCERTAIN"，不要硬猜。',
    '3) 只输出一个 JSON 对象：{"answers":[{"number":1,"answer":"B"}]}。不要输出解题过程、代码块或多余文字。',
    '4) 你的作答可能与出题模型共享知识盲区，只是抽检信号，不是答案正确性的证明。',
  ].join('\n');
  const lines = [
    `科目：${subject?.name || '高中通用'}`,
    `主题/范围：${topic || '（未提供，按题目自身范围）'}`,
    `请独立回答以下 ${choiceQuestions.length} 道选择题（不包含原答案和解析）：`,
  ];
  for (const q of choiceQuestions) {
    lines.push('', `【${q.type === 'multi' ? '多选题' : '单选题'} ${q.number}】${q.stem}`);
    if (Array.isArray(q.options) && q.options.length) lines.push(...q.options.map(option => `   ${option}`));
  }
  return { system, user: lines.join('\n') };
}

/**
 * 把模型返回的答案规范成升序字母串。仅接受紧凑的选项字母（可带“答案：”前缀、常见分隔符或括号）。
 * 其他长句/解释一律不算有效选项，避免从文字中错误抽取字母。
 */
export function parseChoiceLetters(value) {
  let s = String(value ?? '').trim().toUpperCase();
  if (!s) return null;
  s = s.replace(/^(?:标准)?(?:答案|正确选项|选项|ANSWER|OPTION)\s*[:：]?\s*/i, '');
  s = s.replace(/[()（）\[\]【】。.;；,，、:：\s]/g, '');
  if (!/^[A-E]+$/.test(s)) return null;
  return [...new Set(s.split(''))].sort().join('');
}

/** 比较一道选择题的原答案与独立作答。返回 status/checkedAnswer/message。 */
export function compareChoiceAnswer(typeKey, givenAnswer, observedAnswer) {
  const observedRaw = String(observedAnswer ?? '').trim().replace(/[。.\s]+$/g, '');
  if (/^(?:UNCERTAIN|UNKNOWN|无法确定|不确定|不能确定|\?|？)$/i.test(observedRaw)) {
    return { status: 'uncertain', checkedAnswer: '', message: '独立作答为不确定，建议人工核对。' };
  }
  const given = parseChoiceLetters(givenAnswer);
  const observed = parseChoiceLetters(observedRaw);
  if (!observed) {
    return { status: 'uncertain', checkedAnswer: '', message: '独立作答无法解析为有效选项字母，建议人工核对。' };
  }
  if (typeKey === 'single' && (given?.length !== 1 || observed.length !== 1)) {
    return { status: 'uncertain', checkedAnswer: observed, message: '独立作答与原题型不匹配（单选应为一个字母），建议人工核对。' };
  }
  if (!given) {
    return { status: 'uncertain', checkedAnswer: observed, message: '原答案无法解析为有效选项字母，建议人工核对。' };
  }
  if (given === observed) {
    return { status: 'consistent', checkedAnswer: observed, message: `独立作答 ${observed}，与原答案一致。` };
  }
  return { status: 'inconsistent', checkedAnswer: observed, message: `独立作答 ${observed}，与原答案 ${given} 不一致，建议人工核对。` };
}

/** 校验并规范化抽检模型返回的 JSON（纯函数，便于回归测试）。 */
export function normalizeAnswerCheckResponse(raw, choiceQuestions) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '答案核对结果不是 JSON 对象。' };
  if (!Array.isArray(raw.answers)) return { ok: false, error: '答案核对结果缺少 answers 数组。' };
  const byNumber = new Map();
  for (let i = 0; i < raw.answers.length; i++) {
    const item = raw.answers[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, error: `answers 第 ${i + 1} 项格式无效。` };
    const number = Number(item.number);
    if (!Number.isInteger(number) || number < 1) return { ok: false, error: `answers 第 ${i + 1} 项 number 无效。` };
    if (byNumber.has(number)) return { ok: false, error: `answers 中第 ${number} 题重复。` };
    if (typeof item.answer !== 'string' && typeof item.answer !== 'number') return { ok: false, error: `answers 中第 ${number} 题缺少 answer。` };
    byNumber.set(number, String(item.answer).trim());
  }
  const items = [];
  for (const q of choiceQuestions) {
    if (!byNumber.has(q.number)) return { ok: false, error: `答案核对结果缺少第 ${q.number} 题。` };
    const compared = compareChoiceAnswer(q.type, q.answer, byNumber.get(q.number));
    items.push({
      number: q.number,
      type: q.type,
      givenAnswer: parseChoiceLetters(q.answer) || String(q.answer ?? ''),
      ...compared,
    });
  }
  return { ok: true, items };
}

/**
 * 对选择题做一次“看不见原答案”的独立作答并比对。返回 answerCheck 结果对象。
 * 非选择题不参与自动比对；模型调用/格式失败会重试一次，仍失败时返回 error 而不是让出题失败。
 */
export async function runAnswerConsistencyCheck(ctx, exec, options = {}) {
  const questions = Array.isArray(options.questions) ? options.questions : [];
  const choiceQuestions = questions.filter(isChoiceQuestion);
  const skipped = questions.length - choiceQuestions.length;
  if (!choiceQuestions.length) {
    return {
      attempted: false,
      status: 'skipped',
      skippedReason: '本组没有单选题或多选题，未做自动答案一致性比对。',
      summary: '未执行（没有可自动核对的选择题）。',
      items: [],
      checked: 0,
      consistent: 0,
      inconsistent: 0,
      uncertain: 0,
      skipped,
      attempts: 0,
    };
  }
  const maxAttempts = Math.max(1, Math.min(MAX_CHECK_ATTEMPTS, Number(options.maxAttempts) || MAX_CHECK_ATTEMPTS));
  const prompt = buildAnswerCheckPrompt({ questions: choiceQuestions, subject: options.subject || null, topic: options.topic || '' });
  let feedback = '';
  let lastError = '';
  let attemptsUsed = 0;
  let provider = null;
  let model = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (exec?.signal?.aborted) throw new QgError('ABORTED', '操作已取消。');
    attemptsUsed = attempt;
    const user = prompt.user + (feedback ? `\n\n【上一次答案核对输出未通过系统校验，请修正后重试】${feedback}` : '');
    let result;
    try {
      result = await streamModelText(ctx, exec, {
        system: prompt.system,
        user,
        maxTokens: Math.min(3000, Math.max(800, choiceQuestions.length * 120 + 500)),
        temperature: 0.1,
      });
    } catch (error) {
      if (error?.code === 'ABORTED') throw error;
      lastError = error?.message || String(error);
      if (error?.code === 'LLM_UNAVAILABLE') break;
      continue;
    }
    provider = result.provider;
    model = result.model;
    if (result.finishKind === 'max-tokens') {
      lastError = '答案核对输出达到长度上限被截断。';
      feedback = '请只输出简短 JSON（只含题号和选项字母），不要解释。';
      continue;
    }
    try {
      const raw = parseLooseJsonObject(result.text);
      const normalized = normalizeAnswerCheckResponse(raw, choiceQuestions);
      if (!normalized.ok) throw new QgError('ANSWER_CHECK_BAD_FORMAT', normalized.error);
      const items = normalized.items;
      const consistent = items.filter(it => it.status === 'consistent').length;
      const inconsistent = items.filter(it => it.status === 'inconsistent').length;
      const uncertain = items.filter(it => it.status === 'uncertain').length;
      let summary = `已核对 ${items.length} 道选择题：${consistent} 道一致`;
      if (inconsistent) summary += `，${inconsistent} 道不一致（建议人工核对）`;
      if (uncertain) summary += `，${uncertain} 道无法确定（建议人工核对）`;
      summary += skipped ? `；另有 ${skipped} 道非选择题未自动比对。` : '。';
      return {
        attempted: true,
        status: inconsistent ? 'inconsistent' : uncertain ? 'uncertain' : 'consistent',
        summary,
        checked: items.length,
        consistent,
        inconsistent,
        uncertain,
        skipped,
        items,
        attempts: attempt,
        provider,
        model,
      };
    } catch (error) {
      if (error?.code === 'ABORTED') throw error;
      lastError = error?.message || String(error);
      feedback = lastError + ' 请只输出要求的 JSON；每个题号给出一个答案，单选题一个字母，多选题按字母顺序写出全部正确字母。';
    }
  }
  return {
    attempted: true,
    status: 'error',
    error: lastError || '答案自洽抽检未返回有效结果。',
    summary: '答案自洽抽检未完成',
    items: [],
    checked: 0,
    consistent: 0,
    inconsistent: 0,
    uncertain: 0,
    skipped,
    attempts: attemptsUsed,
    provider,
    model,
  };
}

/** 把抽检状态附加到最终题集，供输出渲染和助手判断。 */
export function attachAnswerCheck(questions, check) {
  if (!check || check.attempted !== true) return questions;
  const map = new Map((check.items || []).map(it => [it.number, it]));
  return (questions || []).map(q => {
    if (!isChoiceQuestion(q)) {
      return { ...q, answerCheck: { status: 'not-checked', checkedAnswer: '', message: '非选择题未做自动答案一致性比对。' } };
    }
    const item = map.get(q.number);
    if (item) {
      return { ...q, answerCheck: { status: item.status, checkedAnswer: item.checkedAnswer || '', message: item.message } };
    }
    return {
      ...q,
      answerCheck: {
        status: 'not-checked',
        checkedAnswer: '',
        message: check.error ? '自动答案核对未完成，建议人工核对。' : '未获得独立作答，建议人工核对。',
      },
    };
  });
}
