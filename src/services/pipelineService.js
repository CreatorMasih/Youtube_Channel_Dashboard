const fs = require('fs');
const cron = require('node-cron');
const config = require('../config');
const logger = require('../utils/logger');
const googleAuth = require('./googleAuth');
const driveService = require('./driveService');
const sheetsService = require('./sheetsService');
const ffmpegService = require('./ffmpegService');
const geminiService = require('./geminiService');
const youtubeService = require('./youtubeService');
const { generateHorrorMetadata } = require('../utils/metadataGenerator');

/**
 * Parses either a plain Drive File ID or a split-part ID like "<driveId>#part=2/4"
 */
function parseFileIdSpec(rawFileId) {
  const str = String(rawFileId || '').trim();
  const match = /^(.+?)#part=(\d+)\/(\d+)$/.exec(str);
  if (!match) {
    return { driveFileId: str, partNumber: null, totalParts: null };
  }
  return {
    driveFileId: match[1],
    partNumber: parseInt(match[2], 10),
    totalParts: parseInt(match[3], 10)
  };
}

/**
 * Returns the next upcoming scheduled slot Date (UTC timestamp) based on IST slots (default 20:00 & 22:00 IST).
 */
function getNextScheduledSlot(fromDate = new Date()) {
  // IST is fixed UTC+05:30 (no DST)
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(fromDate.getTime() + IST_OFFSET_MS);

  const year = nowIst.getUTCFullYear();
  const month = nowIst.getUTCMonth();
  const day = nowIst.getUTCDate();

  const sortedSlots = [...config.schedule.slots].sort(
    (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)
  );

  // Check today's slots, then tomorrow's first slot
  for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
    for (const slot of sortedSlots) {
      const candidateUtcMs =
        Date.UTC(year, month, day + dayOffset, slot.hour, slot.minute, 0, 0) - IST_OFFSET_MS;
      if (candidateUtcMs > fromDate.getTime() + 15000) {
        const candidateDate = new Date(candidateUtcMs);
        return {
          iso: candidateDate.toISOString(),
          istLabel: formatIst(candidateDate),
          slotLabel: `${slot.label} IST`
        };
      }
    }
  }

  const fallback = new Date(fromDate.getTime() + 60 * 60 * 1000);
  return {
    iso: fallback.toISOString(),
    istLabel: formatIst(fallback),
    slotLabel: '20:00 IST'
  };
}

function formatIst(date) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: config.schedule.timezone,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(date);
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (_) {
    // ignore cleanup errors
  }
}

class PipelineService {
  constructor() {
    this.isProcessing = false;
    this.currentFileId = null;
    this.currentStep = null;
    this.cronTasks = [];
    this.lastSyncAt = null;
  }

  getStatus() {
    const nextSlot = getNextScheduledSlot();
    return {
      isProcessing: this.isProcessing,
      currentFileId: this.currentFileId,
      currentStep: this.currentStep,
      lastSyncAt: this.lastSyncAt,
      nextSlot,
      slots: config.schedule.slots.map((s) => `${s.label} IST`),
      timezone: config.schedule.timezone,
      driveFolderId: config.drive.folderId,
      sheetConfigured: Boolean(config.sheets.spreadsheetId),
      authConfigured: googleAuth.isConfigured(),
      authenticated: googleAuth.isAuthenticated()
    };
  }

  /**
   * Scans Google Drive folder and syncs any new .mp4 files to the Google Sheet.
   */
  async syncDriveToSheet() {
    if (!googleAuth.isAuthenticated()) {
      throw new Error('Google account is not connected yet.');
    }

    logger.info('Sync', 'Scanning Google Drive folder for new .mp4 videos...');
    const [driveFiles, existingRows] = await Promise.all([
      driveService.listMp4Videos(),
      sheetsService.getAllRows()
    ]);

    const existingIds = new Set(existingRows.map((r) => parseFileIdSpec(r.fileId).driveFileId));
    const newEntries = [];

    for (const file of driveFiles) {
      if (existingIds.has(file.id)) continue;
      const isBundleJunk = /worklinc|reels\s*bundle|3d\s*animated/i.test(file.name);
      const sourceLabel = isBundleJunk
        ? file.name
        : file.folderName
          ? `${file.folderName} - ${file.name}`
          : file.name;
      const meta = generateHorrorMetadata(sourceLabel, file.id);
      newEntries.push({
        fileId: file.id,
        title: meta.title,
        driveLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
        status: 'Pending',
        scheduledTime: '',
        youtubeUrl: '',
        errorLog: ''
      });
    }

    const addedCount = await sheetsService.appendVideos(newEntries);
    this.lastSyncAt = new Date().toISOString();

    logger.success(
      'Sync',
      `Sync complete. Drive videos: ${driveFiles.length}, Newly added to Sheet: ${addedCount}.`
    );

    return {
      totalInDrive: driveFiles.length,
      added: addedCount
    };
  }

