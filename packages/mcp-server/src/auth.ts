import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export const SESSION_COOKIE_NAME = 'ariadeck_session';
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_BOOTSTRAP_TTL_MS = 30 * 1000; // 30 seconds

interface SessionRecord {
  createdAt: number;
  expiresAt: number;
}

/**
 * Validates that an HTTP Host header targets a loopback interface
 * (127.0.0.1, localhost, or [::1], with an optional numeric port) to defend
 * against DNS rebinding attacks when running in local-only mode.
 */
export function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  const ipv6Match = /^\[::1\](?::(\d{1,5}))?$/i.exec(trimmed);
  if (ipv6Match) {
    if (ipv6Match[1] !== undefined) {
      const port = Number(ipv6Match[1]);
      return port >= 1 && port <= 65535;
    }
    return true;
  }

  const ipv4OrNameMatch = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/i.exec(trimmed);
  if (ipv4OrNameMatch) {
    if (ipv4OrNameMatch[2] !== undefined) {
      const port = Number(ipv4OrNameMatch[2]);
      return port >= 1 && port <= 65535;
    }
    return true;
  }

  return false;
}

/**
 * Manages short-lived, single-use in-memory bootstrap tokens so auto-launched
 * browser windows authenticate without exposing the persistent auth token via
 * /proc/<pid>/cmdline.
 */
export class BootstrapStore {
  private readonly tokens = new Map<string, number>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  issue(ttlMs = DEFAULT_BOOTSTRAP_TTL_MS): string {
    const effectiveTtl = ttlMs > 0 ? ttlMs : DEFAULT_BOOTSTRAP_TTL_MS;
    const token = generateSecureAuthToken();
    const current = this.now();
    this.prune(current);
    this.tokens.set(token, current + effectiveTtl);
    return token;
  }

  consume(token: string | undefined): boolean {
    if (!token) return false;
    const expiry = this.tokens.get(token);
    if (expiry === undefined) return false;
    // Always delete on first lookup to enforce single-use semantics.
    this.tokens.delete(token);
    return this.now() <= expiry;
  }

  size(): number {
    this.prune(this.now());
    return this.tokens.size;
  }

  private prune(current: number): void {
    for (const [tok, expiry] of this.tokens.entries()) {
      if (current > expiry) {
        this.tokens.delete(tok);
      }
    }
  }
}

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function constantTimeTokenEqual(provided: string, expected: string): boolean {
  return timingSafeEqual(sha256Buffer(provided), sha256Buffer(expected));
}

export function generateSecureAuthToken(): string {
  return randomBytes(32).toString('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

/**
 * Manages token verification and HttpOnly session cookies for @ariadeck/mcp-server.
 */
export class SessionAuthManager {
  private readonly authToken: string | null;
  private readonly sessionTtlMs: number;
  private readonly sessions = new Map<string, SessionRecord>();

  constructor(authToken: string | null, sessionTtlMs = DEFAULT_SESSION_TTL_MS) {
    this.authToken = authToken && authToken.trim() ? authToken.trim() : null;
    this.sessionTtlMs = sessionTtlMs;
  }

  isAuthRequired(): boolean {
    return this.authToken !== null;
  }

  verifyToken(candidate: string): boolean {
    if (!this.authToken) return true;
    if (!candidate) return false;
    return constantTimeTokenEqual(candidate, this.authToken);
  }

  createSession(): string {
    const sessionId = randomBytes(32).toString('hex');
    const now = Date.now();
    this.sessions.set(sessionId, {
      createdAt: now,
      expiresAt: now + this.sessionTtlMs,
    });
    return sessionId;
  }

  isValidSession(sessionId: string | undefined): boolean {
    if (!sessionId) return false;
    const record = this.sessions.get(sessionId);
    if (!record) return false;
    if (Date.now() > record.expiresAt) {
      this.sessions.delete(sessionId);
      return false;
    }
    return true;
  }

  revokeSession(sessionId: string | undefined): void {
    if (sessionId) {
      this.sessions.delete(sessionId);
    }
  }

  extractBearerToken(req: Request): string | null {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      return null;
    }
    const token = authHeader.slice(7).trim();
    return token.length > 0 ? token : null;
  }

  isBearerAuthenticated(req: Request): boolean {
    if (!this.authToken) {
      return false;
    }
    const token = this.extractBearerToken(req);
    return token !== null && this.verifyToken(token);
  }

  isRequestAuthenticated(req: Request): boolean {
    if (!this.authToken) {
      return true;
    }

    if (this.isBearerAuthenticated(req)) {
      return true;
    }

    const cookies = parseCookies(req.header('cookie'));
    return this.isValidSession(cookies[SESSION_COOKIE_NAME]);
  }

  setSessionCookie(req: Request, res: Response, sessionId: string): void {
    const maxAgeSec = Math.floor(this.sessionTtlMs / 1000);
    const parts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${maxAgeSec}`,
    ];
    if (req.secure || req.header('x-forwarded-proto') === 'https') {
      parts.push('Secure');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  clearSessionCookie(res: Response): void {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
    );
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (this.isRequestAuthenticated(req)) {
        next();
        return;
      }
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required. Sign in with your Ariadeck access token.',
        },
      });
    };
  }
}
