-- TAZKO Native pgvector Migration (PostgreSQL 16+ with pgvector)
-- Uses an un-dimensioned `vector` column so 64d (local deterministic), 768d (Gemini),
-- and 1536d (OpenAI) embeddings store cleanly without dimension collision, plus
-- dimension-specific HNSW indexes for fast cosine similarity search.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE "KnowledgeChunk"
      ADD COLUMN IF NOT EXISTS "embeddingVector" vector,
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT DEFAULT 'deterministic-64d',
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER DEFAULT 64;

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
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT DEFAULT 'deterministic-64d',
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER DEFAULT 64;
  END IF;
END $$;
