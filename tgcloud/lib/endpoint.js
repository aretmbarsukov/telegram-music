import { cache, EndpointError } from 'sdk';
import { AppError, ERRORS } from './errors.js';

/**
 * Wraps a Mini App endpoint: resolves the verified Telegram user, applies an
 * optional per-user rate limit and turns AppError into EndpointError, so its
 * code reaches the client. `handler(user, input)`.
 */
export function endpoint(name, handler, { limit, windowSeconds = 60 } = {}) {
  return async function run(input, ctx) {
    const user = ctx.initData?.user;
    if (!user?.id) throw new EndpointError(ERRORS.NO_USER, { code: 'NO_USER' });
    try {
      if (limit) {
        const calls = await cache.incr(`rate:${name}:${user.id}`, 1, { ttl: windowSeconds });
        if (calls > limit) throw new AppError('RATE_LIMITED');
      }
      return await handler(user, input ?? {});
    } catch (error) {
      if (error instanceof AppError) {
        throw new EndpointError(error.message, { code: error.code, ...(error.reason ? { reason: error.reason } : {}) });
      }
      throw error;
    }
  };
}

export function requireId(value) {
  if (typeof value !== 'string' || !value || value.length > 64) throw new AppError('BAD_REQUEST', 'Invalid id');
  return value;
}

export function requireVideoId(value) {
  if (typeof value !== 'string' || !/^[\w-]{11}$/.test(value)) throw new AppError('BAD_REQUEST', 'Invalid video ID');
  return value;
}

/** The trimmed text. `code`: of the error when it is too short or too long. */
export function requireText(value, max, code, min = 1) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > max) throw new AppError(code);
  return text;
}
