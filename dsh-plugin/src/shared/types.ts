import type { Brand, OutlinePage, RegionProposal, PresentationLayout } from "./review.ts";
export type DeckImageKind = "slide" | "overview" | "verify" | "explore";

export interface DeckSlideInfo {
  name: string;
  relPath: string;
  label: string;
  slideNumber: number | null;
  kind: DeckImageKind;
  sizeBytes: number;
  mtimeMs: number;
}

export interface DeckWorkflowSummary {
  stage: "outline_review" | "drafts" | "style_review" | "production" | "image_ready" | "converting" | "editable_ready";
  ratio?: string;
  outline: OutlinePage[];
  brand?: Brand;
  presentation?: PresentationLayout;
  regionProposal?: RegionProposal;
  outlineRevision: string;
  candidateCount?: number;
  samplePage?: number;
  candidates: Array<{ number: number; sha256: string; style: string; history?: string[] }>;
  outlineQuestionId?: string;
  reviewId?: string;
  deckRevision?: number;
  editableSlides?: DeckSlideInfo[];
  previousDownloads?: Array<{ revision: number; image: string; editable?: string }>;
  selected?: number;
  produced: number;
  imagePptxRelPath: string | null;
  editablePptxRelPath: string | null;
}

export interface DeckSummary {
  id: string;
  workflow?: DeckWorkflowSummary;
  name: string;
  relPath: string;
  absPath: string;
  slides: DeckSlideInfo[];
  exploreSlides: DeckSlideInfo[];
  overview: DeckSlideInfo | null;
  verifyImages: DeckSlideInfo[];
  htmlRelPath: string | null;
  pptxRelPath: string | null;
  htmlUpdatedAt: string | null;
  pptxUpdatedAt: string | null;
  pptxStale: boolean;
  updatedAt: string;
}

export interface BrandAssetsRequest {}

export interface BrandAssetsResult {
  markDataUrl: string;
  emptyDeckCobaltDataUrl: string;
}

export interface ScanDecksRequest {
  workspaceRoot?: string;
}

export interface ScanDecksResult {
  workspaceRoot: string | null;
  decks: DeckSummary[];
}

export interface DeckHtmlPreviewRequest {
  workspaceRoot?: string;
  deckRelPath: string;
}

export interface DeckHtmlPreviewResult {
  found: boolean;
  deckRelPath: string;
  htmlRelPath: string;
  slideCount: number;
  html: string;
  error?: string;
}

export interface WorkspaceImageRequest {
  workspaceRoot?: string;
  relPath: string;
  maxWidth?: number;
  quality?: number;
}

export interface WorkspaceImageResult {
  found: boolean;
  relPath: string;
  mime: string;
  dataUrl: string;
  error?: string;
}

export interface CompileDeckPptxRequest {
  workspaceRoot?: string;
  deckRelPath: string;
  outRelPath?: string;
}

export interface CompileDeckPptxResult {
  ok: boolean;
  deckRelPath: string;
  htmlPath: string;
  outPath: string;
  pptxRelPath: string;
  durationMs: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export type DoctorStatus = "ok" | "warn" | "missing";

export interface DoctorCheck {
  id: string;
  label: string;
  status: DoctorStatus;
  detail: string;
  fixHint?: string;
}

export interface DoctorRequest {
  workspaceRoot?: string;
}

export type PreviewTabPreference = "auto" | "canvas" | "reference";

export interface PreviewSignal {
  seq: number;
  deckRelPath: string | null;
  tab: PreviewTabPreference;
  workspaceRoot: string | null;
  emittedAt: string;
}

export interface WaitPreviewSignalRequest {
  afterSeq: number;
  timeoutMs?: number;
}

export interface WaitPreviewSignalResult {
  changed: boolean;
  seq: number;
  signal: PreviewSignal | null;
}

export interface DoctorReport {
  ok: boolean;
  pythonBin: string | null;
  skillDir: string;
  checks: DoctorCheck[];
}

export interface ImageModelRef {
  channelId: string;
  model: string;
}

export interface ImageChannelConnection {
  id: string;
  baseUrl: string;
  apiKey?: string;
}

export interface ImageChannelUpdate extends ImageChannelConnection {
  name: string;
  models: string[];
}

export interface ImageChannel extends Omit<ImageChannelUpdate, "apiKey"> {
  hasKey: boolean;
}

export interface ImageChannelSettings {
  revision: string;
  channels: ImageChannel[];
  /** Order of attempts. The first entry is the default. */
  routes: ImageModelRef[];
  environmentModel: string | null;
}

export interface ImageChannelSettingsUpdate {
  revision: string;
  channels: ImageChannelUpdate[];
  routes: ImageModelRef[];
}

export interface ImageModelDiscovery {
  models: Array<{ id: string; imageHint: boolean }>;
}
