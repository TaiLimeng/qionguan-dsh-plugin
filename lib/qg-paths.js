import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { QgError } from './subjects.js';

/**
 * 穷观学习安装位置与插件连接状态的解析。
 *
 * 当前验证版本：V2.5.2（数据库/qg_corpus.txt + qg_subjects.txt）。
 * 未来版本如果改变了数据目录名或层级，discoverQgLayout 会在安装目录下做有限深度探测，
 * 只要仍能找到 qg_corpus.txt 就能以兼容模式连接；完全不同的布局则返回明确诊断，
 * 不会猜测性写入。用户也可通过 qg_library action=connect 显式保存自定义位置。
 */

const DB_DIR_NAMES = ['数据库', 'database', 'data', '资料库'];
const SKIP_SCAN_NAMES = new Set(['穷观学习.exe.WebView2', 'EBWebView', 'node_modules', '.git', '.hg', 'dsh_qionguan', '__pycache__', 'vendor']);
const layoutCache = new Map();
const OK_TTL_MS = 30000;
const MISS_TTL_MS = 2000;

function normalizeForCache(p) {
  return path.resolve(p).toLowerCase();
}

export function invalidateQgLocationCache() {
  layoutCache.clear();
}

export function expandUserPath(input) {
  let s = String(input ?? '').trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) s = s.slice(1, -1).trim();
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2));
  return s;
}

export function pluginStateFile() {
  const base = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(base, 'qionguan-learning', 'connection.json');
}

export function readPluginState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginStateFile(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writePluginState(patch) {
  const file = pluginStateFile();
  const next = { ...readPluginState(), ...patch, version: 1, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return next;
}

function readInstallInfo(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const version = /版本\s*[:：]\s*([^\r\n]+)/.exec(text)?.[1]?.trim() || null;
    const buildId = /Build ID\s*[:：]\s*([^\r\n]+)/.exec(text)?.[1]?.trim() || null;
    const installPath = /安装路径\s*[:：]\s*([^\r\n]+)/.exec(text)?.[1]?.trim() || null;
    return { version, buildId, installPath };
  } catch {
    return { version: null, buildId: null, installPath: null };
  }
}

function scanForFile(root, targetName, maxDepth) {
  const visited = new Set();
  const visit = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const ent of entries) {
      if (!ent.isFile() || ent.name.toLowerCase() !== targetName.toLowerCase()) continue;
      const candidate = path.join(dir, ent.name);
      try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* ignore */ }
    }
    if (depth >= maxDepth) return null;
    for (const ent of entries) {
      if (!ent.isDirectory() || SKIP_SCAN_NAMES.has(ent.name)) continue;
      const child = path.join(dir, ent.name);
      const key = normalizeForCache(child);
      if (visited.has(key)) continue;
      visited.add(key);
      const found = visit(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return visit(root, 0);
}

function findExe(root) {
  const direct = path.join(root, '穷观学习.exe');
  try { if (fs.statSync(direct).isFile()) return direct; } catch { /* ignore */ }
  try {
    for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
      if (!ent.isFile() || path.extname(ent.name).toLowerCase() !== '.exe') continue;
      if (/穷观|qiong.?guan/i.test(ent.name)) return path.join(root, ent.name);
    }
  } catch { /* ignore */ }
  return null;
}

function findSiblingFile(dbDir, root, name) {
  for (const candidate of [path.join(dbDir, name), path.join(root, name), path.join(root, '数据库', name)]) {
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* ignore */ }
  }
  return path.join(dbDir, name);
}

