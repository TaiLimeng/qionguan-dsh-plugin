/**
 * 检测对话里出现的“学习规划/计划类文档”，用于自动开启当前对话的学习日历。
 *
 * 目标：当助手（或用户）在对话中给出学习计划、复习规划、作息时间表、阶段安排
 * 这类文档时，不需要用户再手动说“开启学习日历”，插件直接在 Host 侧把本对话
 * 的日历启用；只是普通提到“计划”两个字的问答不会误触发。
 */

const PLAN_NOUN = '(?:计划表|计划|规划|时间表|日程表|进度表|打卡表|任务清单|任务表|路线图|安排表|作息表|方案)';
const PLAN_MODIFIER = '(?:学习|复习|备考|冲刺|提分|预习|巩固|假期|寒假|暑假|周末|每日|每天|每周|每月|阶段|期中|期末|高考|中考|考试|考前|作业|阅读|课程|作息|训练|刷题|本周|下周|本月|下月|今日|明天|未来\\s*\\d+\\s*天|\\d+\\s*天|\\d+\\s*周|[一二三四五六七八九十两]+天|[一二三四五六七八九十两]+周)';
const PLAN_PHRASE_SOURCE = `${PLAN_MODIFIER}[^。\\n]{0,16}${PLAN_NOUN}|${PLAN_NOUN}[^。\\n]{0,8}${PLAN_MODIFIER}`;
const EN_PLAN_SOURCE = '\\b(?:study|revision|review|exam|exam-prep|training|learning)\\s+(?:plan|schedule|planner|timetable|roadmap)\\b';

const PLAN_PHRASE_RE = new RegExp(PLAN_PHRASE_SOURCE, 'i');
const PLAN_PHRASE_GLOBAL_RE = new RegExp(PLAN_PHRASE_SOURCE, 'gi');
const EN_PLAN_GLOBAL_RE = new RegExp(EN_PLAN_SOURCE, 'gi');

const DATE_TIME_RE = /(?:\d{4}\s*[-/.年]\s*\d{1,2}(?:\s*[-/.月]\s*\d{1,2}\s*[日号]?)?)|(?:\d{1,2}\s*[月./-]\s*\d{1,2}\s*[日号]?)|(?:(?:周|星期)[一二三四五六日天])|(?:第\s*[一二三四五六七八九十两\d]+\s*(?:天|周|阶段|轮|步))|(?:\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b)|(?:(?:早上|上午|中午|下午|晚上|早晨|睡前|清晨|午后|傍晚))|(?:\b\d{1,2}:\d{2}\b(?:\s*[-–—~至到]\s*\d{1,2}:\d{2})?)/i;
const TASK_RE = /(?:数学|语文|英语|物理|化学|生物|政治|历史|地理|背单词|单词|刷题|做题|练习|作业|复习|预习|错题|整理|背诵|阅读|听力|作文|函数|导数|圆锥|电磁|力学|化学式|方程式|知识点|真题|试卷|测验|测试|打卡|网课|课程|笔记|总结|巩固|专项|模拟|写作|口语|课本|教材|习题|基础题|中档题|难题|错题本|限时|晨读|默写|计算|实验)|\b(?:study|review|revise|practice|read|reading|vocabulary|words|math|maths|physics|chemistry|biology|english|chinese|history|geography|exercise|exercises|homework|test|exam|notes|memorize|preview)\b/i;
const STAGE_GLOBAL_RE = /第\s*[一二三四五六七八九十两\d]+\s*(?:阶段|周|天|轮|步)|阶段\s*[一二三四五六七八九十\d]+/g;
const LIST_ITEM_RE = /^\s*(?:[-*•·+]|\d+[.)、．]|[①②③④⑤⑥⑦⑧⑨⑩])\s*\S/;
const QUESTION_OR_ADVICE_RE = /(?:如何|怎样|怎么|为什么|是什么|有哪些|方法|步骤|技巧|建议|注意事项|模板|制定.{0,6}(?:方法|步骤|建议))/;
const ADVICE_LEAD_RE = /^(?:如何|怎样|怎么|为什么|谈谈|说说|浅谈|关于|论|制定|写一份|如何写)/;
const SCHEDULE_TITLE_RE = /(?:\d{1,2}\s*[月./-]\s*\d{1,2}\s*[日号]?|今日|今天|明天|本周|下周|第\s*[一二三四五六七八九十两\d]+\s*(?:天|周|阶段)|每日|每周).{0,16}(?:学习任务|任务清单|任务|安排|日程|学习计划|计划|规划)/;

function normalizeText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\r\\n?/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, ' ')
    .slice(0, 80000);
}

function hasPlanPhrase(text) {
  return PLAN_PHRASE_RE.test(text) || new RegExp(EN_PLAN_SOURCE, 'i').test(text);
}

function countPlanPhrases(text) {
  const zh = text.match(PLAN_PHRASE_GLOBAL_RE) || [];
  const en = text.match(EN_PLAN_GLOBAL_RE) || [];
  return zh.length + en.length;
}

