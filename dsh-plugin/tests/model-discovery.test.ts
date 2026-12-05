import { afterEach, expect, it, vi } from "vitest";
import { discoverCatalog } from "../src/host/modelDiscovery.ts";

const root = "https://gateway.example/v1";
afterEach(() => vi.unstubAllGlobals());

it("merges image-only metadata and aliases from the filtered catalog", async () => {
  const aliases = Array.from({ length: 24 }, (_, i) => "loomy/deployment-" + i);
  const visible = ["65535/gpt-image-2", ...aliases];
  const filtered = visible.map((id, index) => {
    if (index % 3 === 0) return { id, kind: "image" };
    if (index % 3 === 1) return { id, modalities: { input: ["text"], output: ["IMAGE"] } };
    return { id, supported_endpoint_types: ["image-edit"] };
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({ data: url.endsWith("?kind=image")
    ? filtered : [...visible, "chat-only"].map(id => ({ id })) })));
  const { models } = await discoverCatalog(root);
  expect(models.filter(m => m.imageHint).map(m => m.id).sort()).toEqual(visible.sort());
  expect(models.at(-1)).toEqual({ id: "chat-only", imageHint: false });
});

it("preserves the plain listing when the gateway rejects image filtering", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("?")
    ? new Response(null, { status: 400 })
    : Response.json({ output: { models: [{ model: "qwen-image-3.0-pro" }, { model: "qwen3-max" }, null, {}] } })));
  expect((await discoverCatalog(root)).models).toEqual([
    { id: "qwen-image-3.0-pro", imageHint: true }, { id: "qwen3-max", imageHint: false },
  ]);
});

it("distinguishes a filtered subset from a gateway that ignores the query", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("?")
    ? ["vendor/private", "new-alias"] : ["chat", "vendor/private"])));
  expect((await discoverCatalog(root)).models).toEqual([
    { id: "new-alias", imageHint: true }, { id: "vendor/private", imageHint: true }, { id: "chat", imageHint: false },
  ]);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ models: [
    "private", { id: "vision-reader", modalities: { input: ["image"], output: ["text"] } },
    { id: "flux-disabled", capabilities: { image_generation: false } },
    { id: "custom", capabilities: { textToImage: true } },
  ] })));
  expect((await discoverCatalog(root)).models.filter(m => m.imageHint)).toEqual([{ id: "custom", imageHint: true }]);
});

it("finds versioned catalogs under a proxy prefix and keeps IDs exact", async () => {
  const fetcher = vi.fn(async (url: string) => url.includes("/proxy/v1/")
    ? Response.json({ data: ["Corp/Flux-Pro:ChannelA"] }) : new Response("<html>Gateway</html>"));
  vi.stubGlobal("fetch", fetcher);
  const url = "https://gateway.example/proxy";
  expect((await discoverCatalog(url)).models).toEqual([{ id: "Corp/Flux-Pro:ChannelA", imageHint: true }]);
  expect(fetcher.mock.calls.map(c => c[0]).sort()).toEqual([
    url + "/models", url + "/models?kind=image", url + "/v1/models", url + "/v1/models?kind=image",
  ].sort());
  fetcher.mockClear();
  await discoverCatalog(url + "/v1/chat/completions");
  expect(fetcher.mock.calls.map(c => c[0])).toEqual([url + "/v1/models", url + "/v1/models?kind=image"]);
});

it("returns a useful failure for authentication errors and accepts a genuinely empty catalog", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  await expect(discoverCatalog(root)).rejects.toThrow("HTTP 401");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [] })));
  await expect(discoverCatalog(root)).resolves.toEqual({ models: [] });
});
