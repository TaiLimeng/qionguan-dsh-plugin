export class QgError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'QgError';
    this.code = code;
  }
}

export const SUBJECTS = Object.freeze({
  math: {
    key: 'math',
    name: '高中数学',
    short: '数学',
    aliases: ['math', 'maths', 'mathematics', '数学', '高中数学'],
    hints: ['数学', '函数', '导数', '方程', '不等式', '三角函数', '数列', '圆锥曲线', '椭圆', '双曲线', '抛物线', '立体几何', '概率', '统计', '向量', '复数', '集合', '极限', '积分', '二项式', '排列组合'],
  },
  physics: {
    key: 'physics',
    name: '高中物理',
    short: '物理',
    aliases: ['physics', '物理', '高中物理'],
    hints: ['物理', '力学', '运动学', '牛顿', '加速度', '电场', '磁场', '电阻', '电压', '电动势', '功率', '波动', '光学', '动量', '能量守恒', '圆周运动', '万有引力', '电磁感应'],
  },
  chem: {
    key: 'chem',
    name: '高中化学',
    short: '化学',
    aliases: ['chem', 'chemistry', '化学', '高中化学'],
    hints: ['化学', '氧化还原', '离子', '分子', '原子', '元素周期', '化合物', '溶液', '有机化学', '电解质', '化学平衡', '电离平衡', '水解', '质量守恒', '反应热', '原电池', '电解池'],
  },
  bio: {
    key: 'bio',
    name: '高中生物',
    short: '生物',
    aliases: ['bio', 'biology', '生物', '高中生物'],
    hints: ['生物', '细胞', '基因', '遗传', '蛋白质', '核酸', 'DNA', 'RNA', '代谢', '光合作用', '呼吸作用', '生态系统', '激素', '免疫', '减数分裂', '有丝分裂', '稳态'],
  },
  eng: {
    key: 'eng',
    name: '高中英语',
    short: '英语',
    aliases: ['eng', 'english', '英语', '高中英语'],
    hints: ['英语', 'english', '单词', '词汇', '语法', '阅读理解', '完形填空', '语法填空', '书面表达', '读后续写', '时态', '从句', '非谓语', '情态动词'],
  },
  chinese: {
    key: 'chinese',
    name: '高中语文',
    short: '语文',
    aliases: ['chinese', 'cn', '语文', '高中语文'],
    hints: ['语文', '文言文', '古诗词', '古代诗歌', '名篇名句', '默写', '作文', '病句', '成语', '现代文阅读', '语言文字运用'],
  },
});

const BY_ALIAS = new Map();
for (const subject of Object.values(SUBJECTS)) {
  for (const alias of [subject.key, subject.name, subject.short, ...subject.aliases]) {
    BY_ALIAS.set(String(alias).toLowerCase(), subject);
  }
}

export function resolveSubject(input) {
  if (input == null) return null;
  const key = String(input).trim().toLowerCase().replace(/\s+/g, '');
  if (!key || key === 'auto' || key === 'all' || key === 'general' || key === '通用' || key === '全部') return null;
  return BY_ALIAS.get(key) || null;
}

export function subjectByKey(key) {
  return SUBJECTS[key] || null;
}

export function subjectByShort(short) {
  for (const subject of Object.values(SUBJECTS)) {
    if (subject.short === short || subject.key === short) return subject;
  }
  return null;
}

export function inferSubjectFromText(text) {
  const s = String(text || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const subject of Object.values(SUBJECTS)) {
    let score = 0;
    for (const hint of subject.hints) {
      const h = hint.toLowerCase();
      if (s.includes(h)) score += h.length >= 4 ? 3 : 2;
    }
    if (score > bestScore) {
      best = subject;
      bestScore = score;
    }
  }
  return best;
}

/**
 * 穷观内嵌资料的路径约定：
 * - 五科真题/语文/...、五科真题/物理/... 直接带学科文件夹；
 * - 模拟题/2027届/数学/... 在学科段前后不带“高中”；
 * - zt/全卷解析、zt/版本2：数学、jyfs、yl、gs 属于数学档案；
 * - DSH 上传块使用 上传资料/<学科>/<id>/...
 */
export function subjectFromSource(source) {
  const s = String(source || '').replace(/\\/g, '/');
  const parts = s.split('/');
  if (parts[0] === '上传资料') {
    return subjectByShort(parts[1]) || null;
  }
  for (const subject of Object.values(SUBJECTS)) {
    if (parts.includes(subject.short)) return subject;
    if (s.includes('五科真题/' + subject.short + '/')) return subject;
  }
  for (const subject of Object.values(SUBJECTS)) {
    if (s.includes(subject.name) || s.includes('高中' + subject.short) || s.includes(subject.short + '高考')) return subject;
  }
  if (s.startsWith('zt/全卷解析/') || s.startsWith('zt/版本2：数学') || s.startsWith('jyfs/') || s.startsWith('yl/') || s.startsWith('gs/') || s.startsWith('模拟题/')) {
    return SUBJECTS.math;
  }
  return null;
}

export const TYPES = Object.freeze({
  single: { key: 'single', jsonType: '单选', label: '单选题', engLabel: '阅读理解(单选)' },
  multi: { key: 'multi', jsonType: '多选', label: '多选题', engLabel: '多选题' },
  blank: { key: 'blank', jsonType: '填空', label: '填空题', engLabel: '语法填空' },
  essay: { key: 'essay', jsonType: '解答', label: '解答大题', engLabel: '书面表达' },
});

export function normalizeType(input) {
  const key = String(input || 'single').trim().toLowerCase();
  return TYPES[key] || null;
}

/** 接受插件 key、穷观 jsonType（单选/多选/填空/解答）或题型显示名。 */
export function canonicalType(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  for (const [key, type] of Object.entries(TYPES)) {
    if (lower === key || raw === type.jsonType || raw === type.label || raw === type.engLabel || raw === type.jsonType + '题') return key;
  }
  if (raw === '解答题' || raw === '解答题/大题') return 'essay';
  if (raw === '选择题') return 'single';
  return null;
}

export function typeLabel(typeKey, subjectKey) {
  const type = TYPES[typeKey];
  if (!type) return String(typeKey);
  return subjectKey === 'eng' ? type.engLabel : type.label;
}

export const DIFFICULTY_LABELS = Object.freeze({
  1: '最基础送分题',
  2: '基础巩固',
  3: '中档题',
  4: '偏难综合',
  5: '压轴难度',
});

export function difficultyLabel(level) {
  return DIFFICULTY_LABELS[level] || '中档题';
}

export function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
