import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDatabase } from '../database.js';
import {
  getDownloadJob,
  getPlaylistDownloadJob,
  publicDownloadJob,
  startPlaylistDownload,
} from '../audio-store.js';
import { authHook, identity, idSchema, videoIdSchema } from './shared.js';

export function registerDownloadRoutes(app: FastifyInstance): void {
  app.post('/api/tracks/:id/download', {
    preHandler: authHook,
    config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const params = z.object({ id: videoIdSchema }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid track ID' });
    const who = identity(request);
    const db = getDatabase();
    const user = await db.user.findUnique({ where: { telegramId: who.telegramId }, select: { id: true } });
    if (!user) return reply.code(404).send({ error: 'Track not found' });
    const job = startPlaylistDownload(user.id, `track-${who.telegramId}-${params.data.id}`, [params.data.id]);
    return reply.code(202).send(publicDownloadJob(job));
  });

  app.post('/api/playlists/:playlistId/download', {
    preHandler: authHook,
    config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  }, async (request, reply) => {
    const params = z.object({ playlistId: idSchema }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid playlist id' });
    const who = identity(request);
    const db = getDatabase();
    const user = await db.user.findUnique({ where: { telegramId: who.telegramId }, select: { id: true } });
    if (!user) return reply.code(404).send({ error: 'Playlist not found' });
    const playlist = await db.playlist.findFirst({
      where: { id: params.data.playlistId, userId: user.id },
      select: {
        id: true,
        items: { orderBy: { position: 'asc' }, select: { track: { select: { youtubeVideoId: true } } } },
      },
    });
    if (!playlist) return reply.code(404).send({ error: 'Playlist not found' });
    const videoIds = playlist.items.map(item => item.track.youtubeVideoId);
    if (!videoIds.length) return reply.code(400).send({ error: 'Playlist has no tracks' });
    const job = startPlaylistDownload(user.id, playlist.id, videoIds);
    return reply.code(202).send(publicDownloadJob(job));
  });

  app.get('/api/playlists/:playlistId/download', { preHandler: authHook }, async (request, reply) => {
    const params = z.object({ playlistId: idSchema }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid playlist id' });
    const who = identity(request);
    const db = getDatabase();
    const user = await db.user.findUnique({ where: { telegramId: who.telegramId }, select: { id: true } });
    if (!user) return reply.code(404).send({ error: 'Playlist not found' });
    const playlist = await db.playlist.findFirst({ where: { id: params.data.playlistId, userId: user.id }, select: { id: true } });
    if (!playlist) return reply.code(404).send({ error: 'Playlist not found' });
    const job = getPlaylistDownloadJob(playlist.id);
    if (!job || job.userId !== user.id) return reply.code(204).send();
    return publicDownloadJob(job);
  });

  app.get('/api/downloads/:jobId', { preHandler: authHook }, async (request, reply) => {
    const params = z.object({ jobId: z.string().min(1).max(64) }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Invalid download job id' });
    const who = identity(request);
    const db = getDatabase();
    const user = await db.user.findUnique({ where: { telegramId: who.telegramId }, select: { id: true } });
    if (!user) return reply.code(404).send({ error: 'Download job not found' });
    const job = getDownloadJob(params.data.jobId);
    if (!job || job.userId !== user.id) return reply.code(404).send({ error: 'Download job not found' });
    return publicDownloadJob(job);
  });
}
