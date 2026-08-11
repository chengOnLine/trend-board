import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import * as cheerio from 'cheerio';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile, exec } from 'child_process';
import { promisify } from 'util';
import { createHash } from 'crypto';
import { aiConfigured, chunkText, looksChinese, translateText } from './lib/llm.js';
import https from 'https';
import http from 'http';

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';

app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({ limit: '2mb' }));

// --- In-memory cache ---
const cache = new Map();
const TTL = { trending: 600000, repo: 1800000, starHistory: 3600000, readmeSummary: 1800000, readmeFull: 3600000, translate: 86400000 };

function getCache(key) {
  const item = cache.get(key);
  if (item && Date.now() - item.ts < item.ttl) return item.data;
  if (item) cache.delete(key);
  return null;
}

function getCacheTs(key) {
  const item = cache.get(key);
  return item ? item.ts : null;
}

function setCache(key, data, ttl) {
  cache.set(key, { data, ts: Date.now(), ttl });
}

// --- 翻译缓存与辅助 ---
function hashText(text) {
  return createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

function getTranslation(text) {
  return getCache(`translate:${hashText(text)}`);
}

function setTranslation(text, translated) {
  setCache(`translate:${hashText(text)}`, translated, TTL.translate);
}

async function safeTranslate(text) {
  if (!text) return null;
  const cached = getTranslation(text);
  if (cached != null) return cached;
  if (looksChinese(text)) return null; // 已中文不调 AI
  try {
    const translated = await translateText(text);
    setTranslation(text, translated);
    return translated;
  } catch (err) {
    console.error(`[translate] ${err.code || 'ERROR'}: ${err.message}`);
    return null;
  }
}

async function mapLimit(items, limit, fn) {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      try { await fn(items[i], i); } catch (err) { console.error('[mapLimit]', err.message); }
    }
  });
  await Promise.all(workers);
}

// --- Fetch helpers ---

// --- Robust fetch with retries and timeout ---

