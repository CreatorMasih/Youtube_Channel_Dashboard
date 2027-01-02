const fs = require('fs');
const { google } = require('googleapis');
const config = require('../config');
const googleAuth = require('./googleAuth');
const logger = require('../utils/logger');

const STATS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes cache to save YouTube API quota

function extractVideoId(url) {
  if (!url) return null;
  const match = String(url).match(/(?:shorts\/|watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

class YouTubeService {
  constructor() {
    this._statsCache = null;
    this._statsCachedAt = 0;
  }

  _getYouTube() {
    return google.youtube({ version: 'v3', auth: googleAuth.getClient() });
  }

  /**
   * Fetches channel summary (subscribers, total views, video count)
   * and per-video views/likes/comments for all uploaded Shorts (batched 50 at a time, cached 2 mins).
   */
  async getAnalytics(uploadedItems = [], { forceRefresh = false } = {}) {
    if (!googleAuth.isAuthenticated()) {
      return null;
    }

    const now = Date.now();
    if (!forceRefresh && this._statsCache && now - this._statsCachedAt < STATS_CACHE_TTL_MS) {
      return this._statsCache;
    }

    const youtube = this._getYouTube();

    // 1. Channel-level stats
    const chRes = await youtube.channels.list({
      part: ['snippet', 'statistics'],
      mine: true
    });
    const ch = (chRes.data.items && chRes.data.items[0]) || null;
    const channel = ch
      ? {
          id: ch.id,
          title: ch.snippet?.title || 'YouTube Channel',
          avatar: ch.snippet?.thumbnails?.default?.url || '',
          subscribers: parseInt(ch.statistics?.subscriberCount || '0', 10),
          totalViews: parseInt(ch.statistics?.viewCount || '0', 10),
          totalVideos: parseInt(ch.statistics?.videoCount || '0', 10)
        }
      : null;

    // 2. Per-video stats for uploaded Shorts (50 IDs per API call = 1 quota unit!)
    const idList = [];
    for (const item of uploadedItems) {
      const vid = extractVideoId(item.youtubeUrl);
      if (vid && !idList.includes(vid)) idList.push(vid);
    }

    const videosById = {};
    let shortsViews = 0;
    let shortsLikes = 0;
    let shortsComments = 0;

    for (let i = 0; i < idList.length; i += 50) {
      const chunk = idList.slice(i, i + 50);
      const vRes = await youtube.videos.list({
        part: ['statistics', 'snippet'],
        id: chunk
      });
      for (const v of vRes.data.items || []) {
        const views = parseInt(v.statistics?.viewCount || '0', 10);
        const likes = parseInt(v.statistics?.likeCount || '0', 10);
        const comments = parseInt(v.statistics?.commentCount || '0', 10);
        shortsViews += views;
        shortsLikes += likes;
        shortsComments += comments;
        videosById[v.id] = {
          id: v.id,
          title: v.snippet?.title || '',
          views,
          likes,
          comments,
          publishedAt: v.snippet?.publishedAt || ''
        };
      }
    }

    const topVideos = Object.values(videosById)
      .sort((a, b) => b.views - a.views)
      .slice(0, 7);

    const payload = {
      fetchedAt: new Date().toISOString(),
      channel,
      totals: {
        shortsViews,
        shortsLikes,
        shortsComments,
        trackedUploaded: Object.keys(videosById).length
      },
      videosById,
      topVideos
    };

    this._statsCache = payload;
    this._statsCachedAt = now;
    return payload;
  }

  invalidateCache() {
    this._statsCache = null;
    this._statsCachedAt = 0;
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