/** 检查一个目录是否是穷观学习安装/数据目录，返回布局信息或 null。 */
export function discoverQgLayout(home, options = {}) {
  if (!home) return null;
  let resolved;
  try { resolved = path.resolve(expandUserPath(home)); } catch { return null; }
  const cacheKey = normalizeForCache(resolved);
  const now = Date.now();
  if (!options.noCache) {
    const cached = layoutCache.get(cacheKey);
    if (cached && now - cached.at < (cached.layout ? OK_TTL_MS : MISS_TTL_MS)) return cached.layout;
  }
  let result = null;
  try {
    if (!fs.statSync(resolved).isDirectory()) {
      layoutCache.set(cacheKey, { layout: null, at: now });
      return null;
    }
    let corpus = null;
    for (const name of DB_DIR_NAMES) {
      const p = path.join(resolved, name, 'qg_corpus.txt');
      try { if (fs.statSync(p).isFile()) { corpus = p; break; } } catch { /* ignore */ }
    }
    if (!corpus) {
      try { if (fs.statSync(path.join(resolved, 'qg_corpus.txt')).isFile()) corpus = path.join(resolved, 'qg_corpus.txt'); } catch { /* ignore */ }
    }
    if (!corpus) corpus = scanForFile(resolved, 'qg_corpus.txt', 3);
    if (!corpus) {
      layoutCache.set(cacheKey, { layout: null, at: now });
      return null;
    }
    const dbDir = path.dirname(corpus);
    const isNamedDbDir = DB_DIR_NAMES.includes(path.basename(dbDir));
    const root = isNamedDbDir ? path.dirname(dbDir) : resolved;
    const subjects = findSiblingFile(dbDir, root, 'qg_subjects.txt');
    let installInfo = path.join(root, '安装信息.txt');
    try { if (!fs.statSync(installInfo).isFile()) installInfo = null; } catch { installInfo = null; }
    const info = installInfo ? readInstallInfo(installInfo) : { version: null, buildId: null, installPath: null };
    const exe = findExe(root) || (root !== resolved ? findExe(resolved) : null);
    const knownV1 = isNamedDbDir && path.basename(dbDir) === '数据库';
    result = {
      home: root,
      dbDir,
      corpus,
      subjects: fs.existsSync(subjects) ? subjects : null,
      installInfo,
      exe,
      version: info.version || null,
      buildId: info.buildId,
      layoutKind: knownV1 ? 'qionguan-v1' : 'compatible-files',
    };
  } catch {
    result = null;
  }
  layoutCache.set(cacheKey, { layout: result, at: Date.now() });
  return result;
}

function addCandidate(list, seen, value, source) {
  if (!value) return;
  let resolved;
  try { resolved = path.resolve(expandUserPath(String(value))); } catch { return; }
  const key = normalizeForCache(resolved);
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ path: resolved, source });
}

/** 按“用户显式连接 → 环境变量 → 工作目录 → 常见/便携位置 → 全盘常见目录”的顺序查找。 */
export function collectQgHomeCandidates(options = {}) {
  const out = [];
  const seen = new Set();
  const state = readPluginState();
  addCandidate(out, seen, state.qgHome, 'saved');
  addCandidate(out, seen, process.env.QG_HOME, 'env:QG_HOME');
  addCandidate(out, seen, process.env.QG_INSTALL_DIR, 'env:QG_INSTALL_DIR');

  let cwd = options.cwd || process.cwd();
  for (let i = 0; i < 4 && cwd; i++) {
    addCandidate(out, seen, cwd, 'cwd');
    addCandidate(out, seen, path.join(cwd, '穷观学习'), 'cwd');
    const parent = path.dirname(cwd);
    if (parent === cwd) break;
    cwd = parent;
  }

  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const profile = process.env.USERPROFILE || os.homedir();
  const programDirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean);
  for (const base of [local, path.join(local, 'Programs'), path.join(local, 'Programs', 'Common'), profile,
    path.join(profile, 'Desktop'), path.join(profile, 'Documents'), path.join(profile, 'Downloads'), path.join(profile, 'Apps')]) {
    if (base) addCandidate(out, seen, path.join(base, '穷观学习'), 'auto');
  }
  for (const pf of programDirs) addCandidate(out, seen, path.join(pf, '穷观学习'), 'auto');
  for (const base of [path.join(local, 'Programs'), path.join(profile, 'Desktop'), path.join(profile, 'Downloads'), path.join(profile, 'Apps')]) {
    try {
      let count = 0;
      for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
        if (!ent.isDirectory() || count++ > 200) continue;
        if (/穷观|qiong.?guan|qg.?learn/i.test(ent.name)) addCandidate(out, seen, path.join(base, ent.name), 'auto');
      }
    } catch { /* ignore */ }
  }
  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code++) {
      const drive = String.fromCharCode(code) + ':';
      try { if (!fs.existsSync(drive + '\\')) continue; } catch { continue; }
      for (const rel of ['穷观学习', 'Programs\\穷观学习', 'Apps\\穷观学习', 'Tools\\穷观学习', 'Program Files\\穷观学习', 'Program Files (x86)\\穷观学习']) {
        addCandidate(out, seen, drive + '\\' + rel, 'drive scan');
      }
    }
  }
  return out;
}

