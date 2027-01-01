import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { QgError, SUBJECTS, resolveSubject, subjectFromSource, subjectByShort, subjectByKey, inferSubjectFromText, clampInt } from './subjects.js';
import { extractDocumentText } from './documents.js';
import {
  resolveQgHome,
  resolveQgHomeInfo,
  getQgPaths,
  connectQgHome,
  invalidateQgLocationCache,
} from './qg-paths.js';

const INDEX_FILENAME = 'uploads.json';
export const UPLOAD_NAMESPACE = '上传资料';
export const SEARCH_EXCERPT_CHARS = 800;
export const MAX_LIBRARY_RESULTS = 10;

let cache = { home: null, signature: null, data: null };
let mutationTail = Promise.resolve();

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* 仅在极少数文件被占用时兜底 */ }
  }
}

export function invalidateLibraryCache() {
  cache = { home: null, signature: null, data: null };
}

function parseSubjectInput(value) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (['auto', 'all', 'general', '通用', '全部'].includes(lower) || ['auto', 'all', 'general', '通用', '全部'].includes(raw)) return null;
  const subject = resolveSubject(raw);
  if (!subject) throw new QgError('UNKNOWN_SUBJECT', `不支持的学科「${value}」。可用：数学、语文、英语、物理、化学、生物（也可写 math / physics / chem / bio / eng / chinese）。`);
  return subject;
}

function normalizeNewlines(text) {
  return String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function blockTitleFromHeader(header) {
  const last = header.split('/').pop() || header;
  const title = last.replace(/^\d{1,3}\s+/, '').trim();
  return title || last.trim();
}

function yearFromHeader(header) {
  const match = /(?:19|20)\d{2}(?=\s*年)/.exec(header);
  if (!match) return 0;
  const y = Number(match[0]);
  return y >= 1900 && y <= 2099 ? y : 0;
}

function uploadRefFromHeader(header) {
  if (!header.startsWith(UPLOAD_NAMESPACE + '/')) return null;
  const parts = header.split('/');
  return { subject: parts[1] || '', uploadId: parts[2] || '', part: parts[3] || '' };
}

/** 与穷观 SplitBlocks 一样按 '\n###SRC:' 切块；返回清理后的块信息。 */
export function parseCorpusBlocks(text) {
  const sourceText = String(text || '').replace(/^\uFEFF/, '');
  const parts = sourceText.split('\n###SRC:');
  const blocks = [];
  for (let index = 0; index < parts.length; index++) {
    let raw = parts[index];
    if (!raw) continue;
    if (!raw.startsWith('###SRC:')) raw = '###SRC:' + raw;
    if (raw.length <= 40) continue; // 穷观宿主同样忽略过短的块
    const nl = raw.indexOf('\n');
    const header = (nl >= 0 ? raw.slice(7, nl) : raw.slice(7)).replace(/\r$/, '').trim();
    if (!header) continue;
    const body = nl >= 0 ? raw.slice(nl + 1).replace(/\r\n?/g, '\n') : '';
    const uploadRef = uploadRefFromHeader(header);
    const subject = subjectFromSource(header);
    blocks.push({
      index,
      source: header,
      title: blockTitleFromHeader(header),
      content: body,
      searchText: (header + '\n' + body).toLowerCase(),
      titleLower: header.toLowerCase(),
      subjectKey: subject?.key || null,
      subjectName: subject?.name || '通用',
      year: yearFromHeader(header),
      kind: uploadRef ? 'upload' : 'material',
      uploadId: uploadRef?.uploadId || null,
      contentLength: body.length,
    });
  }
  return blocks;
}

/** 解析 数据库/qg_subjects.txt（穷观「本机知识云」），提供简介与检索。 */
export function parseSubjectsArchive(text) {
  const lines = normalizeNewlines(text).split('\n');
  const points = [];
  const subjects = [];
  let current = null;
  let point = null;
  const flushPoint = () => {
    if (point && point.name) {
      point.content = point.content.join('\n').trim();
      if (point.content) points.push(point);
    }
    point = null;
  };
  for (const line of lines) {
    if (line.startsWith('###SUBJ:')) {
      flushPoint();
      const fields = line.slice(8).split('|');
      const key = fields[0] || '';
      const subjectInfo = subjectByKey(key) || inferSubjectFromText(fields[3] || '');
      current = { key, name: fields.slice(3).join('|') || subjectInfo?.name || key, hash: fields[1] || '', declaredPoints: Number(fields[2]) || 0, subjectInfo };
      subjects.push({ key: current.key, name: current.name, points: current.declaredPoints, short: subjectInfo?.short || current.name });
      continue;
    }
    if (!current) continue;
    if (line.startsWith('知识点:')) {
      flushPoint();
      const rest = line.slice(4).trim();
      let name = rest;
      let board = '';
      let keywordText = '';
      const pieces = rest.split(/\s*\|\s*/);
      const head = pieces.shift() || '';
      name = head.trim();
      for (const piece of pieces) {
        if (/^板块\s*[:：]/.test(piece)) board = piece.replace(/^板块\s*[:：]\s*/, '').trim();
        else if (/^关键词\s*[:：]/.test(piece)) keywordText = piece.replace(/^关键词\s*[:：]\s*/, '').trim();
      }
      point = {
        subjectKey: current.subjectInfo?.key || current.key,
        subjectName: current.name,
        subjectShort: current.subjectInfo?.short || current.name,
        name,
        board,
        keywords: keywordText ? keywordText.split(/[、,，;；]/).map(s => s.trim()).filter(Boolean) : [],
        content: [],
      };
      continue;
    }
    if (point) point.content.push(line);
  }
  flushPoint();
  return { points, subjects };
}

function emptyIndex() {
  return { version: 1, uploads: [] };
}

function readUploadIndex(metaDir) {
  const file = path.join(metaDir, INDEX_FILENAME);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.uploads)) throw new Error('uploads 字段缺失');
    return { version: 1, uploads: parsed.uploads.filter(Boolean) };
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyIndex();
    if (error instanceof SyntaxError || /uploads 字段缺失/.test(String(error?.message))) {
      throw new QgError('INDEX_CORRUPT', `上传索引文件损坏：${file}。请先备份该文件后联系维护者。`);
    }
    throw error;
  }
}

