/** What the user may be told. The app has words for every code, see `error_…` in public/i18n.js; the messages here are for the log. */
export const ERRORS = {
  BAD_REQUEST: 'Invalid request',
  NO_USER: 'Telegram user is required',
  RATE_LIMITED: 'Too many requests',
  NOT_FOUND: 'Playlist not found',
  TRACK_NOT_FOUND: 'Track not found',
  DUPLICATE: 'Track already exists in this playlist',
  PLAYLIST_DUPLICATE: 'This YouTube playlist is already in your library',
  BUSY: 'Synchronization is already running',
  LINK: 'Unsupported YouTube link',
  PLAYLIST_LINK: 'A YouTube playlist link is required',
  PLAYLIST_NAME: 'Invalid playlist name',
  SEARCH_QUERY: 'Search query must be between 2 and 100 characters',
  ARTIST_NAME: 'Invalid artist name',
  YOUTUBE: 'YouTube did not answer',
  QUOTA: 'YouTube API quota is exhausted',
  PLAYLIST_UNAVAILABLE: 'Playlist is missing or is not public',
  VIDEO_UNAVAILABLE: 'Video is missing or unavailable',
  PLAYER_GONE: 'The player is not open any more',
  TV_RELAY: 'The television cannot be reached',
  PLAYLIST_TOO_LARGE: 'Playlist exceeds the current import page limit',
};

/** An expected failure. `code`: one of ERRORS. */
export class AppError extends Error {
  constructor(code, message = ERRORS[code]) {
    super(message);
    this.code = code;
  }
}

/** Reasons of YouTube's own errors and of ours that have a code of their own. */
const CODE_OF = {
  quotaExceeded: 'QUOTA',
  daily_quota_budget_reached: 'QUOTA',
  playlist_unavailable: 'PLAYLIST_UNAVAILABLE',
  playlistNotFound: 'PLAYLIST_UNAVAILABLE',
  video_unavailable: 'VIDEO_UNAVAILABLE',
  playlist_too_large: 'PLAYLIST_TOO_LARGE',
};

export class YouTubeError extends AppError {
  constructor(message, reason = 'youtube_error') {
    super(CODE_OF[reason] ?? 'YOUTUBE', message);
    this.reason = reason;
  }
}
