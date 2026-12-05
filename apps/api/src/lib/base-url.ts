import type { Env } from '../types/env';

/** Public origin of this hub: PUBLIC_BASE_URL when set, else the origin the request arrived on. */
export function publicBaseUrl(env: Pick<Env, 'PUBLIC_BASE_URL'>, requestUrl: string): string {
  return (env.PUBLIC_BASE_URL || new URL(requestUrl).origin).replace(/\/$/, '');
}