function writeUploadIndex(metaDir, index) {
  fs.mkdirSync(metaDir, { recursive: true });
  writeFileAtomicSync(path.join(metaDir, INDEX_FILENAME), JSON.stringify(index, null, 2) + '\n');
}

function writeFileAtomicSync(target, data) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.dsh-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  fs.writeFileSync(tmp, data);
  let lastError;
  for (let attempt = 0; attempt < 14; attempt++) {
    try {
      fs.renameSync(tmp, target);
      return;
    } catch (error) {
      lastError = error;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code) || attempt === 13) break;
      sleepSync(75);
    }
  }
  try { fs.unlinkSync(tmp); } catch { /* 临时文件清理失败不掩盖原错误 */ }
  throw new QgError('WRITE_FAILED', `写入失败：${target}（${lastError?.message || lastError}）`);
}

function librarySignature(home, paths) {
  const corpus = fs.statSync(paths.corpus);
  let subjects = '0:0';
  try {
    const s = fs.statSync(paths.subjects);
    subjects = `${s.size}:${s.mtimeMs}`;
  } catch { /* 没有知识云文件也合法 */ }
  return `${home}|${corpus.size}:${corpus.mtimeMs}|${subjects}`;
}

/** 读取并缓存穷观资料库文件；文件变化时自动重新加载。 */
export function loadLibrary(home) {
  const paths = getQgPaths(home);
  const signature = librarySignature(home, paths);
  if (cache.home === home && cache.signature === signature && cache.data) return cache.data;
  const corpusText = fs.readFileSync(paths.corpus, 'utf8');
  const blocks = parseCorpusBlocks(corpusText);
  let archiveText = '';
  try { archiveText = fs.readFileSync(paths.subjects, 'utf8'); } catch { /* 知识云可能尚未生成 */ }
  const archive = parseSubjectsArchive(archiveText);
  const index = readUploadIndex(paths.metaDir);
  const uploadTitles = new Map(index.uploads.map(u => [u.id, u.title]));
  for (const block of blocks) {
    if (block.uploadId && uploadTitles.has(block.uploadId)) block.title = uploadTitles.get(block.uploadId);
  }
  const data = {
    home,
    paths,
    blocks,
    archivePoints: archive.points,
    archiveSubjects: archive.subjects,
    index,
    corpusChars: corpusText.length,
  };
  cache = { home, signature, data };
  return data;
}

