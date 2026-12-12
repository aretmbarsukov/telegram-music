import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { config, telegramBotToken } from './config.js';

export interface TelegramIdentity {
  telegramId: bigint;
  username: string | null;
  firstName: string;
  lastName: string | null;
  languageCode: string | null;
}

declare module 'fastify' {
  interface FastifyRequest { identity?: TelegramIdentity }
}

export class AuthError extends Error {
  constructor(message: string, readonly statusCode = 401) { super(message); }
}

export function validateInitData(initData: string, botToken: string, nowSeconds = Math.floor(Date.now() / 1000)): TelegramIdentity {
  if (initData.length > 8192) throw new AuthError('initData is too large');
  const params = new URLSearchParams(initData);
  const receivedHash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  const userJson = params.get('user');
  if (!receivedHash || !/^[a-f\d]{64}$/i.test(receivedHash) || !Number.isInteger(authDate) || !userJson) {
    throw new AuthError('Malformed Telegram initData');
  }
  const pairs = [...params.entries()].filter(([key]) => key !== 'hash').sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const dataCheckString = pairs.map(([key, value]) => `${key}=${value}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = createHmac('sha256', secretKey).update(dataCheckString).digest();
  const actualHash = Buffer.from(receivedHash, 'hex');
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) throw new AuthError('Invalid Telegram signature');
  if (authDate > nowSeconds + 30 || nowSeconds - authDate > 86400) throw new AuthError('Telegram initData has expired');
  let user: Record<string, unknown>;
  try { user = JSON.parse(userJson) as Record<string, unknown>; } catch { throw new AuthError('Invalid Telegram user data'); }
  const id = user.id;
  if (!(typeof id === 'number' && Number.isSafeInteger(id) && id > 0) && !(typeof id === 'string' && /^\d{1,20}$/.test(id))) throw new AuthError('Invalid Telegram user id');
  const firstName = user.first_name;
  if (typeof firstName !== 'string' || !firstName.trim()) throw new AuthError('Invalid Telegram user name');
  return {
    telegramId: BigInt(id),
    username: typeof user.username === 'string' ? user.username.slice(0, 64) : null,
    firstName: firstName.slice(0, 128),
    lastName: typeof user.last_name === 'string' ? user.last_name.slice(0, 128) : null,
    languageCode: typeof user.language_code === 'string' ? user.language_code.slice(0, 8) : null,
  };
}

export function createWebToken(identity: TelegramIdentity, ttlSeconds = 30 * 24 * 3600, secret = telegramBotToken): string {
  if (!secret) throw new AuthError('Telegram authentication is not configured', 503);
  const payload = {
    v: 1,
    tg: identity.telegramId.toString(),
    u: identity.username,
    f: identity.firstName,
    l: identity.lastName,
    lc: identity.languageCode,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', `webapp:${secret}`).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function validateWebToken(token: string, nowSeconds = Math.floor(Date.now() / 1000), secret = telegramBotToken): TelegramIdentity {
  if (token.length > 2048) throw new AuthError('Web token is too large');
  const [body, signature] = token.split('.');
  if (!body || !signature || !secret) throw new AuthError('Malformed web token');
  const expected = createHmac('sha256', `webapp:${secret}`).update(body).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new AuthError('Invalid web token signature');
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { throw new AuthError('Invalid web token payload'); }
  if (payload.v !== 1 || typeof payload.exp !== 'number' || payload.exp <= nowSeconds) throw new AuthError('Web token has expired');
  if (typeof payload.tg !== 'string' || !/^\d{1,20}$/.test(payload.tg)) throw new AuthError('Invalid web token user');
  const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : null;
  return {
    telegramId: BigInt(payload.tg),
    username: text(payload.u, 64),
    firstName: text(payload.f, 128) ?? 'Web listener',
    lastName: text(payload.l, 128),
    languageCode: text(payload.lc, 8),
  };
}

export function authenticate(request: FastifyRequest, options: { allowQueryInitData?: boolean } = {}): TelegramIdentity {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return validateWebToken(header.slice(7).trim());
  }
  let initData = typeof header === 'string' && header.startsWith('tma ')
    ? header.slice(4)
    : undefined;
  if (options.allowQueryInitData) {
    const url = new URL(request.raw.url ?? '/', 'http://localhost');
    const webTokens = url.searchParams.getAll('webToken');
    if (webTokens.length > 1) throw new AuthError('Malformed web token');
    if (webTokens[0]) return validateWebToken(webTokens[0]);
    const queryValues = url.searchParams.getAll('initData');
    if (queryValues.length > 1) throw new AuthError('Malformed Telegram initData');
    initData = initData ?? queryValues[0];
  }
  if (initData) {
    if (!telegramBotToken) throw new AuthError('Telegram authentication is not configured', 503);
    return validateInitData(initData, telegramBotToken);
  }
  // Local development only: <audio> cannot send headers, so the dev identity may
  // also come from `devUserId` on routes that accept query authentication.
  const devQueryUser = options.allowQueryInitData
    ? new URL(request.raw.url ?? '/', 'http://localhost').searchParams.get('devUserId')
    : null;
  if (config.DEV_AUTH_ENABLED && config.NODE_ENV !== 'production' && (request.headers['x-dev-user-id'] === config.DEV_AUTH_USER_ID || devQueryUser === config.DEV_AUTH_USER_ID)) {
    return { telegramId: BigInt(config.DEV_AUTH_USER_ID), username: 'local_demo', firstName: 'Local listener', lastName: null, languageCode: 'uk' };
  }
  throw new AuthError('Provide a valid Telegram Web App initData token');
}
