import { pageSchema, brandSchema, regionSchema, presentationSchema } from "./review.ts";
import { z } from "zod";

export const emptyRequestSchema = z.object({});

export const brandAssetsResultSchema = z.object({
  markDataUrl: z.string(),
  emptyDeckCobaltDataUrl: z.string().default(""),
});

export const deckSlideInfoSchema = z.object({
  name: z.string(),
  relPath: z.string(),
  label: z.string(),
  slideNumber: z.number().nullable(),
  kind: z.enum(["slide", "overview", "verify", "explore"]),
  sizeBytes: z.number(),
  mtimeMs: z.number(),
});

const workflowStageSchema = z.enum(["outline_review", "drafts", "style_review", "production", "image_ready", "converting", "editable_ready"]);
const workflowOutlineSchema = z.array(pageSchema).min(1).max(60);
const workflowCandidatesSchema = z.array(z.object({
  number: z.number().int().min(1).max(3),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  style: z.string().max(12000),
  history: z.array(z.string().regex(/^[a-f0-9]{64}$/)).optional(),
})).max(3);
export const workflowStateOnDiskSchema = z.object({
  version: z.literal(1),
  editablePreview: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  stage: workflowStageSchema,
  deckRevision: z.number().int().positive().optional(),
  outlineQuestionId: z.string().regex(/^oil_outline_[a-f0-9]{16}$/).optional(),
  reviewId: z.string().regex(/^oil_style_[a-f0-9]{16}$/).optional(),
  ratio: z.string().optional(),
  outline: workflowOutlineSchema,
  brand: brandSchema.optional(),
  presentation: presentationSchema.optional(),
  regionProposal: regionSchema.optional(),
  outlineRevision: z.string().regex(/^[a-f0-9]{12}$/),
  count: z.number().int().min(1).max(3).optional(),
  samplePage: z.number().int().min(1).max(60).optional(),
  candidates: workflowCandidatesSchema,
  approved: z.object({ number: z.number().int().min(1).max(3) }).nullable(),
  pages: z.record(z.string().regex(/^\d{1,2}$/), z.unknown()),
});
export const deckWorkflowSummarySchema = z.object({
  stage: workflowStageSchema,
  deckRevision: z.number().int().positive().optional(),
  outlineQuestionId: z.string().regex(/^oil_outline_[a-f0-9]{16}$/).optional(),
  reviewId: z.string().regex(/^oil_style_[a-f0-9]{16}$/).optional(),
  ratio: z.string().optional(),
  outline: workflowOutlineSchema,
  brand: brandSchema.optional(),
  presentation: presentationSchema.optional(),
  regionProposal: regionSchema.optional(),
  outlineRevision: z.string(),
  candidateCount: z.number().optional(),
  samplePage: z.number().optional(),
  candidates: workflowCandidatesSchema,
  selected: z.number().optional(),
  editableSlides: z.array(deckSlideInfoSchema).optional(),
  previousDownloads: z.array(z.object({revision: z.number(), image: z.string(), editable: z.string().optional()})).optional(),
  produced: z.number().int().nonnegative(),
  imagePptxRelPath: z.string().nullable(),
  editablePptxRelPath: z.string().nullable(),
});

export const deckSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  relPath: z.string(),
  absPath: z.string(),
  workflow: deckWorkflowSummarySchema.optional(),
  slides: z.array(deckSlideInfoSchema),
  exploreSlides: z.array(deckSlideInfoSchema).default([]),
  overview: deckSlideInfoSchema.nullable(),
  verifyImages: z.array(deckSlideInfoSchema),
  htmlRelPath: z.string().nullable(),
  pptxRelPath: z.string().nullable(),
  htmlUpdatedAt: z.string().nullable(),
  pptxUpdatedAt: z.string().nullable(),
  pptxStale: z.boolean(),
  updatedAt: z.string(),
});

