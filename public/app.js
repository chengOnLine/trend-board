// ===== State =====
const state = {
  section: 'github',
  tab: 'repos',
  since: 'daily',
  language: '',
  sort: 'starsGained',
  repos: [],
  developers: [],
  loading: false,
  searchQuery: '',
  lastUpdate: null,
  refreshing: false,
  // Hot section
  hotPlatform: '',
  hotPlatforms: [],
  hotData: [],
  hotLoading: false,
  hotLastUpdate: null,
};

// ===== Language colors =====
const LANG_COLORS = {
  JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572A5',
  Java: '#b07219', Go: '#00ADD8', Rust: '#dea584',
  C: '#555555', 'C++': '#f34b7d', 'C#': '#178600',
  Ruby: '#701516', PHP: '#4F5D95', Swift: '#F05138',
  Kotlin: '#A97BFF', Dart: '#00B4AB', Scala: '#c22d40',
  Shell: '#89e051', HTML: '#e34c26', CSS: '#563d7c',
  Vue: '#41b883', Lua: '#000080', Julia: '#a270ba',
  Elixir: '#6e4a7e', Zig: '#ec915c', R: '#198CE7',
  'Jupyter Notebook': '#DA5B0B', Dockerfile: '#384d54',
  Makefile: '#427819', Svelte: '#ff3e00', Markdown: '#083fa1',
};
function langColor(lang) { return LANG_COLORS[lang] || '#8b949e'; }

// ===== Helpers =====
function fmt(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}
function timeAgo(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const diff = Date.now() - d.getTime();
  const days = Math.floor(diff / 86400000);
  if (days < 1) return 'today';
  if (days < 30) return days + 'd ago';
  if (days < 365) return Math.floor(days / 30) + 'mo ago';
  return Math.floor(days / 365) + 'y ago';
}
function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ===== API =====
const api = {
  async getRepos(since, language, refresh) {
    const r = await fetch(`/api/trending/repos?since=${since}&language=${language}${refresh ? '&refresh=true' : ''}`);
    return r.json();
  },
  async getDevelopers(since, language, refresh) {
    const r = await fetch(`/api/trending/developers?since=${since}&language=${language}${refresh ? '&refresh=true' : ''}`);
    return r.json();
  },
  async getRepoDetail(owner, repo) {
    const r = await fetch(`/api/repo/${owner}/${repo}`);
    return r.json();
  },
  async getStarHistory(owner, repo) {
    const r = await fetch(`/api/repo/${owner}/${repo}/star-history`);
    return r.json();
  },
  async getReadme(owner, repo, mode = 'full') {
    const r = await fetch(`/api/repo/${owner}/${repo}/readme?mode=${mode}`);
    return r.json();
  },
  async getHotPlatforms() {
    const r = await fetch('/api/hot/platforms');
    return r.json();
  },
  async getHotList(platform, refresh) {
    const r = await fetch(`/api/hot/${platform}${refresh ? '?refresh=true' : ''}`);
    return r.json();
  },
  async translate(text) {
    const r = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    return r.json();
  },
};

// ===== Render: Loading =====
function renderSkeleton() {
  const items = Array(8).fill(0).map(() => `
    <div class="rounded-lg border border-gh-border p-4 mb-3">
      <div class="skeleton h-5 w-3/4 rounded mb-3"></div>
      <div class="skeleton h-4 w-full rounded mb-2"></div>
      <div class="skeleton h-4 w-1/2 rounded mb-3"></div>
      <div class="flex gap-4">
        <div class="skeleton h-4 w-16 rounded"></div>
        <div class="skeleton h-4 w-16 rounded"></div>
        <div class="skeleton h-4 w-20 rounded"></div>
      </div>
    </div>`).join('');
  document.getElementById('content').innerHTML = items;
}

// ===== Render: Error =====
function renderError(msg) {
  document.getElementById('content').innerHTML = `
    <div class="text-center py-20 text-gh-muted">
      <div class="text-5xl mb-4">:(</div>
      <p class="text-sm">${escapeHtml(msg)}</p>
      <button onclick="loadData()" class="mt-4 px-4 py-1.5 bg-gh-card border border-gh-border rounded-md text-sm hover:bg-gh-hover transition-colors">Retry</button>
    </div>`;
}

