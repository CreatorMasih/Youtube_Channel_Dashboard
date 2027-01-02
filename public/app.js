const state = {
  items: [],
  summary: { total: 0, uploaded: 0, pending: 0, failed: 0, editing: 0 },
  analytics: null,
  filter: 'all',
  search: '',
  visibleLimit: 30,
  nextSlotIso: null,
  isProcessing: false,
  theme: localStorage.getItem('horror_theme') || 'dark'
};

let topViewsChart = null;
let dailyChart = null;
let donutChart = null;

const els = {
  authPill: document.getElementById('authPill'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeIcon: document.getElementById('themeIcon'),
  connectBtn: document.getElementById('connectBtn'),
  rescanBtn: document.getElementById('rescanBtn'),
  uploadNextBtn: document.getElementById('uploadNextBtn'),
  setupBanner: document.getElementById('setupBanner'),
  bannerTitle: document.getElementById('bannerTitle'),
  bannerMsg: document.getElementById('bannerMsg'),
  bannerCta: document.getElementById('bannerCta'),
  statTotal: document.getElementById('statTotal'),
  statUploaded: document.getElementById('statUploaded'),
  statPending: document.getElementById('statPending'),
  statFailed: document.getElementById('statFailed'),
  nextSlotBadge: document.getElementById('nextSlotBadge'),
  countdownTimer: document.getElementById('countdownTimer'),
  nextSlotFull: document.getElementById('nextSlotFull'),
  pipelineActivity: document.getElementById('pipelineActivity'),
  ytChannelName: document.getElementById('ytChannelName'),
  ytUpdatedBadge: document.getElementById('ytUpdatedBadge'),
  refreshStatsBtn: document.getElementById('refreshStatsBtn'),
  ytSubs: document.getElementById('ytSubs'),
  ytViews: document.getElementById('ytViews'),
  ytShortsViewsSub: document.getElementById('ytShortsViewsSub'),
  ytLikes: document.getElementById('ytLikes'),
  ytComments: document.getElementById('ytComments'),
  ytTrackedSub: document.getElementById('ytTrackedSub'),
  topViewsBadge: document.getElementById('topViewsBadge'),
  weeklyUploadedBadge: document.getElementById('weeklyUploadedBadge'),
  completionPercentBadge: document.getElementById('completionPercentBadge'),
  queueMeta: document.getElementById('queueMeta'),
  searchInput: document.getElementById('searchInput'),
  queueTableBody: document.getElementById('queueTableBody'),
  loadMoreBar: document.getElementById('loadMoreBar'),
  showingCountText: document.getElementById('showingCountText'),
  loadMoreBtn: document.getElementById('loadMoreBtn'),
  logsContainer: document.getElementById('logsContainer'),
  autoScrollToggle: document.getElementById('autoScrollToggle'),
  clearLogsBtn: document.getElementById('clearLogsBtn'),
  toast: document.getElementById('toast')
};

function formatCompact(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString('en-IN');
}

function extractVideoId(url) {
  if (!url) return null;
  const match = String(url).match(/(?:shorts\/|watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

// ==========================================
// Theme Management (Dark / Light)
// ==========================================
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('horror_theme', theme);
  els.themeIcon.innerHTML = theme === 'dark' ? '&#9728;&#65039;' : '&#127769;';
  renderCharts();
}

els.themeToggleBtn.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

function showToast(msg, isError = false) {
  els.toast.textContent = msg;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.add('hidden'), 4200);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getStatusBadgeClass(status) {
  const s = (status || '').toLowerCase();
  if (s === 'uploaded') return 'badge-uploaded';
  if (s === 'failed') return 'badge-failed';
  if (s === 'editing' || s === 'uploading') return 'badge-editing';
  return 'badge-pending';
}

// ==========================================
// Analytics Charts (Chart.js)
// ==========================================
function computeLast7DaysUploads(items) {
  const days = [];
  const counts = [];
  const map = new Map();

  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    days.push(key);
    map.set(key, 0);
  }

  for (const item of items) {
    if ((item.status || '').toLowerCase() !== 'uploaded') continue;
    const raw = item.scheduledTime || '';
    // Matches formats like "01 Jan 2027, 08:56 pm"
    const match = raw.match(/(\d{1,2}\s+[A-Za-z]{3})/);
    if (match) {
      const normalized = match[1].replace(/^(\d)\s/, '0$1 ');
      if (map.has(normalized)) {
        map.set(normalized, map.get(normalized) + 1);
      }
    }
  }

  let weeklyTotal = 0;
  for (const key of days) {
    const val = map.get(key) || 0;
    counts.push(val);
    weeklyTotal += val;
  }

  return { labels: days, counts, weeklyTotal };
}

function renderYouTubeAnalytics() {
  const a = state.analytics;
  if (!a) {
    els.ytSubs.textContent = '—';
    els.ytViews.textContent = '—';
    els.ytLikes.textContent = '—';
    els.ytComments.textContent = '—';
    return;
  }

  if (a.channel) {
    els.ytChannelName.textContent = `${a.channel.title} — YouTube Analytics`;
    els.ytSubs.textContent = formatCompact(a.channel.subscribers);
    els.ytViews.textContent = formatCompact(a.channel.totalViews);
  }

  const t = a.totals || { shortsViews: 0, shortsLikes: 0, shortsComments: 0, trackedUploaded: 0 };
  els.ytShortsViewsSub.textContent = `Auto-Shorts views: ${formatCompact(t.shortsViews)}`;
  els.ytLikes.textContent = formatCompact(t.shortsLikes);
  els.ytComments.textContent = formatCompact(t.shortsComments);
  els.ytTrackedSub.textContent = `${t.trackedUploaded} uploaded Short(s) tracked`;
  if (a.fetchedAt) {
    els.ytUpdatedBadge.textContent = `Updated ${new Date(a.fetchedAt).toLocaleTimeString()}`;
  }
}

function renderCharts() {
  if (typeof Chart === 'undefined') return;

  const isDark = state.theme === 'dark';
  const textColor = isDark ? '#94a0b8' : '#475569';
  const gridColor = isDark ? 'rgba(148, 160, 184, 0.1)' : 'rgba(15, 23, 42, 0.08)';

  // 0. Top Shorts by Views (Horizontal Bar Chart)
  const topList = (state.analytics && state.analytics.topVideos) || [];
  els.topViewsBadge.textContent = topList.length ? `Top ${topList.length}` : 'No uploads yet';
  const topCtx = document.getElementById('topViewsChart');
  if (topCtx) {
    if (topViewsChart) topViewsChart.destroy();
    const topLabels = topList.length
      ? topList.map((v) => (v.title.length > 22 ? `${v.title.slice(0, 22)}…` : v.title))
      : ['Upload a Short to see views'];
    const topData = topList.length ? topList.map((v) => v.views) : [0];

    topViewsChart = new Chart(topCtx, {
      type: 'bar',
      data: {
        labels: topLabels,
        datasets: [
          {
            label: 'Views',
            data: topData,
            backgroundColor: 'rgba(16, 185, 129, 0.82)',
            hoverBackgroundColor: '#34d399',
            borderRadius: 6,
            maxBarThickness: 22
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: gridColor },
            ticks: { color: textColor, font: { size: 11 } }
          },
          y: {
            grid: { display: false },
            ticks: { color: textColor, font: { size: 11 } }
          }
        }
      }
    });
  }

  // 1. Daily Uploads Bar Chart
  const { labels, counts, weeklyTotal } = computeLast7DaysUploads(state.items);
  els.weeklyUploadedBadge.textContent = `${weeklyTotal} this week`;

  const barCtx = document.getElementById('dailyUploadsChart');
  if (barCtx) {
    if (dailyChart) dailyChart.destroy();
    dailyChart = new Chart(barCtx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Shorts Uploaded',
            data: counts,
            backgroundColor: 'rgba(225, 29, 72, 0.82)',
            hoverBackgroundColor: '#f43f5e',
            borderRadius: 8,
            maxBarThickness: 38
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: textColor, font: { size: 11 } }
          },
          y: {
            beginAtZero: true,
            suggestedMax: 3,
            ticks: { stepSize: 1, color: textColor, font: { size: 11 } },
            grid: { color: gridColor }
          }
        }
      }
    });
  }

  // 2. Queue Breakdown Donut Chart
  const sum = state.summary;
  const pct = sum.total > 0 ? Math.round((sum.uploaded / sum.total) * 100) : 0;
  els.completionPercentBadge.textContent = `${pct}% Done`;

  const donutCtx = document.getElementById('queueBreakdownChart');
  if (donutCtx) {
    if (donutChart) donutChart.destroy();
    donutChart = new Chart(donutCtx, {
      type: 'doughnut',
      data: {
        labels: ['Uploaded', 'Pending', 'Editing', 'Failed'],
        datasets: [
          {
            data: [sum.uploaded, sum.pending, sum.editing || 0, sum.failed],
            backgroundColor: ['#10b981', '#f59e0b', '#3b82f6', '#ef4444'],
            borderWidth: 0,
            hoverOffset: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'right',
            labels: {
              color: textColor,
              usePointStyle: true,
              boxWidth: 8,
              padding: 14,
              font: { size: 12, weight: '600' }
            }
          }
        }
      }
    });
  }
}

