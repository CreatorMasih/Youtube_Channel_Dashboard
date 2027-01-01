const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
const config = require('../config');
const logger = require('../utils/logger');

function resolveFfmpegBin() {
  if (config.ffmpeg.ffmpegPath && fs.existsSync(config.ffmpeg.ffmpegPath)) {
    return config.ffmpeg.ffmpegPath;
  }
  return ffmpegStatic || 'ffmpeg';
}

function resolveFfprobeBin() {
  if (config.ffmpeg.ffprobePath && fs.existsSync(config.ffmpeg.ffprobePath)) {
    return config.ffmpeg.ffprobePath;
  }
  return (ffprobeStatic && ffprobeStatic.path) || 'ffprobe';
}

function runBinary(bin, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const tail = stderr.trim().split('\n').slice(-6).join(' | ');
        reject(new Error(`${path.basename(bin)} exited with code ${code}: ${tail}`));
      }
    });
  });
}

async function hasAudioStream(inputPath) {
  try {
    const { stdout } = await runBinary(resolveFfprobeBin(), [
      '-v', 'error',
      '-select_streams', 'a',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      inputPath
    ]);
    return stdout.trim().length > 0;
  } catch (err) {
    logger.warn('FFmpeg', `ffprobe check failed (${err.message}); assuming audio exists.`);
    return true;
  }
}

class FfmpegService {
  /**
   * Returns video duration in seconds using ffprobe.
   */
  async getVideoDuration(inputPath) {
    try {
      const { stdout } = await runBinary(resolveFfprobeBin(), [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        inputPath
      ]);
      const secs = parseFloat(stdout.trim());
      return Number.isFinite(secs) ? secs : 0;
    } catch (err) {
      logger.warn('FFmpeg', `Could not probe duration (${err.message}); assuming short video.`);
      return 0;
    }
  }

  /**
   * Processes a video (or a specific time segment for auto-split parts) with:
   *  - 105% zoom-in (scaled & center-cropped with even dimensions for x264)
   *  - 1.03x playback speed (video setpts + audio atempo)
   *  - Subtle dark vignette filter
   *  - Optional PNG watermark overlay (if assets/watermark.png exists)
   */
  async editHorrorShort(inputPath, fileId, segment = null) {
    const safeId = String(fileId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const outputPath = path.join(config.tempDir, `${safeId}_edited.mp4`);
    const zoom = Number.isFinite(config.ffmpeg.zoom) ? config.ffmpeg.zoom : 1.05;
    const speed = Number.isFinite(config.ffmpeg.speed) ? config.ffmpeg.speed : 1.03;
    const vignetteAngle = config.ffmpeg.vignetteAngle || 'PI/4';
    const watermarkExists = fs.existsSync(config.ffmpeg.watermarkPath);
    const hasAudio = await hasAudioStream(inputPath);

    const segLabel = segment
      ? `, segment=${segment.startSec}s+${segment.durationSec}s`
      : '';

    logger.info(
      'FFmpeg',
      `Editing video (zoom=${Math.round(zoom * 100)}%, speed=${speed}x, vignette=${vignetteAngle}, watermark=${watermarkExists ? 'ON' : 'OFF'}${segLabel})...`
    );

    const videoChain = [
      `scale=iw*${zoom}:ih*${zoom}`,
      `crop=trunc(iw/${zoom}/2)*2:trunc(ih/${zoom}/2)*2`,
      `setpts=PTS/${speed}`,
      `vignette=${vignetteAngle}`
    ].join(',');

    const args = ['-y'];
    if (segment && Number.isFinite(segment.startSec) && segment.startSec > 0) {
      args.push('-ss', String(segment.startSec));
    }
    args.push('-i', inputPath);
    if (segment && Number.isFinite(segment.durationSec) && segment.durationSec > 0) {
      args.push('-t', String(segment.durationSec));
    }

    const filterParts = [];

    if (watermarkExists) {
      args.push('-i', config.ffmpeg.watermarkPath);
      const opacity = Math.min(1, Math.max(0.1, config.ffmpeg.watermarkOpacity || 0.65));
      filterParts.push(`[0:v]${videoChain}[vbase]`);
      filterParts.push(`[1:v]format=rgba,colorchannelmixer=aa=${opacity}[wm]`);
      filterParts.push(`[vbase][wm]overlay=W-w-28:H-h-28[vout]`);
    } else {
      filterParts.push(`[0:v]${videoChain}[vout]`);
    }

    if (hasAudio) {
      filterParts.push(`[0:a]atempo=${speed}[aout]`);
    }

    args.push('-filter_complex', filterParts.join(';'));
    args.push('-map', '[vout]');

    if (hasAudio) {
      args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-an');
    }

    args.push(
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outputPath
    );

    await runBinary(resolveFfmpegBin(), args);

    const outStats = fs.statSync(outputPath);
    logger.success(
      'FFmpeg',
      `Finished editing (${(outStats.size / (1024 * 1024)).toFixed(2)} MB) -> ${path.basename(outputPath)}`
    );

    return outputPath;
  }
}

module.exports = new FfmpegService();
