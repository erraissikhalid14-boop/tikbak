import axios, { AxiosError, AxiosResponse } from 'axios';
import { AppError, TikTokVideoMeta } from '../types';
import logger from '../utils/logger';
import config from '../config';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const httpClient = axios.create({
  timeout: config.downloadTimeoutMs,
  headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json' },
  validateStatus: () => true,
});

function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) return `${err.message}${err.response?.status ? ` (HTTP ${err.response.status})` : ''}`;
  return err instanceof Error ? err.message : String(err);
}
function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch { return false; }
}
function extractItemStruct(json: any): any | null {
  const universal = json?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
  if (universal) return universal;
  const itemModule = json?.ItemModule;
  return itemModule && typeof itemModule === 'object' ? itemModule[Object.keys(itemModule)[0]] || null : null;
}

async function resolveCanonicalUrl(url: string): Promise<string> {
  try {
    const response = await httpClient.get(url, { maxRedirects: 5 });
    const resolved = response.request?.res?.responseUrl;
    return typeof resolved === 'string' && resolved ? resolved : url;
  } catch (err) {
    logger.warn(`Could not resolve short URL, using original: ${errorMessage(err)}`);
    return url;
  }
}

async function fetchViaDirectScrape(url: string): Promise<TikTokVideoMeta | null> {
  const canonicalUrl = await resolveCanonicalUrl(url);
  const response = await httpClient.get<string>(canonicalUrl, { headers: { Accept: 'text/html,application/xhtml+xml' } });
  if (response.status < 200 || response.status >= 300) {
    throw new AppError(`TikTok page returned HTTP ${response.status}`, 422, 'EXTRACTOR_ERROR');
  }
  const html = typeof response.data === 'string' ? response.data : '';
  const scripts = [
    html.match(/<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1],
    html.match(/<script[^>]+id=["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/i)?.[1],
  ].filter((value): value is string => Boolean(value));

  for (const script of scripts) {
    try {
      const itemStruct = extractItemStruct(JSON.parse(script));
      const playUrl = itemStruct?.video?.playAddr || itemStruct?.video?.downloadAddr;
      if (!itemStruct || !isValidHttpUrl(playUrl)) continue;
      return {
        id: String(itemStruct.id || ''),
        title: itemStruct.desc || 'tiktok_video',
        author: {
          username: itemStruct.author?.uniqueId || 'unknown',
          nickname: itemStruct.author?.nickname || 'unknown',
          avatar: itemStruct.author?.avatarMedium?.[0],
        },
        coverUrl: itemStruct.video?.cover,
        musicUrl: itemStruct.music?.playUrl,
        durationSeconds: itemStruct.video?.duration,
        playUrl,
        stats: {
          plays: itemStruct.stats?.playCount,
          likes: itemStruct.stats?.diggCount,
          shares: itemStruct.stats?.shareCount,
          comments: itemStruct.stats?.commentCount,
        },
      };
    } catch (err) {
      logger.warn(`TikTok embedded JSON could not be parsed: ${errorMessage(err)}`);
    }
  }
  return null;
}

async function fetchViaFallbackApi(url: string): Promise<TikTokVideoMeta | null> {
  const response = await httpClient.get(config.tiktok.fallbackApi, { params: { url, hd: 1 } });
  if (response.status < 200 || response.status >= 300) {
    throw new AppError(`Fallback extractor returned HTTP ${response.status}`, 502, 'EXTRACTOR_ERROR');
  }
  const body = response.data;
  if (body?.code !== undefined && Number(body.code) !== 0) {
    throw new AppError(body.msg || 'Fallback extractor rejected the TikTok URL', 422, 'EXTRACTOR_ERROR');
  }
  const data = body?.data;
  const playUrl = data?.hdplay || data?.play || data?.wmplay;
  if (!data || !isValidHttpUrl(playUrl)) return null;
  return {
    id: String(data.id || ''),
    title: data.title || 'tiktok_video',
    author: { username: data.author?.unique_id || 'unknown', nickname: data.author?.nickname || 'unknown', avatar: data.author?.avatar },
    coverUrl: data.cover,
    musicUrl: data.music,
    durationSeconds: data.duration,
    playUrl,
    stats: { plays: data.play_count, likes: data.digg_count, shares: data.share_count, comments: data.comment_count },
  };
}

export async function resolveTikTokVideo(url: string): Promise<TikTokVideoMeta> {
  const strategies = config.tiktok.strategy === 'direct'
    ? [fetchViaDirectScrape, fetchViaFallbackApi]
    : [fetchViaFallbackApi, fetchViaDirectScrape];
  const failures: string[] = [];
  for (const strategy of strategies) {
    try {
      const result = await strategy(url);
      if (result) return result;
      failures.push(`${strategy.name}: no playable media URL found`);
    } catch (err) {
      failures.push(`${strategy.name}: ${errorMessage(err)}`);
      logger.warn(`Extractor strategy ${strategy.name} failed`, { stack: err instanceof Error ? err.stack : undefined });
    }
  }
  throw new AppError(
    'Unable to extract a playable video URL. The video may be private, deleted, region-restricted, or blocked by TikTok.',
    422,
    'EXTRACTOR_ERROR',
    { strategies: failures }
  );
}

export async function streamMediaTo(playUrl: string): Promise<AxiosResponse<NodeJS.ReadableStream>> {
  if (!isValidHttpUrl(playUrl)) throw new AppError('Extractor returned an invalid media URL', 502, 'DOWNLOAD_FAILED');
  const response = await httpClient.get(playUrl, {
    responseType: 'stream',
    headers: { 'User-Agent': USER_AGENT, Referer: 'https://www.tiktok.com/' },
  });
  if (response.status < 200 || response.status >= 300) {
    response.data?.destroy?.();
    throw new AppError(`TikTok CDN returned HTTP ${response.status} while downloading media`, 502, 'DOWNLOAD_FAILED', {
      status: response.status,
      urlHost: new URL(playUrl).hostname,
    });
  }
  return response as AxiosResponse<NodeJS.ReadableStream>;
}

export function isAxiosFailure(err: unknown): err is AxiosError { return axios.isAxiosError(err); }
