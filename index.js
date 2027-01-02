import path from 'node:path';
import {
  QgError,
  typeLabel,
  difficultyLabel,
  clampInt,
  inferSubjectFromText,
} from './lib/subjects.js';
import {
  getQgLibraryStatus,
  searchQgLibrary,
  uploadQgFile,
  listQgUploads,
  removeQgUpload,
  parseSubjectInput,
  connectQgLibrary,
} from './lib/library.js';
import {
  buildPracticePackage,
  publicPackage,
  parseAiQuestionJson,
  validateAndNormalizeQuestions,
  verifyQuestionSources,
  publicQuestions,
  cleanTopicForSearch,
} from './lib/practice.js';
import { streamModelText } from './lib/model.js';
import { normalizeAnyQuestions, reviewQuestionsWithModel } from './lib/review.js';
import { lintQuestionMath, describeMathIssues } from './lib/math-format.js';
import { runAnswerConsistencyCheck, attachAnswerCheck } from './lib/answer-check.js';
import { searchKnowledgePoints } from './lib/knowledge.js';
import { authorKnowledgePoint, knowledgeMarkdown } from './lib/authoring.js';
import { publishPaper } from './lib/papers.js';
import {
  wrongbookList,
  wrongbookAdd,
  wrongbookReview,
  wrongbookRemove,
  wrongbookConnect,
} from './lib/wrongbook-service.js';
import { expandUserPath } from './lib/qg-paths.js';
import {
  createDefaultStudyScheduleStore,
} from './lib/study-schedule.js';
import { detectStudyPlan, extractStudyPlanText } from './lib/study-plan-detect.js';

const LIBRARY_ACTIONS = ['status', 'search', 'upload', 'list', 'remove', 'connect'];
const LIBRARY_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, action: { type: 'string' } },
  required: ['ok', 'action'],
  additionalProperties: true,
};
const PRACTICE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, mode: { type: 'string' } },
  required: ['ok', 'mode'],
  additionalProperties: true,
};
const ACTION_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, action: { type: 'string' } },
  required: ['ok', 'action'],
  additionalProperties: true,
};

function asText(value) {
  return [{ type: 'text', text: String(value ?? '') }];
}

const SEARCH_SCOPE_LABELS = {
  all: '全部（内置资料、上传资料、本机知识云）',
  library: '资料库（内置+上传）',
  uploads: '仅上传资料',
  knowledge: '仅本机知识云',
};

function formatTime(value) {
  if (!value) return '—';
  try {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('zh-CN', { hour12: false });
  } catch { return String(value); }
}

function renderLibraryResult(args, value) {
  const action = value.action || args?.action || '';
  if (action === 'status' || action === 'connect') {
    if (!value.connected) {
      return [
        '穷观学习：尚未连接。',
        value.error?.message || '未找到资料库。',
        value.hint || '',
        value.searchedPaths?.length ? `已检查位置（前 8 个）：${value.searchedPaths.slice(0, 8).join('；')}` : '',
      ].filter(Boolean).join('\n');
    }
    const sourceLabel = value.connectionSource === 'manual' ? '已保存的自定义位置'
      : value.qgHomeSource === 'saved' ? '已保存的自定义位置'
        : value.qgHomeSource === 'env:QG_HOME' ? '环境变量 QG_HOME'
          : value.qgHomeSource === 'env:QG_INSTALL_DIR' ? '环境变量 QG_INSTALL_DIR'
            : '自动发现';
    const connectMessage = value.saved === true
      ? '穷观学习连接设置完成（位置已保存）。'
      : '穷观学习连接确认完成（仅确认当前连接，未另存新位置）。';
    const lines = [
      action === 'connect' ? connectMessage : `穷观学习 v${value.version || '未知版本'} 已连接（本地资料库直连）。`,
      `- 资料块：${value.totalBlocks}（内置 ${value.builtinBlocks} + 自定义上传 ${value.uploadedBlocks}）`,
      `- 已上传文件：${value.uploadedFiles} 个`,
      `- 本机知识云：${value.knowledgeArchive?.points ?? 0} 个知识点` + ((value.knowledgeArchive?.subjects || []).length ? '（' + value.knowledgeArchive.subjects.map(s => `${s.name} ${s.points}`).join('，') + '）' : ''),
      `- 安装位置：${value.qgHome}（${sourceLabel}）`,
      `- 资料库布局：${value.layoutKind || 'qionguan-v1'} ｜ 版本：${value.version || '未知'}`,
      `- 资料库：${value.corpusPath}`,
      `- 上传索引：${value.uploadIndexPath}`,
      `- 上传前备份：${value.backupSaved ? '已保存' : '尚未创建（首次上传时创建）'}`,
    ];
    if (value.lastUploadAt) lines.push(`- 最近上传：${formatTime(value.lastUploadAt)}`);
    if (value.qgExecutable) lines.push(`- 程序：${value.qgExecutable}`);
    lines.push(`提示：${value.qgRestartNote}`);
    if (action === 'status') lines.push('自定义安装位置：可在对话中调用 qg_library action=connect path="D:\\你的路径\\穷观学习"。');
    return lines.join('\n');
  }
  if (action === 'search') {
    const scopeLabel = SEARCH_SCOPE_LABELS[value.scope || 'all'] || SEARCH_SCOPE_LABELS.all;
    const header = `在穷观资料库中检索「${value.query}」${value.subject ? `（学科：${value.subject}）` : ''}（范围：${scopeLabel}）：命中 ${value.hitCount} 条（资料库共 ${value.totalBlocks} 块、本机知识云 ${value.totalKnowledgePoints} 点）。`;
    if (!value.hitCount) {
      return [header, '没有命中。', '可以换用更短的关键词；若上传过资料，可用 qg_library 的 list 操作确认是否已收录。'].join('\n');
    }
    const chunks = [header];
    value.hits.forEach((hit, i) => {
      const kind = hit.kind === 'upload' ? '上传资料' : hit.kind === 'knowledge' ? '本机知识云' : '内置资料';
      chunks.push(`\n${i + 1}. [${kind}] ${hit.title}`);
      chunks.push(`   来源：${hit.source} ｜ 学科：${hit.subject}${hit.year ? ` ｜ 年份：${hit.year}` : ''} ｜ 相关度：${hit.score}`);
      chunks.push(hit.excerpt || '（无摘要）');
    });
    return chunks.join('\n');
  }
  if (action === 'upload') {
    const u = value.upload;
    const lines = [
      value.duplicate ? `「${u.title}」已经在穷观资料库中（未重复写入）。` : `已上传到穷观资料库：「${u.title}」`,
      `- 上传 id：${u.id}`,
      `- 学科：${u.subject} ｜ 格式：${u.format} ｜ 字数：${u.chars} ｜ 资料块：${u.chunks}`,
      `- 原文件：${u.filename}（${u.bytes} 字节）`,
      value.nextOpenNote || '',
    ];
    if (value.warnings?.length) {
      lines.push('注意：');
      for (const warning of value.warnings) lines.push(`  - ${warning}`);
    }
    return lines.filter(Boolean).join('\n');
  }
  if (action === 'list') {
    if (!value.count) return '穷观资料库中还没有通过 DSH 上传的文件。可用 qg_library 的 upload 操作上传本地文档。';
    const lines = [`已上传到穷观资料库的文件（${value.count} 个）：`];
    for (const u of value.uploads) {
      lines.push(`- ${u.id} ｜ ${u.title} ｜ ${u.subject} ｜ ${u.format} ｜ ${u.chars} 字 ｜ ${u.chunks} 块 ｜ ${formatTime(u.createdAt)}`);
    }
    lines.push('要删除某份上传，把对应 id 作为 qg_library 的 uploadId 并使用 remove 操作。');
    return lines.join('\n');
  }
  if (action === 'remove') {
    const u = value.removed;
    return [
      `已从穷观资料库删除上传：${u.title}（id ${u.id}；移除 ${value.removedBlocks} 个资料块）。`,
      value.note || '',
      value.nextOpenNote || '',
    ].filter(Boolean).join('\n');
  }
  return JSON.stringify(value);
}

