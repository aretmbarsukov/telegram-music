import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../database.js';
import { decodeCursor, getMyVibe, MAX_PAGE_SIZE } from '../recommendations.js';
import { authHook, identity } from './shared.js';

export const myVibeQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
  cursor: z.string().min(1).max(200).optional(),
  page: z.coerce.number().int().min(1).max(500).optional(),
}).strict();

export function registerRecommendationRoutes(app: FastifyInstance): void {
  app.get('/api/recommendations/my-vibe', { preHandler: authHook, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const query = myVibeQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Invalid query', issues: query.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })) });
    let offset = 0;
    if (query.data.cursor) {
      const decoded = decodeCursor(query.data.cursor);
      if (decoded === null) return reply.code(400).send({ error: 'Invalid cursor' });
      offset = decoded;
    } else if (query.data.page) {
      offset = (query.data.page - 1) * query.data.limit;
    }
    const who = identity(request);
    const db = getDatabase();
    const user = await db.user.findUnique({ where: { telegramId: who.telegramId }, select: { id: true } });
    return getMyVibe(db, user?.id ?? null, { limit: query.data.limit, offset });
  });
}