// ==========================================
// Queue Rendering with Search & Load More
// ==========================================
function renderQueue() {
  const q = state.search.trim().toLowerCase();

  const filtered = state.items.filter((item) => {
    const s = (item.status || 'pending').toLowerCase();
    if (state.filter !== 'all') {
      if (state.filter === 'editing') {
        if (s !== 'editing' && s !== 'uploading') return false;
      } else if (s !== state.filter) {
        return false;
      }
    }
    if (q) {
      const hay = `${item.title || ''} ${item.fileId || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    els.queueTableBody.innerHTML = `
      <tr>
        <td colspan="7" class="empty-cell">
          No videos match this filter. Click <strong>Rescan Drive</strong> to sync .mp4 files.
        </td>
      </tr>`;
    els.loadMoreBar.classList.add('hidden');
    return;
  }

  const visible = filtered.slice(0, state.visibleLimit);
  const videosById = (state.analytics && state.analytics.videosById) || {};

  els.queueTableBody.innerHTML = visible
    .map((item) => {
      const status = item.status || 'Pending';
      const badgeClass = getStatusBadgeClass(status);
      const isFailed = status.toLowerCase() === 'failed';
      const isPending = status.toLowerCase() === 'pending';

      const vid = extractVideoId(item.youtubeUrl);
      const stats = vid ? videosById[vid] : null;
      const perfHtml = stats
        ? `<span class="perf-pill" title="Views / Likes / Comments">&#128065; ${formatCompact(stats.views)} &nbsp;&#128077; ${formatCompact(stats.likes)}</span>`
        : '<span class="file-id">&mdash;</span>';

      const driveLink = item.driveLink
        ? `<a class="link-chip" href="${escapeHtml(item.driveLink)}" target="_blank" rel="noopener">Drive</a>`
        : '';
      const ytLink = item.youtubeUrl
        ? `<a class="link-chip yt" href="${escapeHtml(item.youtubeUrl)}" target="_blank" rel="noopener">Shorts</a>`
        : '';

      let actionBtn = '<span class="file-id">&mdash;</span>';
      if (isFailed) {
        actionBtn = `<button class="btn btn-outline btn-sm retry-btn" data-file-id="${escapeHtml(item.fileId)}" ${state.isProcessing ? 'disabled' : ''}>Retry</button>`;
      } else if (isPending) {
        actionBtn = `<button class="btn btn-secondary btn-sm retry-btn" data-file-id="${escapeHtml(item.fileId)}" ${state.isProcessing ? 'disabled' : ''}>Upload</button>`;
      }

      return `
        <tr>
          <td class="title-cell">
            <span class="video-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title || 'Untitled Short')}</span>
            <span class="file-id">${escapeHtml(item.fileId)}</span>
          </td>
          <td><span class="badge ${badgeClass}">${escapeHtml(status)}</span></td>
          <td class="perf-cell">${perfHtml}</td>
          <td>${escapeHtml(item.scheduledTime || '—')}</td>
          <td><div class="link-group">${driveLink}${ytLink || ''}</div></td>
          <td class="error-cell" title="${escapeHtml(item.errorLog)}">${escapeHtml(item.errorLog || '—')}</td>
          <td>${actionBtn}</td>
        </tr>`;
    })
    .join('');

  if (filtered.length > visible.length) {
    els.loadMoreBar.classList.remove('hidden');
    els.showingCountText.textContent = `Showing ${visible.length} of ${filtered.length} videos`;
  } else {
    els.loadMoreBar.classList.add('hidden');
  }

  document.querySelectorAll('.retry-btn').forEach((btn) => {
    btn.addEventListener('click', () => triggerUpload(btn.dataset.fileId));
  });
}

async function fetchStatus({ refreshStats = false } = {}) {
  try {
    const url = refreshStats ? '/api/status?refreshStats=1' : '/api/status';
    const res = await fetch(url);
    const data = await res.json();

    const st = data.status || {};
    const sum = data.summary || { total: 0, uploaded: 0, pending: 0, failed: 0, editing: 0 };

    state.items = data.items || [];
    state.summary = sum;
    state.analytics = data.analytics || null;
    state.isProcessing = Boolean(st.isProcessing);
    state.nextSlotIso = st.nextSlot ? st.nextSlot.iso : null;

    els.statTotal.textContent = sum.total;
    els.statUploaded.textContent = sum.uploaded;
    els.statPending.textContent = sum.pending;
    els.statFailed.textContent = sum.failed;

    if (st.authenticated) {
      els.authPill.textContent = 'Google Connected';
      els.authPill.className = 'pill pill-ok';
      els.connectBtn.classList.add('hidden');
    } else {
      els.authPill.textContent = 'Not Connected';
      els.authPill.className = 'pill pill-warn';
      els.connectBtn.classList.remove('hidden');
    }

    if (!st.authConfigured) {
      els.setupBanner.classList.remove('hidden');
      els.bannerTitle.textContent = 'Missing Google OAuth Credentials';
      els.bannerMsg.textContent = 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_SHEET_ID in .env.';
      els.bannerCta.classList.add('hidden');
    } else if (!st.authenticated) {
      els.setupBanner.classList.remove('hidden');
      els.bannerTitle.textContent = 'Connect Your Google Account';
      els.bannerMsg.textContent = 'Authorize Drive, Sheets, and YouTube Data API v3 to start auto-uploading.';
      els.bannerCta.classList.remove('hidden');
    } else if (!st.sheetConfigured) {
      els.setupBanner.classList.remove('hidden');
      els.bannerTitle.textContent = 'Missing GOOGLE_SHEET_ID';
      els.bannerMsg.textContent = 'Add your Google Sheet ID to .env and restart the server.';
      els.bannerCta.classList.add('hidden');
    } else {
      els.setupBanner.classList.add('hidden');
    }

    if (st.nextSlot) {
      els.nextSlotBadge.textContent = st.nextSlot.slotLabel;
      els.nextSlotFull.textContent = `Next: ${st.nextSlot.istLabel}`;
    }

    if (st.isProcessing) {
      els.pipelineActivity.textContent = `Running: ${st.currentStep || 'Processing'}`;
      els.pipelineActivity.className = 'activity-busy';
      els.uploadNextBtn.disabled = true;
    } else {
      els.pipelineActivity.textContent = 'Scheduler Active';
      els.pipelineActivity.className = 'activity-idle';
      els.uploadNextBtn.disabled = !st.authenticated;
    }

    els.rescanBtn.disabled = !st.authenticated;
    els.queueMeta.textContent = st.lastSyncAt
      ? `Last Drive sync: ${new Date(st.lastSyncAt).toLocaleTimeString()} • ${state.items.length} tracked`
      : `Drive folder: ${st.driveFolderId || 'not set'} • ${state.items.length} tracked`;

    renderYouTubeAnalytics();
    renderQueue();
    renderCharts();
  } catch (err) {
    console.error('Status fetch failed:', err);
  }
}

function updateCountdownTick() {
  if (!state.nextSlotIso) {
    els.countdownTimer.textContent = '--:--:--';
    return;
  }
  const diffMs = new Date(state.nextSlotIso).getTime() - Date.now();
  if (diffMs <= 0) {
    els.countdownTimer.textContent = '00:00:00';
    fetchStatus();
    return;
  }
  const totalSec = Math.floor(diffMs / 1000);
  const hrs = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  els.countdownTimer.textContent = `${hrs}:${mins}:${secs}`;
}

async function triggerRescan() {
  els.rescanBtn.disabled = true;
  els.rescanBtn.textContent = 'Scanning...';
  try {
    const res = await fetch('/api/rescan', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Rescan failed');
    showToast(`Drive scanned: ${data.added} new video(s) added (${data.totalInDrive} total).`);
    await fetchStatus();
  } catch (err) {
    showToast(err.message, true);
  } finally {
    els.rescanBtn.textContent = 'Rescan Drive';
    els.rescanBtn.disabled = false;
  }
}

async function triggerUpload(fileId = null) {
  try {
    const res = await fetch('/api/upload-next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fileId ? { fileId } : {})
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not start upload');
    showToast(data.message);
    fetchStatus();
  } catch (err) {
    showToast(err.message, true);
  }
}

// ==========================================
// Live Logs via Server-Sent Events (SSE)
// ==========================================
function appendLogEntry(entry) {
  const line = document.createElement('div');
  line.className = `log-line log-${entry.level || 'info'}`;
  const timeStr = new Date(entry.timestamp).toLocaleTimeString('en-GB', { hour12: false });
  line.innerHTML = `
    <span class="log-time">${escapeHtml(timeStr)}</span>
    <span class="log-scope">[${escapeHtml(entry.scope)}]</span>
    <span class="log-msg">${escapeHtml(entry.message)}</span>
  `;
  els.logsContainer.appendChild(line);

  if (els.autoScrollToggle.checked) {
    els.logsContainer.scrollTop = els.logsContainer.scrollHeight;
  }
}

function connectLogStream() {
  const evtSource = new EventSource('/api/logs/stream');

  evtSource.addEventListener('init', (e) => {
    els.logsContainer.innerHTML = '';
    const entries = JSON.parse(e.data || '[]');
    entries.forEach(appendLogEntry);
  });

  evtSource.addEventListener('log', (e) => {
    const entry = JSON.parse(e.data);
    appendLogEntry(entry);
    if (entry.scope === 'Pipeline' || entry.scope === 'Sync' || entry.scope === 'YouTube') {
      fetchStatus();
    }
  });

  evtSource.addEventListener('clear', () => {
    els.logsContainer.innerHTML = '';
  });
}

// Event bindings
els.rescanBtn.addEventListener('click', triggerRescan);
els.uploadNextBtn.addEventListener('click', () => triggerUpload(null));
els.refreshStatsBtn.addEventListener('click', async () => {
  els.refreshStatsBtn.disabled = true;
  els.refreshStatsBtn.textContent = 'Refreshing...';
  try {
    await fetchStatus({ refreshStats: true });
    showToast('YouTube views & stats refreshed!');
  } finally {
    els.refreshStatsBtn.textContent = 'Refresh Views';
    els.refreshStatsBtn.disabled = false;
  }
});
els.clearLogsBtn.addEventListener('click', async () => {
  await fetch('/api/logs/clear', { method: 'POST' });
});

els.searchInput.addEventListener('input', (e) => {
  state.search = e.target.value;
  state.visibleLimit = 30;
  renderQueue();
});

els.loadMoreBtn.addEventListener('click', () => {
  state.visibleLimit += 50;
  renderQueue();
});

document.querySelectorAll('.filter-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    state.filter = tab.dataset.filter;
    state.visibleLimit = 30;
    renderQueue();
  });
});

// OAuth redirect toast
const params = new URLSearchParams(window.location.search);
if (params.get('auth') === 'connected') {
  showToast('Google account connected successfully!');
  window.history.replaceState({}, '', '/');
} else if (params.get('auth') === 'error') {
  showToast('Google OAuth failed. Check Live Logs for details.', true);
  window.history.replaceState({}, '', '/');
}

// Bootstrap
applyTheme(state.theme);
fetchStatus();
connectLogStream();
setInterval(updateCountdownTick, 1000);
setInterval(fetchStatus, 12000);
