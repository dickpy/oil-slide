import { z } from "zod";

export const pageSchema = z.object({
  title: z.string().trim().min(1).max(4000), content: z.string().trim().min(1).max(4000),
  takeaway: z.string().max(4000).optional(),
  notes: z.string().max(4000).optional(), layout: z.string().max(4000).optional(), assets: z.string().max(4000).optional(),
});
const key = z.string().regex(/^[a-f0-9]{32}$/);
const asset = z.union([z.object({ data: z.string().min(1).max(4 * 1024 * 1024) }), z.object({ path: z.string().min(1).max(2048) })]);
const fields = { name: z.string().trim().min(1).max(120), colors: z.string().max(500), font: z.string().max(500), footer: z.string().max(500) };
const placement = z.object({
  corner: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]),
  size: z.enum(["small", "medium", "large"]), scope: z.enum(["all", "cover", "body"]),
});
export type LogoPlacement = z.infer<typeof placement>;
const material = z.object({ file: z.string(), name: z.string().max(120) });
export const brandSchema = z.object({ ...fields, id: key, images: z.array(z.string()), template: z.boolean().optional(), logoPlacement: placement.optional(),
  logoPreview: z.string().optional(), materials: z.array(material).optional() });
export const regionSchema = z.object({ id: key, number: z.number().int().positive(), revision: z.number().int().positive(),
  feedback: z.string(), sha256: z.string(), applying: z.boolean().optional() });
const coord = z.number().int().min(0).max(1000);
const slideNumber = z.number().int().min(1).max(60);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const projectImageSchema = z.object({ id: digest, name: z.string().max(120), preview: z.string() });
export const presentationSchema = z.object({
  headerEnabled: z.boolean(), logoEnabled: z.boolean(), logoId: digest.nullable(), materialIds: z.array(digest).max(8),
});
export type PresentationLayout = z.infer<typeof presentationSchema>;
export type ProjectImage = z.infer<typeof projectImageSchema>;
const box = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const editSchema = z.object({
  id: z.number().int().positive(), box: box.optional(), text: z.string().max(32000).optional(),
  cells: z.array(z.object({row: z.number().int().nonnegative(), col: z.number().int().nonnegative(), text: z.string().max(32000)})).optional(),
  picture: z.string().min(1).max(4*1024*1024).optional(), fontSize: z.number().min(1).max(400).optional(),
  bold: z.boolean().optional(), color: z.string().regex(/^#[a-f0-9]{6}$/i).optional(),
});
const editorSchema = z.object({
  version: digest, slideWidth: z.number(), slideHeight: z.number(), background: z.string().nullish(),
  objects: z.array(z.object({
    id: z.number(), label: z.string(), kind: z.enum(["text","shape","image","table"]), box, rotation: z.number(),
    text: z.string().optional(), canText: z.boolean().optional(), fontSize: z.number().optional(), bold: z.boolean().optional(),
    color: z.string().nullish(), fill: z.string().nullish(), image: z.string().nullish(), canReplace: z.boolean().optional(),
    cells: z.array(z.array(z.string().nullable())).optional(),
  })),
});
export type SlideEdit = z.infer<typeof editSchema>;
export type SlideEditorData = z.infer<typeof editorSchema>;
export const operationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("inspect-native"), number: z.number().int().min(1).max(60) }),
  z.object({ kind: z.literal("open-native"), number: slideNumber }),
  z.object({ kind: z.literal("save-native"), number: slideNumber, version: digest, edits: z.array(editSchema).min(1).max(250) }),
  z.object({ kind: z.literal("render-native"), number: slideNumber, version: digest }),
  z.object({ kind: z.literal("brands") }),
  z.object({ kind: z.literal("save-brand"), ...fields, baseId: key.optional(), logo: asset.nullable().optional(),
    logoPlacement: placement.optional(), template: asset.nullable().optional(),
    materials: z.array(z.object({ name: z.string().max(120), file: z.string().optional(), asset: asset.optional() })).max(4).optional() }),
  z.object({ kind: z.literal("outline"), revision: z.string(), pages: z.array(pageSchema).min(1).max(60), brandId: key.nullable().optional(), presentation: presentationSchema.optional() }),
  z.object({ kind: z.literal("project-images"), offset: z.number().int().min(0).max(100000).optional(), selected: z.array(digest).max(9).optional() }),
  z.object({ kind: z.literal("upload-project-image"), name: z.string().trim().min(1).max(120), data: z.string().min(1).max(4*1024*1024) }),
  z.object({ kind: z.literal("region"), revision: z.number().int().positive(), number: z.number().int().min(1).max(60),
    feedback: z.string().trim().min(1).max(4000), box: z.tuple([coord, coord, coord, coord]) }),
  z.object({ kind: z.literal("region-status") }),
  z.object({ kind: z.literal("resolve"), id: key, choice: z.enum(["keep", "apply"]) }),
]);
export const reviewRequestSchema = z.object({ workspaceRoot: z.string().optional(), deckRelPath: z.string().min(1), operation: operationSchema });
const nativePageSchema = z.object({
  changed: z.array(z.number().int()), file: z.string().optional(), preview: z.string().optional(),
  objects: z.array(z.object({ label: z.string(), kind: z.enum(["text","image","table","shape"]),
    box: z.tuple([z.number(),z.number(),z.number(),z.number()]) })),
});
export type NativePage = z.infer<typeof nativePageSchema>;
export const reviewResultSchema = z.object({
  brands: z.array(brandSchema).optional(), brand: brandSchema.optional(), busy: z.boolean().optional(), error: z.string().optional(),
  images: z.array(projectImageSchema).optional(), image: projectImageSchema.optional(), nextOffset: z.number().nullable().optional(),
  editor: editorSchema.optional(), version: digest.optional(), native: nativePageSchema.optional(), revision: z.string().optional(),
});
export type OutlinePage = z.infer<typeof pageSchema>;
export type Brand = z.infer<typeof brandSchema>;
export type RegionProposal = z.infer<typeof regionSchema>;
export type ReviewOperation = z.infer<typeof operationSchema>;
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
export type ReviewResult = z.infer<typeof reviewResultSchema>;
export type ReviewAction = (operation: ReviewOperation) => Promise<ReviewResult>;
