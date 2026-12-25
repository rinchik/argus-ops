import { z } from 'zod';
import { digestSchema, idSchema } from './envelope.js';

/**
 * Artifact transport (task 05.1a). Transfers are scoped to a
 * transfer/run/epoch/command tuple with a declared size and
 * SHA-256. Chunks are raw bytes over the bridge transport
 * (never base64 in events), written sequentially with
 * idempotent duplicate handling; completion verifies the
 * total size and hash before atomic publish.
 */
export const ARTIFACT_LIMITS = {
  maxArtifactBytes: 10 * 1024 * 1024,
  maxChunkBytes: 256 * 1024,
} as const;

export const ArtifactScopeSchema = z.object({
  transferId: idSchema,
  runId: idSchema,
  epoch: z.number().int().min(0),
  commandId: idSchema,
});

export const ArtifactInitSchema = ArtifactScopeSchema.extend({
  filename: z.string().min(1).max(200),
  mime: z.string().min(1).max(100),
  declaredSize: z.number().int().min(1).max(ARTIFACT_LIMITS.maxArtifactBytes),
  declaredHash: digestSchema,
});

export const ArtifactChunkSchema = ArtifactScopeSchema.extend({
  offset: z.number().int().min(0),
  length: z.number().int().min(1).max(ARTIFACT_LIMITS.maxChunkBytes),
});

export type ArtifactScope = z.infer<typeof ArtifactScopeSchema>;
export type ArtifactInit = z.infer<typeof ArtifactInitSchema>;
export type ArtifactChunk = z.infer<typeof ArtifactChunkSchema>;
