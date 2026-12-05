import fs from 'fs';
import path from 'path';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegPath from 'ffmpeg-static';
import { v4 as uuidv4 } from 'uuid';
import config from '../config';
import { AppError, DownloadFormat, TikTokVideoMeta } from '../types';
import { ensureTempDir, sanitizeFileName } from '../utils/fileUtils';
import { streamMediaTo } from './tiktok.service';
import logger from '../utils/logger';

interface DownloadedFile { jobId: string; filePath: string; fileName: string; }

function asMessage(err: unknown): string { return err instanceof Error ? err.message : String(err); }

async function downloadRawVideo(meta: TikTokVideoMeta, jobId: string): Promise<string> {
  try {
    ensureTempDir();
    const rawPath = path.join(config.tempDir, `${jobId}_raw.mp4`);
    const response = await streamMediaTo(meta.playUrl);
    const writer = fs.createWriteStream(rawPath, { flags: 'wx' });
    const maxBytes = config.maxFileSizeMb * 1024 * 1024;
    let bytesWritten = 0;
    let settled = false;

    await new Promise<void>((resolve, reject) => {
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        writer.destroy();
        (response.data as any).destroy();
        reject(err);
      };
      response.data.on('data', (chunk: Buffer) => {
        bytesWritten += chunk.length;
        if (bytesWritten > maxBytes) fail(new AppError('Video exceeds maximum allowed file size', 413, 'FILE_TOO_LARGE'));
      });
      response.data.on('error', (err: Error) => fail(new AppError(`Media stream failed: ${err.message}`, 502, 'DOWNLOAD_FAILED')));
      writer.on('error', (err: Error) => fail(new AppError(`Could not write temporary video: ${err.message}`, 500, 'FILESYSTEM_ERROR')));
      writer.on('finish', () => {
        if (settled) return;
        settled = true;
        if (bytesWritten === 0) reject(new AppError('TikTok returned an empty media file', 502, 'DOWNLOAD_FAILED'));
        else resolve();
      });
      response.data.pipe(writer);
    });
    return rawPath;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(`Video download failed: ${asMessage(err)}`, 502, 'DOWNLOAD_FAILED');
  }
}

function outputName(meta: TikTokVideoMeta, jobId: string, extension: string): string {
  return `${sanitizeFileName(meta.title || meta.id) || 'tiktok'}_${jobId.slice(0, 8)}.${extension}`;
}

export async function prepareMp4(meta: TikTokVideoMeta): Promise<DownloadedFile> {
  const jobId = uuidv4();
  const rawPath = await downloadRawVideo(meta, jobId);
  const fileName = outputName(meta, jobId, 'mp4');
  const finalPath = path.join(config.tempDir, fileName);
  try {
    await fs.promises.rename(rawPath, finalPath);
    return { jobId, filePath: finalPath, fileName };
  } catch (err) {
    await fs.promises.unlink(rawPath).catch(() => undefined);
    throw new AppError(`Could not finalize MP4 file: ${asMessage(err)}`, 500, 'FILESYSTEM_ERROR');
  }
}

export async function prepareMp3(meta: TikTokVideoMeta): Promise<DownloadedFile> {
  const jobId = uuidv4();
  const rawPath = await downloadRawVideo(meta, jobId);
  const fileName = outputName(meta, jobId, 'mp3');
  const finalPath = path.join(config.tempDir, fileName);
  try {
    // Prefer an explicitly configured binary, then use the bundled binary on Vercel.
    if (process.env.FFMPEG_PATH) {
      ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
    } else if (ffmpegPath) {
      ffmpeg.setFfmpegPath(ffmpegPath);
    }
    await new Promise<void>((resolve, reject) => {
      ffmpeg(rawPath)
        .noVideo()
        .audioCodec('libmp3lame')
        .audioBitrate(192)
        .format('mp3')
        .on('error', (err: Error) => reject(new AppError(`FFmpeg conversion failed: ${err.message}`, 500, 'FFMPEG_ERROR')))
        .on('end', () => resolve())
        .save(finalPath);
    });
    const stat = await fs.promises.stat(finalPath);
    if (stat.size === 0) throw new AppError('FFmpeg produced an empty MP3 file', 500, 'FFMPEG_ERROR');
    return { jobId, filePath: finalPath, fileName };
  } catch (err) {
    logger.error(`FFmpeg conversion failed for ${rawPath}`, { stack: err instanceof Error ? err.stack : undefined });
    await fs.promises.unlink(finalPath).catch(() => undefined);
    if (err instanceof AppError) throw err;
    throw new AppError(`FFmpeg conversion failed: ${asMessage(err)}`, 500, 'FFMPEG_ERROR');
  } finally {
    await fs.promises.unlink(rawPath).catch(() => undefined);
  }
}

export async function prepareDownload(meta: TikTokVideoMeta, format: DownloadFormat): Promise<DownloadedFile> {
  return format === 'mp3' ? prepareMp3(meta) : prepareMp4(meta);
}
