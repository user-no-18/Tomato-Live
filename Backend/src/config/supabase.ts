import { ApiError } from '../errors/ApiError.js';

export interface SupabaseConfig {
  supabaseProjectUrl: URL;
  publishKey: string;
}

function parseSupabaseProjectUrl(
  code: string,
  message: string,
): URL {
  let supabaseProjectUrl: URL;
  try {
    supabaseProjectUrl = new URL(process.env.SUPABASE_PROJECT_URL ?? '');
  } catch {
    throw new ApiError(500, code, message);
  }

  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (
    supabaseProjectUrl.protocol !== 'https:' &&
    !localHosts.has(supabaseProjectUrl.hostname)
  ) {
    throw new ApiError(500, code, message);
  }

  return supabaseProjectUrl;
}

export function getSupabaseProjectUrl(): URL {
  return parseSupabaseProjectUrl(
    'SUPABASE_CONFIGURATION_ERROR',
    'Supabase is not configured',
  );
}

export function getSupabaseConfig(): SupabaseConfig {
  const supabaseProjectUrl = parseSupabaseProjectUrl(
    'AUTH_CONFIGURATION_ERROR',
    'Supabase Auth is not configured',
  );
  const publishKey = process.env.SUPABASE_PUBLISH_KEY;
  if (!publishKey) {
    throw new ApiError(500, 'AUTH_CONFIGURATION_ERROR', 'Supabase Auth is not configured');
  }

  return { supabaseProjectUrl, publishKey };
}

export function getSupabaseSecretKey(): string {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    throw new ApiError(
      500,
      'SUPABASE_SERVER_CONFIGURATION_ERROR',
      'Supabase server access is not configured',
    );
  }

  return secretKey;
}

export function createSupabaseHeaders(
  accessToken: string,
  publishKey: string,
): Headers {
  return new Headers({
    apikey: publishKey,
    Authorization: `Bearer ${accessToken}`,
  });
}