async function fetchWithRetry(url, options = {}, { retries = 3, timeout = 30000, label = 'fetch' } = {}) {
  let lastError;
  for (let i = 0; i < retries; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      return response;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      const isLast = i === retries - 1;
      console.error(`[${label}] attempt ${i + 1}/${retries} failed:`, err.message, err.cause ? `(cause: ${err.cause})` : '');
      if (!isLast) {
        const delay = 1000 * Math.pow(2, i); // exponential backoff: 1s, 2s, 4s
        console.log(`[${label}] retrying in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

async function curlFetch(url, label = 'curl') {
  try {
    const { stdout } = await execFileAsync('curl', [
      '-s', '-L', '--max-time', '60',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      '-H', 'Accept: text/html,application/xhtml+xml',
      '-H', 'Accept-Language: en-US,en;q=0.5',
      url,
    ], { maxBuffer: 10 * 1024 * 1024 });
    console.log(`[${label}] curl fallback succeeded, length=${stdout.length}`);
    return stdout;
  } catch (err) {
    console.error(`[${label}] curl fallback failed:`, err.message);
    throw err;
  }
}

async function fetchTrendingHTML(since, language, isDevelopers) {
  const devPath = isDevelopers ? 'developers/' : '';
  const langPath = language || '';
  let url = `https://github.com/trending/${devPath}${langPath}`;
  const params = new URLSearchParams();
  if (since) params.set('since', since);
  if (params.toString()) url += '?' + params.toString();

  // Try Node.js fetch first
  try {
    const response = await fetchWithRetry(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    }, { retries: 2, timeout: 30000, label: isDevelopers ? 'github-devs' : 'github-repos' });

    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    return response.text();
  } catch (err) {
    // Fallback to curl (more reliable in this network environment)
    console.log(`[${isDevelopers ? 'github-devs' : 'github-repos'}] falling back to curl`);
    return curlFetch(url, isDevelopers ? 'github-devs-curl' : 'github-repos-curl');
  }
}

async function githubAPI(endpoint) {
  const url = `https://api.github.com${endpoint}`;
  const headers = { 'Accept': 'application/vnd.github+json' };
  if (GITHUB_TOKEN) headers['Authorization'] = `Bearer ${GITHUB_TOKEN}`;

  // Try Node.js fetch first
  try {
    const response = await fetchWithRetry(url, { headers }, { retries: 2, timeout: 20000, label: 'github-api' });
    if (response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      if (remaining === '0') throw new Error('GitHub API rate limit exceeded. Set GITHUB_TOKEN for higher limits.');
    }
    if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);
    return response.json();
  } catch (err) {
    // Fallback to curl
    console.log('[github-api] falling back to curl');
    const headerArgs = ['-H', `Accept: ${headers['Accept']}`];
    if (headers['Authorization']) headerArgs.push('-H', `Authorization: ${headers['Authorization']}`);
    const { stdout } = await execFileAsync('curl', [
      '-s', '-L', '--max-time', '60',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...headerArgs,
      url,
    ], { maxBuffer: 5 * 1024 * 1024 });
    return JSON.parse(stdout);
  }
}

// --- Parsers ---

function parseRepos(html) {
  const $ = cheerio.load(html);
  const repos = [];
  $('article.Box-row').each((i, el) => {
    const $el = $(el);
    if ($el.hasClass('d-flex')) return; // skip developer articles

    const h2 = $el.find('h2 a').first();
    const href = h2.attr('href') || '';
    const parts = href.replace(/^\//, '').split('/');
    const owner = parts[0];
    const repo = parts[1];
    if (!owner || !repo) return;

    const description = $el.find('p.col-9').text().trim();
    const language = $el.find('[itemprop="programmingLanguage"]').text().trim();
    const starsText = $el.find('a[href*="/stargazers"]').text().trim();
    const stars = parseInt(starsText.replace(/,/g, '')) || 0;
    const forksText = $el.find('a[href*="/forks"]').text().trim();
    const forks = parseInt(forksText.replace(/,/g, '')) || 0;
    const gainedText = $el.find('.float-sm-right').text().trim();
    const starsGained = parseInt(gainedText.replace(/[^0-9]/g, '')) || 0;

    const avatars = [];
    $el.find('img.avatar-user').each((j, img) => {
      const a = $(img).attr('alt') || '';
      if (a) avatars.push(a.replace('@', ''));
    });

    repos.push({
      rank: repos.length + 1,
      owner, repo,
      name: `${owner}/${repo}`,
      description, language,
      stars, forks, starsGained,
      contributors: avatars,
      url: `https://github.com/${owner}/${repo}`,
    });
  });
  return repos;
}

function parseDevelopers(html) {
  const $ = cheerio.load(html);
  const devs = [];
  $('article.Box-row.d-flex').each((i, el) => {
    const $el = $(el);
    const avatarImg = $el.find('img.avatar-user');
    const avatar = avatarImg.attr('src') || '';
    const nameLink = $el.find('h1.h3 a').first();
    const displayName = nameLink.text().trim();
    const href = nameLink.attr('href') || '';
    const username = href.replace(/^\//, '');

    const repoLink = $el.find('h1.h4 a').first();
    const repoHref = repoLink.attr('href') || '';
    const rp = repoHref.replace(/^\//, '').split('/');
    const repoDesc = $el.find('.f6.color-fg-muted.mt-1').last().text().trim();

    devs.push({
      rank: devs.length + 1,
      displayName, username, avatar,
      url: `https://github.com/${username}`,
      popularRepo: rp[1] || '',
      popularRepoOwner: rp[0] || '',
      popularRepoUrl: repoHref ? `https://github.com${repoHref}` : '',
      popularRepoDesc: repoDesc,
    });
  });
  return devs;
}

// --- Routes ---

app.get('/api/trending/repos', async (req, res) => {
  try {
    const { since = 'daily', language = '' } = req.query;
    const refresh = req.query.refresh === 'true';
    const cacheKey = `repos:${since}:${language}`;
    if (!refresh) {
      const cached = getCache(cacheKey);
      if (cached) return res.json({ data: cached, cached: true, lastUpdate: getCacheTs(cacheKey), aiEnabled: aiConfigured() });
    }

    const html = await fetchTrendingHTML(since, language, false);
    const repos = parseRepos(html);

    setCache(cacheKey, repos, TTL.trending);
    res.json({ data: repos, aiEnabled: aiConfigured(), lastUpdate: Date.now() });

    // 后台翻译描述，不阻塞响应。repos 与缓存同引用：翻译逐条完成后写入缓存，前端轮询即可取到 descZh。
    if (aiConfigured()) {
      mapLimit(repos, 2, async r => {
        if (r.description) r.descZh = await safeTranslate(r.description);
      }).catch((err) => console.error('[repos-translate]', err.message));
    }
  } catch (err) {
    console.error('[repos]', err.message, err.stack);
    res.status(500).json({ error: err.name === 'AbortError' ? 'Request to GitHub timed out, please retry' : err.message });
  }
});

app.get('/api/trending/developers', async (req, res) => {
  try {
    const { since = 'daily', language = '' } = req.query;
    const refresh = req.query.refresh === 'true';
    const cacheKey = `devs:${since}:${language}`;
    if (!refresh) {
      const cached = getCache(cacheKey);
      if (cached) return res.json({ data: cached, cached: true, lastUpdate: getCacheTs(cacheKey) });
    }

    const html = await fetchTrendingHTML(since, language, true);
    const devs = parseDevelopers(html);
    setCache(cacheKey, devs, TTL.trending);
    res.json({ data: devs, lastUpdate: Date.now() });
  } catch (err) {
    console.error('[developers]', err.message, err.stack);
    res.status(500).json({ error: err.name === 'AbortError' ? 'Request to GitHub timed out, please retry' : err.message });
  }
});

app.get('/api/languages', (req, res) => {
  res.json({
    data: [
      { value: '', label: 'All languages' },
      { value: 'javascript', label: 'JavaScript' },
      { value: 'typescript', label: 'TypeScript' },
      { value: 'python', label: 'Python' },
      { value: 'java', label: 'Java' },
      { value: 'go', label: 'Go' },
      { value: 'rust', label: 'Rust' },
      { value: 'c', label: 'C' },
      { value: 'cpp', label: 'C++' },
      { value: 'csharp', label: 'C#' },
      { value: 'ruby', label: 'Ruby' },
      { value: 'php', label: 'PHP' },
      { value: 'swift', label: 'Swift' },
      { value: 'kotlin', label: 'Kotlin' },
      { value: 'dart', label: 'Dart' },
      { value: 'scala', label: 'Scala' },
      { value: 'shell', label: 'Shell' },
      { value: 'html', label: 'HTML' },
      { value: 'css', label: 'CSS' },
      { value: 'vue', label: 'Vue' },
      { value: 'lua', label: 'Lua' },
      { value: 'julia', label: 'Julia' },
      { value: 'elixir', label: 'Elixir' },
      { value: 'zig', label: 'Zig' },
      { value: 'r', label: 'R' },
      { value: 'dart', label: 'Dart' },
      { value: 'jupyter-notebook', label: 'Jupyter Notebook' },
      { value: 'dockerfile', label: 'Dockerfile' },
      { value: 'makefile', label: 'Makefile' },
    ]
  });
});

app.get('/api/repo/:owner/:repo', async (req, res) => {
  try {
    const { owner, repo } = req.params;
    const cacheKey = `repo:${owner}:${repo}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json({ data: cached, cached: true });

    const d = await githubAPI(`/repos/${owner}/${repo}`);
    const daysSincePush = Math.max(0, Math.floor((Date.now() - new Date(d.pushed_at).getTime()) / 86400000));
    const activityScore = Math.min(100, Math.round(
      100 / (1 + daysSincePush * 0.08) +
      Math.min(30, d.stargazers_count / 500) +
      Math.min(20, d.forks_count / 50) +
      (d.open_issues_count > 0 ? 10 : 0)
    ));

    const result = {
      name: d.name,
      fullName: d.full_name,
      description: d.description,
      stars: d.stargazers_count,
      forks: d.forks_count,
      watchers: d.subscribers_count,
      openIssues: d.open_issues_count,
      language: d.language,
      license: d.license?.spdx_id || null,
      topics: d.topics || [],
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      pushedAt: d.pushed_at,
      homepage: d.homepage,
      url: d.html_url,
      size: d.size,
      defaultBranch: d.default_branch,
      daysSincePush,
      activityScore,
    };

    setCache(cacheKey, result, TTL.repo);
    res.json({ data: result });
  } catch (err) {
    console.error('[repo]', err.message, err.stack);
    res.status(500).json({ error: err.name === 'AbortError' ? 'Request to GitHub timed out, please retry' : err.message });
  }
});

function summarizeReadme(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~|]+/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&middot;|&bull;|&#183;|&#8226;/gi, '·')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

// --- 中文 README 检测 ---

function chineseReadmeRank(name) {
  const n = String(name || '').toLowerCase();
  if (!/^readme(?=\W|_|$)/i.test(n)) return -1;                 // 不是 README 文件
  if (/中文|简体|zh[._-]?cn|zh[._-]?hans/.test(n)) return 0;    // 最优先
  if (/zh/.test(n)) return 1;
  if (/cn/.test(n)) return 2;
  if (/chinese/.test(n)) return 3;
  return -1;
}

async function findChineseReadme(owner, repo, excludeName = '') {
  let entries;
  try {
    entries = await githubAPI(`/repos/${owner}/${repo}/contents/`);
  } catch {
    return null; // 列取失败 → 视为无中文版
  }
  if (!Array.isArray(entries)) return null;
  const zhEntry = entries
    .filter((e) => e.type === 'file')
    .map((e) => ({ e, rank: chineseReadmeRank(e.name) }))
    .filter((x) => x.rank >= 0 && x.e.name !== excludeName)
    .sort((a, b) => a.rank - b.rank)[0];
  if (!zhEntry) return null;
  try {
    const file = await githubAPI(`/repos/${owner}/${repo}/contents/${encodeURIComponent(zhEntry.e.name)}`);
    if (!file?.content) return null;
    return {
      name: file.name,
      markdown: Buffer.from(file.content, 'base64').toString('utf8'),
    };
  } catch {
    return null;
  }
}

app.get('/api/repo/:owner/:repo/readme', async (req, res) => {
  try {
    const { owner, repo } = req.params;
    const mode = req.query.mode === 'summary' ? 'summary' : 'full';
    const cacheKey = `readme:${owner}:${repo}:${mode}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json({ data: cached, cached: true });

    const response = await githubAPI(`/repos/${owner}/${repo}/readme`);
    if (!response?.content) {
      return res.status(404).json({ error: 'README not found' });
    }

    const zh = await findChineseReadme(owner, repo, response?.name || '');
    const defaultIsChinese = chineseReadmeRank(response?.name) >= 0; // 默认 README 自身就是中文命名
    const isChinese = Boolean(zh) || defaultIsChinese;
    const markdown = Buffer.from(response.content, 'base64').toString('utf8');
    const zhMarkdown = zh ? zh.markdown : (defaultIsChinese ? markdown : null);
    const summary = summarizeReadme(isChinese ? zhMarkdown : markdown);
    const payload = mode === 'summary'
      ? {
          summary,
          summaryZh: isChinese ? null : (aiConfigured() ? await safeTranslate(summary) : null),
          isChinese,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
        }
      : {
          markdown,
          markdownZh: zhMarkdown,
          isChinese,
          name: response.name || null,
          path: response.path || null,
          htmlUrl: response.html_url || `https://github.com/${owner}/${repo}#readme`,
          defaultBranch: response.default_branch || null,
        };

    payload.aiEnabled = aiConfigured();
    setCache(cacheKey, payload, mode === 'summary' ? TTL.readmeSummary : TTL.readmeFull);
    res.json({ data: payload });
  } catch (err) {
    console.error('[readme]', err.message, err.stack);
    const isNotFound = /404|not found/i.test(err.message);
    const isRateLimit = /rate limit/i.test(err.message);
    res.status(isNotFound ? 404 : isRateLimit ? 429 : 500).json({
      error: isNotFound
        ? 'README not found'
        : err.name === 'AbortError'
          ? 'Request to GitHub timed out, please retry'
          : err.message,
    });
  }
});

app.post('/api/translate', async (req, res) => {
  try {
    if (!aiConfigured()) {
      return res.status(503).json({ code: 'AI_NOT_CONFIGURED', error: 'AI 未配置：请在 .env 中填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID' });
    }
    const text = String(req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'text 不能为空' });
    if (text.length > 60000) return res.status(400).json({ error: 'text 过长（上限 60000 字符）' });

    const cached = getTranslation(text);
    if (cached != null) return res.json({ data: cached, cached: true });

    const chunks = chunkText(text);
    const translatedChunks = [];
    for (const chunk of chunks) {
      const t = await safeTranslate(chunk);
      translatedChunks.push(t != null ? t : chunk); // 单块失败留原文
    }
    const translated = translatedChunks.join('\n');
    setTranslation(text, translated);
    res.json({ data: translated });
  } catch (err) {
    console.error('[translate]', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/repo/:owner/:repo/star-history', async (req, res) => {
  try {
    const { owner, repo } = req.params;
    const cacheKey = `stars:${owner}:${repo}`;
    const cached = getCache(cacheKey);
    if (cached) return res.json({ data: cached, cached: true });

    // Try star-history.com API
    try {
      const response = await fetchWithRetry(
        `https://star-history.com/api/star-history-api?repo=${owner}/${repo}`,
        { headers: { 'Accept': 'application/json' } },
        { retries: 2, timeout: 15000, label: 'star-history' }
      );
      if (response.ok) {
        const text = await response.text();
        try {
          const data = JSON.parse(text);
          if (Array.isArray(data) && data.length > 0) {
            setCache(cacheKey, data, TTL.starHistory);
            return res.json({ data });
          }
        } catch { /* fall through */ }
      }
    } catch (e) {
      console.error('[star-history] API failed:', e.message);
    }

    // Fallback: current count from GitHub API
    try {
      const repoData = await githubAPI(`/repos/${owner}/${repo}`);
      const fallback = [{ date: new Date().toISOString().split('T')[0], starNum: repoData.stargazers_count }];
      setCache(cacheKey, fallback, TTL.starHistory);
      return res.json({ data: fallback, note: 'Showing current star count only (full history unavailable)' });
    } catch {
      res.json({ data: [], error: 'Star history unavailable' });
    }
  } catch (err) {
    console.error('[star-history]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// =====================
// Chinese Platform Hot Lists
// =====================

const PLATFORMS = [
  { id: 'weibo', title: '微博', subtitle: '热搜榜', color: '#e6162d' },
  { id: 'zhihu', title: '知乎', subtitle: '热榜', color: '#0084ff' },
  { id: 'bilibili', title: '哔哩哔哩', subtitle: '热门', color: '#fb7299' },
  { id: 'baidu', title: '百度', subtitle: '热搜', color: '#306cff' },
  { id: 'toutiao', title: '今日头条', subtitle: '热榜', color: '#ff5722' },
  { id: 'douyin', title: '抖音', subtitle: '热榜', color: '#161823' },
  { id: 'juejin', title: '稀土掘金', subtitle: '文章榜', color: '#1e80ff' },
  { id: 'ithome', title: 'IT之家', subtitle: '热榜', color: '#d9262c' },
  { id: 'sspai', title: '少数派', subtitle: '热榜', color: '#d33a31' },
  { id: '36kr', title: '36氪', subtitle: '热榜', color: '#4285f4' },
  { id: 'huxiu', title: '虎嗅', subtitle: '24小时', color: '#ff6236' },
  { id: 'thepaper', title: '澎湃新闻', subtitle: '热榜', color: '#ea413c' },
];

const TTL_HOT = 300000; // 5 min cache for hot lists

// --- Direct curl JSON fetcher (bypasses Node.js fetch entirely) ---
async function curlJSON(url, headers = {}, label = 'curl-json') {
  const hasUA = Object.keys(headers).some(k => k.toLowerCase() === 'user-agent');
  const headerArgs = [];
  for (const [k, v] of Object.entries(headers)) {
    headerArgs.push('-H', `${k}: ${v}`);
  }
  const curlArgs = [
    '-s', '-L', '--max-time', '60',
    '-H', 'Accept: application/json, text/plain, */*',
    '-H', 'Accept-Language: zh-CN,zh;q=0.9,en;q=0.5',
  ];
  if (!hasUA) {
    curlArgs.push('-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
  }
  curlArgs.push(...headerArgs, url);
  const { stdout } = await execFileAsync('curl', curlArgs, { maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout);
}

// --- Generic JSON fetcher with curl fallback ---
async function fetchJSON(url, headers = {}, label = 'fetch-json') {
  try {
    const response = await fetchWithRetry(url, { headers }, { retries: 2, timeout: 20000, label });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.log(`[${label}] falling back to curl`);
    return curlJSON(url, headers, label);
  }
}

// --- Generic HTML fetcher with curl fallback ---
async function fetchHTML(url, headers = {}, label = 'fetch-html') {
  try {
    const response = await fetchWithRetry(url, { headers }, { retries: 2, timeout: 20000, label });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } catch (err) {
    console.log(`[${label}] falling back to curl`);
    const headerArgs = [];
    for (const [k, v] of Object.entries(headers)) {
      headerArgs.push('-H', `${k}: ${v}`);
    }
    const { stdout } = await execFileAsync('curl', [
      '-s', '-L', '--max-time', '60',
      '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      ...headerArgs,
      url,
    ], { maxBuffer: 10 * 1024 * 1024 });
    return stdout;
  }
}

// --- Node.js native HTTPS POST (avoids all Windows cmd.exe quoting issues) ---
function nodeHttpPost(urlStr, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const bodyStr = JSON.stringify(body);
    const allHeaders = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyStr),
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      ...headers,
    };
    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers: allHeaders,
    };
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`Invalid JSON response: ${data.substring(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('Request timed out')); });
    req.write(bodyStr);
    req.end();
  });
}

// --- Direct curl JSON POST (uses Node.js https module, not curl) ---
async function curlJSONPost(url, body, headers = {}, label = 'curl-post') {
  console.log(`[${label}] using node https POST`);
  return nodeHttpPost(url, body, headers);
}

// --- Generic JSON POST fetcher with curl fallback ---
async function fetchJSONPost(url, body, headers = {}, label = 'fetch-post') {
  const bodyStr = JSON.stringify(body);
  const allHeaders = { 'Content-Type': 'application/json', ...headers };
  try {
    const response = await fetchWithRetry(url, {
      method: 'POST',
      headers: allHeaders,
      body: bodyStr,
    }, { retries: 2, timeout: 20000, label });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.log(`[${label}] falling back to curl POST`);
    return curlJSONPost(url, body, headers, label);
  }
}

// --- Platform fetchers ---
const platformFetchers = {
  async weibo() {
    const data = await fetchJSON('https://weibo.com/ajax/side/hotSearch', {
      'Referer': 'https://weibo.com/',
    }, 'weibo');
    const list = data?.data?.realtime || [];
    return list.map((v, i) => ({
      title: v.word || v.word_scheme || `热搜${i + 1}`,
      desc: v.note || v.word_scheme || '',
      hot: v.num || 0,
      tag: v.label_name || '',
      url: `https://s.weibo.com/weibo?q=${encodeURIComponent(v.word || '')}`,
      mobileUrl: `https://s.weibo.com/weibo?q=${encodeURIComponent(v.word || '')}`,
    }));
  },

  async zhihu() {
    const data = await fetchJSON('https://api.zhihu.com/topstory/hot-lists/total?limit=50', {}, 'zhihu');
    const list = data?.data || [];
    return list.map(v => {
      const target = v.target || {};
      const questionId = (target.url || '').split('/').pop();
      return {
        title: target.title || '',
        desc: target.excerpt || '',
        hot: parseFloat((v.detail_text || '0').split(' ')[0]) * 10000,
        cover: v.children?.[0]?.thumbnail || '',
        url: `https://www.zhihu.com/question/${questionId}`,
        mobileUrl: `https://www.zhihu.com/question/${questionId}`,
      };
    });
  },

  async bilibili() {
    // Use curl directly — Node.js fetch returns empty list due to WBI signature issues
    const data = await curlJSON('https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all', {
      'Referer': 'https://www.bilibili.com/',
      'Origin': 'https://www.bilibili.com',
    }, 'bilibili');
    const list = data?.data?.list || [];
    if (list.length === 0) {
      console.log('[bilibili] v2 API returned empty, trying old API');
      const oldData = await curlJSON('https://api.bilibili.com/x/web-interface/ranking?rid=0&type=all&jsonp=jsonp', {
        'Referer': 'https://www.bilibili.com/ranking/all',
      }, 'bilibili-old');
      const oldList = oldData?.data?.list || [];
      return oldList.map(v => ({
        title: v.title || '',
        desc: v.desc || '',
        hot: v.video_review || v.stat?.view || 0,
        cover: (v.pic || '').replace('http:', 'https:'),
        author: v.author || v.owner?.name || '',
        url: `https://www.bilibili.com/video/${v.bvid}`,
        mobileUrl: `https://m.bilibili.com/video/${v.bvid}`,
      }));
    }
    return list.map(v => ({
      title: v.title || '',
      desc: v.desc || '',
      hot: v.stat?.view || 0,
      cover: (v.pic || '').replace('http:', 'https:'),
      author: v.owner?.name || '',
      url: v.short_link_v2 || `https://www.bilibili.com/video/${v.bvid}`,
      mobileUrl: `https://m.bilibili.com/video/${v.bvid}`,
    }));
  },

  async baidu() {
    const html = await fetchHTML('https://top.baidu.com/board?tab=realtime', {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
    }, 'baidu');
    const match = html.match(/<!--s-data:(.*?)-->/s);
    if (!match) return [];
    const sData = JSON.parse(match[1]);
    const cards = sData?.data?.cards || sData?.cards || [];
    const content = cards[0]?.content || [];
    const items = Array.isArray(content[0]?.content) ? content[0].content : content;
    return items.map((v, i) => ({
      title: String(v.word || v.title || ''),
      desc: String(v.desc || ''),
      hot: Number(String(v.hotScore || v.hotTag || '0').replace(/[^0-9.]/g, '')) || 0,
      cover: String(v.img || v.imgInfo?.src || ''),
      author: String(v.show || ''),
      tag: (typeof v.hotTag === 'string' && v.hotTag && !/^\d+$/.test(v.hotTag)) ? v.hotTag : '',
      url: `https://www.baidu.com/s?wd=${encodeURIComponent(String(v.query || v.word || ''))}`,
      mobileUrl: String(v.rawUrl || v.url || ''),
    }));
  },

  async toutiao() {
    const data = await fetchJSON('https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc', {}, 'toutiao');
    const list = data?.data || [];
    return list.map(v => ({
      title: v.Title || '',
      hot: Number(v.HotValue) || 0,
      cover: v.Image?.url || '',
      url: `https://www.toutiao.com/trending/${v.ClusterIdStr}/`,
      mobileUrl: `https://api.toutiaoapi.com/feoffline/amos_land/new/html/main/index.html?topic_id=${v.ClusterIdStr}`,
    }));
  },

  async douyin() {
    // Use curl directly — Node.js fetch gets "blocked" response
    const data = await curlJSON(
      'https://aweme.snssdk.com/aweme/v1/hot/search/list/',
      { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15' },
      'douyin'
    );
    const list = data?.data?.word_list || [];
    if (list.length === 0) {
      // Fallback: iesdouyin web API
      const webData = await curlJSON(
        'https://www.iesdouyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1',
        {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Referer': 'https://www.douyin.com/',
        },
        'douyin-web'
      );
      const webList = webData?.data?.word_list || [];
      return webList.map(v => ({
        title: v.word || '',
        hot: v.hot_value || 0,
        url: `https://www.douyin.com/hot/${v.sentence_id}`,
        mobileUrl: `https://www.douyin.com/hot/${v.sentence_id}`,
      }));
    }
    return list.map(v => ({
      title: v.word || '',
      hot: v.hot_value || 0,
      url: `https://www.douyin.com/hot/${v.sentence_id}`,
      mobileUrl: `https://www.douyin.com/hot/${v.sentence_id}`,
    }));
  },

  async juejin() {
    const data = await fetchJSON('https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot', {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    }, 'juejin');
    const list = data?.data || [];
    return list.map(v => ({
      title: v.content?.title || '',
      hot: v.content_counter?.hot_rank || 0,
      author: v.author?.name || '',
      url: `https://juejin.cn/post/${v.content?.content_id}`,
      mobileUrl: `https://juejin.cn/post/${v.content?.content_id}`,
    }));
  },

  async ithome() {
    const html = await fetchHTML('https://m.ithome.com/rankm/', {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15',
    }, 'ithome');
    const $ = cheerio.load(html);
    const items = [];
    $('.rank-box .placeholder').each((i, el) => {
      const $el = $(el);
      const href = $el.find('a').attr('href') || '';
      const match = href.match(/[html|live]\/(\d+)\.htm/);
      const id = match ? match[1] : '';
      const url = id ? `https://www.ithome.com/0/${id.slice(0, 3)}/${id.slice(3)}.htm` : href;
      items.push({
        title: $el.find('.plc-title').text().trim(),
        hot: parseInt($el.find('.review-num').text().replace(/\D/g, '')) || 0,
        cover: $el.find('img').attr('data-original') || '',
        url,
        mobileUrl: url,
      });
    });
    return items;
  },

  async sspai() {
    const data = await fetchJSON('https://sspai.com/api/v1/article/tag/page/get?limit=40&tag=热门文章', {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    }, 'sspai');
    const list = data?.data || [];
    return list.map(v => {
      let cover = v.banner || '';
      if (cover && !cover.startsWith('http')) {
        cover = `https://cdn.sspai.com/${cover}`;
      }
      return {
        title: v.title || '',
        desc: v.summary || '',
        hot: v.like_count || 0,
        cover,
        author: v.author?.nickname || '',
        url: `https://sspai.com/post/${v.id}`,
        mobileUrl: `https://sspai.com/post/${v.id}`,
      };
    });
  },

  async '36kr'() {
    // Use curl POST directly — Node.js fetch fails and -L redirect caused HTML response
    const data = await curlJSONPost(
      'https://gateway.36kr.com/api/mis/nav/home/nav/rank/hot',
      { partner_id: 'wap', param: { siteId: 1, platformId: 2 }, timestamp: Date.now() },
      {
        'Content-Type': 'application/json',
        'Referer': 'https://www.36kr.com/',
        'Origin': 'https://www.36kr.com',
      },
      '36kr'
    );
    const list = data?.data?.hotRankList || [];
    if (!Array.isArray(list)) return [];
    return list.map(v => {
      const item = v.templateMaterial || {};
      return {
        title: item.widgetTitle || '',
        cover: item.widgetImage || '',
        author: item.authorName || '',
        hot: item.statCollect || 0,
        url: `https://www.36kr.com/p/${v.itemId}`,
        mobileUrl: `https://m.36kr.com/p/${v.itemId}`,
      };
    });
  },

  async huxiu() {
    // Use curl directly — Node.js fetch unreliable on this machine
    const data = await curlJSON('https://moment-api.huxiu.com/web-v3/moment/feed?platform=www', {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer': 'https://www.huxiu.com/moment/',
    }, 'huxiu');
    const list = data?.data?.moment_list?.datalist || [];
    if (!Array.isArray(list)) return [];
    return list.map(v => {
      const content = (v.content || '').replace(/<br\s*\/?>/gi, '\n');
      const lines = content.split('\n').map(s => s.trim()).filter(Boolean);
      const title = lines[0]?.replace(/。$/, '') || '';
      const desc = lines.slice(1).join(' ');
      const momentId = v.object_id;
      return {
        title,
        desc,
        hot: v.count_info?.agree_num || 0,
        author: v.user_info?.username || '',
        url: `https://www.huxiu.com/moment/${momentId}.html`,
        mobileUrl: `https://m.huxiu.com/moment/${momentId}.html`,
      };
    });
  },

  async thepaper() {
    // Use JSON API instead of HTML scraping
    const data = await curlJSON('https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar', {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer': 'https://www.thepaper.cn/',
    }, 'thepaper');
    const list = data?.data?.hotNews || data?.data?.list || [];
    if (!Array.isArray(list)) return [];
    return list.map(v => ({
      title: v.name || v.title || '',
      desc: v.summary || '',
      hot: v.praiseTimes || v.clickTimes || 0,
      url: `https://www.thepaper.cn/newsDetail_forward_${v.contId || v.id}`,
      mobileUrl: `https://m.thepaper.cn/newsDetail_forward_${v.contId || v.id}`,
    }));
  },
};

// --- Hot list routes ---

app.get('/api/hot/platforms', (req, res) => {
  res.json({ data: PLATFORMS });
});

app.get('/api/hot/:platform', async (req, res) => {
  const { platform } = req.params;
  const refresh = req.query.refresh === 'true';
  const platformInfo = PLATFORMS.find(p => p.id === platform);
  if (!platformInfo) {
    return res.status(404).json({ error: `Unknown platform: ${platform}` });
  }

  const cacheKey = `hot:${platform}`;
  if (!refresh) {
    const cached = getCache(cacheKey);
    if (cached) return res.json({ ...platformInfo, data: cached, cached: true, lastUpdate: getCacheTs(cacheKey) });
  }

  try {
    const fetcher = platformFetchers[platform];
    if (!fetcher) throw new Error(`No fetcher for platform: ${platform}`);
    const data = await fetcher();
    setCache(cacheKey, data, TTL_HOT);
    console.log(`[hot:${platform}] fetched ${data.length} items`);
    res.json({ ...platformInfo, data, total: data.length, lastUpdate: Date.now() });
  } catch (err) {
    console.error(`[hot:${platform}]`, err.message, err.stack);
    res.status(500).json({ ...platformInfo, data: [], error: err.message });
  }
});

// Fetch all platforms in parallel (top 5 from each)
app.get('/api/hot', async (req, res) => {
  const results = {};
  const errors = [];

  await Promise.allSettled(
    PLATFORMS.map(async p => {
      try {
        const cacheKey = `hot:${p.id}`;
        let data = getCache(cacheKey);
        if (!data) {
          const fetcher = platformFetchers[p.id];
          if (!fetcher) return;
          data = await fetcher();
          setCache(cacheKey, data, TTL_HOT);
        }
        results[p.id] = {
          ...p,
          data: data.slice(0, 5),
          total: data.length,
        };
      } catch (err) {
        errors.push({ platform: p.id, error: err.message });
        results[p.id] = { ...p, data: [], error: err.message };
      }
    })
  );

  console.log(`[hot:all] fetched ${Object.keys(results).length} platforms, ${errors.length} errors`);
  res.json({ data: results, errors });
});

app.listen(PORT, () => {
  console.log(`\n  TrendBoard running at http://localhost:${PORT}\n`);
  console.log(`  GitHub Trending: /api/trending/repos, /api/trending/developers`);
  console.log(`  全网热点: /api/hot, /api/hot/:platform\n`);
  if (!GITHUB_TOKEN) {
    console.log('  Tip: Set GITHUB_TOKEN env var for higher API rate limits (60 -> 5000/hr)\n');
  }
  if (process.env.AI_BASE_URL && process.env.AI_API_KEY && process.env.AI_MODEL_ID) {
    console.log('  AI 翻译: 已启用\n');
  } else {
    console.log('  Tip: 在 .env 填写 AI_BASE_URL / AI_API_KEY / AI_MODEL_ID 以启用翻译\n');
  }
});