// ===== Render: Repo card =====
function repoCard(r) {
  const langDot = r.language ? `<span class="lang-dot" style="background:${langColor(r.language)}"></span>` : '';
  const langBadge = r.language
    ? `<span class="flex items-center gap-1.5 text-xs text-gh-muted">${langDot}${escapeHtml(r.language)}</span>`
    : '';
  const gained = r.starsGained > 0
    ? `<span class="text-xs text-gh-green flex items-center gap-1">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>
        ${fmt(r.starsGained)} ${state.since === 'daily' ? 'today' : state.since === 'weekly' ? 'this week' : 'this month'}
      </span>` : '';
  const rank = `<span class="text-gh-muted text-sm font-mono w-6 inline-block">${r.rank}</span>`;
  const descTranslated = Boolean(r.descZh);
  const descText = r.descZh || r.description;

  return `
    <div class="repo-card rounded-lg border border-gh-border p-4 mb-3 cursor-pointer transition-colors" onclick="showDetail('${r.owner}','${r.repo}')">
      <div class="flex items-start gap-2">
        ${state.tab === 'rising' ? rank : ''}
        <div class="flex-1 min-w-0">
          <div class="flex items-baseline gap-1 mb-1">
            <span class="text-gh-muted text-sm">${escapeHtml(r.owner)} /</span>
            <a class="text-gh-blue font-semibold text-sm hover:underline" onclick="event.stopPropagation();window.open('${r.url}','_blank')">${escapeHtml(r.repo)}</a>
          </div>
          ${descText
            ? `<p class="text-sm text-gh-muted mb-2 line-clamp-2"${descTranslated ? ` title="${escapeHtml(r.description)}"` : ''}>${escapeHtml(descText)}${descTranslated ? ' <span class="text-gh-purple text-[10px] align-middle" title="已翻译为中文">中</span>' : ''}</p>`
            : ''}
          ${r.readmeSummaryZh
            ? `<p class="text-xs text-gh-muted/90 mb-3 line-clamp-2 border-l-2 border-gh-border pl-2" title="${escapeHtml(r.readmeSummary)}">${escapeHtml(r.readmeSummaryZh)} <span class="text-gh-purple text-[10px] align-middle" title="已翻译为中文">中</span></p>`
            : r.readmeSummary
              ? `<p class="text-xs text-gh-muted/90 mb-3 line-clamp-2 border-l-2 border-gh-border pl-2">${escapeHtml(r.readmeSummary)}</p>`
              : r.readmeLoading
                ? `<p class="text-xs text-gh-muted mb-3 animate-pulse">加载 README…</p>`
                : '<div class="mb-3"></div>'}
          <div class="flex items-center gap-4 flex-wrap">
            ${langBadge}
            <span class="text-xs text-gh-muted flex items-center gap-1">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>
              ${fmt(r.stars)}
            </span>
            <span class="text-xs text-gh-muted flex items-center gap-1">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Z"/></svg>
              ${fmt(r.forks)}
            </span>
            ${gained}
          </div>
        </div>
      </div>
    </div>`;
}

// ===== Render: Developer card =====
function devCard(d) {
  return `
    <div class="repo-card rounded-lg border border-gh-border p-4 mb-3 transition-colors">
      <div class="flex items-start gap-3">
        <span class="text-gh-muted text-sm font-mono w-6 pt-1">${d.rank}</span>
        <img src="${d.avatar}" alt="${escapeHtml(d.username)}" class="w-12 h-12 rounded-full cursor-pointer" onclick="window.open('${d.url}','_blank')">
        <div class="flex-1 min-w-0">
          <div class="flex items-baseline gap-2 mb-1">
            <a class="font-semibold text-sm text-gh-text hover:text-gh-blue cursor-pointer" onclick="window.open('${d.url}','_blank')">${escapeHtml(d.displayName)}</a>
            <span class="text-xs text-gh-muted">${escapeHtml(d.username)}</span>
          </div>
          ${d.popularRepo ? `
          <div class="flex items-center gap-1.5 mb-1">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="#d29922"><path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Z"/></svg>
            <span class="text-xs text-gh-muted">Popular repo:</span>
            ${d.popularRepoUrl ? `<a class="text-sm text-gh-blue hover:underline" onclick="event.stopPropagation();showDetail('${d.popularRepoOwner}','${d.popularRepo}')">${escapeHtml(d.popularRepo)}</a>` : `<span class="text-sm">${escapeHtml(d.popularRepo)}</span>`}
          </div>` : ''}
          ${d.popularRepoDesc ? `<p class="text-xs text-gh-muted line-clamp-2">${escapeHtml(d.popularRepoDesc)}</p>` : ''}
        </div>
      </div>
    </div>`;
}

// ===== Render: List =====
function renderList() {
  const el = document.getElementById('content');
  if (state.loading) { renderSkeleton(); return; }

  let items = [];
  if (state.tab === 'developers') {
    items = state.developers.map(devCard);
  } else {
    let repos = [...state.repos];
    // Filter by search
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      repos = repos.filter(r =>
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
      );
    }
    // Sort
    if (state.tab === 'rising' || state.sort === 'growth') {
      repos.sort((a, b) => {
        const ga = a.starsGained / Math.max(a.stars - a.starsGained, 1) * 100;
        const gb = b.starsGained / Math.max(b.stars - b.starsGained, 1) * 100;
        return gb - ga;
      });
    } else if (state.sort === 'stars') {
      repos.sort((a, b) => b.stars - a.stars);
    } else {
      repos.sort((a, b) => b.starsGained - a.starsGained);
    }
    // Re-rank for rising tab
    if (state.tab === 'rising') {
      repos.forEach((r, i) => r.rank = i + 1);
    }
    items = repos.map(repoCard);
  }

  if (items.length === 0) {
    el.innerHTML = `<div class="text-center py-20 text-gh-muted text-sm">No results found</div>`;
    return;
  }
  el.innerHTML = items.join('');

  // Add growth rate badges for rising tab
  if (state.tab === 'rising' && state.repos.length > 0) {
    const cards = el.querySelectorAll('.repo-card');
    state.repos.forEach((r, i) => {
      const card = cards[i];
      if (card && r.starsGained > 0) {
        const rate = (r.starsGained / Math.max(r.stars - r.starsGained, 1) * 100).toFixed(1);
        const badge = document.createElement('span');
        badge.className = 'text-xs text-gh-orange font-semibold ml-2';
        badge.textContent = '+' + rate + '%';
        card.querySelector('.flex.items-center.gap-4.flex-wrap')?.appendChild(badge);
      }
    });
  }
}

