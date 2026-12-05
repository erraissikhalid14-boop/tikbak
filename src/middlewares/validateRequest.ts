import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../types';

export const tiktokUrlSchema = z.string({ required_error: 'url is required' }).trim().min(1, 'url is required').refine((value) => {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      (host === 'tiktok.com' || host.endsWith('.tiktok.com')) &&
      url.pathname.length > 1;
  } catch { return false; }
}, { message: 'url must be a full TikTok URL such as https://www.tiktok.com/@user/video/123' });

export const downloadSchema = z.object({
  url: tiktokUrlSchema,
  format: z.enum(['mp4', 'mp3'], { errorMap: () => ({ message: "format must be either 'mp4' or 'mp3'" }) }),
});

export function validateBody(schema: z.ZodSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
      const hasInvalidUrl = result.error.issues.some((issue) => issue.path[0] === 'url');
      next(new AppError(hasInvalidUrl ? 'The supplied URL is not a valid TikTok URL' : 'Invalid request payload', 400, hasInvalidUrl ? 'INVALID_TIKTOK_URL' : 'VALIDATION_ERROR', details));
      return;
    }
    req.body = result.data;
    next();
  };
}