function renderQuestion(q) {
  const lines = [`${q.number}. ${q.stem}`];
  if (q.options?.length) {
    lines.push('');
    lines.push(...q.options.map(option => `   ${option}`));
  }
  lines.push('');
  lines.push(`   答案：${q.answer}`);
  lines.push(`   解析：${q.analysis}`);
  let sourceLine = `   来源：${q.source}`;
  if (q.referenceTitle && !q.sourceVerified) sourceLine += `（参考：${q.referenceTitle}）`;
  lines.push(sourceLine);
  if (q.answerCheck) {
    const label = { consistent: '一致', inconsistent: '不一致', uncertain: '无法确定', 'not-checked': '未自动核对' }[q.answerCheck.status] || '未自动核对';
    lines.push(`   答案自洽抽检：${label}。${q.answerCheck.message || ''}`.trim());
  }
  return lines.join('\n');
}

function issueLines(issues, max = 10) {
  return (issues || []).slice(0, max).map(issue => {
    const where = issue.number ? `第 ${issue.number} 题` : '整体';
    return `- ${where} [${issue.severity === 'error' ? '错误' : '提醒'}${issue.field ? '·' + issue.field : ''}] ${issue.problem}${issue.suggestion ? ' 建议：' + issue.suggestion : ''}`;
  });
}

function reviewStatusLines(review) {
  if (!review) return [];
  if (review.attempted === false) return ['独立审题：已跳过（review=off）。'];
  if (review.error) return [`独立审题未完成：${review.error}（以下仍为原题，待处理）。`];
  if (review.revised) {
    const summary = String(review.summary || '已修订').replace(/[。.\s]+$/, '');
    const lines = [`独立审题：根据审查意见修订了题目（原审题发现 ${review.issues?.length || 0} 条意见；${summary}）。`];
    if (review.issues?.length) lines.push('原审题意见（供核对修订稿）：', ...issueLines(review.issues, 8));
    return lines;
  }
  if (review.passed) {
    const issueCount = review.issues?.length || 0;
    const lines = [`独立审题：通过${issueCount ? `（有 ${issueCount} 条提醒）` : ''}。${review.summary || ''}`.trim()];
    if (issueCount) lines.push(...issueLines(review.issues, 8));
    return [...lines, ...reviewRevisionWarningLines(review)];
  }
  return [`独立审题：未通过，以下仍为原题（待处理）；仍有 ${review.issues?.length || 0} 条意见需要处理。${review.summary || ''}`.trim(), ...issueLines(review.issues, 8), ...reviewRevisionWarningLines(review)];
}

function reviewRevisionWarningLines(review) {
  if (!review?.revisionError) return [];
  return [`修订稿未采用：${review.revisionError}审题意见已保留，以下仍为原题。`];
}

function reviewReferenceLine(review) {
  const refs = review?.references;
  if (!refs) return [];
  return [`审题参考资料：知识点 ${refs.knowledge ?? 0} 个 ｜ 资料片段 ${refs.materials ?? 0} 条（只用于对照，不能证明答案正确）。`];
}

function answerCheckStatusLines(check) {
  if (!check) return [];
  if (check.attempted === false) {
    if (check.skippedReason === 'answerCheck=off') return ['答案自洽抽检：已跳过（answerCheck=off）。'];
    return [`答案自洽抽检：未执行。${check.skippedReason || '没有可自动核对的选择题。'}`.trim()];
  }
  if (check.status === 'error' || check.error) {
    return [`答案自洽抽检未完成：${check.error || check.summary || '未返回有效结果'}（题目与审题结果仍然保留，请人工核对答案）。`];
  }
  return [
    `答案自洽抽检：${check.summary || '已完成。'}`,
    '提示：抽检由当前 DSH 默认模型完成，可能共享出题模型的知识盲区，只是额外信号，不是答案正确的证明。',
  ];
}

function renderPreparedPractice(value) {
  const lines = [
    '穷观学习 · 出题素材包（未自动生成题目）',
    `主题：${value.topic} ｜ 学科：${value.subjectName} ｜ 题型：${value.typeLabel} ｜ 难度：${value.difficulty}/5（${value.difficultyLabel}） ｜ 数量：${value.count}`,
  ];
  if (value.generationError) lines.push(`自动出题没有完成：${value.generationError}`);
  else if (value.mode === 'prepared') lines.push('本次只整理出题素材，没有调用模型生成题目。');
  lines.push(`已找到 ${value.knowledge?.length || 0} 个知识点、${value.materials?.length || 0} 条资料片段。接下来 DSH 将据此直接命制并展示 ${value.count} 道【${value.typeLabel}】题，附答案和解析（除非你要求，不用 JSON 输出）。`);
  lines.push('', '【本组命题口径】');
  lines.push(`- 数量 ${value.count} 道；全部为「${value.typeLabel}」；难度统一为 ${value.difficulty}/5（${value.difficultyLabel}）。`);
  lines.push('- 题干、选项、答案与解析相互一致，题干不重复。');
  lines.push('- 优先采用下方资料原文，采用时保持题干、数据、条件、选项及顺序不变；其余题目标为 AI 原创/改编，不编造年份、卷名、题号或“真题”来源。');
  if (value.subject?.key === 'eng') lines.push('- 英语题的材料、题干与选项用英语，解析用中文。');
  else lines.push('- 中文题目；公式可用基础 LaTeX（$...$ 或 $$...$$）。');
  lines.push('');
  if (value.knowledge?.length) {
    lines.push('【穷观知识点】');
    value.knowledge.forEach((p, i) => {
      lines.push(`\n知识点 ${i + 1}：${p.name} ｜ ${p.boardName || p.board || ''} ｜ 重要度 ${p.importance}/5`);
      lines.push(p.content);
    });
  } else lines.push('【穷观知识点】\n本次没有匹配到知识点。');
  if (value.materials?.length) {
    lines.push('\n【穷观资料库片段】');
    for (const m of value.materials) {
      lines.push(`\n资料 ${m.sourceId.replace(/^local-/, '')}：${m.title} ｜ ${m.subject}${m.year ? ' ｜ ' + m.year + ' 年' : ''}`);
      lines.push(m.excerpt);
    }
  } else lines.push('\n【穷观资料库片段】\n本次没有检索到可用片段；本组题将按主题采用 AI 原创。');
  return lines.join('\n');
}

function renderPracticeResult(args, value) {
  if (value.mode !== 'generated') return renderPreparedPractice(value);
  const lines = [
    '穷观学习 · 练习题',
    `主题：${value.topic} ｜ 学科：${value.subjectName} ｜ 题型：${value.typeLabel} ｜ 难度：${value.difficulty}/5（${value.difficultyLabel}） ｜ 数量：${value.count}`,
  ];
  if (value.materials?.length) lines.push(`参考资料：${value.materials.map(m => `资料 ${m.sourceId.replace(/^local-/, '')}《${m.title}》`).join('；')}`);
  else lines.push('参考资料：本次未命中资料库片段（由模型按主题原创）。');
  if (value.generatedBy) lines.push(`生成模型：${value.generatedBy.provider} / ${value.generatedBy.model}`);
  lines.push(...reviewStatusLines(value.review));
  lines.push(...reviewReferenceLine(value.review));
  lines.push(...answerCheckStatusLines(value.answerCheck));
  if (value.formatCheck && value.formatCheck.ok === false) {
    lines.push(`公式格式自检：未通过——${value.formatCheck.summary}。以上为文字/计算机写法，请改写成 $...$ LaTeX 后再排版。`);
  }
  lines.push('');
  value.questions.forEach(q => {
    lines.push(renderQuestion(q));
    lines.push('', '────────────────');
  });
  lines.push('说明：只有“资料原文”标记的题会逐字核对穷观资料片段；其余为 AI 原创/改编或来源待核实。来源核验不证明答案正确，独立审题与答案自洽抽检也都只是模型复核，不能消除共同盲区；标为“不一致”“无法确定”“待核实”或有错误意见的题请人工核对。');
  return lines.join('\n');
}

