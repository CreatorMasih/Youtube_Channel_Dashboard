const path = require('path');
require('dotenv').config();

const ROOT_DIR = path.resolve(__dirname, '..');

function parseSlot(slotStr, fallback) {
  const val = (slotStr || fallback).trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(val);
  if (!match) return { hour: 20, minute: 0, label: fallback };
  const hour = Math.min(23, Math.max(0, parseInt(match[1], 10)));
  const minute = Math.min(59, Math.max(0, parseInt(match[2], 10)));
  return {
    hour,
    minute,
    label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  };
}

const slot1 = parseSlot(process.env.SCHEDULE_SLOT_1, '20:00');
const slot2 = parseSlot(process.env.SCHEDULE_SLOT_2, '22:00');

module.exports = {
  port: parseInt(process.env.PORT || '3000', 10),
  rootDir: ROOT_DIR,
  dataDir: path.join(ROOT_DIR, 'data'),
  tempDir: path.join(ROOT_DIR, 'temp'),
  tokenPath: path.join(ROOT_DIR, 'data', 'tokens.json'),

  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/google/callback',
    refreshToken: process.env.GOOGLE_REFRESH_TOKEN || '',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly'
    ]
  },

  security: {
    dashboardPassword: process.env.DASHBOARD_PASSWORD || '',
    cronSecret: process.env.CRON_SECRET || ''
  },

  drive: {
    folderId: process.env.DRIVE_FOLDER_ID || '1_-veCKo1ZziX9ovZBFuOyyCgvpTMyd2c'
  },

  sheets: {
    spreadsheetId: process.env.GOOGLE_SHEET_ID || '',
    tabName: process.env.GOOGLE_SHEET_TAB || 'Queue',
    headers: [
      'File ID',
      'Title',
      'Drive Link',
      'Status',
      'Scheduled Time',
      'YouTube URL',
      'Error Log'
    ]
  },

  schedule: {
    timezone: process.env.TIMEZONE || 'Asia/Kolkata',
    slots: [slot1, slot2],
    autoRescanCron: process.env.AUTO_RESCAN_CRON || '*/30 * * * *'
  },

  youtube: {
    privacyStatus: process.env.YOUTUBE_PRIVACY_STATUS || 'public',
    categoryId: process.env.YOUTUBE_CATEGORY_ID || '24',
    schedulePublish: String(process.env.SCHEDULE_PUBLISH || 'false').toLowerCase() === 'true'
  },

  ffmpeg: {
    ffmpegPath: process.env.FFMPEG_PATH || '',
    ffprobePath: process.env.FFPROBE_PATH || '',
    zoom: parseFloat(process.env.VIDEO_ZOOM || '1.05'),
    speed: parseFloat(process.env.VIDEO_SPEED || '1.03'),
    vignetteAngle: process.env.VIGNETTE_ANGLE || 'PI/4',
    maxShortSeconds: parseFloat(process.env.MAX_SHORT_SECONDS || '59'),
    splitChunkSeconds: parseFloat(process.env.SPLIT_CHUNK_SECONDS || '55'),
    watermarkPath: process.env.WATERMARK_PATH
      ? path.resolve(ROOT_DIR, process.env.WATERMARK_PATH)
      : path.join(ROOT_DIR, 'assets', 'watermark.png'),
    watermarkOpacity: parseFloat(process.env.WATERMARK_OPACITY || '0.65')
  },

  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
  }
};
