// Approved knowledge retrieval (plan section 5.4 "business-approved knowledge only"). The agent answers a policy question only from an article a
// person of the business approved. Retrieval is lexical (BM25 on stemmed Bangla words, with a character-trigram assist for spelling variants), which is
// deterministic, needs no network, and can be explained to the business: an answer always points at the article it came from. A weak match returns nothing,
// and "nothing" means the agent offers a person instead of guessing.

import { contentTokens, foldVariants, normalizeBangla, stem } from './bangla-text.mjs';

export const KNOWLEDGE_LIMITS = Object.freeze({ maxArticles: 200, maxTitle: 120, maxBody: 2000, maxKeywords: 12, chunkChars: 260 });

/** Split an article into answer-sized pieces at sentence ends. A piece is what the agent may read out. */
export function chunkArticle(body, max = KNOWLEDGE_LIMITS.chunkChars) {
  const sentences = String(body ?? '').split(/(?<=[।?!.])\s+/).map((s) => s.trim()).filter(Boolean);
  const chunks = []; let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length > max && cur) { chunks.push(cur.trim()); cur = s; } else cur = `${cur} ${s}`.trim();
  }
  if (cur) chunks.push(cur.trim());
  return chunks.length ? chunks : [String(body ?? '').trim()].filter(Boolean);
}

const trigrams = (t) => { const s = `  ${t} `; const out = new Set(); for (let i = 0; i + 3 <= s.length; i += 1) out.add(s.slice(i, i + 3)); return out; };
const queryTokens = (text) => contentTokens(foldVariants(text));

/**
 * @param {{ id: string, title: string, body: string, category?: string, keywords?: string[] }[]} articles  only approved articles may be passed
 */
export function buildIndex(articles) {
  const docs = [];
  for (const a of articles) {
    const chunks = chunkArticle(a.body);
    chunks.forEach((text, i) => {
      const words = [...contentTokens(foldVariants(text)), ...contentTokens(foldVariants(a.title)).map((t) => t), ...(a.keywords ?? []).flatMap((k) => queryTokens(k))];
      const titleWords = new Set([...contentTokens(foldVariants(a.title)), ...(a.keywords ?? []).flatMap((k) => queryTokens(k))]);
      docs.push({ articleId: a.id, title: a.title, category: a.category ?? null, chunk: i, text, words, titleWords, tf: words.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map()), grams: trigrams(normalizeBangla(`${a.title} ${text}`)) });
    });
  }
  const df = new Map();
  for (const d of docs) for (const w of new Set(d.words)) df.set(w, (df.get(w) ?? 0) + 1);
  const avgLen = docs.length ? docs.reduce((n, d) => n + d.words.length, 0) / docs.length : 1;
  return { docs, df, avgLen, size: docs.length };
}

/**
 * @returns {{ articleId: string, title: string, chunk: number, text: string, score: number }[]} best first; empty when nothing matches well enough
 */
export function search(index, query, { k = 3, minScore = 0.34 } = {}) {
  const q = queryTokens(query);
  if (!q.length || !index.size) return [];
  const qGrams = trigrams(normalizeBangla(query));
  const k1 = 1.4; const b = 0.75; const N = index.size;
  const scored = index.docs.map((d) => {
    let bm = 0; let hits = 0;
    for (const term of new Set(q)) {
      const f = d.tf.get(term) ?? 0; if (!f) continue;
      hits += 1;
      const idf = Math.log(1 + (N - (index.df.get(term) ?? 0) + 0.5) / ((index.df.get(term) ?? 0) + 0.5));
      bm += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.words.length / index.avgLen)))) * (d.titleWords.has(term) ? 1.35 : 1);
    }
    let inter = 0; for (const g of qGrams) if (d.grams.has(g)) inter += 1;
    const gramShare = qGrams.size ? inter / qGrams.size : 0;
    const coverage = hits / new Set(q).size;
    const norm = bm / (bm + 2.5);
    // the share of query words found matters most: one stray word must not pass for an answer
    const score = Math.round((norm * 0.6 * (0.4 + 0.6 * coverage) + gramShare * 0.25 * coverage + coverage * 0.15 * (hits >= 2 ? 1 : 0.4)) * 1000) / 1000;
    return { articleId: d.articleId, title: d.title, chunk: d.chunk, text: d.text, score, hits };
  }).filter((r) => r.hits > 0 && r.score >= minScore).sort((a, b) => b.score - a.score);
  const seen = new Set(); const out = [];
  for (const r of scored) { if (seen.has(r.articleId) && out.length >= 1) continue; seen.add(r.articleId); out.push({ articleId: r.articleId, title: r.title, chunk: r.chunk, text: r.text, score: r.score }); if (out.length >= k) break; }
  return out;
}

export { stem };
