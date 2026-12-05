import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

function requireEnvNumber(name: string, fallback: number): number {
  const val = process.env[name];
  if (!val) return fallback;
  const parsed = Number(val);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: requireEnvNumber('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',

  corsOrigin: process.env.CORS_ORIGIN || '*',

  rateLimit: {
    windowMs: requireEnvNumber('RATE_LIMIT_WINDOW_MS', 60000),
    max: requireEnvNumber('RATE_LIMIT_MAX_REQUESTS', 20),
  },

  // Vercel Functions can write only to /tmp. Override TEMP_DIR on other hosts if needed.
  tempDir: path.resolve(process.env.TEMP_DIR || (process.env.VERCEL ? '/tmp' : 'temp')),
  fileTtlMinutes: requireEnvNumber('FILE_TTL_MINUTES', 15),
  maxFileSizeMb: requireEnvNumber('MAX_FILE_SIZE_MB', 200),
  downloadTimeoutMs: requireEnvNumber('DOWNLOAD_TIMEOUT_MS', 30000),

  tiktok: {
    // TikTok embedded playAddr URLs commonly return CDN 403s from server IPs.
    strategy: (process.env.TIKTOK_STRATEGY as 'direct' | 'fallback') || 'fallback',
    fallbackApi: process.env.TIKTOK_FALLBACK_API || 'https://tikwm.com/api/',
  },

  logLevel: process.env.LOG_LEVEL || 'info',

  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
};

export default config;