  /**
   * Fetches queue + summary counts from Google Sheet.
   */
  async getQueueSummary() {
    if (!googleAuth.isAuthenticated() || !config.sheets.spreadsheetId) {
      return {
        summary: { total: 0, uploaded: 0, pending: 0, failed: 0, editing: 0 },
        items: []
      };
    }

    const items = await sheetsService.getAllRows();
    const summary = {
      total: items.length,
      uploaded: 0,
      pending: 0,
      failed: 0,
      editing: 0
    };

    for (const item of items) {
      const st = (item.status || '').toLowerCase();
      if (st === 'uploaded') summary.uploaded++;
      else if (st === 'failed') summary.failed++;
      else if (st === 'editing' || st === 'uploading') summary.editing++;
      else summary.pending++;
    }

    return { summary, items };
  }

  /**
   * Processes either the next Pending video or a specific fileId (e.g., retry Failed).
   */
  async processNextVideo({ targetFileId = null, trigger = 'manual', schedulePublish = null } = {}) {
    if (this.isProcessing) {
      throw new Error(`Pipeline is already busy (${this.currentStep || 'processing'}). Please wait.`);
    }

    if (!googleAuth.isAuthenticated()) {
      throw new Error('Google account is not connected.');
    }

    this.isProcessing = true;
    this.currentStep = 'Checking queue';
    let rawPath = null;
    let editedPath = null;
    let targetRow = null;

    try {
      // Quick sync before scheduled runs to pick up newly added Drive videos
      if (trigger === 'cron') {
        try {
          await this.syncDriveToSheet();
        } catch (syncErr) {
          logger.warn('Pipeline', `Pre-upload Drive sync warning: ${syncErr.message}`);
        }
      }

      const rows = await sheetsService.getAllRows();
      if (targetFileId) {
        targetRow = rows.find((r) => r.fileId === targetFileId);
        if (!targetRow) {
          throw new Error(`Video with File ID "${targetFileId}" was not found in the Google Sheet.`);
        }
      } else {
        targetRow = rows.find((r) => (r.status || '').toLowerCase() === 'pending');
        if (!targetRow) {
          logger.info('Pipeline', 'No "Pending" videos found in the queue.');
          return { processed: false, reason: 'No pending videos in queue.' };
        }
      }

      this.currentFileId = targetRow.fileId;
      const useScheduledPublish =
        schedulePublish !== null ? schedulePublish : config.youtube.schedulePublish;
      const nextSlot = getNextScheduledSlot();
      const scheduledTimeDisplay = useScheduledPublish
        ? nextSlot.istLabel
        : formatIst(new Date());

      // Step 1: Mark Editing in Google Sheet
      this.currentStep = 'Editing';
      await sheetsService.updateRow(targetRow.rowNumber, {
        status: 'Editing',
        scheduledTime: scheduledTimeDisplay,
        errorLog: ''
      });
      logger.info(
        'Pipeline',
        `[${trigger.toUpperCase()}] Processing "${targetRow.title}" (Row ${targetRow.rowNumber})...`
      );

      // Step 2: Download from Google Drive (strip #part=X/Y if split)
      this.currentStep = 'Downloading from Drive';
      let { driveFileId, partNumber, totalParts } = parseFileIdSpec(targetRow.fileId);
      rawPath = await driveService.downloadVideo(driveFileId, `${targetRow.title}.mp4`);

      // Step 2.5: Probe duration — auto-split long videos (> 59s) into 55s Shorts parts!
      const rawDuration = await ffmpegService.getVideoDuration(rawPath);
      const chunkSec = config.ffmpeg.splitChunkSeconds || 55;
      let segment = null;

      if (partNumber && totalParts) {
        const startSec = (partNumber - 1) * chunkSec;
        const remaining = Math.max(5, rawDuration - startSec);
        segment = { startSec, durationSec: Math.min(chunkSec, remaining) };
        logger.info(
          'Pipeline',
          `Processing split Part ${partNumber}/${totalParts} (${startSec}s -> ${Math.round(startSec + segment.durationSec)}s of ${Math.round(rawDuration)}s).`
        );
      } else if (rawDuration > (config.ffmpeg.maxShortSeconds || 59)) {
        totalParts = Math.ceil(rawDuration / chunkSec);
        partNumber = 1;
        segment = { startSec: 0, durationSec: chunkSec };

        logger.info(
          'Pipeline',
          `Long video detected (${Math.round(rawDuration)}s)! Auto-splitting into ${totalParts} Shorts parts (${chunkSec}s each).`
        );

        // Convert current row to Part 1/N and queue Part 2..N as Pending in Google Sheet
        const baseCleanTitle = targetRow.title.replace(/\s*\(Part\s*\d+(?:\/\d+)?\)/gi, '').trim();
        targetRow.fileId = `${driveFileId}#part=1/${totalParts}`;
        await sheetsService.updateRow(targetRow.rowNumber, {
          fileId: targetRow.fileId,
          title: `${baseCleanTitle.slice(0, 75)} (Part 1/${totalParts})`,
          status: 'Editing'
        });

        const extraRows = [];
        for (let p = 2; p <= totalParts; p++) {
          extraRows.push({
            fileId: `${driveFileId}#part=${p}/${totalParts}`,
            title: `${baseCleanTitle.slice(0, 75)} (Part ${p}/${totalParts})`,
            driveLink: targetRow.driveLink,
            status: 'Pending',
            scheduledTime: '',
            youtubeUrl: '',
            errorLog: ''
          });
        }
        await sheetsService.appendVideos(extraRows);
      }

      // Step 3: Auto-edit with FFmpeg (105% zoom, 1.03x speed, dark vignette, optional watermark)
      this.currentStep = 'FFmpeg Auto-Editing';
      editedPath = await ffmpegService.editHorrorShort(rawPath, targetRow.fileId, segment);

      // Step 4: Generate viral title, description & tags using Gemini AI (with fallback)
      this.currentStep = 'Gemini AI Title Generation';
      const editedDuration = await ffmpegService.getVideoDuration(editedPath);
      const aiMeta = await geminiService.generateMetadataFromVideo(editedPath, {
        fileId: targetRow.fileId,
        originalTitle: targetRow.title,
        durationSec: editedDuration || (segment ? segment.durationSec : rawDuration),
        partNumber,
        totalParts
      });
      const finalTitle = aiMeta.title;

      // Step 5: Upload to YouTube Data API v3
      this.currentStep = 'Uploading to YouTube';
      const uploadResult = await youtubeService.uploadShort({
        filePath: editedPath,
        title: finalTitle,
        description: aiMeta.description,
        tags: aiMeta.tags,
        publishAtIso: useScheduledPublish ? nextSlot.iso : null
      });

      // Step 6: Update Sheet -> Uploaded (also saves Gemini AI title in Sheet!)
      await sheetsService.updateRow(targetRow.rowNumber, {
        fileId: targetRow.fileId,
        title: finalTitle,
        status: 'Uploaded',
        scheduledTime: scheduledTimeDisplay,
        youtubeUrl: uploadResult.url,
        errorLog: ''
      });
      youtubeService.invalidateCache();

      logger.success(
        'Pipeline',
        `Completed "${finalTitle}" -> ${uploadResult.url}`
      );

      return {
        processed: true,
        fileId: targetRow.fileId,
        title: finalTitle,
        youtubeUrl: uploadResult.url
      };
    } catch (err) {
      logger.error('Pipeline', `Failed processing video: ${err.message}`);
      if (targetRow) {
        try {
          await sheetsService.updateRow(targetRow.rowNumber, {
            status: 'Failed',
            errorLog: `${new Date().toISOString()} - ${err.message}`.slice(0, 450)
          });
        } catch (sheetErr) {
          logger.error('Sheets', `Could not write error to Sheet: ${sheetErr.message}`);
        }
      }
      throw err;
    } finally {
      safeUnlink(rawPath);
      safeUnlink(editedPath);
      this.isProcessing = false;
      this.currentFileId = null;
      this.currentStep = null;
    }
  }

