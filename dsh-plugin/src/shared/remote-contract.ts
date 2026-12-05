import { reviewRequestSchema, reviewResultSchema } from "./review.ts";
import type { InvocationDescriptor } from "@deepseek-ai/dsh-typert-protocol";
import type { z } from "zod";

import {
  imageChannelSettingsSchema,
  imageChannelSettingsUpdateSchema,
  imageChannelConnectionSchema,
  imageModelDiscoverySchema,
  brandAssetsResultSchema,
  compileDeckPptxRequestSchema,
  compileDeckPptxResultSchema,
  deckHtmlPreviewRequestSchema,
  deckHtmlPreviewResultSchema,
  doctorReportSchema,
  doctorRequestSchema,
  emptyRequestSchema,
  scanDecksRequestSchema,
  scanDecksResultSchema,
  waitPreviewSignalRequestSchema,
  waitPreviewSignalResultSchema,
  workspaceImageRequestSchema,
  workspaceImageResultSchema,
} from "./schemas.ts";

export const PACKAGE_NAME = "@dickpy/dsh-oil-slide";
export const REMOTE_NAMESPACE = "oilSlide";

function codec(typeSymbol: string, schema: z.ZodType<unknown>) {
  return { mode: "strict" as const, typeSymbol, create: () => schema };
}

function jsonParam(
  name: string,
  typeSymbol: string,
  schema: z.ZodType<unknown>,
): InvocationDescriptor["parameters"][number] {
  return {
    name,
    wire: name,
    source: "json",
    codec: codec(typeSymbol, schema),
  };
}

function invocation(
  method: string,
  request: z.ZodType<unknown>,
  result: z.ZodType<unknown>,
): InvocationDescriptor {
  return {
    id: `${PACKAGE_NAME}#${REMOTE_NAMESPACE}/${method}`,
    service: REMOTE_NAMESPACE,
    namespace: REMOTE_NAMESPACE,
    method,
    invocation: { kind: "direct" },
    parameters: [jsonParam("request", `${PACKAGE_NAME}#${method}Request`, request)],
    cancellation: { parameter: "signal" },
    result: codec(`${PACKAGE_NAME}#${method}Result`, result),
    sourceLocation: { file: "src/host/service.ts", line: 1, column: 1 },
  };
}

export const OIL_SLIDE_INVOCATIONS: readonly InvocationDescriptor[] = [
  invocation("reviewDeck", reviewRequestSchema, reviewResultSchema),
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
  invocation("waitForPreviewSignal", waitPreviewSignalRequestSchema, waitPreviewSignalResultSchema),
];
