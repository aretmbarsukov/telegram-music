import { table, integer, text, boolean, json, index, uniqueIndex, primaryKey } from 'sdk/db';

// All timestamps are unix milliseconds (plain integers, like Date.now()).
// The platform has no foreign keys: the links below are kept consistent by the
// code in lib/ (for example, lib/playlists.js deletes the items of a playlist).

// One row per Telegram user; `id` is the Telegram user id.
export const users = table('users', {
  id: integer('id').primaryKey(),
  username: text('username'),
  firstName: text('first_name').notNull(),
  lastName: text('last_name'),
  languageCode: text('language_code'),
  language: text('language').notNull().default('uk'),
  syncIntervalMins: integer('sync_interval_mins').notNull().default(30),
  notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
  createdAt: integer('created_at').notNull(),
});

export const playlists = table('playlists', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull(), // users.id
  title: text('title'), // null: use the title of the YouTube source
  artworkUrl: text('artwork_url'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, t => ({
  userIdx: index('idx_playlists_user').on(t.userId, t.updatedAt),
}));

export const playlistItems = table('playlist_items', {
  id: text('id').primaryKey(),
  playlistId: text('playlist_id').notNull(), // playlists.id
  videoId: text('video_id').notNull(),
  origin: text('origin').notNull(), // 'YOUTUBE_SYNC' | 'LOCAL'
  sourceItemId: text('source_item_id'),
  customTitle: text('custom_title'),
  position: integer('position').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => ({
  videoUnique: uniqueIndex('uidx_items_playlist_video').on(t.playlistId, t.videoId),
  positionIdx: index('idx_items_position').on(t.playlistId, t.position),
}));

// The YouTube playlist behind an imported playlist, plus its sync state.
export const youtubeSources = table('youtube_sources', {
  id: text('id').primaryKey(),
  playlistId: text('playlist_id').notNull(), // playlists.id
  ownerId: integer('owner_id').notNull(), // users.id
  youtubeId: text('youtube_id').notNull(),
  cachedTitle: text('cached_title'),
  cachedThumbnailUrl: text('cached_thumbnail_url'),
  metadataStatus: text('metadata_status').notNull().default('EXPIRED'), // see youtubeMetadata.status
  metadataAt: integer('metadata_at'),
  status: text('status').notNull().default('UNAVAILABLE'), // 'RUNNING' | 'SUCCESS' | 'FAILED' | 'UNAVAILABLE'
  intervalMins: integer('interval_mins').notNull().default(30),
  lastAttemptAt: integer('last_attempt_at'),
  lastSuccessAt: integer('last_success_at'),
  nextSyncAt: integer('next_sync_at').notNull(),
  lastError: text('last_error'),
}, t => ({
  playlistUnique: uniqueIndex('uidx_sources_playlist').on(t.playlistId),
  ownerUnique: uniqueIndex('uidx_sources_owner_youtube').on(t.ownerId, t.youtubeId),
  dueIdx: index('idx_sources_due').on(t.nextSyncAt),
}));

export const favorites = table('favorites', {
  userId: integer('user_id').notNull(),
  videoId: text('video_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => ({
  pk: primaryKey({ columns: [t.userId, t.videoId] }),
  createdIdx: index('idx_favorites_created').on(t.userId, t.createdAt),
}));

export const playbackHistory = table('playback_history', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull(),
  videoId: text('video_id').notNull(),
  playedAt: integer('played_at').notNull(),
  heard: integer('heard'), // seconds really played; null: not known
  duration: integer('duration'), // of the track, in seconds
  source: text('source'), // 'vibe' when My Vibe chose the track
}, t => ({
  playedIdx: index('idx_history_played').on(t.userId, t.playedAt),
}));

// What My Vibe learns from listening. Likes are in `favorites`.
export const trackSignals = table('track_signals', {
  userId: integer('user_id').notNull(),
  videoId: text('video_id').notNull(),
  finishes: integer('finishes').notNull().default(0),
  skips: integer('skips').notNull().default(0),
  disliked: boolean('disliked').notNull().default(false),
  updatedAt: integer('updated_at').notNull(),
}, t => ({
  pk: primaryKey({ columns: [t.userId, t.videoId] }),
}));

// Cached YouTube Data API metadata. YouTube's policy: refresh or drop it within
// 30 days, so expiry clears these columns and never touches the user's tables.
export const youtubeMetadata = table('youtube_metadata', {
  videoId: text('video_id').primaryKey(),
  title: text('title'),
  channelTitle: text('channel_title'),
  channelId: text('channel_id'),
  thumbnailUrl: text('thumbnail_url'),
  duration: text('duration'),
  genres: json('genres'), // YouTube's topics, e.g. ["Hip_hop_music"]
  views: integer('views'),
  status: text('status').notNull().default('FRESH'), // 'FRESH' | 'STALE' | 'EXPIRED' | 'UNAVAILABLE'
  refreshedAt: integer('refreshed_at'),
  retryAt: integer('retry_at'),
  lastErrorCode: text('last_error_code'),
}, t => ({
  refreshIdx: index('idx_metadata_refresh').on(t.status, t.refreshedAt),
}));

// My Vibe candidates per seed (similar tracks, artist, mood, chart), shared by all
// users: one YouTube search (100 quota units) serves everyone until it expires.
export const recommendationSeeds = table('recommendation_seeds', {
  sourceKey: text('source_key').primaryKey(),
  candidates: json('candidates').notNull(),
  expiresAt: integer('expires_at').notNull(),
}, t => ({
  expiresIdx: index('idx_seeds_expires').on(t.expiresAt),
}));
