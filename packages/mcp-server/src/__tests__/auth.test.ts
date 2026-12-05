import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { request as httpRequest, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BoardGraphService, InMemoryStorageAdapter } from '@ariadeck/core';
import { createHttpApp } from '../httpServer.js';
import {
  BootstrapStore,
  isLoopbackHostHeader,
  SESSION_COOKIE_NAME,
} from '../auth.js';

describe('Token & Session Cookie Authentication', () => {
  const SECRET_TOKEN = 'test-secret-passphrase-12345';
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    const service = new BoardGraphService(storage, { deviceId: 'ariadeck-test' });
    const app = createHttpApp(service, { authToken: SECRET_TOKEN });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('blocks unauthenticated requests and authenticates via HttpOnly session cookie', async () => {
    // Health and auth status remain accessible
    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ authRequired: true, authenticated: false });

    // Protected endpoints reject unauthenticated calls with 401
    const unauthBoards = await fetch(`${baseUrl}/api/boards`);
    expect(unauthBoards.status).toBe(401);

    // Wrong token is rejected
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(badLogin.status).toBe(401);

    // Valid token sets HttpOnly SameSite=Strict session cookie
    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: SECRET_TOKEN }),
    });
    expect(goodLogin.status).toBe(200);
    const setCookie = goodLogin.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    const cookiePair = setCookie.split(';')[0]!;

    // Session cookie grants access to protected API routes
    const authedBoards = await fetch(`${baseUrl}/api/boards`, {
      headers: { Cookie: cookiePair },
    });
    expect(authedBoards.status).toBe(200);

    // Logout revokes the session
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await fetch(`${baseUrl}/api/boards`, {
      headers: { Cookie: cookiePair },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('accepts Authorization: Bearer <token> header for API/MCP clients', async () => {
    const res = await fetch(`${baseUrl}/api/boards`, {
      headers: { Authorization: `Bearer ${SECRET_TOKEN}` },
    });
    expect(res.status).toBe(200);

    const badBearer = await fetch(`${baseUrl}/api/boards`, {
      headers: { Authorization: 'Bearer invalid' },
    });
    expect(badBearer.status).toBe(401);
  });
});

describe('BootstrapStore & Loopback Host Validation', () => {
  it('issues single-use 256-bit tokens that expire after TTL', () => {
    let now = 1_000_000;
    const store = new BootstrapStore(() => now);

    const token = store.issue(30_000);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(store.size()).toBe(1);

    // First consumption succeeds; second replay is rejected
    expect(store.consume(token)).toBe(true);
    expect(store.consume(token)).toBe(false);
    expect(store.consume('')).toBe(false);
    expect(store.consume(undefined)).toBe(false);

    // Token expires past TTL
    const expiring = store.issue(5_000);
    now += 5_001;
    expect(store.consume(expiring)).toBe(false);

    // Prunes stale tokens on subsequent issue
    store.issue(1_000);
    now += 2_000;
    store.issue(10_000);
    expect(store.size()).toBe(1);
  });

  it('validates loopback Host headers strictly', () => {
    expect(isLoopbackHostHeader('127.0.0.1')).toBe(true);
    expect(isLoopbackHostHeader('127.0.0.1:3456')).toBe(true);
    expect(isLoopbackHostHeader('localhost:5173')).toBe(true);
    expect(isLoopbackHostHeader('[::1]')).toBe(true);
    expect(isLoopbackHostHeader('[::1]:3456')).toBe(true);

    expect(isLoopbackHostHeader(undefined)).toBe(false);
    expect(isLoopbackHostHeader('')).toBe(false);
    expect(isLoopbackHostHeader('evil.example.com')).toBe(false);
    expect(isLoopbackHostHeader('127.0.0.1.evil.example.com:3456')).toBe(false);
    expect(isLoopbackHostHeader('127.0.0.1:99999')).toBe(false);
    expect(isLoopbackHostHeader('127.0.0.1:0')).toBe(false);
    expect(isLoopbackHostHeader('127.0.0.1/path')).toBe(false);
  });
});

