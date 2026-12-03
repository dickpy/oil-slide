import { z } from "zod";
// src/shared/schemas.ts
const emptyRequestSchema = z.object({});
const brandAssetsResultSchema = z.object({
	markDataUrl: z.string(),
	emptyDeckCobaltDataUrl: z.string().default("")
});
const deckSlideInfoSchema = z.object({
	name: z.string(),
	relPath: z.string(),
	label: z.string(),
	slideNumber: z.number().nullable(),
	kind: z.enum([
		"slide",
		"overview",
		"verify",
		"explore"
	]),
	sizeBytes: z.number(),
	mtimeMs: z.number()
});
const workflowStageSchema = z.enum([
	"outline_review",
	"drafts",
	"style_review",
	"production",
	"image_ready",
	"converting",
	"editable_ready"
]);
const workflowOutlineSchema = z.array(z.object({
	title: z.string(),
	content: z.string()
})).min(1).max(60);
const workflowCandidatesSchema = z.array(z.object({
	number: z.number().int().min(1).max(3),
	sha256: z.string().regex(/^[a-f0-9]{64}$/),
	style: z.string().max(12e3)
})).max(3);
z.object({
	version: z.literal(1),
	stage: workflowStageSchema,
	outline: workflowOutlineSchema,
	outlineRevision: z.string().regex(/^[a-f0-9]{12}$/),
	count: z.number().int().min(1).max(3).optional(),
	samplePage: z.number().int().min(1).max(60).optional(),
	candidates: workflowCandidatesSchema,
	approved: z.object({ number: z.number().int().min(1).max(3) }).nullable(),
	pages: z.record(z.string().regex(/^\d{1,2}$/), z.unknown())
});
const deckWorkflowSummarySchema = z.object({
	stage: workflowStageSchema,
	outline: workflowOutlineSchema,
	outlineRevision: z.string(),
	candidateCount: z.number().optional(),
	samplePage: z.number().optional(),
	candidates: workflowCandidatesSchema,
	selected: z.number().optional(),
	produced: z.number().int().nonnegative(),
	imagePptxRelPath: z.string().nullable(),
	editablePptxRelPath: z.string().nullable()
});
const deckSummarySchema = z.object({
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
	updatedAt: z.string()
});
const scanDecksRequestSchema = z.object({ workspaceRoot: z.string().optional() });
const scanDecksResultSchema = z.object({
	workspaceRoot: z.string().nullable(),
	decks: z.array(deckSummarySchema)
});
const deckHtmlPreviewRequestSchema = z.object({
	workspaceRoot: z.string().optional(),
	deckRelPath: z.string()
});
const deckHtmlPreviewResultSchema = z.object({
	found: z.boolean(),
	deckRelPath: z.string(),
	htmlRelPath: z.string(),
	slideCount: z.number(),
	html: z.string(),
	error: z.string().optional()
});
const workspaceImageRequestSchema = z.object({
	workspaceRoot: z.string().optional(),
	relPath: z.string().min(1),
	maxWidth: z.number().int().min(64).max(4096).optional(),
	quality: z.number().int().min(40).max(100).optional()
});
const workspaceImageResultSchema = z.object({
	found: z.boolean(),
	relPath: z.string(),
	mime: z.string(),
	dataUrl: z.string(),
	error: z.string().optional()
});
const compileDeckPptxRequestSchema = z.object({
	workspaceRoot: z.string().optional(),
	deckRelPath: z.string(),
	outRelPath: z.string().optional()
});
const compileDeckPptxResultSchema = z.object({
	ok: z.boolean(),
	deckRelPath: z.string(),
	htmlPath: z.string(),
	outPath: z.string(),
	pptxRelPath: z.string(),
	durationMs: z.number(),
	stdout: z.string(),
	stderr: z.string(),
	error: z.string().optional()
});
const doctorRequestSchema = z.object({ workspaceRoot: z.string().optional() });
const doctorCheckSchema = z.object({
	id: z.string(),
	label: z.string(),
	status: z.enum([
		"ok",
		"warn",
		"missing"
	]),
	detail: z.string(),
	fixHint: z.string().optional()
});
const previewSignalSchema = z.object({
	seq: z.number(),
	deckRelPath: z.string().nullable(),
	tab: z.enum([
		"auto",
		"canvas",
		"reference"
	]),
	workspaceRoot: z.string().nullable(),
	emittedAt: z.string()
});
const waitPreviewSignalRequestSchema = z.object({
	afterSeq: z.number().int().min(-1),
	timeoutMs: z.number().int().min(100).max(3e4).optional()
});
const waitPreviewSignalResultSchema = z.object({
	changed: z.boolean(),
	seq: z.number(),
	signal: previewSignalSchema.nullable()
});
const doctorReportSchema = z.object({
	ok: z.boolean(),
	pythonBin: z.string().nullable(),
	skillDir: z.string(),
	checks: z.array(doctorCheckSchema)
});
const imageModelSchema = z.string().trim().min(1).max(256);
const channelIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const imageChannelConnectionSchema = z.object({
	id: channelIdSchema,
	baseUrl: z.string().trim().min(1).max(2048),
	apiKey: z.string().trim().max(8192).regex(/^[^\r\n]*$/).optional()
});
const channelUpdateSchema = imageChannelConnectionSchema.extend({
	name: z.string().trim().min(1).max(80),
	models: z.array(imageModelSchema).max(100)
});
const routesSchema = z.array(z.object({
	channelId: channelIdSchema,
	model: imageModelSchema
})).max(100);
const settingsRevisionSchema = z.string().min(1).max(64);
const imageChannelSettingsUpdateSchema = z.object({
	revision: settingsRevisionSchema,
	channels: z.array(channelUpdateSchema).max(50),
	routes: routesSchema
});
const imageChannelSettingsSchema = z.object({
	revision: settingsRevisionSchema,
	channels: z.array(channelUpdateSchema.omit({ apiKey: true }).extend({ hasKey: z.boolean() })).max(50),
	routes: routesSchema,
	environmentModel: z.string().nullable()
});
const imageModelDiscoverySchema = z.object({ models: z.array(z.object({
	id: imageModelSchema,
	imageHint: z.boolean()
})) });
// src/shared/remote-contract.ts
const PACKAGE_NAME = "dsh-oil-slide";
const REMOTE_NAMESPACE = "oilSlide";
function codec(typeSymbol, schema) {
	return {
		mode: "strict",
		typeSymbol,
		create: () => schema
	};
}
function jsonParam(name, typeSymbol, schema) {
	return {
		name,
		wire: name,
		source: "json",
		codec: codec(typeSymbol, schema)
	};
}
function invocation(method, request, result) {
	return {
		id: `${PACKAGE_NAME}#${REMOTE_NAMESPACE}/${method}`,
		service: REMOTE_NAMESPACE,
		namespace: REMOTE_NAMESPACE,
		method,
		invocation: { kind: "direct" },
		parameters: [jsonParam("request", `${PACKAGE_NAME}#${method}Request`, request)],
		cancellation: { parameter: "signal" },
		result: codec(`${PACKAGE_NAME}#${method}Result`, result),
		sourceLocation: {
			file: "src/host/service.ts",
			line: 1,
			column: 1
		}
	};
}
// src/host/typert.host.ts
const TYPERT = {
	package: PACKAGE_NAME,
	face: "host",
	schemas: [],
	model: {
		services: [],
		events: [],
		objects: []
	},
	invocations: [
		invocation("getImageChannels", emptyRequestSchema, imageChannelSettingsSchema),
		invocation("saveImageChannels", imageChannelSettingsUpdateSchema, imageChannelSettingsSchema),
		invocation("discoverImageModels", imageChannelConnectionSchema, imageModelDiscoverySchema),
		invocation("getBrandAssets", emptyRequestSchema, brandAssetsResultSchema),
		invocation("scanDecks", scanDecksRequestSchema, scanDecksResultSchema),
		invocation("getDeckHtmlPreview", deckHtmlPreviewRequestSchema, deckHtmlPreviewResultSchema),
		invocation("getStandaloneDeckHtml", deckHtmlPreviewRequestSchema, deckHtmlPreviewResultSchema),
		invocation("getWorkspaceImageDataUrl", workspaceImageRequestSchema, workspaceImageResultSchema),
		invocation("compileDeckPptx", compileDeckPptxRequestSchema, compileDeckPptxResultSchema),
		invocation("runDoctor", doctorRequestSchema, doctorReportSchema),
		invocation("waitForPreviewSignal", waitPreviewSignalRequestSchema, waitPreviewSignalResultSchema)
	]
};
export { TYPERT };
