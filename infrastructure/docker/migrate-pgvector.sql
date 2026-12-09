-- TAZKO Production pgvector Migration (Run on pgvector/pgvector:pg16+)
-- Safely adds native vector storage and IVFFlat/HNSW similarity index when pgvector is installed,
-- while preserving JSON embedding fallback for local Windows embedded-postgres environments.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE "KnowledgeChunk"
      ADD COLUMN IF NOT EXISTS "embeddingVector" vector(1536),
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT DEFAULT 'deterministic-64d',
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER DEFAULT 64;
    CREATE INDEX IF NOT EXISTS "idx_knowledge_chunk_vector_cosine"
      ON "KnowledgeChunk" USING hnsw ("embeddingVector" vector_cosine_ops);
  ELSE
    ALTER TABLE "KnowledgeChunk"
      ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT DEFAULT 'deterministic-64d',
      ADD COLUMN IF NOT EXISTS "embeddingDims" INTEGER DEFAULT 64;
  END IF;
END $$;