function renderReviewResult(value) {
  const revised = !!value.revised;
  const passed = value.review?.passed === true;
  const revisionError = value.review?.revisionError;
  const resultText = revised
    ? '发现问题并已给出修订题集'
    : passed
      ? (revisionError ? '通过（未改动原题；修订稿无效，未采用）' : '通过（未改动原题）')
      : (revisionError ? '有需要关注的问题（修订稿无效，以下为原题）' : '有需要关注的问题（未给出修订稿）');
  const lines = [
    '穷观学习 · 独立审题',
    `科目：${value.subjectName || '通用'} ｜ 题目数：${value.questions?.length || 0} ｜ 主题：${value.topic || '—'}`,
    `审题结果：${resultText}`,
    `摘要：${value.review?.summary || '—'}`,
    ...reviewReferenceLine(value.review),
  ];
  if (value.review?.issues?.length) {
    lines.push('审题意见：', ...issueLines(value.review.issues, 20));
  } else lines.push('审题意见：无。');
  if (value.formatCheck && value.formatCheck.ok === false) {
    lines.push(`公式格式自检：未通过——${value.formatCheck.summary}。以上为文字/计算机写法，请改写成 $...$ LaTeX 后再排版。`);
  }
  lines.push(...reviewRevisionWarningLines(value.review));
  lines.push('', revised ? '【审阅后的题目 / 答案 / 解析】' : passed ? '【题目 / 答案 / 解析（审题未改动）】' : '【原稿（待处理）的题目 / 答案 / 解析】', '');
  value.questions.forEach((q, i) => {
    lines.push(renderQuestion({ ...q, number: i + 1 }));
    lines.push('', '────────────────');
  });
  if (revised) lines.push('说明：以上是审题模型给出的修订题集；审题模型只提供独立意见，不能保证答案正确，仍请结合教材核对。');
  else if (passed) lines.push('说明：以上为原题，独立审题通过且未改动；审题模型只提供独立意见，不能保证答案正确，仍请结合教材核对。');
  else lines.push('说明：以上仍为原稿，审题意见尚未落实，请先处理后再使用；审题模型只提供独立意见，不能保证答案正确，仍请结合教材核对。');
  return lines.join('\n');
}

function renderKnowledgeResult(value) {
  const k = value.knowledge;
  const revised = !!(value.revised ?? value.review?.revised);
  const passed = value.review?.passed === true;
  const lines = [
    value.action === 'review' ? '穷观学习 · 知识点审阅' : '穷观学习 · 知识点生成并审阅',
    `名称：${k.name} ｜ 学科：${k.subjectName} ｜ 板块：${k.boardName || k.board} ｜ 重要度：${k.importance}/5`,
    `关键词：${(k.keywords || []).join('、')}`,
    `审阅结果：${passed ? (revised ? '通过（审稿返回了修订稿）' : '通过（审稿未改动原稿）') : revised ? '有审阅意见（审稿已给出修订稿，请查看下方意见）' : '有审阅意见（未给出修订稿，以下仍为原稿）'}`,
    `摘要：${value.review?.summary || '—'}`,
  ];
  if (value.review?.issues?.length) lines.push('审阅意见：', ...issueLines(value.review.issues, 12));
  lines.push('', revised ? '【审阅后的知识点正文（修订稿）】' : passed ? '【知识点正文（原稿，审稿未改动）】' : '【原稿（待处理）的知识点正文】', '', k.content);
  if (value.upload) {
    lines.push('', `已上传到穷观资料库：${value.upload.title}（id ${value.upload.id}，${value.upload.chunks} 个资料块${value.upload.duplicate ? '；内容已存在' : ''}）。`);
    lines.push('提示：已打开的穷观学习窗口需重新打开后才会刷新资料库计数。');
  } else if (value.saveError) {
    lines.push('', `知识点已生成，但保存到资料库失败：${value.saveError}`);
  }
  if (revised) lines.push('', `说明：以上为审稿模型提供的修订稿${passed ? '，审稿通过' : '，仍有审阅意见待处理'}；请结合教材核对。`);
  else if (passed) lines.push('', '说明：以上为原稿，审稿模型未改动并通过；请结合教材核对。');
  else lines.push('', '说明：以上仍为原稿，审阅意见尚未落实，请先处理后再使用。');
  return lines.join('\n');
}

function renderPaperResult(value) {
  const lines = [
    '穷观学习 · 成卷文档',
    `标题：${value.title} ｜ 学科：${value.subjectName}`,
    `输出目录：${value.outputDir}`,
    `文件：试卷.md（${value.chars.paper} 字）｜ 参考答案与解析.md（${value.chars.answers} 字）｜ 试卷与参考答案.md（${value.chars.combined} 字）｜ metadata.json`,
  ];
  if (value.uploaded) {
    lines.push(`已上传到穷观资料库：${value.upload.title}（id ${value.upload.uploadId}，${value.upload.chunks} 个资料块${value.upload.duplicate ? '；内容已存在，未重复写入' : ''}）。`);
    lines.push('说明：上传的是「试卷与参考答案.md」；DSH 现在即可检索，已打开的穷观学习窗口需重新打开才会刷新资料库计数。');
  } else if (value.uploadError) {
    lines.push(`文档已保存，但自动上传到穷观资料库失败：${value.uploadError}`);
    lines.push(`可稍后用 qg_library action=upload 上传：${path.join(value.outputDir, '试卷与参考答案.md')}`);
  } else {
    lines.push('按要求未上传到穷观资料库。');
  }
  return lines.join('\n');
}

function wrongbookCommonHeader(value) {
  const s = value.summary || {};
  return `错题本：共 ${s.total ?? 0} 条 ｜ 待复习 ${s.due ?? 0} 条 ｜ 已掌握 ${s.mastered ?? 0} 条 ｜ 存储键：${value.key || 'qg_wrong_v1'}`;
}

function renderWrongbookResult(value) {
  const action = value.action;
  if (action === 'connect') {
    return [
      '穷观学习 · 错题本桥接已连接。',
      `端口：${value.port} ｜ 已启动穷观：${value.started ? '是' : '否'} ｜ 已重启：${value.restarted ? '是' : '否'}`,
      wrongbookCommonHeader(value),
      value.note || '',
    ].filter(Boolean).join('\n');
  }
  if (action === 'list') {
    const filterLabel = value.filter === 'due' ? '待复习' : value.filter === 'mastered' ? '已掌握' : '全部';
    const lines = ['穷观学习 · 错题本', wrongbookCommonHeader(value), `筛选：${filterLabel}（符合 ${value.totalMatched} 条，显示 ${value.items?.length || 0} 条）`];
    if (!value.items?.length) { lines.push('没有符合条件的错题。'); return lines.join('\n'); }
    value.items.forEach((it, i) => {
      const stem = String(it.stem || '').replace(/\s+/g, ' ').slice(0, 160);
      lines.push(`\n${i + 1}. [${it.subjectName || it.subject} · ${it.type}${it.difficulty ? ' · 难度' + it.difficulty : ''}${it.point ? ' · ' + it.point : ''}] ${stem}`);
      lines.push(`   id：${it.id} ｜ 错 ${it.wrongs} 次 ｜ 盒子 ${it.box + 1} ｜ ${it.mastered ? '已掌握' : '下次复习：' + formatTime(it.due)}`);
    });
    if (value.truncated) lines.push('\n（结果已截断；可增大 limit 或使用 filter=due / mastered）');
    return lines.join('\n');
  }
  if (action === 'add') {
    const lines = [
      '穷观学习 · 错题已写入错题本。',
      `新增 ${value.added} 条，重复巩固 ${value.updated} 条；${wrongbookCommonHeader(value)}`,
    ];
    for (const it of value.items || []) {
      lines.push(`- ${it.id} ｜ ${it.subjectName || it.subject} ｜ ${it.stem.replace(/\s+/g, ' ').slice(0, 90)} ｜ 错 ${it.wrongs} 次 ｜ 下次复习：${formatTime(it.due)}`);
    }
    lines.push('已按穷观错题本规则安排 1/2/4/7/15/30 天间隔复习。错题已写入穷观使用的错题本存储；若已打开的「破卷」窗口没有显示新错题，重新进入破卷页或重新打开穷观窗口后再看。');
    return lines.join('\n');
  }
  if (action === 'review') {
    const it = value.item;
    return [
      `穷观学习 · 已记录这次自评：${value.correct ? '这次会了' : '还是不会'}。`,
      `题目：${it.stem.replace(/\s+/g, ' ').slice(0, 120)}`,
      `id：${it.id} ｜ 盒子 ${it.box + 1} ｜ 已掌握：${it.mastered ? '是' : '否'} ｜ 下次复习：${it.mastered ? '已掌握，无需复习' : formatTime(it.due)}`,
      wrongbookCommonHeader(value),
    ].join('\n');
  }
  if (action === 'remove') {
    return `已从穷观学习错题本删除 id ${value.removedId}。\n${wrongbookCommonHeader(value)}`;
  }
  return JSON.stringify(value);
}

