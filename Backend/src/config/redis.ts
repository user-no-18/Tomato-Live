import { ApiError } from '../errors/ApiError.js';

export interface RedisConfig {
  url: URL;
}

/**
 * Reads REDIS_URL lazily so endpoints that do not use Redis (orders, payments,
 * docs) can start and run tests even before Redis is provisioned.
 */
export function getRedisConfig(): RedisConfig {
  let url: URL;
  try {
    url = new URL(process.env.REDIS_URL ?? '');
  } catch {
    throw new ApiError(500, 'REDIS_CONFIGURATION_ERROR', 'Redis is not configured');
  }

  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new ApiError(500, 'REDIS_CONFIGURATION_ERROR', 'Redis URL must use redis:// or rediss://');
  }

  return { url };
}

export function isRedisConfigured(): boolean {
  const raw = process.env.REDIS_URL;
  if (!raw) {
    return false;
  }
  try {
    const url = new URL(raw);
    return url.protocol === 'redis:' || url.protocol === 'rediss:';
  } catch {
    return false;
  }
}