describe('One-Time Bootstrap HTTP Flow & Manifest Serving', () => {
  const SECRET_TOKEN = 'bootstrap-test-secret-token-67890';
  let server: Server;
  let port: number;
  let baseUrl: string;
  let uiDir: string;
  let now: number;
  let bootstrapStore: BootstrapStore;

  beforeEach(async () => {
    now = 2_000_000;
    bootstrapStore = new BootstrapStore(() => now);
    uiDir = await mkdtemp(join(tmpdir(), 'ariadeck-ui-bootstrap-'));
    await writeFile(join(uiDir, 'index.html'), '<!doctype html><html><body>Ariadeck UI</body></html>');
    await writeFile(
      join(uiDir, 'manifest.webmanifest'),
      JSON.stringify({ name: 'Ariadeck', display: 'standalone' })
    );

    const storage = new InMemoryStorageAdapter();
    await storage.initialize();
    const service = new BoardGraphService(storage, { deviceId: 'ariadeck-test' });
    const app = createHttpApp(service, {
      authToken: SECRET_TOKEN,
      bootstrapStore,
      uiDir,
    });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(uiDir, { recursive: true, force: true });
  });

  it('mints bootstrap tokens via Bearer-only POST /api/auth/bootstrap and exchanges via GET /?bootstrap=', async () => {
    // Unauthenticated request is rejected
    const unauthRes = await fetch(`${baseUrl}/api/auth/bootstrap`, { method: 'POST' });
    expect(unauthRes.status).toBe(401);

    // Session cookie alone cannot mint a bootstrap token (Bearer required)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: SECRET_TOKEN }),
    });
    const sessionCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;
    const cookieOnlyRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { Cookie: sessionCookie },
    });
    expect(cookieOnlyRes.status).toBe(401);

    // Valid Bearer token mints a single-use bootstrap token
    const mintRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SECRET_TOKEN}` },
    });
    expect(mintRes.status).toBe(200);
    expect(mintRes.headers.get('cache-control')).toBe('no-store');
    const minted = (await mintRes.json()) as { bootstrap_token: string; ttl_seconds: number };
    expect(minted.bootstrap_token).toMatch(/^[0-9a-f]{64}$/);
    expect(minted.ttl_seconds).toBe(30);

    // GET /?bootstrap=<valid> sets HttpOnly SameSite=Strict cookie and redirects to /
    const redeemRes = await fetch(`${baseUrl}/?bootstrap=${minted.bootstrap_token}`, {
      redirect: 'manual',
    });
    expect(redeemRes.status).toBe(302);
    expect(redeemRes.headers.get('location')).toBe('/');
    expect(redeemRes.headers.get('cache-control')).toBe('no-store');
    const setCookie = redeemRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    // Resulting cookie authenticates protected API requests
    const redeemedCookie = setCookie.split(';')[0]!;
    const boardsRes = await fetch(`${baseUrl}/api/boards`, {
      headers: { Cookie: redeemedCookie },
    });
    expect(boardsRes.status).toBe(200);

    // Replaying the same bootstrap token fails with 401 (no fall-through to index.html)
    const replayRes = await fetch(`${baseUrl}/?bootstrap=${minted.bootstrap_token}`, {
      redirect: 'manual',
    });
    expect(replayRes.status).toBe(401);
  });

  it('rejects non-loopback Host headers before consuming bootstrap tokens and rejects expired tokens', async () => {
    const nonce = bootstrapStore.issue(10_000);

    // Non-loopback Host is rejected with 403 without consuming the token
    const evilStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: `/?bootstrap=${nonce}`,
          method: 'GET',
          headers: { Host: 'evil.example.com' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(evilStatus).toBe(403);

    // Token is still unconsumed after the rejected Host check
    const validRes = await fetch(`${baseUrl}/?bootstrap=${nonce}`, { redirect: 'manual' });
    expect(validRes.status).toBe(302);

    // Expired token is rejected with 401
    const expiredNonce = bootstrapStore.issue(5_000);
    now += 6_000;
    const expiredRes = await fetch(`${baseUrl}/?bootstrap=${expiredNonce}`, { redirect: 'manual' });
    expect(expiredRes.status).toBe(401);
  });

  it('serves manifest.webmanifest with application/manifest+json Content-Type', async () => {
    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');
  });
});