// ===== Detail Panel =====
let starChart = null;

const translatedReadme = new Map(); // `${owner}/${repo}` -> 译文
let currentReadme = null;           // { owner, repo, markdown, markdownZh, branch, isChinese }
let readmeView = 'original';        // 'original' | 'translated' | 'zh' | 'en'

async function showDetail(owner, repo) {
  const panel = document.getElementById('detail-panel');
  const overlay = document.getElementById('overlay');
  const content = document.getElementById('detail-content');

  panel.classList.remove('hidden-panel');
  overlay.classList.remove('hidden');

  content.innerHTML = `
    <div class="p-4">
      <div class="flex items-center justify-between mb-4">
        <span class="text-gh-muted text-sm">Loading...</span>
        <button onclick="closeDetail()" class="text-gh-muted hover:text-gh-text p-1">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>
        </button>
      </div>
      <div class="skeleton h-6 w-3/4 rounded mb-4"></div>
      <div class="skeleton h-4 w-full rounded mb-2"></div>
      <div class="skeleton h-4 w-2/3 rounded mb-4"></div>
      <div class="skeleton h-48 w-full rounded mb-4"></div>
      <div class="skeleton h-4 w-1/2 rounded"></div>
    </div>`;

  try {
    const [detailRes, historyRes, readmeRes] = await Promise.all([
      api.getRepoDetail(owner, repo),
      api.getStarHistory(owner, repo),
      api.getReadme(owner, repo, 'full').catch(() => ({ error: 'README unavailable' })),
    ]);

    if (detailRes.error) throw new Error(detailRes.error);
    const d = detailRes.data;

    let starHistory = historyRes.data || [];
    let historyNote = historyRes.note || '';

    // Build HTML
    let topicsHtml = '';
    if (d.topics && d.topics.length) {
      topicsHtml = '<div class="flex flex-wrap gap-1.5 mb-4">' +
        d.topics.slice(0, 10).map(t =>
          `<span class="text-xs px-2 py-0.5 rounded-full bg-gh-blue/10 text-gh-blue border border-gh-blue/20">${escapeHtml(t)}</span>`
        ).join('') + '</div>';
    }

    const stats = [
      { label: 'Stars', value: fmt(d.stars), color: '#e6edf3' },
      { label: 'Forks', value: fmt(d.forks), color: '#e6edf3' },
      { label: 'Watchers', value: fmt(d.watchers), color: '#e6edf3' },
      { label: 'Open issues', value: fmt(d.openIssues), color: '#e6edf3' },
    ];

    const activityLabel = d.activityScore > 70 ? 'Very active' : d.activityScore > 40 ? 'Active' : 'Low activity';
    const activityColor = d.activityScore > 70 ? '#3fb950' : d.activityScore > 40 ? '#d29922' : '#f85149';

    const readmeData = readmeRes?.data || null;
    const readmeError = readmeRes?.error || null;
    let readmeHtml = '';
    if (readmeData?.markdown) {
      const branch = d.defaultBranch || 'main';
      const isChinese = Boolean(readmeData.isChinese);
      const initialMarkdown = isChinese ? (readmeData.markdownZh || readmeData.markdown) : readmeData.markdown;
      const rendered = renderReadmeMarkdown(initialMarkdown, owner, repo, branch);
      currentReadme = { owner, repo, markdown: readmeData.markdown, markdownZh: readmeData.markdownZh || null, branch, isChinese };
      readmeView = isChinese ? 'zh' : 'original';
      const translateBtn = isChinese
        ? `<button id="readme-translate-btn" onclick="toggleReadmeTranslation()" class="text-xs text-gh-blue hover:underline border border-gh-border rounded-md px-2 py-0.5 hover:bg-gh-hover transition-colors">English 原文</button>`
        : readmeData.aiEnabled
          ? `<button id="readme-translate-btn" onclick="toggleReadmeTranslation()" class="text-xs text-gh-blue hover:underline border border-gh-border rounded-md px-2 py-0.5 hover:bg-gh-hover transition-colors">翻译 README</button>`
          : '';
      readmeHtml = `
        <div class="mb-5">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm font-medium">README</h3>
            <div class="flex items-center gap-2">
              ${translateBtn}
              ${readmeData.htmlUrl ? `<a href="${escapeHtml(readmeData.htmlUrl)}" target="_blank" class="text-xs text-gh-blue hover:underline">View on GitHub</a>` : ''}
            </div>
          </div>
          <div id="readme-body" class="readme-body border border-gh-border rounded-lg p-4 bg-gh-bg/60 max-h-[480px] overflow-y-auto">${rendered}</div>
        </div>`;
    } else if (readmeError) {
      const rateHint = /rate limit/i.test(readmeError)
        ? '<p class="text-xs text-gh-muted mt-1">Set <code class="bg-gh-bg px-1 rounded">GITHUB_TOKEN</code> for higher API limits</p>'
        : '';
      readmeHtml = `
        <div class="mb-5">
          <h3 class="text-sm font-medium mb-2">README</h3>
          <div class="text-sm text-gh-muted border border-gh-border rounded-lg p-3">
            README 不可用：${escapeHtml(readmeError)}
            ${rateHint}
            <a href="https://github.com/${owner}/${repo}#readme" target="_blank" class="block mt-2 text-gh-blue hover:underline text-xs">Open README on GitHub</a>
          </div>
        </div>`;
    }

    content.innerHTML = `
      <div class="p-5">
        <div class="flex items-center justify-between mb-4">
          <div class="flex items-baseline gap-1">
            <span class="text-gh-muted text-sm">${escapeHtml(owner)} /</span>
            <span class="font-semibold text-base">${escapeHtml(d.name || repo)}</span>
          </div>
          <button onclick="closeDetail()" class="text-gh-muted hover:text-gh-text p-1">
            <svg width="20" height="20" viewBox="0 0 16 16" fill="currentColor"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>
          </button>
        </div>

        ${d.description ? `<p class="text-sm text-gh-text mb-4">${escapeHtml(d.description)}</p>` : ''}

        ${topicsHtml}

        <div class="grid grid-cols-4 gap-3 mb-5">
          ${stats.map(s => `
            <div class="bg-gh-bg rounded-lg p-3 text-center">
              <div class="text-lg font-semibold" style="color:${s.color}">${s.value}</div>
              <div class="text-xs text-gh-muted mt-0.5">${s.label}</div>
            </div>`).join('')}
        </div>

        <div class="flex items-center gap-3 mb-4 text-sm flex-wrap">
          ${d.language ? `<span class="flex items-center gap-1.5 text-gh-muted"><span class="lang-dot" style="background:${langColor(d.language)}"></span>${escapeHtml(d.language)}</span>` : ''}
          ${d.license ? `<span class="text-gh-muted">License: ${escapeHtml(d.license)}</span>` : ''}
          <span class="text-gh-muted">Created ${timeAgo(d.createdAt)}</span>
          <span class="text-gh-muted">Last push ${timeAgo(d.pushedAt)}</span>
        </div>

        <div class="flex items-center gap-2 mb-5">
          <span class="text-sm text-gh-muted">Activity:</span>
          <div class="flex-1 max-w-[200px] h-2 bg-gh-bg rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-500" style="width:${d.activityScore}%;background:${activityColor}"></div>
          </div>
          <span class="text-sm font-medium" style="color:${activityColor}">${activityLabel}</span>
        </div>

        ${d.homepage ? `<a href="${d.homepage}" target="_blank" class="inline-block text-sm text-gh-blue hover:underline mb-4">${escapeHtml(d.homepage)}</a>` : ''}

        ${readmeHtml}

        <div class="mb-4">
          <h3 class="text-sm font-medium mb-3">Star history</h3>
          ${starHistory.length > 0
            ? `<div id="star-chart" style="width:100%;height:240px;"></div>${historyNote ? `<p class="text-xs text-gh-muted mt-2">${escapeHtml(historyNote)}</p>` : ''}`
            : `<div class="text-center py-12 text-sm text-gh-muted">Star history unavailable</div>`}
        </div>

        <a href="https://github.com/${owner}/${repo}" target="_blank"
           class="block text-center text-sm text-gh-blue border border-gh-border rounded-lg py-2 hover:bg-gh-hover transition-colors">
          View on GitHub
        </a>
      </div>`;

    // Render chart
    if (starHistory.length > 0) {
      setTimeout(() => renderStarChart(starHistory), 50);
    }
  } catch (err) {
    content.innerHTML = `
      <div class="p-5 text-center">
        <div class="text-4xl mb-4">:(</div>
        <p class="text-sm text-gh-muted mb-4">${escapeHtml(err.message)}</p>
        ${err.message.includes('rate limit')
          ? '<p class="text-xs text-gh-muted">Set <code class="bg-gh-bg px-1 rounded">GITHUB_TOKEN</code> environment variable for higher API limits</p>'
          : ''}
        <a href="https://github.com/${owner}/${repo}" target="_blank"
           class="inline-block mt-4 text-sm text-gh-blue border border-gh-border rounded-lg px-4 py-2 hover:bg-gh-hover transition-colors">
          View on GitHub
        </a>
      </div>`;
  }
}