export const scanDecksRequestSchema = z.object({
  workspaceRoot: z.string().optional(),
});

export const scanDecksResultSchema = z.object({
  workspaceRoot: z.string().nullable(),
  decks: z.array(deckSummarySchema),
});

export const deckHtmlPreviewRequestSchema = z.object({
  workspaceRoot: z.string().optional(),
  deckRelPath: z.string(),
});

export const deckHtmlPreviewResultSchema = z.object({
  found: z.boolean(),
  deckRelPath: z.string(),
  htmlRelPath: z.string(),
  slideCount: z.number(),
  html: z.string(),
  error: z.string().optional(),
});

export const workspaceImageRequestSchema = z.object({
  workspaceRoot: z.string().optional(),
  relPath: z.string().min(1),
  maxWidth: z.number().int().min(64).max(4096).optional(),
  quality: z.number().int().min(40).max(100).optional(),
});

export const workspaceImageResultSchema = z.object({
  found: z.boolean(),
  relPath: z.string(),
  mime: z.string(),
  dataUrl: z.string(),
  error: z.string().optional(),
});

export const compileDeckPptxRequestSchema = z.object({
  workspaceRoot: z.string().optional(),
  deckRelPath: z.string(),
  outRelPath: z.string().optional(),
});

export const compileDeckPptxResultSchema = z.object({
  ok: z.boolean(),
  deckRelPath: z.string(),
  htmlPath: z.string(),
  outPath: z.string(),
  pptxRelPath: z.string(),
  durationMs: z.number(),
  stdout: z.string(),
  stderr: z.string(),
  error: z.string().optional(),
});

export const doctorRequestSchema = z.object({
  workspaceRoot: z.string().optional(),
});

export const doctorCheckSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(["ok", "warn", "missing"]),
  detail: z.string(),
  fixHint: z.string().optional(),
});

export const previewSignalSchema = z.object({
  seq: z.number(),
  deckRelPath: z.string().nullable(),
  tab: z.enum(["auto", "canvas", "reference"]),
  workspaceRoot: z.string().nullable(),
  emittedAt: z.string(),
});

export const waitPreviewSignalRequestSchema = z.object({
  afterSeq: z.number().int().min(-1),
  timeoutMs: z.number().int().min(100).max(30000).optional(),
});

export const waitPreviewSignalResultSchema = z.object({
  changed: z.boolean(),
  seq: z.number(),
  signal: previewSignalSchema.nullable(),
});

export const doctorReportSchema = z.object({
  ok: z.boolean(),
  pythonBin: z.string().nullable(),
  skillDir: z.string(),
  checks: z.array(doctorCheckSchema),
});

const imageModelSchema = z.string().trim().min(1).max(256);
const channelIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const imageChannelConnectionSchema = z.object({
  id: channelIdSchema,
  baseUrl: z.string().trim().min(1).max(2048),
  apiKey: z.string().trim().max(8192).regex(/^[^\r\n]*$/).optional(),
});
const channelUpdateSchema = imageChannelConnectionSchema.extend({
  name: z.string().trim().min(1).max(80),
  models: z.array(imageModelSchema).max(100),
});
const routesSchema = z.array(z.object({ channelId: channelIdSchema, model: imageModelSchema })).max(100);
const settingsRevisionSchema = z.string().min(1).max(64);

export const imageChannelSettingsUpdateSchema = z.object({
  revision: settingsRevisionSchema,
  channels: z.array(channelUpdateSchema).max(50),
  routes: routesSchema,
});
export const imageChannelSettingsSchema = z.object({
  revision: settingsRevisionSchema,
  channels: z.array(channelUpdateSchema.omit({ apiKey: true }).extend({ hasKey: z.boolean() })).max(50),
  routes: routesSchema,
  environmentModel: z.string().nullable(),
});
export const imageModelDiscoverySchema = z.object({
  models: z.array(z.object({ id: imageModelSchema, imageHint: z.boolean() })),
});
