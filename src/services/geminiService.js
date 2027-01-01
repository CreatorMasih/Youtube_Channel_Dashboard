const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const ffmpegStatic = require('ffmpeg-static');
const config = require('../config');
const logger = require('../utils/logger');
const { generateHorrorMetadata } = require('../utils/metadataGenerator');

function resolveFfmpegBin() {
  if (config.ffmpeg.ffmpegPath && fs.existsSync(config.ffmpeg.ffmpegPath)) {
    return config.ffmpeg.ffmpegPath;
  }
  return ffmpegStatic || 'ffmpeg';
}

function extractFrame(videoPath, timestampSec, outJpgPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-ss', String(Math.max(0, timestampSec)),
      '-i', videoPath,
      '-frames:v', '1',
      '-vf', 'scale=480:-2',
      '-q:v', '6',
      outJpgPath
    ];
    const proc = spawn(resolveFfmpegBin(), args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outJpgPath)) {
        resolve(outJpgPath);
      } else {
        reject(new Error(`Frame extract failed (${code}): ${stderr.slice(-150)}`));
      }
    });
  });
}

class GeminiService {
  isConfigured() {
    return Boolean(config.gemini.apiKey);
  }

  /**
   * Extracts 4 sample frames from the video segment and asks Gemini 2.5 Flash
   * to write a viral Hinglish/English YouTube Shorts title, description & tags.
   */
  async generateMetadataFromVideo(videoPath, {
    fileId = '',
    originalTitle = '',
    durationSec = 45,
    partNumber = null,
    totalParts = null
  } = {}) {
    const fallback = generateHorrorMetadata(originalTitle, fileId, { partNumber, totalParts });

    if (!this.isConfigured()) {
      logger.warn(
        'Gemini',
        'GEMINI_API_KEY not set in .env — using built-in horror title generator.'
      );
      return fallback;
    }

    const framePaths = [];
    try {
      const safeDur = Math.max(4, durationSec || 40);
      const timestamps = [
        safeDur * 0.12,
        safeDur * 0.36,
        safeDur * 0.62,
        safeDur * 0.85
      ];

      for (let i = 0; i < timestamps.length; i++) {
        const frameFile = path.join(config.tempDir, `${fileId.replace(/[^a-zA-Z0-9_-]/g, '_')}_f${i}.jpg`);
        try {
          await extractFrame(videoPath, timestamps[i], frameFile);
          framePaths.push(frameFile);
        } catch (_) {
          // skip individual frame error
        }
      }

      if (framePaths.length === 0) {
        logger.warn('Gemini', 'Could not extract frames for Gemini; using fallback metadata.');
        return fallback;
      }

      const partContext = partNumber
        ? `This video is Part ${partNumber}${totalParts ? ` of ${totalParts}` : ''} of a multi-part horror story. You MUST clearly include "(Part ${partNumber})" in the title and mention "Part ${partNumber + 1} coming next!" in the description (unless it is the final part).`
        : 'If the on-screen text in the frames explicitly shows a Part number (like Part 1 or Part 2), include it in the title.';

      const prompt = [
        'You are a viral YouTube Shorts strategist for a Hindi/Hinglish + English 3D Animated Horror Stories channel in India.',
        'Look closely at these 4 frames from a horror short video and generate an irresistible, suspenseful YouTube Shorts title, description, and tags.',
        `Optional story hint (ignore if generic/spammy): "${originalTitle}"`,
        partContext,
        'Rules:',
        '- Title MUST be under 88 characters, catchy, suspenseful (Hinglish or simple punchy English), and end with "#horror #shorts".',
        '- NEVER include website names like "WorkLinc", "Bundle", "Reels", or raw file names.',
        '- Description should be 2-3 short suspenseful lines + hashtags including #horror #scarystories #shorts #horrorshorts.',
        '- Return ONLY valid JSON with keys: "title" (string), "description" (string), "tags" (array of 8-12 strings).'
      ].join('\n');

      const parts = [{ text: prompt }];
      for (const fp of framePaths) {
        const base64 = fs.readFileSync(fp).toString('base64');
        parts.push({
          inline_data: {
            mime_type: 'image/jpeg',
            data: base64
          }
        });
      }

      const model = config.gemini.model || 'gemini-3.5-flash-lite';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

      logger.info('Gemini', `Analyzing ${framePaths.length} video frames with ${model} for viral title...`);

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.gemini.apiKey
        },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.8,
            responseMimeType: 'application/json'
          }
        })
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 220)}`);
      }

      const data = await resp.json();
      const rawText =
        data &&
        data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text;

      if (!rawText) {
        throw new Error('Gemini returned empty response.');
      }

      const parsed = JSON.parse(rawText);
      let title = String(parsed.title || fallback.title).trim();
      if (title.length > 98) title = `${title.slice(0, 95).trim()}...`;
      if (!title.toLowerCase().includes('#shorts')) {
        title = `${title.slice(0, 88).trim()} #shorts`;
      }

      const description = String(parsed.description || fallback.description).trim();
      const tags = Array.isArray(parsed.tags) && parsed.tags.length
        ? parsed.tags.map((t) => String(t).replace(/^#/, '').trim()).filter(Boolean)
        : fallback.tags;

      logger.success('Gemini', `Generated AI title: "${title}"`);
      return { title, description, tags };
    } catch (err) {
      logger.warn('Gemini', `AI title failed (${err.message}); using fallback title.`);
      return fallback;
    } finally {
      for (const fp of framePaths) {
        try {
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        } catch (_) {}
      }
    }
  }
}

module.exports = new GeminiService();
