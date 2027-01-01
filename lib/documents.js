import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { QgError } from './subjects.js';

export const MAX_UPLOAD_FILE_BYTES = 30 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 1_500_000;
export const SUPPORTED_EXTENSIONS = Object.freeze([
  '.txt', '.text', '.md', '.markdown', '.csv', '.tsv', '.json', '.html', '.htm',
  '.docx', '.pptx', '.pdf',
]);

const FORMAT_LABELS = Object.freeze({
  '.txt': 'txt', '.text': 'txt', '.md': 'markdown', '.markdown': 'markdown',
  '.csv': 'csv', '.tsv': 'tsv', '.json': 'json', '.html': 'html', '.htm': 'html',
  '.docx': 'docx', '.pptx': 'pptx', '.pdf': 'pdf',
});

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z][a-z0-9]+);/gi, (whole, name) => {
      const key = name.toLowerCase();
      const named = {
        amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
        sup1: '¹', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
        deg: '°', plusmn: '±', times: '×', divide: '÷', le: '≤', ge: '≥', ne: '≠',
        asymp: '≈', equiv: '≡', middot: '·', hellip: '…', mdash: '—', ndash: '–',
        lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
        bull: '•', permil: '‰', prime: '′', Prime: '″', copy: '©', reg: '®', trade: '™',
        alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ',
        pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Omega: 'Ω',
      };
      return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : whole;
    });
}

function decodePlainText(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3));
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer);
    }
  }
}

function htmlToText(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|pre|table)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(td|th)\b[^>]*>/gi, '\t')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/\u00a0/g, ' ');
}

function xmlToText(xml) {
  let s = String(xml)
    .replace(/<w:tab\b[^>]*\/?\s*>/gi, '\t')
    .replace(/<w:br\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<w:cr\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\/w:(p|tr)\s*>/gi, '\n')
    .replace(/<\/w:tc\s*>/gi, '\t')
    .replace(/<a:br\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\/a:p\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s);
}

