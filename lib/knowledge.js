import fs from 'node:fs';
import zlib from 'node:zlib';
import { subjectByKey } from './subjects.js';

let knowledgeCache = null;

export function loadKnowledgeIndex() {
  if (knowledgeCache) return knowledgeCache;
  const file = new URL('../data/knowledge.json.gz', import.meta.url);
  const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  knowledgeCache = parsed;
  return parsed;
}

export function knowledgeSummary() {
  const data = loadKnowledgeIndex();
  return data.subjects.map(s => ({ key: s.key, name: s.subjectName, short: s.short, points: s.points.length }));
}

function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [...new Set(s.split(/[\s,，、;；。.!?！？:：/\\|]+/).filter(Boolean))].slice(0, 12);
  const bigrams = [];
  for (const token of tokens) {
    for (const run of token.match(/[\u3400-\u9fff]+/g) || []) {
      if (run.length < 3) continue;
      for (let i = 0; i + 2 <= run.length; i++) {
        const g = run.slice(i, i + 2);
        if (!bigrams.includes(g)) bigrams.push(g);
      }
    }
  }
  return { tokens, bigrams: bigrams.slice(0, 120) };
}

function scorePoint(point, tokens, bigrams) {
  const name = point.name.toLowerCase();
  const keywords = (point.keywords || []).join(' ').toLowerCase();
  const boardName = (point.boardName || point.board || '').toLowerCase();
  const content = (point.content || '').toLowerCase();
  let score = 0;
  let matched = 0;
  for (const token of tokens) {
    let hit = false;
    if (name.includes(token)) { score += 18; hit = true; }
    if (keywords.includes(token)) { score += 9; hit = true; }
    if (boardName.includes(token)) { score += 4; hit = true; }
    if (content.includes(token)) { score += 2; hit = true; }
    if (hit) matched++;
  }
  let bigramHits = 0;
  for (const g of bigrams) {
    if (name.includes(g)) { score += 5; bigramHits++; }
    else if (keywords.includes(g)) { score += 2.5; bigramHits++; }
    else if (content.includes(g)) { score += 0.6; bigramHits++; }
  }
  const needed = Math.max(1, Math.min(3, Math.ceil(bigrams.length * 0.12)));
  if (!matched && bigramHits < needed) return 0;
  if (!matched && bigrams.length && bigramHits < needed) return 0;
  score += (point.importance || 0) * 3 + (point.core || 0) * 0.5;
  return score;
}

/**
 * 在穷观内嵌知识云中查找与主题相关的知识点。
 * subjectKey 为空时会跨学科搜索，结果按学科内得分排序。
 */
export function searchKnowledgePoints(topic, subjectKey = null, limit = 5) {
  const data = loadKnowledgeIndex();
  const { tokens, bigrams } = tokenize(topic);
  if (!tokens.length) return [];
  const out = [];
  for (const subject of data.subjects) {
    if (subjectKey && subject.key !== subjectKey) continue;
    const scored = [];
    for (const point of subject.points) {
      const score = scorePoint(point, tokens, bigrams);
      if (score > 0) scored.push({ point, score });
    }
    scored.sort((a, b) => b.score - a.score || (b.point.importance || 0) - (a.point.importance || 0) || (a.point.name || '').localeCompare(b.point.name || '', 'zh'));
    for (const { point, score } of scored.slice(0, limit)) {
      const subjectInfo = subjectByKey(subject.key);
      out.push({
        subjectKey: subject.key,
        subjectName: subject.subjectName || subjectInfo?.name || subject.key,
        subjectShort: subject.short || subjectInfo?.short || subject.name,
        id: point.id,
        name: point.name,
        board: point.board,
        boardName: point.boardName || point.board,
        importance: point.importance,
        core: point.core,
        keywords: point.keywords || [],
        content: point.content || '',
        score: Math.round(score * 100) / 100,
      });
    }
  }
  out.sort((a, b) => b.score - a.score || b.importance - a.importance || a.name.localeCompare(b.name, 'zh'));
  return out.slice(0, limit);
}

/** 不按查询词，直接返回某学科的重要知识点（用于兜底）。 */
export function importantKnowledgePoints(subjectKey, limit = 5) {
  const data = loadKnowledgeIndex();
  const subject = data.subjects.find(s => s.key === subjectKey);
  if (!subject) return [];
  return subject.points
    .slice()
    .sort((a, b) => (b.importance || 0) - (a.importance || 0) || (b.core || 0) - (a.core || 0))
    .slice(0, limit)
    .map(p => ({
      subjectKey: subject.key,
      subjectName: subject.subjectName,
      subjectShort: subject.short,
      id: p.id,
      name: p.name,
      board: p.board,
      boardName: p.boardName || p.board,
      importance: p.importance,
      core: p.core,
      keywords: p.keywords || [],
      content: p.content || '',
      score: 0,
    }));
}

export function getKnowledgeSubject(subjectKey) {
  const data = loadKnowledgeIndex();
  const subject = data.subjects.find(s => s.key === subjectKey);
  if (!subject) return null;
  return {
    key: subject.key,
    subjectName: subject.subjectName,
    short: subject.short,
    boards: subject.boards || [],
  };
}

/** 按 id 或名称查找穷观知识点；用于错题本 pointId 与知识点制作时的引用。 */
export function findKnowledgePoint(subjectKey, ref) {
  if (!ref) return null;
  const data = loadKnowledgeIndex();
  const subject = data.subjects.find(s => s.key === subjectKey);
  if (!subject) return null;
  const needle = String(ref).trim().toLowerCase();
  const exact = subject.points.find(p => String(p.id).toLowerCase() === needle || String(p.name).toLowerCase() === needle);
  if (exact) return { ...exact, subjectKey: subject.key, subjectName: subject.subjectName, subjectShort: subject.short };
  return null;
}
