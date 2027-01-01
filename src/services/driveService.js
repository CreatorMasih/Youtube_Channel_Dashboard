const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const config = require('../config');
const googleAuth = require('./googleAuth');
const logger = require('../utils/logger');

class DriveService {
  _getDrive() {
    return google.drive({ version: 'v3', auth: googleAuth.getClient() });
  }

  /**
   * Recursively lists all .mp4 files inside the configured Google Drive folder
   * and its subfolders (e.g., Part 1, Part 2, ..., Part 6) in natural sequence.
   */
  async listMp4Videos(rootFolderId = config.drive.folderId) {
    const drive = this._getDrive();
    const allVideos = [];
    const visited = new Set();

    const scanFolder = async (folderId, folderPath = '', depth = 0) => {
      if (visited.has(folderId) || depth > 3) return;
      visited.add(folderId);

      const children = [];
      let pageToken = undefined;

      do {
        const res = await drive.files.list({
          q: `'${folderId}' in parents and trashed = false`,
          fields: 'nextPageToken, files(id, name, mimeType, size, webViewLink, createdTime)',
          pageSize: 100,
          pageToken,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true
        });
        children.push(...(res.data.files || []));
        pageToken = res.data.nextPageToken;
      } while (pageToken);

      // Natural sort so Part 1, Part 2, ..., Part 10 stay in exact order
      children.sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      );

      const subfolders = [];
      for (const item of children) {
        if (item.mimeType === 'application/vnd.google-apps.folder') {
          subfolders.push(item);
        } else if (
          item.mimeType === 'video/mp4' ||
          item.name.toLowerCase().endsWith('.mp4')
        ) {
          allVideos.push({
            ...item,
            folderName: folderPath
          });
        }
      }

      for (const sub of subfolders) {
        const nextPath = folderPath ? `${folderPath} / ${sub.name}` : sub.name;
        await scanFolder(sub.id, nextPath, depth + 1);
      }
    };

    await scanFolder(rootFolderId, '', 0);

    logger.info(
      'Drive',
      `Scanned folder ${rootFolderId} (including subfolders): found ${allVideos.length} .mp4 video(s).`
    );
    return allVideos;
  }

  /**
   * Downloads a Drive file (automatically resolving Drive shortcuts to their targetId)
   * to temp/<fileId>_raw.mp4
   */
  async downloadVideo(fileId, originalName = 'video.mp4') {
    const drive = this._getDrive();
    fs.mkdirSync(config.tempDir, { recursive: true });

    let downloadId = fileId;
    try {
      const metaRes = await drive.files.get({
        fileId,
        fields: 'id, name, mimeType, shortcutDetails',
        supportsAllDrives: true
      });
      const meta = metaRes.data || {};
      if (
        meta.mimeType === 'application/vnd.google-apps.shortcut' &&
        meta.shortcutDetails &&
        meta.shortcutDetails.targetId
      ) {
        downloadId = meta.shortcutDetails.targetId;
        logger.info('Drive', `Resolved Drive shortcut ${fileId} -> target ${downloadId}`);
      }
    } catch (metaErr) {
      logger.warn('Drive', `Shortcut check skipped (${metaErr.message}); trying direct download.`);
    }

    const safeBase = `${fileId}_raw.mp4`;
    const destPath = path.join(config.tempDir, safeBase);

    logger.info('Drive', `Downloading "${originalName}" (${downloadId})...`);

    const response = await drive.files.get(
      { fileId: downloadId, alt: 'media', supportsAllDrives: true },
      { responseType: 'stream' }
    );

    await new Promise((resolve, reject) => {
      const writeStream = fs.createWriteStream(destPath);
      response.data
        .on('error', reject)
        .pipe(writeStream)
        .on('finish', resolve)
        .on('error', reject);
    });

    const stats = fs.statSync(destPath);
    logger.success(
      'Drive',
      `Downloaded "${originalName}" (${(stats.size / (1024 * 1024)).toFixed(2)} MB).`
    );
    return destPath;
  }
}

module.exports = new DriveService();