function renderStarChart(history) {
  const el = document.getElementById('star-chart');
  if (!el) return;
  if (starChart) { starChart.dispose(); starChart = null; }
  starChart = echarts.init(el);

  // Handle different data formats
  let dates = [], counts = [];
  if (history[0] && history[0].date !== undefined && history[0].starNum !== undefined) {
    dates = history.map(d => d.date);
    counts = history.map(d => d.starNum || d.starNum || 0);
  } else if (Array.isArray(history[0]) && history[0].length === 2) {
    dates = history.map(d => d[0]);
    counts = history.map(d => d[1]);
  } else {
    // Try generic
    dates = history.map((_, i) => 'Point ' + (i + 1));
    counts = history.map(d => d.starNum || d.value || d.count || 0);
  }

  starChart.setOption({
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      formatter: p => {
        const d = p[0];
        return `${d.axisValue}<br/><span style="color:#2f81f7">Stars: ${fmt(d.value)}</span>`;
      }
    },
    grid: { left: 50, right: 20, top: 20, bottom: 35 },
    xAxis: {
      type: 'category',
      data: dates,
      axisLine: { lineStyle: { color: '#30363d' } },
      axisLabel: { color: '#7d8590', fontSize: 11, formatter: v => v.substring(5) },
    },
    yAxis: {
      type: 'value',
      axisLine: { lineStyle: { color: '#30363d' } },
      axisLabel: { color: '#7d8590', fontSize: 11, formatter: v => fmt(v) },
      splitLine: { lineStyle: { color: '#21262d' } },
    },
    series: [{
      type: 'line',
      data: counts,
      smooth: true,
      symbol: 'circle',
      symbolSize: 4,
      showSymbol: false,
      lineStyle: { color: '#2f81f7', width: 2 },
      areaStyle: {
        color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [
            { offset: 0, color: 'rgba(47,129,247,0.25)' },
            { offset: 1, color: 'rgba(47,129,247,0)' }
          ]
        }
      },
    }],
  });
  window.addEventListener('resize', () => starChart && starChart.resize());
}