  /**
   * Starts daily cron jobs for 8:00 PM IST and 10:00 PM IST (2 videos/day)
   * plus periodic Drive folder rescanning.
   */
  startScheduler() {
    this.stopScheduler();

    // Daily upload slots (default: 20:00 and 22:00 Asia/Kolkata)
    config.schedule.slots.forEach((slot, idx) => {
      const expr = `${slot.minute} ${slot.hour} * * *`;
      const task = cron.schedule(
        expr,
        async () => {
          logger.info('Scheduler', `Daily slot #${idx + 1} triggered (${slot.label} IST).`);
          if (!googleAuth.isAuthenticated()) {
            logger.warn('Scheduler', 'Skipped scheduled upload: Google account not connected.');
            return;
          }
          try {
            await this.processNextVideo({ trigger: 'cron', schedulePublish: false });
          } catch (err) {
            logger.error('Scheduler', `Scheduled upload #${idx + 1} failed: ${err.message}`);
          }
        },
        { timezone: config.schedule.timezone }
      );
      this.cronTasks.push(task);
      logger.info('Scheduler', `Scheduled daily upload slot #${idx + 1} at ${slot.label} ${config.schedule.timezone} (${expr}).`);
    });

    // Periodic Drive rescan (every 30 mins by default)
    if (cron.validate(config.schedule.autoRescanCron)) {
      const rescanTask = cron.schedule(
        config.schedule.autoRescanCron,
        async () => {
          if (!googleAuth.isAuthenticated() || this.isProcessing) return;
          try {
            await this.syncDriveToSheet();
          } catch (err) {
            logger.warn('Scheduler', `Auto Drive rescan error: ${err.message}`);
          }
        },
        { timezone: config.schedule.timezone }
      );
      this.cronTasks.push(rescanTask);
      logger.info('Scheduler', `Scheduled Drive auto-rescan (${config.schedule.autoRescanCron}).`);
    }
  }

  stopScheduler() {
    for (const task of this.cronTasks) {
      task.stop();
    }
    this.cronTasks = [];
  }
}

module.exports = new PipelineService();