function queryTokens(query) {
  const text = String(query || '').trim().toLowerCase();
  if (!text) return { tokens: [], bigrams: [] };
  const tokens = [];
  const pushToken = token => {
    const t = token.trim();
    if (t && !tokens.includes(t)) tokens.push(t);
  };
  for (const token of text.split(/[\s,，、;；。.!?！？:：/\\|]+/)) pushToken(token);
  if (!tokens.length) return { tokens: [], bigrams: [] };
  const bigrams = [];
  for (const token of tokens) {
    const cjkRuns = token.match(/[\u3400-\u9fff]+/g) || [];
    for (const run of cjkRuns) {
      if (run.length < 3) continue;
      for (let i = 0; i + 2 <= run.length; i++) {
        const g = run.slice(i, i + 2);
        if (!bigrams.includes(g)) bigrams.push(g);
      }
    }
  }
  return { tokens: tokens.slice(0, 10), bigrams: bigrams.slice(0, 120) };
}

function countOccurrences(haystack, needle, cap = 6) {
  if (!needle) return 0;
  let count = 0;
  let at = 0;
  while (count < cap) {
    const i = haystack.indexOf(needle, at);
    if (i < 0) break;
    count++;
    at = i + needle.length;
  }
  return count;
}

function scoreCandidate(candidate, tokens, bigrams, options) {
  const hay = candidate.searchText;
  const title = candidate.titleLower;
  let matchedTokens = 0;
  let occurrences = 0;
  let titleHits = 0;
  for (const token of tokens) {
    const c = countOccurrences(hay, token, 6);
    if (c > 0) {
      matchedTokens++;
      occurrences += c;
      if (title.includes(token)) titleHits++;
    }
  }
  let matchedBigrams = 0;
  if (bigrams.length) {
    for (const g of bigrams) if (hay.includes(g)) matchedBigrams++;
  }
  const requireAll = options.requireAll === true;
  const threshold = Math.max(1, Math.min(3, Math.ceil(bigrams.length * 0.15)));
  const tokenOk = requireAll ? matchedTokens === tokens.length && tokens.length > 0 : matchedTokens > 0;
  const bigramOk = bigrams.length > 0 && matchedBigrams >= threshold;
  if (!tokenOk && !bigramOk) return 0;
  let score = matchedTokens * 1000 + occurrences * 18 + titleHits * 140;
  if (bigramOk) score += matchedBigrams * 35 + (tokenOk ? 40 : 0);
  if (candidate.kind === 'upload' && options.preferUploads) score += 120;
  if (candidate.year >= 2017 && candidate.year <= 2026) score += 12;
  if (candidate.kind === 'knowledge') score += 15;
  return score;
}

function normalizeCandidateForSearch(block) {
  return block;
}

function archiveAsCandidates(data) {
  return data.archivePoints.map((p, i) => ({
    id: `kn-${p.subjectKey || 'general'}-${i}`,
    kind: 'knowledge',
    title: `知识点：${p.name}`,
    source: `本机知识云/${p.subjectName || '通用'}`,
    content: p.content,
    searchText: `${p.name}\n${p.keywords.join(' ')}\n${p.board}\n${p.content}`.toLowerCase(),
    titleLower: `${p.name} ${p.keywords.join(' ')}`.toLowerCase(),
    subjectKey: p.subjectKey,
    subjectName: p.subjectName,
    year: 0,
    uploadId: null,
    contentLength: p.content.length,
    archivePoint: p,
  }));
}

