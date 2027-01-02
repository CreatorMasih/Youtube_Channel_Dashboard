const path = require('path');
const express = require('express');
const config = require('./config');
const logger = require('./utils/logger');
const googleAuth = require('./services/googleAuth');
const pipeline = require('./services/pipelineService');
const youtubeService = require('./services/youtubeService');

const app = express();
app.use(express.json());

// ==========================================
// Public Health & External Cron Endpoints
// (Accessible without Dashboard password; cron uses CRON_SECRET)
// ==========================================
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    isProcessing: pipeline.isProcessing,
    authenticated: googleAuth.isAuthenticated()
  });
});

function handleExternalCron(req, res) {
  const provided = req.query.secret || req.headers['x-cron-secret'] || '';
  if (config.security.cronSecret && provided !== config.security.cronSecret) {
    return res.status(401).json({ ok: false, error: 'Invalid CRON_SECRET' });
  }
  if (pipeline.isProcessing) {
    return res.status(200).json({ ok: true, skipped: true, reason: 'Already processing a video' });
  }

  logger.info('Scheduler', 'External cloud cron triggered upload slot.');
  res.status(202).json({ ok: true, message: 'External cron upload started.' });

  pipeline
    .processNextVideo({ trigger: 'cron', schedulePublish: false })
    .catch((err) => {
      logger.error('Scheduler', `External cron upload failed: ${err.message}`);
    });
}

app.get('/api/cron/trigger', handleExternalCron);
app.post('/api/cron/trigger', handleExternalCron);

// ==========================================
// Optional Dashboard Password Protection (for Cloud Hosting)
// ==========================================
if (config.security.dashboardPassword) {
  app.use((req, res, next) => {
    if (req.path === '/auth/google/callback' || req.path === '/api/health') {
      return next();
    }
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
      const pass = decoded.includes(':') ? decoded.split(':').slice(1).join(':') : decoded;
      if (pass === config.security.dashboardPassword) {
        return next();
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="Horror Shorts Dashboard"');
    return res.status(401).send('Authentication required.');
  });
}

app.use(express.static(path.join(config.rootDir, 'public')));

// ==========================================
// Google OAuth 2.0 Routes
// ==========================================
app.get('/auth/google', (req, res) => {
  try {
    const url = googleAuth.getAuthUrl();
    res.redirect(url);
  } catch (err) {
    res.status(400).send(`
      <html><body style="background:#0b0b0f;color:#f3f4f6;font-family:sans-serif;padding:40px;">
        <h2>Google OAuth Not Configured</h2>
        <p>${err.message}</p>
        <p>Copy <code>.env.example</code> to <code>.env</code> and fill in <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>.</p>
        <a href="/" style="color:#ef4444;">&larr; Back to Dashboard</a>
      </body></html>
    `);
  }
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error) {
    logger.error('Auth', `Google OAuth denied: ${error}`);
    return res.redirect('/?auth=error');
  }
  if (!code) {
    return res.redirect('/?auth=missing_code');
  }
  try {
    await googleAuth.handleCallback(code);
    res.redirect('/?auth=connected');
  } catch (err) {
    logger.error('Auth', `OAuth callback failed: ${err.message}`);
    res.redirect('/?auth=error');
  }
});

app.post('/api/auth/disconnect', (req, res) => {
  googleAuth.disconnect();
  res.json({ ok: true });
});

// ==========================================
// Dashboard API Routes
// ==========================================
app.get('/api/status', async (req, res) => {
  try {
    const status = pipeline.getStatus();
    const queue = await pipeline.getQueueSummary();
    let analytics = null;
    if (status.authenticated) {
      try {
        const forceRefresh = req.query.refreshStats === '1';
        const uploadedItems = queue.items.filter(
          (i) => (i.status || '').toLowerCase() === 'uploaded' && i.youtubeUrl
        );
        analytics = await youtubeService.getAnalytics(uploadedItems, { forceRefresh });
      } catch (ytErr) {
        logger.warn('YouTube', `Analytics fetch warning: ${ytErr.message}`);
      }
    }
    res.json({
      ok: true,
      status,
      summary: queue.summary,
      items: queue.items,
      analytics
    });
  } catch (err) {
    logger.error('API', `Failed to load dashboard status: ${err.message}`);
    res.status(500).json({
      ok: false,
      error: err.message,
      status: pipeline.getStatus(),
      summary: { total: 0, uploaded: 0, pending: 0, failed: 0, editing: 0 },
      items: [],
      analytics: null
    });
  }
});

app.post('/api/rescan', async (req, res) => {
  try {
    const result = await pipeline.syncDriveToSheet();
    res.json({ ok: true, ...result });
  } catch (err) {
    logger.error('API', `Manual rescan failed: ${err.message}`);
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/upload-next', async (req, res) => {
  if (pipeline.isProcessing) {
    return res.status(409).json({
      ok: false,
      error: `Pipeline is currently busy: ${pipeline.currentStep || 'processing'}`
    });
  }

  const { fileId = null, schedulePublish = null } = req.body || {};

  // Kick off asynchronously so the UI stays responsive and streams progress via SSE logs
  res.status(202).json({
    ok: true,
    message: fileId
      ? `Started processing video ${fileId}. Watch Live Logs for progress.`
      : 'Started uploading next Pending video. Watch Live Logs for progress.'
  });

  pipeline
    .processNextVideo({ targetFileId: fileId, trigger: 'manual', schedulePublish })
    .catch((err) => {
      logger.error('API', `Background upload failed: ${err.message}`);
    });
});

// ==========================================
// Live Logs (REST + Server-Sent Events)
// ==========================================
app.get('/api/logs', (req, res) => {
  res.json({ ok: true, logs: logger.getRecent(200) });
});

app.post('/api/logs/clear', (req, res) => {
  logger.clear();
  res.json({ ok: true });
});

app.get('/api/logs/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Send initial backlog
  res.write(`event: init\ndata: ${JSON.stringify(logger.getRecent(150))}\n\n`);

  const onLog = (entry) => {
    res.write(`event: log\ndata: ${JSON.stringify(entry)}\n\n`);
  };
  const onClear = () => {
    res.write(`event: clear\ndata: {}\n\n`);
  };

  logger.on('log', onLog);
  logger.on('clear', onClear);

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    logger.off('log', onLog);
    logger.off('clear', onClear);
  });
});

// ==========================================
// Start Server & Cron Scheduler
// ==========================================
app.listen(config.port, () => {
  logger.success('Server', `Horror Shorts Dashboard running at http://localhost:${config.port}`);
  logger.info('Config', `Drive Folder ID: ${config.drive.folderId}`);
  logger.info(
    'Config',
    `Google Sheet ID: ${config.sheets.spreadsheetId || '(not configured yet - set GOOGLE_SHEET_ID in .env)'}`
  );
  pipeline.startScheduler();
});
