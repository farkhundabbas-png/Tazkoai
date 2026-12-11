-- TAZKO Native pgvector Migration (PostgreSQL 16+ with pgvector)
-- Uses an un-dimensioned `vector` column so 64d (local deterministic), 768d (Gemini MRL),
-- 1536d (OpenAI / Gemini MRL), and 3072d (full Gemini / OpenAI-large) embeddings store cleanly
-- without arbitrary vector truncation or padding.
-- Partial HNSW indexes cover <= 2000d vectors (64d, 768d, 1536d); larger dimensions (e.g. 3072d)
-- use exact cosine distance scan scoped by workspaceId + embeddingProvider + embeddingModel + embeddingDims.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE "KnowledgeChunk"
      ADD COLUMN IF NOT EXISTS "embeddingVector" vector,
      ADD COLUMN IF NOT EXISTS "embeddingProvider" TEXT,
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT,
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER;

    CREATE INDEX IF NOT EXISTS "idx_kc_vec_64_hnsw"
      ON "KnowledgeChunk" USING hnsw (("embeddingVector"::vector(64)) vector_cosine_ops)
      WHERE "embeddingDims" = 64;

    CREATE INDEX IF NOT EXISTS "idx_kc_vec_768_hnsw"
      ON "KnowledgeChunk" USING hnsw (("embeddingVector"::vector(768)) vector_cosine_ops)
      WHERE "embeddingDims" = 768;

    CREATE INDEX IF NOT EXISTS "idx_kc_vec_1536_hnsw"
      ON "KnowledgeChunk" USING hnsw (("embeddingVector"::vector(1536)) vector_cosine_ops)
      WHERE "embeddingDims" = 1536;
  ELSE
    ALTER TABLE "KnowledgeChunk"
      ADD COLUMN IF NOT EXISTS "embeddingProvider" TEXT,
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT,
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER;
  END IF;
END $$;
