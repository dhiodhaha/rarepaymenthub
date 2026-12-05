import type { MiddlewareHandler } from 'hono';
import { timingSafeEqual, verifyCloudflareAccessJwt } from '../lib/crypto';
import { RareApiError } from '../lib/errors';
import type { FetchLike } from '../providers/types';
import type { Env } from '../types/env';

export interface AdminIdentity {
  method: 'cf_access' | 'admin_token';
  email: string | null;
}

export interface AdminAuthVariables {
  adminIdentity: AdminIdentity;
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export function createAdminAuthMiddleware(
  fetchFn: FetchLike = fetch,
): MiddlewareHandler<{ Bindings: Env; Variables: AdminAuthVariables }> {
  return async (c, next) => {
    const teamDomain = c.env.CF_ACCESS_TEAM_DOMAIN?.trim();
    const expectedAud = c.env.CF_ACCESS_AUD?.trim();

    // 1. Cloudflare Access JWT (primary in production — zero login code needed)
    if (teamDomain && expectedAud) {
      const jwt =
        c.req.header('Cf-Access-Jwt-Assertion')?.trim() ||
        readCookie(c.req.header('Cookie'), 'CF_Authorization');

      if (jwt) {
        const claims = await verifyCloudflareAccessJwt(jwt, teamDomain, expectedAud, fetchFn);
        if (claims) {
          const allowedRaw = c.env.ADMIN_ALLOWED_EMAILS?.trim();
          if (allowedRaw) {
            const allowed = allowedRaw
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);
            if (!claims.email || !allowed.includes(claims.email.toLowerCase())) {
              throw new RareApiError(403, 'forbidden_email', 'Email is not authorized for /admin.');
            }
          }
          c.set('adminIdentity', { method: 'cf_access', email: claims.email ?? null });
          await next();
          return;
        }
      }
    }

    // 2. Fallback ADMIN_TOKEN (for local dev / CI automation)
    const configured = c.env.ADMIN_TOKEN?.trim();
    const auth = c.req.header('Authorization') ?? '';
    const headerToken = c.req.header('X-Admin-Token') ?? '';
    const provided = auth.startsWith('Bearer ')
      ? auth.slice('Bearer '.length).trim()
      : headerToken.trim();

    if (configured && provided && timingSafeEqual(provided, configured)) {
      c.set('adminIdentity', { method: 'admin_token', email: null });
      await next();
      return;
    }

    if (!configured && !(teamDomain && expectedAud)) {
      throw new RareApiError(
        503,
        'admin_auth_not_configured',
        'Configure Cloudflare Access (CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD) or ADMIN_TOKEN.',
      );
    }

    throw new RareApiError(401, 'unauthorized', 'Valid Cloudflare Access session or admin token required.');
  };
}
