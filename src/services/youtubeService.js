const fs = require('fs');
const { google } = require('googleapis');
const config = require('../config');
const googleAuth = require('./googleAuth');
const logger = require('../utils/logger');

class YouTubeService {
  _getYouTube() {
    return google.youtube({ version: 'v3', auth: googleAuth.getClient() });
  }

  /**
   * Uploads an edited MP4 file as a YouTube Short.
   * If publishAtIso is provided (and in the future), uploads as private with scheduled publishAt.
   */
  async uploadShort({ filePath, title, description, tags, publishAtIso = null }) {
    const youtube = this._getYouTube();

    const status = {
      selfDeclaredMadeForKids: false
    };

    if (publishAtIso) {
      status.privacyStatus = 'private';
      status.publishAt = publishAtIso;
    } else {
      status.privacyStatus = config.youtube.privacyStatus || 'public';
    }

    logger.info(
      'YouTube',
      `Uploading "${title}" (${publishAtIso ? `scheduled for ${publishAtIso}` : `privacy: ${status.privacyStatus}`})...`
    );

    const res = await youtube.videos.insert({
      part: ['snippet', 'status'],
      notifySubscribers: true,
      requestBody: {
        snippet: {
          title,
          description,
          tags,
          categoryId: config.youtube.categoryId || '24',
          defaultLanguage: 'en'
        },
        status
      },
      media: {
        mimeType: 'video/mp4',
        body: fs.createReadStream(filePath)
      }
    });

    const videoId = res.data && res.data.id;
    if (!videoId) {
      throw new Error('YouTube API did not return a video ID.');
    }

    const shortsUrl = `https://youtube.com/shorts/${videoId}`;
    logger.success('YouTube', `Uploaded successfully! ${shortsUrl}`);

    return {
      videoId,
      url: shortsUrl
    };
  }
}

module.exports = new YouTubeService();
