import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { getImageChannel, saveImageChannel } from "../src/host/imageChannel.ts";

it("preserves saved keys on model changes, drops them on endpoint changes, and never returns them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "oil-channel-"));
  const opts = {env: {XDG_CONFIG_HOME:dir}, platform:"linux" as const};
  const file = join(dir, "oil-slide/image-channel.json");
  try {
    const previous = {baseUrl:"https://a.example/v1", model:"custom-alias"};
    const result = await saveImageChannel({...previous,apiKey:"private-key"},opts);
    expect(result.hasKey).toBe(true);
    expect(result).not.toHaveProperty("apiKey");
    expect(await getImageChannel(opts)).toEqual(result);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    await saveImageChannel({...previous,model:"second-model"},opts);
    expect(JSON.parse(await readFile(file,"utf8")).apiKey).toBe("private-key");
    await saveImageChannel({...previous, baseUrl:"https://b.example/v1"},opts);
    expect(JSON.parse(await readFile(file,"utf8"))).not.toHaveProperty("apiKey");
    await expect(saveImageChannel({...previous,baseUrl:"file:///tmp/image"},opts)).rejects.toThrow();
  } finally { await rm(dir,{recursive:true,force:true}); }
});