function blockAsCandidate(block) {
  const subjectInfo = block.subjectKey ? subjectByKey(block.subjectKey) : null;
  return {
    id: `blk-${block.index}`,
    kind: block.kind,
    title: block.title,
    source: block.source,
    content: block.content,
    searchText: block.searchText,
    titleLower: block.titleLower,
    subjectKey: block.subjectKey,
    subjectName: subjectInfo?.name || block.subjectName,
    year: block.year,
    uploadId: block.uploadId,
    contentLength: block.contentLength,
    index: block.index,
    uploadRef: block.source.startsWith(UPLOAD_NAMESPACE + '/') ? block.source.split('/') : null,
  };
}

function makeExcerpt(candidate, tokens, bigrams, maxChars = SEARCH_EXCERPT_CHARS) {
  const content = candidate.content;
  const lower = content.toLowerCase();
  let pos = -1;
  const needles = [...tokens, ...bigrams].sort((a, b) => b.length - a.length);
  for (const needle of needles) {
    const at = lower.indexOf(needle);
    if (at >= 0 && (pos < 0 || at < pos)) pos = at;
  }
  let start = pos >= 0 ? Math.max(0, pos - 180) : 0;
  let end = Math.min(content.length, start + maxChars);
  if (end - start < maxChars && start > 0) start = Math.max(0, end - maxChars);
  let text = content.slice(start, end).trim();
  if (start > 0) text = '…' + text;
  if (end < content.length) text += '…';
  return text;
}

/**
 * 在已加载的资料库中检索。
 * 返回的内部候选包含 text（完整片段，供出题使用）；对模型展示前请去掉 text 或仅保留 excerpt。
 */
