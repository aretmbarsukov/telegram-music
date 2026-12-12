-- Additive only: no existing table, column or row is changed or removed.
ALTER TABLE "YouTubeMetadata" ADD COLUMN "channelId" VARCHAR(64);

CREATE TABLE "CachedRecommendation" (
    "id" TEXT NOT NULL,
    "sourceKey" VARCHAR(200) NOT NULL,
    "youtubeVideoId" VARCHAR(20) NOT NULL,
    "title" VARCHAR(300) NOT NULL,
    "artist" VARCHAR(200),
    "channelId" VARCHAR(64),
    "thumbnailUrl" TEXT,
    "duration" VARCHAR(32),
    "position" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CachedRecommendation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CachedRecommendation_sourceKey_youtubeVideoId_key" ON "CachedRecommendation"("sourceKey", "youtubeVideoId");
CREATE INDEX "CachedRecommendation_sourceKey_expiresAt_idx" ON "CachedRecommendation"("sourceKey", "expiresAt");
CREATE INDEX "CachedRecommendation_expiresAt_idx" ON "CachedRecommendation"("expiresAt");