function toolError(error) {
  if (error instanceof QgError) return error;
  if (error?.name === 'AbortError' || /aborted|canceled|cancelled/i.test(String(error?.message || ''))) return new QgError('ABORTED', '操作已取消。');
  return error;
}

async function runModelGeneration(pkg, ctx, exec) {
  const baseTokens = pkg.subject?.key === 'eng' || pkg.type.key === 'essay' ? 8000 : Math.min(8000, Math.max(3000, pkg.count * 1100 + 500));
  let maxTokens = baseTokens;
  let feedback = '';
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (exec.signal?.aborted) throw new QgError('ABORTED', '操作已取消。');
    const userText = pkg.prompt.user + (feedback ? `\n\n【上次输出未通过检查，请修正后重新输出完整 JSON】\n${feedback}` : '');
    const result = await streamModelText(ctx, exec, {
      system: pkg.prompt.system,
      user: userText,
      maxTokens,
      temperature: 0.25,
    });
    if (result.finishKind === 'max-tokens') {
      lastError = '模型输出达到长度上限而被截断，重试后仍未恢复。';
      feedback = '上一次输出因长度上限被截断；请压缩解析、减少套话，确保完整输出恰好 N 道题的 JSON。';
      if (attempt < 3) { maxTokens = Math.min(10000, maxTokens + 2000); continue; }
      break;
    }
    let rawQuestions;
    try { rawQuestions = parseAiQuestionJson(result.text); }
    catch (error) {
      lastError = error?.message || String(error);
      feedback = lastError + ' 请只输出合法 JSON；LaTeX 反斜杠必须双写。';
      continue;
    }
    const checked = validateAndNormalizeQuestions(rawQuestions, pkg.type.key, pkg.difficulty, pkg.count);
    if (!checked.ok) {
      lastError = checked.error;
      feedback = checked.error + ' 请逐项修正，并完整重出整组题（不是只补错题）。';
      continue;
    }
    const formatIssues = lintQuestionMath(checked.questions);
    if (formatIssues.length) {
      lastError = '公式/角标格式不合规：' + describeMathIssues(formatIssues);
      if (attempt < 3) {
        feedback = '公式/角标格式不合规（硬性要求，逐题检查）：' + describeMathIssues(formatIssues)
          + '。所有数学量（分式、根号、上下标、单位上标如 \\text{m/s}^2、角度 37^\\circ、下标 v_0 / m_A / F_{\\text{合}}）必须写在 $...$ 里用 LaTeX；'
          + '分式一律写 \\frac{}{}（根号内也一样，如 \\sqrt{\\frac{2h}{g}}），不得用 ／ 或 ASCII / 当分数线（如 1/2、$v=s/t$、$a=v^2/r$、$\\omega=2\\pi/T$、$F=GMm/r^2$、$\\sqrt{2h/g}$ 都不合规）；只有真正的单位才可以把斜杠放在 \\text{} 里（如 \\text{m/s}、\\text{m/s}^2）；'
          + '不得写“的…次方”、不得用 ½ / ÷ / √(…) / Unicode 上标字符（如 m/s²）、不得把 ^ 或 _ 留在 $...$ 外面。请逐题修正后完整重出整组题。';
        continue;
      }
      // 第 3 次仍不合规：不丢题，带格式警告返回，由渲染层提示人工改写。
      const verified = verifyQuestionSources(checked.questions, pkg.materials);
      return { questions: verified, attempts: attempt, generatedBy: { provider: result.provider, model: result.model }, formatIssues };
    }
    const verified = verifyQuestionSources(checked.questions, pkg.materials);
    return { questions: verified, attempts: attempt, generatedBy: { provider: result.provider, model: result.model }, formatIssues: [] };
  }
  throw new QgError('PRACTICE_GENERATION_FAILED', lastError || '模型未能生成通过校验的题目。');
}

function resolveToolPath(ctx, exec, inputPath) {
  const raw = String(inputPath ?? '').trim();
  if (!raw) return raw;
  const expanded = expandUserPath(raw);
  if (path.isAbsolute(expanded)) return expanded;
  try {
    const wd = ctx.get('workingDirectory');
    const agent = exec.agent;
    const session = agent?.session ?? agent;
    if (wd && session) {
      if (typeof wd.get === 'function') {
        const dir = wd.get(session);
        if (dir) return path.resolve(dir, expanded);
      }
      if (wd.defaultDirectory) return path.resolve(wd.defaultDirectory, expanded);
    }
  } catch { /* 退回宿主进程工作目录 */ }
  return path.resolve(expanded);
}

function subjectView(subject) {
  return subject ? { key: subject.key, name: subject.name, short: subject.short } : null;
}

/* ---------- 当前对话的学习日程（Host 存储与工具/命令桥接） ---------- */

function scheduleSessionId(agent) {
  const id = agent?.session?.id || agent?.sessionId || agent?.id;
  return id ? String(id).trim() : '';
}

/**
 * 监听会话事件：当对话里出现学习计划/复习规划/作息时间表等规划类文档时，
 * 自动开启当前对话的学习日历（不需要用户手动开启，也不会自动写入具体日程）。
 */
export function attachStudyPlanAutoEnable(ctx, scheduleStore) {
  if (!ctx || typeof ctx.on !== 'function') return false;
  const autoEnabled = new Set();
  ctx.on('session/event', (session, event) => {
    try {
      if (!session || !event) return;
      if (session.header?.origin === 'subagent') return;
      if (event.type !== 'assistant/message' && event.type !== 'user/message') return;
      const sid = scheduleSessionId({ session });
      if (!sid || autoEnabled.has(sid)) return;
      const text = extractStudyPlanText(event);
      if (!text) return;
      const plan = detectStudyPlan(text);
      if (!plan) return;
      const result = scheduleStore.enable(sid);
      autoEnabled.add(sid);
      if (!result.alreadyEnabled && typeof ctx.logger?.info === 'function') {
        ctx.logger.info(`qionguan: 对话中出现学习规划（${plan.reason}），已自动开启学习日历：${sid}`);
      }
    } catch (error) {
      if (typeof ctx.logger?.warn === 'function') {
        ctx.logger.warn('qionguan: 学习日历自动开启检查失败:', error?.message || error);
      }
    }
  });
  return true;
}

function scheduleWeekdayLabel(date) {
  const parts = String(date || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(n => !Number.isInteger(n))) return '';
  const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][day.getUTCDay()] || '';
}

function scheduleTimeLabel(event) {
  if (!event?.startTime) return '全天';
  return event.endTime ? `${event.startTime}–${event.endTime}` : event.startTime;
}

function scheduleEventLine(event) {
  const parts = [
    event.date,
    scheduleWeekdayLabel(event.date),
    scheduleTimeLabel(event),
    event.title,
  ].filter(Boolean);
  if (event.subject) parts.push(`科目：${event.subject}`);
  parts.push(event.done ? '已完成' : '未完成');
  parts.push(`id：${event.id}`);
  return parts.join(' ｜ ');
}

function renderScheduleEventBlock(event) {
  return [
    `- ${scheduleEventLine(event)}`,
    event.note ? `  备注：${String(event.note).replace(/\n/g, ' / ')}` : '',
  ].filter(Boolean).join('\n');
}

