/** An expected failure whose message may be shown to the user. */
export class AppError extends Error {
  constructor(message, code = 'BAD_REQUEST') {
    super(message);
    this.code = code;
  }
}

export class YouTubeError extends AppError {
  constructor(message, reason = 'youtube_error') {
    super(message, 'YOUTUBE');
    this.reason = reason;
  }
}
