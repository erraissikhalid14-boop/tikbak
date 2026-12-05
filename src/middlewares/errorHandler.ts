import { NextFunction, Request, Response } from 'express';
import axios from 'axios';
import { AppError, ApiErrorShape } from '../types';
import logger from '../utils/logger';

function sourceLocation(stack?: string): string | undefined {
  const match = stack?.split('\n').find((line) => /\([^)]*:\d+:\d+\)|at .*:\d+:\d+/.test(line));
  return match?.trim();
}
function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    return new AppError(`Upstream request failed${status ? ` with HTTP ${status}` : `: ${err.message}`}`, 502, 'DOWNLOAD_FAILED', { upstreamStatus: status });
  }
  if (err instanceof Error) {
    const systemCode = (err as NodeJS.ErrnoException).code;
    return new AppError(err.message || 'Request processing failed', 500, systemCode ? 'FILESYSTEM_ERROR' : 'REQUEST_FAILED');
  }
  return new AppError(String(err), 500, 'REQUEST_FAILED');
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} not found` } } as ApiErrorShape);
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const normalized = normalizeError(err);
  const stack = err instanceof Error ? err.stack : undefined;
  logger.error(`Request failed [${normalized.code}] ${req.method} ${req.originalUrl}: ${normalized.message}`, {
    stack,
    source: sourceLocation(stack),
  });
  const body: ApiErrorShape = {
    success: false,
    error: { code: normalized.code, message: normalized.message, details: normalized.details },
  };
  res.status(normalized.statusCode).json(body);
}