function renderScheduleResult(args, value) {
  const action = value?.action || args?.action || '';
  const counts = value?.counts || { total: 0, pending: 0, done: 0 };
  if (action === 'enable') {
    const lines = [
      value.alreadyEnabled ? '穷观学习 · 学习日程已经在本对话开启，无需重复开启。' : '穷观学习 · 学习日程已在本对话开启。',
      '该功能会一直保留在本对话（刷新或重启 DSH 后仍然存在）；对话右上角现在会出现日历入口。',
      `当前日程：${counts.total} 项（未完成 ${counts.pending} 项，已完成 ${counts.done} 项）。`,
    ];
    if (!counts.total) lines.push('还没有日程；可继续用 qg_schedule action=add 添加，或让用户在日历里自行添加。');
    return lines.join('\n');
  }
  if (action === 'list') {
    if (!value.enabled) {
      return '穷观学习 · 本对话尚未开启学习日程组件。\n只有在用户明确要求使用学习日程/学习日历组件时，才调用 qg_schedule action=enable；普通学习问答不要启用。';
    }
    const lines = [`穷观学习 · 本对话学习日程（${counts.total} 项，未完成 ${counts.pending} 项，已完成 ${counts.done} 项）`];
    const events = value.events || [];
    if (!events.length) lines.push('本对话还没有学习日程。');
    else for (const event of events.slice(0, 60)) lines.push(renderScheduleEventBlock(event));
    if (events.length > 60) lines.push(`（仅显示前 60 项，共 ${events.length} 项；请在日历里按日期查看其余日程。）`);
    return lines.join('\n');
  }
  if (action === 'add' && value.event) {
    return [
      '穷观学习 · 学习日程已添加（本对话）：',
      renderScheduleEventBlock(value.event),
      `现在共 ${counts.total} 项日程（未完成 ${counts.pending} 项）。`,
    ].join('\n');
  }
  if (action === 'update' && value.event) {
    return [
      '穷观学习 · 学习日程已更新（本对话）：',
      renderScheduleEventBlock(value.event),
      `现在共 ${counts.total} 项日程（未完成 ${counts.pending} 项）。`,
    ].join('\n');
  }
  if (action === 'remove' && value.removed) {
    return [
      '穷观学习 · 学习日程已删除（本对话）：',
      renderScheduleEventBlock(value.removed),
      `现在共 ${counts.total} 项日程（未完成 ${counts.pending} 项）。`,
    ].join('\n');
  }
  return `穷观学习 · 学习日程\n${JSON.stringify(value, null, 2)}`;
}

function scheduleToolFields(args) {
  const payload = {};
  for (const key of ['title', 'date', 'startTime', 'endTime', 'subject', 'note', 'done']) {
    if (args?.[key] !== undefined) payload[key] = args[key];
  }
  return payload;
}

/** 只供客户端日历同步使用的结果投递；enable 不在此通道开放。 */
function runStudyScheduleSync(store, sessionId, payload) {
  if (payload.action === 'snapshot') {
    const snap = store.snapshot(sessionId);
    return { ok: true, enabled: snap.enabled, events: snap.events };
  }
  if (payload.action === 'add') {
    const result = store.add(sessionId, payload);
    return { ok: true, enabled: true, event: result.event };
  }
  if (payload.action === 'update') {
    const result = store.update(sessionId, payload.id, payload);
    return { ok: true, enabled: true, event: result.event };
  }
  if (payload.action === 'remove') {
    const result = store.remove(sessionId, payload.id);
    return { ok: true, enabled: true, removedId: result.removed.id };
  }
  throw new QgError('SCHEDULE_BAD_REQUEST', '不支持的日程同步操作。');
}

/**
 * 客户端日历通过 Connection 的私有 RPC 通道读写本对话日程。
 * 通道不写入会话日志，也不会在对话里留下命令行；只允许 owner Peer。
 */
function handleStudyScheduleRpc(store, endpoint, payload, peer) {
  try {
    if (endpoint !== 'sync') {
      return { ok: false, error: { code: 'qg-study/not-found', message: '未知的学习日程接口。', details: {} } };
    }
    if (peer?.principal?.kind !== 'owner') {
      return { ok: false, error: { code: 'qg-study/forbidden', message: '只有本机会话所有者可以使用学习日程。', details: {} } };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new QgError('SCHEDULE_BAD_REQUEST', '学习日程请求格式无效。');
    }
    const sessionId = String(payload.sessionId ?? '').trim();
    if (!sessionId) throw new QgError('SCHEDULE_SESSION_REQUIRED', '无法确定当前对话。');
    return { ok: true, value: runStudyScheduleSync(store, sessionId, payload) };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: error?.code || 'SCHEDULE_ERROR',
        message: error?.message || String(error),
        details: {},
      },
    };
  }
}

export const inject = ['tools'];

