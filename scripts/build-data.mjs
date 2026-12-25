#!/usr/bin/env node
// Builds the site data from the public GitHub search API.
// Runs locally (no token) and in GitHub Actions (GITHUB_TOKEN, higher limits).
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUPS } from './lexicon.mjs';
import { CURATED } from './curated-ar.mjs';
import { SEED } from './seed.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = resolve(ROOT, '.cache');
const TOKEN = process.env.GITHUB_TOKEN || '';
const PER_CAT = Number(process.env.PER_CAT || 70);
const MIN_STARS = Number(process.env.MIN_STARS || 300);

export const CATS = [
  { id: 'dev',      ar: 'برمجة',           icon: '⌨️', queries: ['topic:programming stars:>3000', 'topic:developer-tools stars:>2000', 'topic:cli stars:>2000'] },
  { id: 'ai',       ar: 'ذكاء اصطناعي',     icon: '🤖', queries: ['topic:llm stars:>2000', 'topic:artificial-intelligence stars:>3000', 'topic:machine-learning stars:>5000'] },
  { id: 'docs',     ar: 'مستندات',          icon: '📄', queries: ['topic:pdf stars:>1000', 'topic:document stars:>400', 'topic:markdown stars:>3000', 'topic:office stars:>400'] },
  { id: 'design',   ar: 'تصميم',            icon: '🎨', queries: ['topic:design stars:>2000', 'topic:ui stars:>3000', 'topic:graphics stars:>800', 'topic:figma stars:>300'] },
  { id: 'media',    ar: 'فيديو وصوت',       icon: '🎬', queries: ['topic:video stars:>2000', 'topic:audio stars:>2000', 'topic:music stars:>3000', 'topic:ffmpeg stars:>200'] },
  { id: 'security', ar: 'أمان وخصوصية',     icon: '🔐', queries: ['topic:security stars:>3000', 'topic:privacy stars:>2000', 'topic:penetration-testing stars:>800', 'topic:cybersecurity stars:>2000'] },
  { id: 'apps',     ar: 'ألعاب وتطبيقات',   icon: '🎮', queries: ['topic:game stars:>3000', 'topic:android stars:>3000', 'topic:desktop-app stars:>800', 'topic:electron stars:>3000'] },
  { id: 'agent',    ar: 'وكلاء وMCP',       icon: '🧠', queries: ['topic:mcp stars:>200', 'topic:ai-agents stars:>300', 'topic:agent stars:>2000', 'topic:prompt-engineering stars:>1500'] },
  { id: 'infra',    ar: 'سيرفرات',          icon: '🖧', queries: ['topic:self-hosted stars:>2000', 'topic:devops stars:>3000', 'topic:docker stars:>2000', 'topic:kubernetes stars:>3000'] },
  { id: 'finance',  ar: 'محاسبة ومال',      icon: '💰', queries: ['topic:accounting stars:>80', 'topic:finance stars:>400', 'topic:invoice stars:>200', 'topic:bookkeeping stars:>30'] },
  { id: 'edu',      ar: 'تعليم',            icon: '📚', queries: ['topic:education stars:>1000', 'topic:learning stars:>2000', 'topic:tutorial stars:>2000', 'topic:course stars:>400'] },
  { id: 'productivity', ar: 'إنتاجية',      icon: '⚡', queries: ['topic:productivity stars:>2000', 'topic:note-taking stars:>800', 'topic:automation stars:>2000', 'topic:task-management stars:>400'] },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AR_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => AR_DIGITS[d] || d)
    .replace(AR_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// ---------- term -> concept group resolution ----------
const termMap = new Map();
GROUPS.forEach((group, i) => group.forEach((t) => termMap.set(normalize(t), i)));
const allTerms = [...termMap.keys()].filter((t) => t.length >= 3);
const groupCache = new Map();
function groupsForToken(tok) {
  if (groupCache.has(tok)) return groupCache.get(tok);
  const found = new Set();
  if (termMap.has(tok)) found.add(termMap.get(tok));
  if (tok.length >= 4) {
    for (const t of allTerms) {
      if (t.startsWith(tok) || (tok.length >= 5 && tok.startsWith(t))) { found.add(termMap.get(t)); if (found.size > 4) break; }
    }
  }
  const out = [...found];
  groupCache.set(tok, out);
  return out;
}

let lastCached = false;
async function searchOnce(query) {
  lastCached = false;
  const key = Buffer.from(query).toString('base64url').slice(0, 60);
  const cacheFile = resolve(CACHE, key + '.json');
  if (existsSync(cacheFile)) { lastCached = true; return JSON.parse(readFileSync(cacheFile, 'utf8')); }
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=100`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'opentools-data-builder',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      },
    });
    if (res.ok) {
      const json = await res.json();
      writeFileSync(cacheFile, JSON.stringify(json));
      return json;
    }
    const body = await res.text();
    const retryAfter = Number(res.headers.get('retry-after') || 0);
    const reset = Number(res.headers.get('x-ratelimit-reset') || 0);
    const waitMs = retryAfter ? retryAfter * 1000 : reset ? Math.max(5000, reset * 1000 - Date.now() + 2000) : 20000;
    console.error(`[warn] ${res.status} on "${query}" (attempt ${attempt + 1}); waiting ${Math.round(waitMs / 1000)}s :: ${body.slice(0, 160)}`);
    await sleep(Math.min(waitMs, 90000));
  }
  console.error(`[error] giving up on "${query}"`);
  return { items: [] };
}

async function getRepo(full) {
  const cacheFile = resolve(CACHE, 'repo-' + full.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json');
  if (existsSync(cacheFile)) { const c = JSON.parse(readFileSync(cacheFile, 'utf8')); return c && c.full_name ? c : null; }
  const res = await fetch(`https://api.github.com/repos/${full}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'opentools-data-builder',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
  });
  if (!res.ok) { writeFileSync(cacheFile, 'null'); return null; }
  const json = await res.json();
  writeFileSync(cacheFile, JSON.stringify(json));
  return json;
}

