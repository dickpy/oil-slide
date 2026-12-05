import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { discoverImageModels, getImageChannels, saveImageChannels } from "../src/host/imageChannel.ts";

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "oil-channel-"));
  const options = {env: {XDG_CONFIG_HOME: dir}, platform: "linux" as const};
  const file = join(dir, "oil-slide", "image-channel.json");
  await mkdir(join(dir, "oil-slide"));
  return {dir, options, file};
}

it("migrates the old default and preserves each provider's credential only at its original URL", async () => {
  const {dir, options, file} = await fixture();
  try {
    const legacy = {baseUrl: "https://a.example/v1", model: "old-model", apiKey: "old-key"};
    await writeFile(file, JSON.stringify(legacy));
    const read = await getImageChannels(options);
    expect(read.routes).toEqual([{channelId: "legacy", model: "old-model"}]);
    expect(read.channels[0]).not.toHaveProperty("apiKey");
    const second = {id: "second", name: "Second", baseUrl: "https://b.example/v1", models: ["another"], apiKey: "second-key"};
    const result = await saveImageChannels({
      revision: read.revision, channels: [...read.channels, second],
      routes: [{channelId: "second", model: "another"}, ...read.routes],
    }, options);
    expect(result.routes[0]?.channelId).toBe("second");
    expect(result.channels.every(channel => channel.hasKey)).toBe(true);
    expect(JSON.parse(await readFile(file, "utf8")).channels.map((channel: { apiKey?: string }) => channel.apiKey))
      .toEqual(["old-key", "second-key"]);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    await expect(saveImageChannels({revision: read.revision, channels: [], routes: []}, options)).rejects.toThrow("Settings changed");

    const updated = await saveImageChannels({
      revision: result.revision, channels: [{...result.channels[0]!, baseUrl: "https://c.example/v1"}, result.channels[1]!],
      routes: result.routes,
    }, options);
    expect(updated.channels.map(channel => channel.hasKey)).toEqual([false, true]);
    await expect(saveImageChannels({...updated, routes: [{channelId: "second", model: "unknown"}]}, options)).rejects.toThrow();
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

it("discovers models with the correct key, keeps aliases selectable and never follows redirects", async () => {
  const {dir, options} = await fixture();
  const requests: Array<{ path?: string; auth?: string }> = [];
  const server = createServer((request, response) => {
    requests.push({path: request.url, auth: request.headers.authorization});
    if (request.url?.startsWith("/v2/models")) {
      response.writeHead(302, {location: "/wrong"});
      return response.end();
    }
    response.end(JSON.stringify({data: [
      {id: "company-alias", output_modalities: ["image"]},
      {id: "gpt-image-custom"},
      {id: "unknown-alias"},
      {id: "chat-model"},
      {id: "gpt-image-custom"},
    ]}));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const root = `http://127.0.0.1:${address.port}`;
  try {
    const channel = {id: "test", name: "Test", baseUrl: root + "/v1", apiKey: "provider-secret", models: []};
    expect((await discoverImageModels(channel, options)).models).toEqual([
      {id: "company-alias", imageHint: true},
      {id: "gpt-image-custom", imageHint: true},
      {id: "chat-model", imageHint: false},
      {id: "unknown-alias", imageHint: false},
    ]);
    await saveImageChannels({revision: "empty", channels: [channel], routes: []}, options);
    await discoverImageModels({...channel, apiKey: undefined}, options);
    await expect(discoverImageModels({...channel, baseUrl: root + "/v2", apiKey: undefined}, options)).rejects.toThrow();
    expect(requests.sort((a, b) => a.path!.localeCompare(b.path!))).toEqual([
      {path: "/v1/models", auth: "Bearer provider-secret"},
      {path: "/v1/models?kind=image", auth: "Bearer provider-secret"},
      {path: "/v1/models", auth: "Bearer provider-secret"},
      {path: "/v1/models?kind=image", auth: "Bearer provider-secret"},
      {path: "/v2/models", auth: undefined},
      {path: "/v2/models?kind=image", auth: undefined},
    ].sort((a, b) => a.path.localeCompare(b.path)));
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, {recursive: true, force: true});
  }
});
