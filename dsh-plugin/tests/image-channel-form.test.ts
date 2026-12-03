// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { ImageChannelSettings } from "../src/client/ImageChannelSettings.tsx";

it("loads the settings, masks the key, and saves the entered model and endpoint", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await vi.importActual<{
    createRoot(el: HTMLElement): {render(element: React.ReactNode): void; unmount(): void};
  }>("react-dom/client");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const saved = {baseUrl: "https://old.example/v1", model: "initial", hasKey: true, fromEnv: false};
  const saveImageChannel = vi.fn().mockResolvedValue(saved);
  const onSaved = vi.fn();
  try {
    await act(async () => root.render(React.createElement(ImageChannelSettings, {
      face: {getImageChannel: async () => saved, saveImageChannel}, locale: "zh", onClose: vi.fn(), onSaved,
    })));
    const form = host.querySelector("form")!;
    const [url, model, key] = Array.from(form.querySelectorAll("input")) as [HTMLInputElement, HTMLInputElement, HTMLInputElement];
    expect(url.value).toBe(saved.baseUrl);
    expect(model.value).toBe(saved.model);
    expect(key.type).toBe("password");
    expect(key.value).toBe("");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const [el, value] of [[url, "https://gateway.example/v1"], [model, "custom-gpt"], [key, "example-key"]] as const) {
      await act(async () => {
        setValue.call(el, value);
        el.dispatchEvent(new Event("input", {bubbles: true}));
      });
    }
    await act(async () => form.requestSubmit());
    expect(saveImageChannel).toHaveBeenCalledWith({baseUrl: url.value, model: model.value, apiKey: "example-key"});
    expect(onSaved).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
