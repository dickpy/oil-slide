const MAX_IMAGE_CACHE_ENTRIES = 64;
const imageDataUrlCache = new Map<string, string>();

export type ImageCacheVariant = "thumb" | "full";

export function buildImageCacheKey(
  workspaceRoot: string | undefined,
  relPath: string,
  mtimeMs: number,
  variant: ImageCacheVariant = "full",
): string {
  return `${workspaceRoot ?? ""}:${relPath}:${mtimeMs}:${variant}`;
}

export function getCachedImageDataUrl(key: string): string | undefined {
  const hit = imageDataUrlCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU recency
    imageDataUrlCache.delete(key);
    imageDataUrlCache.set(key, hit);
  }
  return hit;
}

export function setCachedImageDataUrl(key: string, dataUrl: string): void {
  imageDataUrlCache.delete(key);
  imageDataUrlCache.set(key, dataUrl);
  while (imageDataUrlCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldest = imageDataUrlCache.keys().next().value;
    if (oldest === undefined) break;
    imageDataUrlCache.delete(oldest);
  }
}