/** 读取 ZIP 中央目录。只用于 .docx/.pptx 的本地文本提取，不写出任何文件。 */
function openZip(buffer) {
  const minEocd = Math.max(0, buffer.length - 0xffff - 22);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= minEocd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new QgError('BAD_ZIP', '无法读取文档的压缩目录，文件可能已损坏。');
  const count = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset === 0xffffffff || count === 0xffff) {
    throw new QgError('BAD_ZIP', '暂不支持 ZIP64 格式的文档，请另存为普通 DOCX/PPTX 后再上传。');
  }
  if (centralOffset < 0 || centralOffset >= buffer.length) throw new QgError('BAD_ZIP', '文档压缩目录位置无效。');
  const entries = new Map();
  let pos = centralOffset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new QgError('BAD_ZIP', '文档压缩目录已损坏。');
    }
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const nameBuf = buffer.subarray(pos + 46, pos + 46 + nameLen);
    const name = nameBuf.toString(flags & 0x800 ? 'utf8' : 'latin1');
    entries.set(name, { method, compressedSize, uncompressedSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readZipEntry(buffer, entries, name, maxBytes = MAX_UPLOAD_FILE_BYTES) {
  const e = entries.get(name);
  if (!e) return null;
  if (e.uncompressedSize > maxBytes) throw new QgError('BAD_ZIP', '文档内的单个 XML 过大，无法安全读取。');
  const at = e.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== 0x04034b50) {
    throw new QgError('BAD_ZIP', '文档条目头损坏。');
  }
  const localNameLen = buffer.readUInt16LE(at + 26);
  const localExtraLen = buffer.readUInt16LE(at + 28);
  const start = at + 30 + localNameLen + localExtraLen;
  const compressed = buffer.subarray(start, start + e.compressedSize);
  if (compressed.length !== e.compressedSize) throw new QgError('BAD_ZIP', '文档内容不完整。');
  let out;
  if (e.method === 0) out = Buffer.from(compressed);
  else if (e.method === 8) out = zlib.inflateRawSync(compressed, { maxOutputLength: maxBytes });
  else throw new QgError('BAD_ZIP', '文档使用了不支持的压缩方式。');
  if (out.length > maxBytes) throw new QgError('BAD_ZIP', '文档内的 XML 过大，无法安全读取。');
  return out;
}

function extractDocx(buffer) {
  const entries = openZip(buffer);
  if (entries.has('EncryptionInfo') || entries.has('EncryptedPackage')) {
    throw new QgError('ENCRYPTED_DOCUMENT', '该 Word 文档已加密，请先取消密码保护后再上传。');
  }
  const wanted = ['word/document.xml'];
  for (const name of entries.keys()) {
    if (/^word\/(footnotes|endnotes)\.xml$/i.test(name)) wanted.push(name);
  }
  const parts = [];
  for (const name of wanted) {
    const xml = readZipEntry(buffer, entries, name);
    if (!xml) continue;
    const text = xmlToText(xml.toString('utf8'));
    if (text.trim()) parts.push(text);
  }
  if (!parts.length) throw new QgError('EMPTY_DOCUMENT', 'Word 文档中没有可读取的正文。');
  return parts.join('\n\n');
}

function extractPptx(buffer) {
  const entries = openZip(buffer);
  if (entries.has('EncryptionInfo') || entries.has('EncryptedPackage')) {
    throw new QgError('ENCRYPTED_DOCUMENT', '该 PowerPoint 文档已加密，请先取消密码保护后再上传。');
  }
  const slides = [...entries.keys()]
    .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/i)[1]) - Number(b.match(/slide(\d+)/i)[1]));
  if (!slides.length) throw new QgError('EMPTY_DOCUMENT', 'PowerPoint 文档中没有可读取的幻灯片文字。');
  const parts = [];
  for (let i = 0; i < slides.length; i++) {
    const xml = readZipEntry(buffer, entries, slides[i]);
    const text = xmlToText(xml.toString('utf8')).trim();
    if (text) parts.push(`第 ${i + 1} 张幻灯片\n${text}`);
  }
  if (!parts.length) throw new QgError('EMPTY_DOCUMENT', 'PowerPoint 文档中没有可读取的文字（可能全部是图片）。');
  return parts.join('\n\n');
}

async function extractPdf(buffer) {
  let unpdf;
  try {
    unpdf = await import(new URL('../vendor/unpdf/dist/index.mjs', import.meta.url).href);
  } catch (error) {
    throw new QgError('PDF_EXTRACTOR_UNAVAILABLE', 'PDF 解析组件加载失败：' + (error?.message || String(error)));
  }
  let pdf;
  try {
    pdf = await unpdf.getDocumentProxy(new Uint8Array(buffer), { verbosity: 0 });
    const totalPages = pdf.numPages || 0;
    if (!totalPages) throw new QgError('EMPTY_DOCUMENT', 'PDF 中没有页面。');
    const warnings = [];
    const maxPages = 200;
    const pageCount = Math.min(totalPages, maxPages);
    const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
    if (totalPages > maxPages) warnings.push(`PDF 共 ${totalPages} 页，本次只提取前 ${maxPages} 页。`);
    const result = await unpdf.extractText(pdf, { mergePages: true, pages });
    const text = Array.isArray(result.text) ? result.text.join('\n') : result.text;
    return { text: text || '', warnings };
  } catch (error) {
    if (error instanceof QgError) throw error;
    const msg = String(error?.message || error);
    if (error?.name === 'PasswordException' || /password/i.test(msg)) {
      throw new QgError('ENCRYPTED_DOCUMENT', '该 PDF 已加密，请先取消密码保护后再上传。');
    }
    throw new QgError('PDF_PARSE_FAILED', 'PDF 文本提取失败：' + msg);
  } finally {
    try { await pdf?.loadingTask?.destroy?.(); } catch { /* 已释放 */ }
  }
}

