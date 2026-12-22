import { cache, EndpointError } from 'sdk';
import { AppError } from './errors.js';

/**
 * Wraps a Mini App endpoint: resolves the verified Telegram user, applies an
 * optional per-user rate limit and turns AppError into EndpointError, so its
 * message reaches the client. `handler(user, input)`.
 */
export function endpoint(name, handler, { limit, windowSeconds = 60 } = {}) {
  return async function run(input, ctx) {
    const user = ctx.initData?.user;
    if (!user?.id) throw new EndpointError('Telegram user is required', { code: 'NO_USER' });
    try {
      if (limit) {
        const calls = await cache.incr(`rate:${name}:${user.id}`, 1, { ttl: windowSeconds });
        if (calls > limit) throw new AppError('Забагато запитів. Спробуй трохи пізніше.', 'RATE_LIMITED');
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

export function requireId(value, message = 'Invalid id') {
  if (typeof value !== 'string' || !value || value.length > 64) throw new AppError(message);
  return value;
}

export function requireVideoId(value) {
  if (typeof value !== 'string' || !/^[\w-]{11}$/.test(value)) throw new AppError('Invalid video ID');
  return value;
}

export function requireText(value, max, message, min = 1) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > max) throw new AppError(message);
  return text;
}