const BAD_DESC = /^(a |an )?(curated |awesome |list of )|curated list|awesome list|list of awesome|a list of resources|collection of links/i;

function keep(repo) {
  if (!repo || repo.archived || repo.fork || repo.disabled) return false;
  if (!repo.description || repo.description.trim().length < 12) return false;
  if (BAD_DESC.test(repo.description)) return false;
  if (repo.stargazers_count < MIN_STARS) return false;
  return true;
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(resolve(ROOT, 'data'), { recursive: true });

  const byCat = [];
  const seen = new Map(); // full_name -> {repo, cats:Set}
  const pace = TOKEN ? 2200 : 6500;

  for (const cat of CATS) {
    const items = [];
    for (const q of cat.queries) {
      const json = await searchOnce(q);
      const got = Array.isArray(json.items) ? json.items : [];
      console.log(`  ${cat.id} :: ${q} -> ${got.length}`);
      items.push(...got);
      if (!lastCached) await sleep(pace);
    }
    const uniq = new Map();
    for (const r of items) if (keep(r) && !uniq.has(r.full_name)) uniq.set(r.full_name, r);
    const top = [...uniq.values()].sort((a, b) => b.stargazers_count - a.stargazers_count).slice(0, PER_CAT);
    for (const r of top) {
      const rec = seen.get(r.full_name) || { repo: r, cats: [] };
      rec.cats.push(cat.id);
      seen.set(r.full_name, rec);
    }
    byCat.push({ cat, count: top.length });
    console.log(`[cat] ${cat.id}: ${top.length}`);
  }

  // ---------- curated seed ----------
  let seedOk = 0;
  const seedFail = [];
  for (const [catId, list] of Object.entries(SEED)) {
    if (!CATS.some((c) => c.id === catId)) continue;
    for (const raw of list) {
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(raw)) continue;
      const json = await getRepo(raw);
      if (!json || !json.full_name || !json.description) { seedFail.push(raw); continue; }
      const rec = seen.get(json.full_name);
      if (rec) { if (!rec.cats.includes(catId)) rec.cats.push(catId); continue; }
      seen.set(json.full_name, { repo: json, cats: [catId] });
      seedOk++;
    }
  }
  console.log(`[seed] +${seedOk} tools, ${seedFail.length} skipped${seedFail.length ? ': ' + seedFail.slice(0, 40).join(', ') : ''}`);

  // ---------- build outputs ----------
  const tools = [];
  const details = {};
  const catIndex = Object.fromEntries(CATS.map((c, i) => [c.id, i]));

  for (const { repo, cats } of seen.values()) {
    const topics = Array.isArray(repo.topics) ? repo.topics : [];
    const descTokens = normalize(repo.description).split(' ').slice(0, 45);
    const nameTokens = normalize(repo.name.replace(/[-_.]/g, ' ')).split(' ');
    const baseTokens = [...new Set([...nameTokens, ...topics.flatMap((t) => normalize(t).split(' ')), ...descTokens])];
    const arTerms = new Set();
    for (const tok of baseTokens) {
      if (tok.length < 3) continue;
      for (const gi of groupsForToken(tok)) {
        for (const term of GROUPS[gi]) if (/[\u0600-\u06FF]/.test(term)) arTerms.add(normalize(term));
        if (arTerms.size > 18) break;
      }
      if (arTerms.size > 18) break;
    }
    const kwTokens = new Set([...baseTokens, ...arTerms]);
    const kw = [...kwTokens].filter((t) => t.length > 1).join(' ').slice(0, 900);
    const fullName = repo.full_name;
    const catId = cats[0];
    tools.push({
      f: fullName,
      s: repo.stargazers_count,
      c: catIndex[catId],
      k: kw,
      x: cats.map((c) => catIndex[c]),
    });
    details[fullName] = {
      d: repo.description || '',
      ar: CURATED[fullName] || '',
      u: (repo.pushed_at || repo.updated_at || '').slice(0, 10),
      t: topics.slice(0, 8).join(' '),
      l: repo.language || '',
    };
  }

  tools.sort((a, b) => b.s - a.s);
  const gen = new Date().toISOString().slice(0, 10);
  const search = {
    v: 1,
    gen,
    cats: CATS.map((c) => [c.id, c.ar, c.icon]),
    lex: GROUPS,
    t: tools,
  };
  writeFileSync(resolve(ROOT, 'data/search.json'), JSON.stringify(search));
  writeFileSync(resolve(ROOT, 'data/details.json'), JSON.stringify({ v: 1, gen, d: details }));

  const sSize = (readFileSync(resolve(ROOT, 'data/search.json')).length / 1024).toFixed(0);
  const dSize = (readFileSync(resolve(ROOT, 'data/details.json')).length / 1024).toFixed(0);
  console.log(`\n[done] ${tools.length} tools, ${CATS.length} categories, search.json ${sSize} KB, details.json ${dSize} KB`);

  // print the biggest repos so curated Arabic descriptions can be written
  if (process.env.PRINT_TOP) {
    for (const cat of CATS) {
      const list = tools.filter((t) => t.c === catIndex[cat.id]).slice(0, 45);
      console.log(`\n## ${cat.ar} (${cat.id})`);
      console.log(list.map((t) => `${t.f} (${Math.round(t.s / 1000)}k)${details[t.f].ar ? ' *' : ''}`).join('\n'));
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