function sanitizeExtractedText(text, format) {
  let s = String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (format === 'pdf') {
    for (let i = 0; i < 3; i++) {
      s = s.replace(/([\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g, '$1');
    }
    s = s
      .replace(/([\u3400-\u9fff])[ \t]+([，。；：、！？（）《》【】“”‘’])/g, '$1$2')
      .replace(/([，。；：、！？（）《》【】“”‘’])[ \t]+([\u3400-\u9fff])/g, '$1$2');
  }
  return s;
}

export function expandHome(filePath) {
  const s = String(filePath ?? '').trim();
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2));
  return s;
}

/**
 * 读取本地文件并提取可检索的纯文本。支持 TXT/Markdown/HTML/CSV/JSON/DOCX/PPTX/PDF。
 * 不修改源文件；PDF 只处理前 200 页；不进行 OCR。
 */
export async function extractDocumentText(filePath) {
  const expanded = expandHome(filePath);
  if (!expanded) throw new QgError('PATH_REQUIRED', '请提供要上传的本地文件路径。');
  const abs = path.resolve(expanded);
  let stat;
  try {
    stat = await fsp.stat(abs);
  } catch (error) {
    if (error?.code === 'ENOENT') throw new QgError('FILE_NOT_FOUND', `找不到文件：${abs}`);
    throw new QgError('FILE_UNREADABLE', `无法读取文件：${abs}（${error?.message || error}）`);
  }
  if (!stat.isFile()) throw new QgError('NOT_A_FILE', `不是普通文件：${abs}`);
  if (stat.size === 0) throw new QgError('EMPTY_DOCUMENT', '文件是空的。');
  if (stat.size > MAX_UPLOAD_FILE_BYTES) {
    throw new QgError('FILE_TOO_LARGE', `文件有 ${(stat.size / 1024 / 1024).toFixed(1)} MB，超过 30 MB 上限。请拆分后上传。`);
  }
  let ext = path.extname(abs).toLowerCase();
  const buffer = await fsp.readFile(abs);
  if (!FORMAT_LABELS[ext]) {
    if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') ext = '.pdf';
    else {
      throw new QgError('UNSUPPORTED_FORMAT', `暂不支持 ${ext || '无扩展名'} 文件。可上传：${SUPPORTED_EXTENSIONS.join('、')}（DOC/PPT/XLS 等旧格式请先另存为新格式）。`);
    }
  }
  const format = FORMAT_LABELS[ext];
  let text = '';
  const warnings = [];
  try {
    if (format === 'pdf') {
      const result = await extractPdf(buffer);
      text = result.text;
      warnings.push(...result.warnings);
    } else if (format === 'docx') {
      text = extractDocx(buffer);
    } else if (format === 'pptx') {
      text = extractPptx(buffer);
    } else if (format === 'html') {
      text = htmlToText(decodePlainText(buffer));
    } else {
      text = decodePlainText(buffer);
    }
  } catch (error) {
    if (error instanceof QgError) throw error;
    throw new QgError('EXTRACT_FAILED', `文件文本提取失败：${error?.message || error}`);
  }
  const cleaned = sanitizeExtractedText(text, format);
  if (!cleaned) {
    throw new QgError('EMPTY_DOCUMENT', '文件中没有可读取的文字。扫描版 PDF 或纯图片文档暂不支持 OCR，请先转换为可复制文字的文本。');
  }
  if (cleaned.length > MAX_EXTRACTED_CHARS) {
    throw new QgError('DOCUMENT_TOO_LONG', `提取到 ${cleaned.length.toLocaleString()} 个字符，超过 ${MAX_EXTRACTED_CHARS.toLocaleString()} 字符上限。请拆分文件后上传。`);
  }
  return { path: abs, filename: path.basename(abs), title: path.basename(abs, path.extname(abs)), ext, format, bytes: stat.size, text: cleaned, warnings };
}
