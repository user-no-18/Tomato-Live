import { ApiError } from '../errors/ApiError.js';

export interface SupabaseConfig {
  supabaseProjectUrl: URL;
  publishKey: string;
}

export function getSupabaseConfig(): SupabaseConfig {
  let supabaseProjectUrl: URL;
  try {
    supabaseProjectUrl = new URL(process.env.SUPABASE_PROJECT_URL ?? '');
  } catch {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  const publishKey = process.env.SUPABASE_PUBLISH_KEY;
  if (!publishKey) {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (
    supabaseProjectUrl.protocol !== 'https:' &&
    !localHosts.has(supabaseProjectUrl.hostname)
  ) {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Supabase Auth is not configured',
    );
  }

  return { supabaseProjectUrl, publishKey };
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