export function searchLibraryData(data, query, options = {}) {
  const subject = options.subject || null;
  const limit = clampInt(options.limit, 1, 50, 4);
  const perSourceLimit = clampInt(options.perSourceLimit, 1, 5, 2);
  const { tokens, bigrams } = queryTokens(query);
  if (!tokens.length) throw new QgError('QUERY_REQUIRED', '请提供检索关键词。');
  const base = [...data.blocks.map(blockAsCandidate), ...archiveAsCandidates(data)];
  let candidates = base.filter(c => {
    if (subject && c.subjectKey && c.subjectKey !== subject.key) return false;
    if (options.onlyUploads && c.kind !== 'upload') return false;
    if (options.onlyKnowledge && c.kind !== 'knowledge') return false;
    if (options.excludeKnowledge && c.kind === 'knowledge') return false;
    return true;
  });
  if (subject && subject.key && !options.ignoreArchiveSubject) {
    candidates = candidates.filter(c => c.kind !== 'knowledge' || c.subjectKey === subject.key);
  }
  const choose = requireAll => {
    const scored = [];
    for (const c of candidates) {
      const score = scoreCandidate(c, tokens, bigrams, { requireAll, preferUploads: !!options.preferUploads });
      if (score > 0) scored.push({ c, score });
    }
    scored.sort((a, b) => b.score - a.score || a.c.contentLength - b.c.contentLength);
    return scored;
  };
  let scored = choose(true);
  if (scored.length < limit) {
    const all = choose(false);
    const existing = new Set(scored.map(s => s.c.id));
    scored = scored.concat(all.filter(s => !existing.has(s.c.id)));
  }
  // 如果仍然没有，中文长词拆成 2-gram 后重算（requireAll=false, token 仍然存在但可能 0 命中）。
  if (!scored.length && bigrams.length) {
    const existing = new Set();
    for (const c of candidates) {
      let matchedBigrams = 0;
      for (const g of bigrams) if (c.searchText.includes(g)) matchedBigrams++;
      if (matchedBigrams >= Math.max(1, Math.min(2, Math.ceil(bigrams.length * 0.1)))) {
        existing.add(c.id);
        scored.push({ c, score: matchedBigrams * 35 });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.c.contentLength - b.c.contentLength);
  }
  const hits = [];
  const seenContent = new Set();
  const seenSource = new Map();
  for (const { c, score } of scored) {
    const contentKey = c.content.replace(/\s+/g, '').slice(0, 180);
    if (contentKey && seenContent.has(contentKey)) continue;
    const sourceCount = seenSource.get(c.source) || 0;
    if (sourceCount >= perSourceLimit) continue;
    seenContent.add(contentKey);
    seenSource.set(c.source, sourceCount + 1);
    hits.push({ ...c, score, excerpt: makeExcerpt(c, tokens, bigrams), text: c.content });
    if (hits.length >= limit) break;
  }
  return {
    hits,
    query,
    subject,
    totalBlocks: data.blocks.length,
    totalKnowledgePoints: data.archivePoints.length,
    totalCandidates: candidates.length,
    terms: tokens,
  };
}

export function publicSearchHit(hit) {
  return {
    id: hit.id,
    kind: hit.kind,
    title: hit.title,
    source: hit.source,
    subject: hit.subjectName || '通用',
    year: hit.year || null,
    score: Math.round(hit.score || 0),
    excerpt: hit.excerpt,
    chars: hit.contentLength,
  };
}

export function searchQgLibrary(options = {}) {
  const home = resolveQgHome();
  const subject = parseSubjectInput(options.subject);
  const query = String(options.query ?? '').trim();
  if (!query) throw new QgError('QUERY_REQUIRED', '请提供检索关键词，例如「函数 单调性」或「氧化还原」。');
  const scope = String(options.scope || 'all').trim();
  if (!['all', 'library', 'uploads', 'knowledge'].includes(scope)) {
    throw new QgError('UNKNOWN_SCOPE', '不支持的检索范围。可用：all（全部）、library（内置+上传资料）、uploads（仅上传资料）、knowledge（仅本机知识云）。');
  }
  const data = loadLibrary(home);
  const result = searchLibraryData(data, query, {
    subject,
    limit: clampInt(options.limit, 1, MAX_LIBRARY_RESULTS, 4),
    preferUploads: options.preferUploads === true,
    excludeKnowledge: scope === 'library' || scope === 'uploads',
    onlyUploads: scope === 'uploads',
    onlyKnowledge: scope === 'knowledge',
  });
  return {
    ok: true,
    query,
    scope,
    subject: subject?.short || null,
    totalBlocks: data.blocks.length,
    totalKnowledgePoints: data.archivePoints.length,
    hitCount: result.hits.length,
    hits: result.hits.map(publicSearchHit),
  };
}

export function getQgLibraryStatus() {
  let location;
  try { location = resolveQgHomeInfo(); }
  catch (error) {
    return {
      ok: false,
      connected: false,
      error: { code: error.code || 'QG_NOT_FOUND', message: error.message },
      hint: '可调用 qg_library action=connect 并传入穷观学习安装目录、数据库目录或 exe 路径；支持自定义/便携安装位置。也可在启动 DSH 前设置 QG_HOME。',
      searchedPaths: error.searched || [],
    };
  }
  const home = location.home;
  const paths = getQgPaths(home);
  const library = loadLibrary(home);
  let corpusBytes = 0;
  try { corpusBytes = fs.statSync(paths.corpus).size; } catch { /* 已加载过，理论存在 */ }
  const index = readUploadIndex(paths.metaDir);
  const uploadedBlockCount = library.blocks.filter(b => b.kind === 'upload').length;
  const lastUpload = index.uploads.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null;
  return {
    ok: true,
    connected: true,
    version: paths.version || '未知',
    buildId: paths.buildId || null,
    layoutKind: paths.layoutKind,
    qgHomeSource: location.source,
    qgHomeSaved: location.source === 'saved',
    qgHome: home,
    qgExecutable: paths.exe || null,
    corpusPath: paths.corpus,
    knowledgePath: fs.existsSync(paths.subjects) ? paths.subjects : null,
    corpusBytes,
    totalBlocks: library.blocks.length,
    builtinBlocks: library.blocks.length - uploadedBlockCount,
    uploadedBlocks: uploadedBlockCount,
    uploadedFiles: index.uploads.length,
    knowledgeArchive: {
      points: library.archivePoints.length,
      subjects: library.archiveSubjects.map(s => ({ key: s.key, name: s.name, points: s.points })),
    },
    lastUploadAt: lastUpload?.createdAt || null,
    uploadIndexPath: paths.indexFile,
    backupSaved: fs.existsSync(paths.backupFile),
    qgRestartNote: '上传内容会立即进入 DSH 可检索的穷观资料库；已打开的穷观学习窗口需重新打开后才会看到新的资料库计数。',
  };
}

/** 显式连接自定义穷观安装位置并持久化到 DSH 主目录。 */
export function connectQgLibrary(inputPath) {
  const result = connectQgHome(inputPath);
  invalidateLibraryCache();
  invalidateQgLocationCache();
  const status = getQgLibraryStatus();
  if (!status.ok) throw new QgError('QG_PATH_INVALID', status.error?.message || '连接位置验证失败。');
  return { ...status, connectedPath: result.connectedPath, connectionSource: 'manual', saved: true };
}

function publicUploadRecord(record) {
  return {
    id: record.id,
    title: record.title,
    subject: record.subjectName,
    filename: record.filename,
    format: record.format,
    bytes: record.bytes,
    chars: record.chars,
    chunks: record.chunks,
    createdAt: record.createdAt,
  };
}

export function listQgUploads() {
  const home = resolveQgHome();
  const paths = getQgPaths(home);
  const index = readUploadIndex(paths.metaDir);
  return {
    ok: true,
    count: index.uploads.length,
    uploads: index.uploads.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(publicUploadRecord),
  };
}

export function sanitizeForCorpus(text) {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    // 文件内容不能伪造穷观的分块边界。
    .replace(/\n###SRC:/g, '\n### SRC:')
    .replace(/^###SRC:/gm, '### SRC:')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitOversizeParagraph(paragraph, max) {
  const out = [];
  let rest = paragraph;
  while (rest.length > max) {
    let cut = max;
    const window = rest.slice(0, max);
    const candidates = [window.lastIndexOf('。'), window.lastIndexOf('；'), window.lastIndexOf('！'), window.lastIndexOf('？'), window.lastIndexOf('\n')];
    const best = Math.max(...candidates);
    if (best >= Math.floor(max * 0.55)) cut = best + 1;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) out.push(rest.trim());
  return out;
}

/** 将提取文本拆成适合穷观 SplitBlocks 的段落块。 */
export function chunkText(text, maxChars = 1800) {
  const normalized = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const paragraphs = normalized.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let current = '';
  const flush = () => { if (current) { chunks.push(current); current = ''; } };
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n').map(l => l.trim()).filter(Boolean);
    // 把每一行作为最小累积单位，避免把超长行原样放入一个块。
    for (const line of lines) {
      for (const piece of splitOversizeParagraph(line, maxChars)) {
        if (!current) current = piece;
        else if (current.length + 1 + piece.length <= maxChars) current += '\n' + piece;
        else { flush(); current = piece; }
      }
    }
  }
  flush();
  if (chunks.length > 1 && chunks[chunks.length - 1].length < 120) {
    const tail = chunks.pop();
    chunks[chunks.length - 1] += '\n' + tail;
  }
  return chunks;
}

function safeTitle(value, fallback) {
  let title = String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!title) title = String(fallback ?? '未命名资料');
  title = title.replace(/[\\/]/g, '／').replace(/\s+/g, ' ').trim();
  if (title.length > 100) title = title.slice(0, 100);
  return title;
}

function publicUploadResult(record, duplicate = false, warnings = []) {
  return {
    ok: true,
    duplicate,
    upload: publicUploadRecord(record),
    warnings: duplicate ? [] : warnings,
    nextOpenNote: duplicate
      ? '这份内容已经在穷观资料库中，本次未重复写入。'
      : '已写入穷观资料库；DSH 现在即可检索/出题。已打开的穷观学习窗口需重新打开后才会刷新资料库计数。',
  };
}

async function withMutation(fn) {
  const next = mutationTail.then(fn, fn);
  mutationTail = next.then(() => undefined, () => undefined);
  return next;
}

function enqueueTextUpload({ text, title, subject, filename, format, ext, bytes, originalFile, warnings }) {
  const cleanText = sanitizeForCorpus(text);
  if (cleanText.length < 60) throw new QgError('DOCUMENT_TOO_SHORT', '文件正文少于 60 个字符，上传到资料库后无法形成可检索的资料块。');
  const sha256 = crypto.createHash('sha256').update(cleanText, 'utf8').digest('hex');
  return withMutation(() => {
    const home = resolveQgHome();
    const paths = getQgPaths(home);
    const index = readUploadIndex(paths.metaDir);
    const existing = index.uploads.find(u => u.sha256 === sha256);
    if (existing) return publicUploadResult(existing, true);
    const oldCorpus = fs.readFileSync(paths.corpus, 'utf8');
    const current = parseCorpusBlocks(oldCorpus);
    const id = 'u' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const safe = safeTitle(title, filename || '未命名资料');
    const subjectShort = subject?.short || '通用';
    const subjectName = subject?.name || '通用';
    const chunks = chunkText(cleanText, 1800);
    if (!chunks.length) throw new QgError('EMPTY_DOCUMENT', '提取后没有可写入的正文。');
    const headerBase = `${UPLOAD_NAMESPACE}/${subjectShort}/${id}`;
    const encodedBlocks = chunks.map((chunk, i) => `###SRC:${headerBase}/${String(i + 1).padStart(2, '0')} ${safe}\n${chunk}`);
    // Always add a delimiter newline. On removal, split('\n###SRC:') consumes this
    // delimiter and leaves the original trailing newline untouched, so removing
    // the last upload restores qg_corpus.txt byte-for-byte.
    const newCorpus = oldCorpus + '\n' + encodedBlocks.join('\n') + '\n';
    fs.mkdirSync(paths.metaDir, { recursive: true });
    if (!fs.existsSync(paths.backupFile)) fs.copyFileSync(paths.corpus, paths.backupFile);
    writeFileAtomicSync(paths.corpus, newCorpus);
    const record = {
      id,
      title: safe,
      subjectKey: subject?.key || null,
      subjectName,
      subjectShort,
      filename: filename || `${safe}.txt`,
      format: format || 'text',
      ext: ext || '.txt',
      bytes: bytes ?? Buffer.byteLength(cleanText, 'utf8'),
      chars: cleanText.length,
      chunks: chunks.length,
      sha256,
      createdAt: new Date().toISOString(),
      originalFile: originalFile || null,
    };
    index.uploads.push(record);
    try {
      writeUploadIndex(paths.metaDir, index);
    } catch (error) {
      try { writeFileAtomicSync(paths.corpus, oldCorpus); } catch { /* 保留原始错误 */ }
      throw error;
    }
    invalidateLibraryCache();
    console.log(`[qg-plugin] uploaded ${id} "${safe}" (${chunks.length} blocks, ${cleanText.length} chars; library previously had ${current.length} blocks)`);
    return publicUploadResult(record, false, warnings || []);
  });
}

/**
 * 把本地文件提取为文本并追加到穷观资料库（qg_corpus.txt 的「上传资料」命名空间）。
 * 原始 qg_corpus 在首次写入前保存在 dsh_qionguan/qg_corpus.before_dsh.bak；
 * 来自文件的内容会中和 '###SRC:' 分块边界，避免注入或破坏穷观的资料格式。
 */
export async function uploadQgFile(options = {}) {
  const filePath = String(options.path ?? '').trim();
  if (!filePath) throw new QgError('PATH_REQUIRED', '请提供要上传的本地文件绝对路径。');
  const subject = parseSubjectInput(options.subject);
  const extracted = await extractDocumentText(filePath);
  return enqueueTextUpload({
    text: extracted.text,
    title: options.title || extracted.title || extracted.filename,
    subject,
    filename: extracted.filename,
    format: extracted.format,
    ext: extracted.ext,
    bytes: extracted.bytes,
    originalFile: extracted.path,
    warnings: extracted.warnings || [],
  });
}

/** 直接把插件生成/整理的文本加入穷观资料库（用于知识点与成卷文档）。 */
export async function uploadQgText(options = {}) {
  const text = String(options.text ?? '');
  if (!text.trim()) throw new QgError('EMPTY_DOCUMENT', '没有可上传的文本。');
  const subject = parseSubjectInput(options.subject);
  return enqueueTextUpload({
    text,
    title: options.title || '未命名资料',
    subject,
    filename: options.filename || `${safeTitle(options.title || '未命名资料', '未命名资料')}.md`,
    format: options.format || 'markdown',
    ext: options.ext || '.md',
    bytes: options.bytes ?? Buffer.byteLength(text, 'utf8'),
    originalFile: options.originalFile || null,
    warnings: options.warnings || [],
  });
}

/** 只删除指定上传 id 添加到 qg_corpus 的块，不触碰内置资料或知识云。 */
export async function removeQgUpload(options = {}) {
  const id = String(options.uploadId ?? '').trim();
  if (!id) throw new QgError('UPLOAD_ID_REQUIRED', '请提供要删除的上传 id（可通过 qg_library 的 list 操作查看）。');
  return withMutation(() => {
    const home = resolveQgHome();
    const paths = getQgPaths(home);
    const index = readUploadIndex(paths.metaDir);
    const at = index.uploads.findIndex(u => u.id === id);
    if (at < 0) throw new QgError('UPLOAD_NOT_FOUND', `没有找到上传 id「${id}」。可以用 qg_library 的 list 操作查看当前上传。`);
    const record = index.uploads[at];
    const oldText = fs.readFileSync(paths.corpus, 'utf8');
    const parts = oldText.split('\n###SRC:');
    const kept = [];
    let removedBlocks = 0;
    for (let i = 0; i < parts.length; i++) {
      let raw = parts[i];
      const blockText = raw.startsWith('###SRC:') ? raw : '###SRC:' + raw;
      const nl = blockText.indexOf('\n');
      const header = (nl >= 0 ? blockText.slice(7, nl) : blockText.slice(7)).replace(/\r$/, '');
      const ref = uploadRefFromHeader(header);
      if (ref && ref.uploadId === id) {
        removedBlocks++;
        continue;
      }
      kept.push(raw);
    }
    if (!removedBlocks) {
      index.uploads.splice(at, 1);
      writeUploadIndex(paths.metaDir, index);
      invalidateLibraryCache();
      return {
        ok: true,
        uploadId: id,
        removedBlocks: 0,
        removed: publicUploadRecord(record),
        note: '上传记录已清理；资料库中没有发现对应的资料块。',
        nextOpenNote: '资料库文件没有需要删除的块；已打开的穷观学习窗口无需刷新。',
      };
    }
    let nextText = kept.join('\n###SRC:');
    if (nextText && !nextText.startsWith('###SRC:')) nextText = '###SRC:' + nextText;
    writeFileAtomicSync(paths.corpus, nextText);
    index.uploads.splice(at, 1);
    writeUploadIndex(paths.metaDir, index);
    invalidateLibraryCache();
    return {
      ok: true,
      uploadId: id,
      removedBlocks,
      removed: publicUploadRecord(record),
      remainingFiles: index.uploads.length,
      nextOpenNote: '删除已写入资料库文件；已打开的穷观学习窗口需重新打开后才会刷新资料库计数。',
    };
  });
}

/** 供模块内部（practice）使用：找到已加载资料库。 */
export function loadLibraryForPractice() {
  const home = resolveQgHome();
  return loadLibrary(home);
}

export function selectSubjectForTopic(topic, explicit) {
  const parsed = parseSubjectInput(explicit);
  if (parsed) return parsed;
  return inferSubjectFromText(topic) || null;
}

export { parseSubjectInput };