function closeDetail() {
  document.getElementById('detail-panel').classList.add('hidden-panel');
  document.getElementById('overlay').classList.add('hidden');
  if (starChart) { starChart.dispose(); starChart = null; }
  currentReadme = null;
  readmeView = 'original';
}
window.closeDetail = closeDetail;
window.showDetail = showDetail;

function renderReadmeMarkdown(markdown, owner, repo, branch = 'main') {
  if (!markdown) return '';
  if (typeof marked === 'undefined' || typeof marked.parse !== 'function') {
    return `<pre class="whitespace-pre-wrap text-xs">${escapeHtml(markdown)}</pre>`;
  }

  let html = marked.parse(markdown, { gfm: true, breaks: false });

  // Basic XSS hardening for third-party README HTML.
  html = html
    // Drop executable/embedding tags entirely (with content for script).
    .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<\/?(iframe|object|embed|form|input|button|svg|math)\b[^>]*>/gi, '')
    // Strip event handler attributes.
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // Neutralize javascript:/vbscript: URLs (consume the full quoted value).
    .replace(/\s(?:href|src)\s*=\s*["'](?:javascript|vbscript):[^"']*["']/gi, ' href="#" ');

  // Rewrite relative image srcs to raw.githubusercontent.com (skip absolute/data/protocol-relative).
  const base = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/`;
  html = html.replace(/<img src="([^"]+)"/gi, (m, src) => {
    if (/^(https?:|data:|\/\/)/i.test(src)) return m;
    return `<img src="${base}${src.replace(/^\.?\//, '')}"`;
  });

  // Open every link in a new tab.
  html = html.replace(/<a href=/gi, '<a target="_blank" rel="noopener noreferrer" href=');

  return html;
}

async function toggleReadmeTranslation() {
  const btn = document.getElementById('readme-translate-btn');
  const body = document.getElementById('readme-body');
  if (!btn || !body || !currentReadme) return;
  const prevNote = document.getElementById('readme-translate-note');
  if (prevNote) prevNote.remove();

  // 已有中文 README：在中文版 / English 原文之间纯切换，不走 AI
  if (currentReadme.isChinese) {
    if (readmeView === 'zh') {
      readmeView = 'en';
      btn.textContent = '中文版';
      body.innerHTML = renderReadmeMarkdown(currentReadme.markdown, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    } else {
      readmeView = 'zh';
      btn.textContent = 'English 原文';
      body.innerHTML = renderReadmeMarkdown(currentReadme.markdownZh, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    }
    return;
  }

  const key = `${currentReadme.owner}/${currentReadme.repo}`;

  if (readmeView === 'translated') {
    readmeView = 'original';
    btn.textContent = '翻译 README';
    body.innerHTML = renderReadmeMarkdown(currentReadme.markdown, currentReadme.owner, currentReadme.repo, currentReadme.branch);
    return;
  }

  btn.disabled = true;
  btn.textContent = '翻译中…';
  try {
    let translated = translatedReadme.get(key);
    if (!translated) {
      const res = await api.translate(currentReadme.markdown);
      if (res?.error) throw new Error(res.error);
      translated = res.data || '';
      translatedReadme.set(key, translated);
    }
    readmeView = 'translated';
    btn.textContent = '显示原文';
    body.innerHTML = renderReadmeMarkdown(translated, currentReadme.owner, currentReadme.repo, currentReadme.branch);
  } catch (err) {
    const note = document.createElement('p');
    note.id = 'readme-translate-note';
    note.className = 'text-xs text-gh-orange mt-2';
    note.textContent = '翻译失败：' + (err.message || '未知错误');
    btn.after(note);
    btn.textContent = '翻译 README';
  } finally {
    btn.disabled = false;
  }
}
window.toggleReadmeTranslation = toggleReadmeTranslation;

// ===== Section switching =====
function switchSection(section) {
  state.section = section;
  const ghBtn = document.getElementById('section-github');
  const hotBtn = document.getElementById('section-hot');
  const ghTabs = document.getElementById('github-tabs');
  const ghFilters = document.getElementById('github-filters');
  const hotBar = document.getElementById('hot-platforms');

  if (section === 'github') {
    ghBtn.classList.add('section-active');
    hotBtn.classList.remove('section-active');
    ghBtn.classList.remove('text-gh-muted');
    hotBtn.classList.add('text-gh-muted');
    ghTabs.classList.remove('hidden');
    ghFilters.classList.remove('hidden');
    hotBar.classList.add('hidden');
    loadData();
  } else {
    hotBtn.classList.add('section-active');
    ghBtn.classList.remove('section-active');
    hotBtn.classList.remove('text-gh-muted');
    ghBtn.classList.add('text-gh-muted');
    ghTabs.classList.add('hidden');
    ghFilters.classList.add('hidden');
    hotBar.classList.remove('hidden');
    if (state.hotPlatforms.length === 0) {
      loadHotPlatforms();
    } else {
      loadHotData();
    }
  }
  renderUpdateTime();
}
window.switchSection = switchSection;

// ===== Hot: Platform bar =====
async function loadHotPlatforms() {
  try {
    const res = await api.getHotPlatforms();
    state.hotPlatforms = res.data || [];
    renderPlatformBar();
    if (state.hotPlatforms.length > 0) {
      state.hotPlatform = state.hotPlatforms[0].id;
      loadHotData();
    }
  } catch (err) {
    document.getElementById('content').innerHTML = `<div class="text-center py-20 text-gh-muted text-sm">Failed to load platforms: ${escapeHtml(err.message)}</div>`;
  }
}

function renderPlatformBar() {
  const bar = document.getElementById('hot-platforms');
  bar.innerHTML = state.hotPlatforms.map(p => `
    <div class="platform-chip ${p.id === state.hotPlatform ? 'active' : 'text-gh-muted'}" onclick="setHotPlatform('${p.id}')">
      <span style="width:8px;height:8px;border-radius:50%;background:${p.color};display:inline-block"></span>
      <span>${escapeHtml(p.title)}</span>
    </div>
  `).join('');
}
window.setHotPlatform = function(platform) {
  state.hotPlatform = platform;
  renderPlatformBar();
  loadHotData();
};

// ===== Hot: Data loading =====
async function loadHotData(refresh) {
  if (!state.hotPlatform) return;
  state.hotLoading = true;
  if (refresh) { state.refreshing = true; setRefreshIcon(true); }
  renderHotList();

  try {
    const res = await api.getHotList(state.hotPlatform, refresh);
    if (res.error) throw new Error(res.error);
    state.hotData = res.data || [];
    state.hotLastUpdate = res.lastUpdate || Date.now();
  } catch (err) {
    state.hotLoading = false;
    state.refreshing = false;
    setRefreshIcon(false);
    renderHotError(err.message);
    return;
  }
  state.hotLoading = false;
  state.refreshing = false;
  setRefreshIcon(false);
  renderHotList();
  renderUpdateTime();
}

// ===== Hot: Render =====
function renderHotList() {
  const el = document.getElementById('content');
  if (state.hotLoading) {
    const items = Array(10).fill(0).map(() => `
      <div class="rounded-lg border border-gh-border p-4 mb-2">
        <div class="flex items-center gap-3">
          <div class="skeleton h-4 w-6 rounded"></div>
          <div class="flex-1">
            <div class="skeleton h-5 w-3/4 rounded mb-2"></div>
            <div class="skeleton h-4 w-1/2 rounded"></div>
          </div>
        </div>
      </div>`).join('');
    el.innerHTML = items;
    return;
  }

  let items = [...state.hotData];
  if (state.searchQuery) {
    const q = state.searchQuery.toLowerCase();
    items = items.filter(r =>
      String(r.title || '').toLowerCase().includes(q) ||
      String(r.desc || '').toLowerCase().includes(q)
    );
  }

  const platform = state.hotPlatforms.find(p => p.id === state.hotPlatform);
  const color = platform?.color || '#7d8590';

  if (items.length === 0) {
    el.innerHTML = `<div class="text-center py-20 text-gh-muted text-sm">暂无数据</div>`;
    return;
  }

  el.innerHTML = items.map((item, i) => renderHotCard(item, i, color)).join('');
}

function renderHotCard(item, index, color) {
  const rank = index + 1;
  const rankColor = rank <= 3 ? color : '#7d8590';
  const hotText = item.hot ? fmtHot(item.hot) : '';

  let coverHtml = '';
  if (item.cover) {
    coverHtml = `<img src="${escapeHtml(item.cover)}" class="w-16 h-16 rounded-lg object-cover flex-shrink-0" onerror="this.style.display='none'" loading="lazy">`;
  }

  let tagHtml = '';
  if (item.tag) {
    tagHtml = `<span class="text-xs px-1.5 py-0.5 rounded bg-gh-orange/20 text-gh-orange">${escapeHtml(item.tag)}</span>`;
  }

  return `
    <a href="${escapeHtml(item.url || '#')}" target="_blank" class="hot-card flex items-center gap-3 rounded-lg border border-gh-border p-3 mb-2">
      <span class="hot-rank" style="color:${rankColor}">${rank}</span>
      ${coverHtml}
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2 mb-1">
          <span class="text-sm font-medium text-gh-text line-clamp-1">${escapeHtml(item.title || '')}</span>
          ${tagHtml}
        </div>
        ${item.desc ? `<p class="text-xs text-gh-muted line-clamp-1">${escapeHtml(item.desc)}</p>` : ''}
        <div class="flex items-center gap-3 mt-1">
          ${item.author ? `<span class="text-xs text-gh-muted">${escapeHtml(item.author)}</span>` : ''}
          ${hotText ? `<span class="text-xs text-gh-muted flex items-center gap-1">
            <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0a8 8 0 1 0 8 8A8 8 0 0 0 8 0Zm0 14.5a6.5 6.5 0 1 1 6.5-6.5A6.5 6.5 0 0 1 8 14.5ZM8 3a5 5 0 1 0 5 5 5 5 0 0 0-5-5Zm0 8a3 3 0 1 1 3-3 3 3 0 0 1-3 3Z"/></svg>
            ${hotText}
          </span>` : ''}
        </div>
      </div>
    </a>`;
}

function renderHotError(msg) {
  document.getElementById('content').innerHTML = `
    <div class="text-center py-20 text-gh-muted">
      <div class="text-4xl mb-4">:(</div>
      <p class="text-sm">获取数据失败: ${escapeHtml(msg)}</p>
      <button onclick="loadHotData()" class="mt-4 px-4 py-1.5 bg-gh-card border border-gh-border rounded-md text-sm hover:bg-gh-hover transition-colors">重试</button>
    </div>`;
}
window.loadHotData = loadHotData;

function fmtHot(n) {
  const num = typeof n === 'number' ? n : Number(String(n).replace(/[^0-9.]/g, ''));
  if (!num || num === 0 || Number.isNaN(num)) return '';
  if (num >= 1e8) return (num / 1e8).toFixed(1) + '亿';
  if (num >= 1e4) return (num / 1e4).toFixed(1) + '万';
  return String(num);
}

// ===== Data loading =====
async function loadData(refresh) {
  state.loading = true;
  if (refresh) { state.refreshing = true; setRefreshIcon(true); }
  renderList();

  try {
    if (state.tab === 'developers') {
      const res = await api.getDevelopers(state.since, state.language, refresh);
      if (res.error) throw new Error(res.error);
      state.developers = res.data || [];
      state.lastUpdate = res.lastUpdate || Date.now();
    } else {
      const res = await api.getRepos(state.since, state.language, refresh);
      if (res.error) throw new Error(res.error);
      state.repos = (res.data || []).map(r => ({
        ...r,
        readmeSummary: r.readmeSummary || '',
        readmeSummaryZh: r.readmeSummaryZh || '',
        readmeLoading: false,
      }));
      state.lastUpdate = res.lastUpdate || Date.now();
    }
  } catch (err) {
    state.loading = false;
    state.refreshing = false;
    setRefreshIcon(false);
    renderError(err.message);
    return;
  }

  state.loading = false;
  state.refreshing = false;
  setRefreshIcon(false);
  renderList();
  renderUpdateTime();

  if (state.tab !== 'developers' && state.repos.length) {
    preloadReadmeSummaries(state.repos);
    autoFetchDescZh();
  }
}

const readmeSummaryInflight = new Map();
let readmePreloadStop = false;
let descZhPollTimer = null;

async function preloadReadmeSummaries(repos) {
  readmePreloadStop = false;
  const queue = repos.filter(r => r.owner && r.repo && !r.readmeSummary);
  const concurrency = 5;

  const worker = async () => {
    while (queue.length && !readmePreloadStop) {
      const r = queue.shift();
      if (!r) break;
      const key = `${r.owner}/${r.repo}`;
      if (readmeSummaryInflight.has(key)) continue;

      r.readmeLoading = true;
      renderList();

      const task = api.getReadme(r.owner, r.repo, 'summary')
        .then(res => {
          if (res?.data?.summary) {
            r.readmeSummary = res.data.summary;
            r.readmeSummaryZh = res.data.summaryZh || '';
          } else if (res?.error && /rate limit/i.test(res.error)) {
            readmePreloadStop = true;
          }
        })
        .catch(() => { /* silent for list */ })
        .finally(() => {
          r.readmeLoading = false;
          readmeSummaryInflight.delete(key);
          renderList();
        });

      readmeSummaryInflight.set(key, task);
      await task;
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
}

// 后台翻译已从请求路径移出：加载后轮询（缓存命中，瞬时）补拉 descZh，中文描述自动出现
function autoFetchDescZh() {
  clearInterval(descZhPollTimer);
  descZhPollTimer = null;
  if (state.tab === 'developers') return;
  if (!state.repos.some(r => r.description && !r.descZh)) return; // 没有待翻译描述
  const since = state.since, language = state.language;
  let attempts = 0;
  descZhPollTimer = setInterval(async () => {
    if (state.tab === 'developers' || state.since !== since || state.language !== language) {
      clearInterval(descZhPollTimer);
      descZhPollTimer = null;
      return;
    }
    attempts++;
    try {
      const res = await api.getRepos(since, language, false); // 缓存命中，瞬时返回
      if (res.data && res.data.length) {
        const zhByKey = new Map(res.data.map(r => [`${r.owner}/${r.repo}`, r.descZh || '']));
        let changed = false;
        for (const r of state.repos) {
          const zh = zhByKey.get(`${r.owner}/${r.repo}`);
          if (zh && !r.descZh) { r.descZh = zh; changed = true; }
        }
        if (changed) renderList();
      }
      const stillMissing = state.repos.filter(r => r.description && !r.descZh);
      if (!stillMissing.length || attempts >= 6) {
        clearInterval(descZhPollTimer);
        descZhPollTimer = null;
      }
    } catch {
      if (attempts >= 6) {
        clearInterval(descZhPollTimer);
        descZhPollTimer = null;
      }
    }
  }, 5000);
}

// ===== Refresh & Update Time =====
function setRefreshIcon(spinning) {
  const icon = document.getElementById('refresh-icon');
  const btn = document.getElementById('refresh-btn');
  if (!icon || !btn) return;
  if (spinning) {
    icon.classList.add('spin');
    btn.style.pointerEvents = 'none';
    btn.style.opacity = '0.5';
  } else {
    icon.classList.remove('spin');
    btn.style.pointerEvents = '';
    btn.style.opacity = '';
  }
}

function renderUpdateTime() {
  const el = document.getElementById('update-time');
  if (!el) return;
  const ts = state.section === 'hot' ? state.hotLastUpdate : state.lastUpdate;
  if (!ts) { el.textContent = ''; return; }
  const diff = Date.now() - ts;
  let text;
  if (diff < 10000) text = '刚刚更新';
  else if (diff < 60000) text = `${Math.floor(diff / 1000)}秒前更新`;
  else if (diff < 3600000) text = `${Math.floor(diff / 60000)}分钟前更新`;
  else text = `${Math.floor(diff / 3600000)}小时前更新`;
  el.textContent = text;
}

function handleRefresh() {
  if (state.refreshing) return;
  if (state.section === 'hot') loadHotData(true);
  else loadData(true);
}
window.handleRefresh = handleRefresh;

// ===== Event handlers =====
function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('tab-active'));
  document.getElementById('tab-' + tab).classList.add('tab-active');

  const sortFilter = document.getElementById('sort-filter');
  sortFilter.style.display = (tab === 'repos' || tab === 'rising') ? 'flex' : 'none';

  if (tab === 'rising') state.sort = 'growth';

  loadData();
}
window.switchTab = switchTab;

function setSince(since) {
  state.since = since;
  document.querySelectorAll('#since-filter .filter-btn').forEach(b => {
    b.classList.toggle('filter-active', b.dataset.since === since);
  });
  loadData();
}

function setLanguage(lang) {
  state.language = lang;
  loadData();
}

function setSort(sort) {
  state.sort = sort;
  document.querySelectorAll('#sort-filter .sort-btn').forEach(b => {
    b.classList.toggle('filter-active', b.dataset.sort === sort);
  });
  renderList();
}

// ===== Init =====
async function init() {
  // Section switcher
  document.getElementById('section-github').addEventListener('click', () => switchSection('github'));
  document.getElementById('section-hot').addEventListener('click', () => switchSection('hot'));
  // Refresh button
  document.getElementById('refresh-btn').addEventListener('click', handleRefresh);
  // Tab events
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.id.replace('tab-', '')));
  });
  // Since filter
  document.querySelectorAll('#since-filter .filter-btn').forEach(btn => {
    btn.addEventListener('click', () => setSince(btn.dataset.since));
  });
  // Sort filter
  document.querySelectorAll('#sort-filter .sort-btn').forEach(btn => {
    btn.addEventListener('click', () => setSort(btn.dataset.sort));
  });
  // Language select
  try {
    const langRes = await fetch('/api/languages').then(r => r.json());
    const sel = document.getElementById('language-select');
    sel.innerHTML = langRes.data.map(l =>
      `<option value="${l.value}"${l.value === state.language ? ' selected' : ''}>${l.label}</option>`
    ).join('');
    sel.addEventListener('change', () => setLanguage(sel.value));
  } catch {}

  // Search
  document.getElementById('search-box').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    if (state.section === 'hot') renderHotList();
    else renderList();
  });

  // Escape to close detail
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDetail();
  });

  // Auto-update "x分钟前" text every 15 seconds
  setInterval(renderUpdateTime, 15000);

  // Initial load
  switchTab('repos');
}

init();