function isTitleLikeLine(line) {
  const t = String(line || '').trim();
  if (!t) return false;
  if (!hasPlanPhrase(t)) return false;
  if (/^#{1,6}\s+/.test(t)) return true;
  if (/^\*\*[^*]{2,60}\*\*[：:]?$/.test(t)) return true;
  if (/^【[^】]{2,40}】/.test(t)) return true;
  if (/^>\s*/.test(t) && t.length <= 60) return true;
  const stripped = t.replace(/^[#>*\-\s]+/, '').replace(/[：:]\s*$/, '');
  if (stripped.length < 4 || stripped.length > 40) return false;
  if (/[?？。！!]/.test(stripped)) return false;
  if (ADVICE_LEAD_RE.test(stripped)) return false;
  if (QUESTION_OR_ADVICE_RE.test(stripped)) return false;
  return true;
}

function splitTableCells(line) {
  const t = String(line || '').trim();
  if (!t.includes('|')) return [];
  let s = t;
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(cell => cell.trim());
}

function isTableSeparator(line) {
  const cells = splitTableCells(line);
  return cells.length > 0 && cells.every(cell => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, '')));
}

/** 找到“日期/时间 + 学习任务”的计划表头，并统计其后的数据行数。 */
function findPlanTable(lines) {
  for (let i = 0; i < lines.length; i++) {
    const cells = splitTableCells(lines[i]);
    if (cells.length < 2) continue;
    const header = cells.join(' ');
    const hasTimeCol = /(日期|时间|星期|周次|周几|天数|天次|阶段|时段|day|date|time|week)/i.test(header);
    const hasTaskCol = /(任务|内容|学习|复习|科目|目标|安排|计划|要做|activity|task|subject|topic|plan)/i.test(header);
    if (!hasTimeCol || !hasTaskCol) continue;
    let rows = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j].trim();
      if (!row || !row.includes('|')) break;
      if (isTableSeparator(row)) continue;
      const dataCells = splitTableCells(row);
      if (dataCells.length < 2) continue;
      if (DATE_TIME_RE.test(row) || TASK_RE.test(row)) rows += 1;
    }
    if (rows >= 2) return { header: header.slice(0, 80), rows };
  }
  return null;
}

/**
 * 判断一段对话文本是不是学习规划/计划类文档。
 * @param {string} text
 * @returns {{ok: true, reason: string, scheduleLines: number, stageCount: number, tableRows: number} | null}
 */
export function detectStudyPlan(text) {
  const s = normalizeText(text);
  if (!s.trim()) return null;
  const lines = s.split('\n');
  const titleHit = lines.some(isTitleLikeLine);
  const phraseCount = countPlanPhrases(s);
  const table = findPlanTable(lines);
  const tableRows = table ? table.rows : 0;
  const stageCount = (s.match(STAGE_GLOBAL_RE) || []).length;

  let scheduleLines = 0;
  let listItemCount = 0;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (LIST_ITEM_RE.test(t)) listItemCount += 1;
    if (t.length > 320) continue;
    if (isTableSeparator(t)) continue;
    if (DATE_TIME_RE.test(t) && TASK_RE.test(t)) scheduleLines += 1;
  }

  if (titleHit && (scheduleLines >= 2 || tableRows >= 2 || stageCount >= 2)) {
    return { ok: true, reason: 'title+structure', scheduleLines, stageCount, tableRows };
  }
  if (titleHit && listItemCount >= 3 && s.length >= 20) {
    return { ok: true, reason: 'title+list', scheduleLines, stageCount, tableRows };
  }
  if (tableRows >= 2 && (hasPlanPhrase(s) || stageCount >= 1 || scheduleLines >= 2)) {
    return { ok: true, reason: 'plan-table', scheduleLines, stageCount, tableRows };
  }
  if (scheduleLines >= 3 && (phraseCount >= 1 || stageCount >= 1 || lines.some(l => SCHEDULE_TITLE_RE.test(l)))) {
    return { ok: true, reason: 'schedule-lines', scheduleLines, stageCount, tableRows };
  }
  if (phraseCount >= 1 && scheduleLines >= 2 && listItemCount >= 2 && s.length >= 60) {
    return { ok: true, reason: 'plan+lines', scheduleLines, stageCount, tableRows };
  }
  if (titleHit && stageCount >= 2 && listItemCount >= 2) {
    return { ok: true, reason: 'title+stages', scheduleLines, stageCount, tableRows };
  }
  return null;
}

/**
 * 从 DSH 的 session/event 里取出可用于检测的文本。
 * 只读取可见文本块和工具调用参数，不读取 reasoning，避免把思考过程里的“计划”当成文档。
 * @param {object} event
 * @returns {string}
 */
export function extractStudyPlanText(event) {
  if (!event || typeof event !== 'object') return '';
  if (event.type === 'assistant/message' || event.type === 'user/message') {
    const content = event.data?.message?.content;
    if (!Array.isArray(content)) return '';
    const parts = [];
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
      if (event.type === 'assistant/message' && block.type === 'tool-call' && typeof block.arguments === 'string') {
        if (block.arguments.length <= 50000) parts.push(block.arguments);
      }
    }
    return parts.join('\n');
  }
  if (event.type === 'tool/result') {
    const content = event.data?.message?.content;
    if (!Array.isArray(content)) return '';
    return content
      .filter(block => block && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n');
  }
  return '';
}