export function resolveQgHomeInfo(options = {}) {
  const candidates = collectQgHomeCandidates(options);
  for (const candidate of candidates) {
    const layout = discoverQgLayout(candidate.path, { noCache: options.noCache });
    if (layout) {
      return { home: layout.home, source: candidate.source, layout, candidates: candidates.map(c => c.path) };
    }
  }
  const error = new QgError(
    'QG_NOT_FOUND',
    '未找到穷观学习资料库（qg_corpus.txt）。可在对话中调用 qg_library action=connect 并传入穷观学习安装目录、数据库目录或 exe 路径；也可在启动 DSH 前设置 QG_HOME。已检查：' +
      candidates.slice(0, 16).map(c => c.path).join('；') + (candidates.length > 16 ? ' 等' : ''),
  );
  error.searched = candidates.map(c => c.path);
  throw error;
}

export function resolveQgHome(options = {}) {
  return resolveQgHomeInfo(options).home;
}

/** 把一个位置保存为显式连接（支持安装目录、数据库目录、qg_corpus.txt 路径或 exe 路径）。 */
export function connectQgHome(inputPath) {
  const raw = expandUserPath(inputPath);
  if (!raw) throw new QgError('PATH_REQUIRED', '请提供穷观学习安装目录、数据库目录或 exe 路径。');
  const abs = path.resolve(raw);
  const attempts = [];
  const push = p => { if (p && !attempts.some(x => normalizeForCache(x) === normalizeForCache(p))) attempts.push(p); };
  push(abs);
  try {
    if (fs.statSync(abs).isFile()) push(path.dirname(abs));
  } catch { /* path may not exist */ }
  push(path.dirname(abs));
  for (const candidate of attempts) {
    const layout = discoverQgLayout(candidate, { noCache: true });
    if (layout) {
      const previous = readPluginState();
      const changed = !!previous.qgHome && normalizeForCache(previous.qgHome) !== normalizeForCache(layout.home);
      const patch = { qgHome: layout.home };
      if (changed) patch.bridgePort = null;
      const state = writePluginState(patch);
      invalidateQgLocationCache();
      return { info: { home: layout.home, source: 'connected', layout, candidates: attempts }, state, connectedPath: abs };
    }
  }
  throw new QgError(
    'QG_PATH_INVALID',
    `在「${abs}」没有找到穷观学习的 qg_corpus.txt。请传入穷观学习安装目录（包含「数据库」子目录）、数据库目录，或穷观学习.exe 的路径。`,
  );
}

export function getQgPaths(home) {
  const layout = discoverQgLayout(home);
  if (!layout) throw new QgError('QG_LAYOUT_INVALID', `无法在「${home}」读取穷观学习资料库布局（缺少 qg_corpus.txt）。`);
  const metaDir = path.join(layout.dbDir, 'dsh_qionguan');
  return {
    home: layout.home,
    dbDir: layout.dbDir,
    corpus: layout.corpus,
    subjects: layout.subjects || path.join(layout.dbDir, 'qg_subjects.txt'),
    installInfo: layout.installInfo || path.join(layout.home, '安装信息.txt'),
    exe: layout.exe,
    version: layout.version || null,
    buildId: layout.buildId || null,
    layoutKind: layout.layoutKind,
    metaDir,
    indexFile: path.join(metaDir, 'uploads.json'),
    backupFile: path.join(metaDir, 'qg_corpus.before_dsh.bak'),
  };
}
