import { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import config from '../config';
import { resolveTikTokVideo } from '../services/tiktok.service';
import { prepareDownload } from '../services/converter.service';
import { getFileSize } from '../utils/fileUtils';
import { ApiSuccessShape, DownloadJobResult, DownloadRequestBody } from '../types';
import logger from '../utils/logger';

export async function handleResolve(
  req: Request<unknown, unknown, { url: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { url } = req.body;
    const meta = await resolveTikTokVideo(url);
    res.status(200).json({ success: true, data: meta } as ApiSuccessShape<typeof meta>);
  } catch (err) {
    next(err);
  }
}

export async function handleDownload(
  req: Request<unknown, unknown, DownloadRequestBody>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { url, format } = req.body;

    logger.info(`Download requested | format=${format} | url=${url}`);

    const meta = await resolveTikTokVideo(url);
    const file = await prepareDownload(meta, format);
    const sizeBytes = await getFileSize(file.filePath);

    const expiresAt = new Date(
      Date.now() + config.fileTtlMinutes * 60 * 1000
    ).toISOString();

    const result: DownloadJobResult = {
      jobId: file.jobId,
      format,
      fileName: file.fileName,
      filePath: file.filePath,
      fileUrl: `${config.publicBaseUrl}/api/v1/files/${encodeURIComponent(file.fileName)}`,
      sizeBytes,
      meta,
      expiresAt,
    };

    res.status(201).json({ success: true, data: result } as ApiSuccessShape<DownloadJobResult>);
  } catch (err) {
    next(err);
  }
}

export async function handleServeFile(
  req: Request<{ fileName: string }>,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { fileName } = req.params;

    // Prevent path traversal
    const safeName = path.basename(fileName);
    const filePath = path.join(config.tempDir, safeName);

    if (!filePath.startsWith(config.tempDir) || !fs.existsSync(filePath)) {
      res.status(404).json({
        success: false,
        error: { code: 'FILE_NOT_FOUND', message: 'File not found or has expired' },
      });
      return;
    }

    res.download(filePath, safeName);
  } catch (err) {
    next(err);
  }
}
