import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { QgError, inferSubjectFromText } from './subjects.js';
import { parseSubjectInput, uploadQgFile } from './library.js';

function safeFileName(value, fallback = '未命名') {
  let s = String(value ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) s = fallback;
  s = s.slice(0, 80).replace(/[. ]+$/g, '') || fallback;
  return s;
}

function readSourceText(args, textKey, pathKey, label) {
  const inline = args[textKey];
  if (typeof inline === 'string' && inline.trim()) return inline.replace(/\r\n?/g, '\n').trim();
  const filePath = String(args[pathKey] ?? '').trim();
  if (!filePath) throw new QgError('PAPER_CONTENT_REQUIRED', `请提供${label}：可以直接传 ${textKey} 文本，或传 ${pathKey} 文件路径。`);
  try {
    const text = fs.readFileSync(path.resolve(filePath), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (!text) throw new Error('文件为空');
    return text;
  } catch (error) {
    throw new QgError('PAPER_FILE_UNREADABLE', `无法读取${label}文件「${filePath}」：${error?.message || error}`);
  }
}

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 把一份完整试卷和答案整理成可打印/归档的 Markdown 文档，并默认上传到穷观学习资料库。
 * 该函数只负责成卷整理与上传；内容审查请使用 qg_review 或 qg_practice 的审题流程。
 */
export async function publishPaper(args = {}) {
  const title = String(args.title ?? '').trim();
  if (!title) throw new QgError('TITLE_REQUIRED', '请提供试卷标题。');
  const paperText = readSourceText(args, 'paper', 'paperPath', '试卷正文');
  const answersText = readSourceText(args, 'answers', 'answersPath', '参考答案与解析');
  if (paperText.length < 20) throw new QgError('PAPER_TOO_SHORT', '试卷正文太短，无法整理成文档。');
  if (answersText.length < 10) throw new QgError('ANSWERS_TOO_SHORT', '参考答案与解析太短，无法整理成文档。');
  let subject = null;
  try { subject = parseSubjectInput(args.subject); } catch (error) { throw error; }
  if (!subject) subject = inferSubjectFromText(title + '\n' + paperText.slice(0, 1000));
  const subjectName = subject?.name || '通用';
  const now = new Date();
  const createdAt = now.toISOString();
  const slug = safeFileName(title, '试卷');
  const folderName = `${stamp()}-${slug}-${crypto.randomBytes(2).toString('hex')}`;
  const baseDir = args.outputDir
    ? path.resolve(String(args.outputDir))
    : path.join(os.homedir(), 'Documents', '穷观学习', '成卷');
  const outDir = path.join(baseDir, folderName);
  fs.mkdirSync(outDir, { recursive: true });
  const paperFile = path.join(outDir, '试卷.md');
  const answersFile = path.join(outDir, '参考答案与解析.md');
  const combinedFile = path.join(outDir, '试卷与参考答案.md');
  const metaFile = path.join(outDir, 'metadata.json');
  const description = '本文件由 DSH 依据穷观学习知识云与资料库整理生成；答案与解析请结合教材核对。';
  const meta = args.durationMinutes ? ` ｜ 建议用时：${Number(args.durationMinutes)} 分钟` : '';
  const fullScore = args.fullScore ? ` ｜ 满分：${args.fullScore} 分` : '';

  const paperDoc = [
    `# ${title}`,
    '',
    `> 学科：${subjectName}${meta}${fullScore}`,
    `> ${description}`,
    '',
    paperText,
    '',
  ].join('\n');
  const answersDoc = [
    `# ${title} · 参考答案与解析`,
    '',
    `> 学科：${subjectName}`,
    '> 答案与解析请结合教材核对。',
    '',
    answersText,
    '',
  ].join('\n');
  const combinedDoc = [
    `# ${title}`,
    '',
    `> 学科：${subjectName}${meta}${fullScore} ｜ 整理时间：${createdAt}`,
    `> ${description}`,
    '',
    '## 试卷',
    '',
    paperText,
    '',
    '---',
    '',
    '## 参考答案与解析',
    '',
    answersText,
    '',
  ].join('\n');

  fs.writeFileSync(paperFile, paperDoc, 'utf8');
  fs.writeFileSync(answersFile, answersDoc, 'utf8');
  fs.writeFileSync(combinedFile, combinedDoc, 'utf8');

  const metadata = {
    version: 1,
    title,
    subjectKey: subject?.key || null,
    subjectName,
    createdAt,
    durationMinutes: args.durationMinutes ? Number(args.durationMinutes) : null,
    fullScore: args.fullScore ? Number(args.fullScore) : null,
    description,
    files: { paper: '试卷.md', answers: '参考答案与解析.md', combined: '试卷与参考答案.md' },
    chars: { paper: paperText.length, answers: answersText.length, combined: combinedDoc.length },
  };
  fs.writeFileSync(metaFile, JSON.stringify(metadata, null, 2) + '\n', 'utf8');

  let upload = null;
  let uploadError = null;
  if (args.upload !== false) {
    try {
      const result = await uploadQgFile({
        path: combinedFile,
        subject: subject?.short,
        title: String(args.uploadTitle || `${title}（试卷与参考答案）`).slice(0, 100),
      });
      upload = {
        uploadId: result.upload.id,
        title: result.upload.title,
        duplicate: result.duplicate,
        chunks: result.upload.chunks,
        nextOpenNote: result.nextOpenNote,
      };
      metadata.upload = upload;
    } catch (error) {
      uploadError = error?.message || String(error);
      metadata.uploadError = uploadError;
    }
  }
  fs.writeFileSync(metaFile, JSON.stringify(metadata, null, 2) + '\n', 'utf8');
  return {
    ok: true,
    title,
    subject: subject ? { key: subject.key, name: subject.name, short: subject.short } : null,
    subjectName,
    outputDir: outDir,
    files: { paper: paperFile, answers: answersFile, combined: combinedFile, metadata: metaFile },
    chars: metadata.chars,
    uploaded: !!upload && !uploadError,
    upload,
    uploadError,
  };
}