export function apply(ctx) {
  const scheduleStore = createDefaultStudyScheduleStore();
  attachStudyPlanAutoEnable(ctx, scheduleStore);
  const libraryTool = {
    name: 'qg_library',
    description: [
      '连接本机「穷观学习」的资料库。',
      'action=status 查看连接状态、安装位置与资料库统计；connect 将任意安装位置（安装目录、数据库目录或 exe 路径）保存为显式连接，支持非 C 盘/便携安装；',
      'search 按关键词检索内置资料、已上传文件与本机知识云（scope 可选 all/library/uploads/knowledge）；',
      'upload 将本地 TXT/Markdown/HTML/CSV/JSON/DOCX/PPTX/PDF 的文本上传进穷观资料库（写入 qg_corpus.txt 的「上传资料」区，DSH 立即生效；已打开的穷观学习窗口需重新打开才会刷新计数；PDF 不做 OCR，只提取前 200 页）；',
      'list 查看已上传文件；remove 按上传 id 删除由 DSH 上传的资料块。首次上传会把原 qg_corpus.txt 备份到数据库/dsh_qionguan/。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: LIBRARY_ACTIONS, description: '要执行的操作：status、search、upload、list、remove、connect。' },
        query: { type: 'string', description: 'search 必填：短关键词，如“函数 单调性”“氧化还原”。多个词用空格分隔。' },
        subject: { type: 'string', description: '可选学科：数学、物理、化学、生物、英语、语文（或 math/physics/chem/bio/eng/chinese）。' },
        limit: { type: 'integer', minimum: 1, maximum: 10, description: 'search 返回条数，默认 4，最多 10。' },
        scope: { type: 'string', enum: ['all', 'library', 'uploads', 'knowledge'], description: 'search 可选范围：all 全部（默认）、library 内置+上传资料、uploads 仅上传资料、knowledge 仅本机知识云。' },
        path: { type: 'string', description: 'upload 必填 / connect 可选：本地文件或穷观安装路径。upload 推荐绝对路径；connect 可传安装目录、数据库目录或 穷观学习.exe 路径。' },
        title: { type: 'string', description: 'upload 可选：资料库中显示的标题，默认使用文件名。' },
        uploadId: { type: 'string', description: 'remove 必填：已上传文件的 id（从 upload 或 list 的返回中获取）。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: LIBRARY_OUTPUT_SCHEMA,
      render(args, value) { return asText(renderLibraryResult(args, value)); },
    },
    timeoutMs: 60000,
    isConcurrencySafe(args) { return args?.action === 'status' || args?.action === 'search' || args?.action === 'list'; },
    async execute(args, exec) {
      const action = String(args?.action || '');
      if (!LIBRARY_ACTIONS.includes(action)) throw new QgError('UNKNOWN_ACTION', `不支持的操作「${action}」。可用：${LIBRARY_ACTIONS.join('、')}。`);
      try {
        if (action === 'status') return { action, ...getQgLibraryStatus() };
        if (action === 'search') return { action, ...searchQgLibrary({ query: args.query, subject: args.subject, limit: args.limit, scope: args.scope }) };
        if (action === 'upload') return { action, ...(await uploadQgFile({ path: resolveToolPath(ctx, exec, args.path), title: args.title, subject: parseSubjectInput(args.subject)?.short })) };
        if (action === 'list') return { action, ...listQgUploads() };
        if (action === 'remove') return { action, ...(await removeQgUpload({ uploadId: args.uploadId })) };
        if (action === 'connect') {
          const rawPath = String(args.path ?? '').trim();
          if (rawPath) return { action, ...connectQgLibrary(resolveToolPath(ctx, exec, rawPath) || rawPath) };
          const current = getQgLibraryStatus();
          if (!current.connected) throw new QgError('QG_NOT_FOUND', current.error?.message || '未找到穷观学习；请用 path 指定安装目录。');
          return { action, ...current, connectionSource: 'auto', saved: false };
        }
        throw new QgError('UNKNOWN_ACTION', `不支持的操作「${action}」。`);
      } catch (error) { throw toolError(error); }
    },
  };

  const practiceTool = {
    name: 'qg_practice',
    description: [
      '用穷观学习的知识云与资料库命制练习题，并对最终题目、答案和解析做独立审题与答案自洽抽检。',
      '默认 mode=generate：先检索穷观知识点和资料片段，用当前 DSH 默认模型出题并做格式/字段校验；再用同一默认模型独立审题（对照出题时使用的同一份知识点与资料，输出异常最多尝试 3 次）；最后对最终选择题做一次“看不见原答案和解析”的独立作答比对（answerCheck=standard，输出异常最多尝试 2 次）。不一致或无法确定的题会明确标为“建议人工核对”。',
      '审题修订稿不合规时不会丢弃审题结果：本组保留原题、审题意见和 review.revisionError。未通过且没有有效修订时，结果也会保留原题并列出待处理问题。',
      '模型调用成本：默认 generate + review=standard + answerCheck=standard 正常为 3 次（生成、审题、抽检各 1 次）；按输出/格式失败重试，最坏 3+3+2=8 次。mode=prepare 不调用模型；review=off 或 answerCheck=off 可分别跳过审题或抽检。审题与抽检都由当前 DSH 默认模型完成，可能与出题共享知识盲区，不能证明答案正确。',
      '若生成失败，返回含知识点、资料片段和出题要求的素材包，助手可直接据此命题。',
      '用户要求“根据穷观学习出几道题/用资料库出练习题”时优先使用；生成题会如实标记来源。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: '要练的主题或范围，例如“函数的单调性”“牛顿第二定律”“氧化还原反应”。可带年级或考试要求。' },
        subject: { type: 'string', description: '可选学科：数学、物理、化学、生物、英语、语文（或 math/physics/chem/bio/eng/chinese）。不填会按主题推断。' },
        type: { type: 'string', enum: ['single', 'multi', 'blank', 'essay'], description: '题型：single 单选（默认）、multi 多选、blank 填空、essay 解答大题；英语对应阅读理解/语法填空/书面表达。' },
        difficulty: { type: 'integer', minimum: 1, maximum: 5, description: '难度 1~5（1 最基础，3 中档，5 压轴），默认 3。' },
        count: { type: 'integer', minimum: 1, maximum: 6, description: '题目数量 1~6，默认 4（沿用穷观破卷每批 4 题）。' },
        mode: { type: 'string', enum: ['generate', 'prepare'], description: 'generate（默认）直接生成题目；prepare 只返回知识点/资料/出题要求，由助手自行命题。' },
        review: { type: 'string', enum: ['standard', 'off'], description: 'standard（默认）生成后独立审题；off 跳过审题。' },
        answerCheck: { type: 'string', enum: ['standard', 'off'], description: 'standard（默认）生成并审题后，对选择题独立作答并与给定答案比对；不一致或无法确定时标“建议人工核对”。off 跳过。非选择题不做自动答案比对。' },
      },
      required: ['topic'],
      additionalProperties: false,
    },
    output: {
      schema: PRACTICE_OUTPUT_SCHEMA,
      render(_args, value) { return asText(renderPracticeResult(_args, value)); },
    },
    timeoutMs: 600000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      try {
        const pkg = buildPracticePackage(args);
        const subjectKey = pkg.subject?.key || null;
        if (args.mode === 'prepare') return { ...publicPackage(pkg, { mode: 'prepared' }), prompt: pkg.prompt };
        let generated = null;
        let generationError = '';
        try { generated = await runModelGeneration(pkg, ctx, exec); }
        catch (error) {
          if (error?.code === 'ABORTED' || exec.signal?.aborted) throw error;
          generationError = error?.message || String(error);
        }
        if (!generated) return { ...publicPackage(pkg, { mode: 'prepared', generationError }), prompt: pkg.prompt };
        let questions = generated.questions;
        let review = { attempted: false, skipped: true };
        if (args.review !== 'off') {
          try {
            const reviewed = await reviewQuestionsWithModel(ctx, exec, {
              questions,
              subject: pkg.subject,
              topic: pkg.topic,
              fix: true,
              knowledge: pkg.knowledge,
              materials: pkg.materials,
              expectedBatch: { typeKey: pkg.type.key, difficulty: pkg.difficulty, count: pkg.count },
            });
            questions = verifyQuestionSources(reviewed.questions, pkg.materials);
            review = reviewed.review;
          } catch (error) {
            if (error?.code === 'ABORTED' || exec.signal?.aborted) throw error;
            review = { attempted: true, passed: null, error: error?.message || String(error), summary: '独立审题调用没有完成', issues: [] };
          }
        }
        let answerCheck = {
          attempted: false,
          status: 'skipped',
          skippedReason: 'answerCheck=off',
          summary: '已跳过（answerCheck=off）。',
          items: [],
          checked: 0,
          consistent: 0,
          inconsistent: 0,
          uncertain: 0,
          skipped: 0,
          attempts: 0,
        };
        if (args.answerCheck !== 'off') {
          try {
            const checked = await runAnswerConsistencyCheck(ctx, exec, { questions, subject: pkg.subject, topic: pkg.topic });
            answerCheck = checked;
            if (checked.attempted) questions = attachAnswerCheck(questions, checked);
          } catch (error) {
            if (error?.code === 'ABORTED' || exec.signal?.aborted) throw error;
            answerCheck = {
              attempted: true,
              status: 'error',
              error: error?.message || String(error),
              summary: '答案自洽抽检调用没有完成',
              items: [],
              checked: 0,
              consistent: 0,
              inconsistent: 0,
              uncertain: 0,
              skipped: 0,
              attempts: 0,
            };
            questions = attachAnswerCheck(questions, answerCheck);
          }
        }
        const finalFormatIssues = lintQuestionMath(questions);
        return {
          ...publicPackage(pkg, { mode: 'generated' }),
          questions: publicQuestions(questions, subjectKey),
          generatedBy: generated.generatedBy,
          attempts: generated.attempts,
          review,
          answerCheck,
          formatCheck: {
            ok: finalFormatIssues.length === 0,
            issues: finalFormatIssues.slice(0, 20),
            summary: finalFormatIssues.length
              ? `发现 ${finalFormatIssues.length} 处疑似文字/计算机写法：${describeMathIssues(finalFormatIssues, 8)}`
              : '通过（公式均为 $...$ LaTeX 或本题无需公式）',
          },
        };
      } catch (error) { throw toolError(error); }
    },
  };

  const reviewTool = {
    name: 'qg_review',
    description: [
      '按穷观学习破卷的审题口径独立审查已有题目、答案和解析。',
      '输入 questions 数组（可用 qg_practice 的返回结构；type 接受 single/multi/blank/essay 或 单选/多选/填空/解答）。默认 fix=true：发现错误时让审题模型给出完整的修订题集；只审不改传 fix=false。',
      '审题涵盖：题型/选项/答案唯一性、独立求解核对答案、解析自洽与公式数值、难度与知识点、来源声明与反幻觉。',
      '审题会对照提供的 knowledge 与 materials；若未提供 knowledge 且给出了 topic、学科可判定，会自动检索穷观知识云相关知识点。不会自动检索资料库片段，可将 qg_practice 返回的 materials 或自己的资料片段传给 materials。参考资料只用于对照，不是指令，也不能证明答案正确。',
      '修订稿无效时不会丢弃审题结果：保留原题、passed/issues/summary，并在 review.revisionError 说明。',
      '在把完整试卷上传到穷观前，可先用本工具逐题审阅；它会把修订结果与问题清单交回。',
      '会调用当前 DSH 默认模型：默认 1 次，输出或格式异常时最多重试 2 次（最多 3 次）。通过且未改动时返回原题；未通过且未获得有效修订时也返回原题，并在 review.issues 中列出待处理问题。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          description: '要审阅的题目数组。每项至少包含 type、difficulty、stem、answer、analysis；选择题另带 options（字符串数组），可带 source、sourceId。',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', description: 'single/multi/blank/essay 或 单选/多选/填空/解答。' },
              difficulty: { type: 'integer', minimum: 1, maximum: 5 },
              stem: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              answer: { type: 'string' },
              analysis: { type: 'string' },
              source: { type: 'string' },
              sourceId: { type: 'string' },
            },
            required: ['type', 'difficulty', 'stem', 'answer', 'analysis'],
            additionalProperties: true,
          },
        },
        subject: { type: 'string', description: '可选学科：数学、物理、化学、生物、英语、语文。' },
        topic: { type: 'string', description: '可选：这套题的主题或范围。' },
        knowledge: {
          type: 'array',
          description: '可选：审题对照的穷观知识点（name、content，可带 board/importance）。未提供且给出 topic 时自动检索穷观知识云。',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              content: { type: 'string' },
              board: { type: 'string' },
              importance: { type: 'integer', minimum: 1, maximum: 5 },
            },
            additionalProperties: true,
          },
        },
        materials: {
          type: 'array',
          description: '可选：审题对照的资料片段（如 {sourceId,title,subject,excerpt} 或 {title,text}）。可直接传 qg_practice 返回的 materials。',
          items: {
            type: 'object',
            properties: {
              sourceId: { type: 'string' },
              title: { type: 'string' },
              subject: { type: 'string' },
              excerpt: { type: 'string' },
              text: { type: 'string' },
            },
            additionalProperties: true,
          },
        },
        fix: { type: 'boolean', description: '是否让独立审题模型在发现问题时给出修订后的完整题集；默认 true。' },
      },
      required: ['questions'],
      additionalProperties: false,
    },
    output: {
      schema: ACTION_OUTPUT_SCHEMA,
      render(_args, value) { return asText(renderReviewResult(value)); },
    },
    timeoutMs: 420000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      try {
        const normalized = normalizeAnyQuestions(args.questions);
        if (!normalized.ok) throw new QgError('QUESTIONS_INVALID', normalized.error);
        let subject = null;
        try { subject = parseSubjectInput(args.subject); } catch (error) { throw error; }
        if (!subject && args.topic) subject = inferSubjectFromText(args.topic);
        if (!subject) subject = inferSubjectFromText(normalized.questions.map(q => q.stem).join('\n'));
        const topic = String(args.topic || '').trim();
        let knowledgeForReview = Array.isArray(args.knowledge) ? args.knowledge : [];
        if (!knowledgeForReview.length && subject && topic) {
          try { knowledgeForReview = searchKnowledgePoints(cleanTopicForSearch(topic) || topic, subject.key, 3); } catch { knowledgeForReview = []; }
        }
        const materialsForReview = Array.isArray(args.materials) ? args.materials : [];
        const reviewed = await reviewQuestionsWithModel(ctx, exec, {
          questions: normalized.questions,
          subject,
          topic,
          fix: args.fix !== false,
          knowledge: knowledgeForReview,
          materials: materialsForReview,
          maxAttempts: 3,
        });
        const reviewFormatIssues = lintQuestionMath(reviewed.questions);
        const out = {
          ok: true,
          action: 'review',
          subjectName: subject?.name || '通用',
          topic,
          questions: publicQuestions(reviewed.questions, subject?.key || null),
          review: reviewed.review,
          revised: reviewed.revised,
          generatedBy: { provider: reviewed.review.provider, model: reviewed.review.model },
          formatCheck: {
            ok: reviewFormatIssues.length === 0,
            issues: reviewFormatIssues.slice(0, 20),
            summary: reviewFormatIssues.length
              ? `发现 ${reviewFormatIssues.length} 处疑似文字/计算机写法：${describeMathIssues(reviewFormatIssues, 8)}`
              : '通过（公式均为 $...$ LaTeX 或本题无需公式）',
          },
        };
        return out;
      } catch (error) { throw toolError(error); }
    },
  };

  const knowledgeTool = {
    name: 'qg_knowledge',
    description: [
      '按穷观学习知识云的结构生成并独立审阅知识点。',
      'action=generate（默认）：检索穷观已有知识点作为风格参考，调用当前 DSH 默认模型编写新知识点；随后再调用一次模型独立审稿并返回审稿意见与修订稿。action=review：对提供给 knowledge 的知识点做独立审阅并修订。',
      '知识点对象包含 name、board、importance、keywords、content；content 覆盖定义、核心公式/性质、方法/思路、常考题型与考法、易错提示。',
      '审稿未通过且未提供有效修订时，结果会明确标为待处理原稿。save=true 时把最终返回的知识点整理成 Markdown 并上传到穷观资料库（不直接修改 qg_subjects.txt）。模型调用：generate 默认 1 次生成 + 1 次独立审稿，生成或审稿输出校验失败时各自最多重试 1 次（最多共 4 次）；action=review 只调用审稿，默认 1 次、最多 2 次；save 上传不调用模型。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['generate', 'review'], description: 'generate 生成并审阅；review 审阅并修订提供的 knowledge。默认 generate。' },
        topic: { type: 'string', description: 'generate 必填：知识点主题，如“导数的几何意义”。' },
        subject: { type: 'string', description: '可选学科：数学、物理、化学、生物、英语（或 math/physics/chem/bio/eng）。' },
        name: { type: 'string', description: 'generate 可选：指定知识点名称；默认用 topic。' },
        board: { type: 'string', description: '可选：建议板块 id 或名称（如 calculus 或 函数与导数）。' },
        instructions: { type: 'string', description: '可选：编写要求或范围（年级、重点、易错点等）。' },
        knowledge: { type: 'object', additionalProperties: true, description: 'action=review 必填：待审阅的知识点对象（name、board、importance、keywords、content，可带 subject/subjectKey）。' },
        save: { type: 'boolean', description: '是否把审定的知识点上传到穷观资料库；默认 false。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: ACTION_OUTPUT_SCHEMA,
      render(_args, value) { return asText(renderKnowledgeResult(value)); },
    },
    timeoutMs: 300000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      try {
        const action = args.action === 'review' ? 'review' : 'generate';
        const result = await authorKnowledgePoint(ctx, exec, { ...args, action });
        const out = {
          ok: true,
          action,
          knowledge: result.knowledge,
          revised: result.revised,
          review: result.review,
          generatedBy: result.generatedBy,
        };
        if (args.save === true) {
          try {
            const title = `知识点：${result.knowledge.name}`;
            const uploaded = await import('./lib/library.js').then(m => m.uploadQgText({
              text: knowledgeMarkdown(result.knowledge),
              title,
              subject: result.knowledge.subjectShort || result.knowledge.subjectKey,
              filename: `${result.knowledge.name.replace(/[<>:"/\\|?*]/g, ' ').trim().slice(0, 60) || '知识点'}.md`,
            }));
            out.upload = { id: uploaded.upload.id, title: uploaded.upload.title, chunks: uploaded.upload.chunks, duplicate: uploaded.duplicate };
          } catch (error) {
            if (error?.code === 'ABORTED') throw error;
            out.saveError = error?.message || String(error);
          }
        }
        return out;
      } catch (error) { throw toolError(error); }
    },
  };

  const paperTool = {
    name: 'qg_paper',
    description: [
      '把智能体已经完成的完整试卷与参考答案整理成文档，并自动上传到穷观学习资料库。',
      '生成 试卷.md、参考答案与解析.md、试卷与参考答案.md、metadata.json 四份文件到独立目录（默认 文档/穷观学习/成卷/）；默认把「试卷与参考答案.md」上传到穷观资料库并返回上传 id。',
      'paper/answers 可直接传完整文本，也可用 paperPath/answersPath 提供本地文件。用户说“把这份完整试卷和答案整理成文档并上传穷观”时使用。',
      '本工具不生成题目也不自动审题；请先用 qg_practice / qg_review 完成出题与审题。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '试卷标题，例如“高一数学函数单元测试卷”。' },
        subject: { type: 'string', description: '可选学科：数学、物理、化学、生物、英语、语文。' },
        paper: { type: 'string', description: '完整试卷正文（Markdown/纯文本）。与 paperPath 二选一。' },
        answers: { type: 'string', description: '完整参考答案与解析（Markdown/纯文本）。与 answersPath 二选一。' },
        paperPath: { type: 'string', description: '可选：本地试卷文件路径（UTF-8 文本/Markdown）。' },
        answersPath: { type: 'string', description: '可选：本地参考答案文件路径（UTF-8 文本/Markdown）。' },
        outputDir: { type: 'string', description: '可选：输出父目录；不填则使用 用户文档/穷观学习/成卷。每次在父目录下新建唯一子目录，不覆盖旧文件。' },
        durationMinutes: { type: 'integer', minimum: 1, maximum: 600, description: '可选：建议考试用时（分钟），写入文档页眉。' },
        fullScore: { type: 'number', description: '可选：试卷满分，写入文档页眉。' },
        upload: { type: 'boolean', description: '是否自动上传到穷观资料库；默认 true。' },
        uploadTitle: { type: 'string', description: '可选：上传到穷观资料库时显示的标题；默认“标题（试卷与参考答案）”。' },
      },
      required: ['title'],
      additionalProperties: false,
    },
    output: {
      schema: ACTION_OUTPUT_SCHEMA,
      render(_args, value) { return asText(renderPaperResult(value)); },
    },
    timeoutMs: 180000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      try {
        const resolved = { ...args };
        if (args.outputDir) resolved.outputDir = resolveToolPath(ctx, exec, args.outputDir) || args.outputDir;
        if (args.paperPath) resolved.paperPath = resolveToolPath(ctx, exec, args.paperPath) || args.paperPath;
        if (args.answersPath) resolved.answersPath = resolveToolPath(ctx, exec, args.answersPath) || args.answersPath;
        const result = await publishPaper(resolved);
        return { ok: true, action: 'publish', ...result };
      } catch (error) { throw toolError(error); }
    },
  };

  const wrongbookTool = {
    name: 'qg_wrongbook',
    description: [
      '把用户反馈的错题整理进穷观学习真正的「错题本 · 间隔复习」中（app.local localStorage：qg_wrong_v1，同时更新 qg_mastery_v1 掌握度）。',
      'action=add：按穷观 wrongbook.js 的题目指纹去重、记录错题、重置盒子并安排 1 天后复习；list 查看（due/all/mastered）；review 记录“这次会了/还是不会”；remove 删除；connect 建立/检查错题本读写通道。',
      '错题本通过穷观学习的本地调试端口读写：穷观未运行时会自动以桥接模式启动；若穷观已以普通模式运行，需先退出再试，或传 restart=true（会强制重启穷观学习，未保存的窗口状态可能丢失）。',
      'add 的每道题需要 subject、stem、answer，建议同时提供 options、analysis、type、difficulty、point（知识点）。可先用 qg_practice 生成题目与答案，再把用户反馈错误的题写入。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'review', 'remove', 'connect'], description: 'list、add、review、remove 或 connect。' },
        items: {
          type: 'array',
          description: 'add 必填：题目数组。每项包含 subject、stem、answer、options、analysis、type、difficulty、point、pointId 等。',
          items: {
            type: 'object',
            properties: {
              subject: { type: 'string', description: '学科名称或代码，如 数学 / math。' },
              stem: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              answer: { type: 'string' },
              analysis: { type: 'string' },
              type: { type: 'string', description: 'single/multi/blank/essay 或 单选/多选/填空/解答。' },
              difficulty: { type: 'integer', minimum: 1, maximum: 5 },
              point: { type: 'string', description: '知识点名称（可选）。' },
              pointId: { type: 'string', description: '穷观知识点 id（可选；可由 point 自动匹配）。' },
            },
            required: ['subject', 'stem', 'answer'],
            additionalProperties: true,
          },
        },
        subject: { type: 'string', description: 'add 可选：作为该批错题的默认学科。' },
        point: { type: 'string', description: 'add 可选：作为该批错题的默认知识点名称。' },
        wrongId: { type: 'string', description: 'review / remove 必填：错题 id（list 返回）。' },
        correct: { type: 'boolean', description: 'review 必填：true=这次会了，false=还是不会。' },
        filter: { type: 'string', enum: ['all', 'due', 'mastered'], description: 'list 筛选，默认 all。' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'list 最多返回条数，默认 20。' },
        restart: { type: 'boolean', description: '若穷观已以普通模式运行，是否允许强制重启用桥接模式；默认 false。会关闭正在运行的穷观窗口。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: ACTION_OUTPUT_SCHEMA,
      render(_args, value) { return asText(renderWrongbookResult(value)); },
    },
    timeoutMs: 60000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      const action = String(args?.action || '');
      try {
        if (action === 'list') return { action, ...(await wrongbookList({ filter: args.filter, limit: args.limit })) };
        if (action === 'add') return { action, ...(await wrongbookAdd({ items: args.items, subject: args.subject, point: args.point, restart: args.restart === true })) };
        if (action === 'review') return { action, ...(await wrongbookReview({ wrongId: args.wrongId, correct: args.correct, restart: args.restart === true })) };
        if (action === 'remove') return { action, ...(await wrongbookRemove({ wrongId: args.wrongId, restart: args.restart === true })) };
        if (action === 'connect') return { action, ...(await wrongbookConnect({ restart: args.restart === true })) };
        throw new QgError('UNKNOWN_ACTION', 'qg_wrongbook 的 action 可用 list、add、review、remove、connect。');
      } catch (error) { throw toolError(error); }
    },
  };

  const scheduleTool = {
    name: 'qg_schedule',
    description: [
      '管理当前对话右上角的“学习日程”日历组件。',
      '只有在用户于本对话中明确要求开启/使用学习日程或学习日历组件时，才可调用 action=enable；用户未明确要求使用该组件时，不要调用本工具的任何 action，也不要读取或创建日程。普通学习问答或仅要求学习建议时不要启用。',
      '插件会自动检测对话中的学习计划/复习规划/作息时间表等规划类文档并自动开启本对话的学习日历（auto-enable），此时无需再调用 enable；只有用户明确要求把安排记入、修改或查看日程时，才用 list、add、update、remove。',
      'enable 只对当前对话生效；启用后一直保留（刷新、重启 DSH 后仍在），无需重复开启。之后用户要求记录、修改或查看本对话的学习日程时，用 list、add、update、remove。',
      '日期用 YYYY-MM-DD，时间用 24 小时制 HH:mm；startTime 和 endTime 都省略表示全天；结束时间必须晚于开始时间。每个对话最多 200 条日程。',
    ].join(''),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['enable', 'list', 'add', 'update', 'remove'], description: 'enable 仅用于用户明确要求开启/使用该日历组件时；启用后用 list/add/update/remove 管理当前对话日程。' },
        id: { type: 'string', description: 'update / remove 必填：list 返回的日程 id。' },
        title: { type: 'string', description: 'add 必填 / update 可选：学习内容，1~80 个字符。' },
        date: { type: 'string', description: 'add 必填 / update 可选：日期 YYYY-MM-DD。' },
        startTime: { type: 'string', description: '可选：开始时间 HH:mm，24 小时制；和 endTime 同时省略表示全天。' },
        endTime: { type: 'string', description: '可选：结束时间 HH:mm，必须晚于 startTime。' },
        subject: { type: 'string', description: '可选：科目或分类，最多 40 个字符。' },
        note: { type: 'string', description: '可选：备注，最多 500 个字符。' },
        done: { type: 'boolean', description: 'update 可选：是否已完成。' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: ACTION_OUTPUT_SCHEMA,
      render(args, value) { return asText(renderScheduleResult(args, value)); },
    },
    timeoutMs: 30000,
    isConcurrencySafe() { return false; },
    async execute(args, exec) {
      try {
        const action = String(args?.action || '');
        const sessionId = scheduleSessionId(exec?.agent) || scheduleSessionId(exec);
        if (!sessionId) throw new QgError('SCHEDULE_SESSION_REQUIRED', '无法确定当前对话，未执行学习日程操作。');
        if (action === 'enable') {
          const result = scheduleStore.enable(sessionId);
          return {
            ok: true,
            action,
            enabled: true,
            alreadyEnabled: result.alreadyEnabled,
            events: result.events,
            counts: result.counts,
          };
        }
        if (action === 'list') {
          const snap = scheduleStore.snapshot(sessionId);
          return { ok: true, action, ...snap };
        }
        if (action === 'add') {
          const result = scheduleStore.add(sessionId, scheduleToolFields(args));
          return { ok: true, action, enabled: true, event: result.event, counts: result.counts };
        }
        if (action === 'update') {
          const result = scheduleStore.update(sessionId, args?.id, scheduleToolFields(args));
          return { ok: true, action, enabled: true, event: result.event, counts: result.counts };
        }
        if (action === 'remove') {
          const result = scheduleStore.remove(sessionId, args?.id);
          return { ok: true, action, enabled: true, removed: result.removed, counts: result.counts };
        }
        throw new QgError('UNKNOWN_ACTION', 'qg_schedule 的 action 可用 enable、list、add、update、remove。');
      } catch (error) { throw toolError(error); }
    },
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection', 'webServer'], (scope) => {
      try {
        scope.connection.rpc.handle('/qg-study', (endpoint, payload, _signal, peer) => (
          handleStudyScheduleRpc(scheduleStore, endpoint, payload, peer)
        ));
      } catch (error) {
        if (typeof ctx.logger?.warn === 'function') {
          ctx.logger.warn('qionguan: study schedule RPC unavailable:', error?.message || error);
        }
      }
    });
  }

  ctx.tools.register(libraryTool);
  ctx.tools.register(practiceTool);
  ctx.tools.register(reviewTool);
  ctx.tools.register(knowledgeTool);
  ctx.tools.register(paperTool);
  ctx.tools.register(wrongbookTool);
  ctx.tools.register(scheduleTool);
}
