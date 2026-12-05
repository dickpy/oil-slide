// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { ImageChannelSettings } from "../src/client/ImageChannelSettings.tsx";
import type { ImageChannelSettingsUpdate } from "../src/shared/types.ts";

it("discovers models, sets the first default, and allows a model from another provider to become the default", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await vi.importActual<{
    createRoot(el: HTMLElement): {render(element: React.ReactNode): void; unmount(): void};
  }>("react-dom/client");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const discoverImageModels = vi.fn().mockResolvedValue({models: [{id: "custom-gpt", imageHint: true}, {id: "company-chat", imageHint: false},
    ...Array.from({length: 100}, (_, i) => ({id: "deployment-" + i, imageHint: false}))]});
  const saveImageChannels = vi.fn(async (input: ImageChannelSettingsUpdate) => ({
    revision: "saved",
    channels: input.channels.map(({apiKey, ...channel}) => ({...channel, hasKey: Boolean(apiKey)})),
    routes: input.routes,
    environmentModel: null,
  }));
  const onSaved = vi.fn();
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(button => button.textContent?.includes(label));
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  try {
    await act(async () => root.render(React.createElement(ImageChannelSettings, {
      face: {
        getImageChannels: async () => ({
          revision: "initial", routes: [], environmentModel: null,
          channels: [],
        }),
        discoverImageModels, saveImageChannels,
      },
      locale: "zh", onClose: vi.fn(), onSaved,
    })));
    await click("添加渠道");
    const form = host.querySelector("form")!;
    const url = form.querySelector<HTMLInputElement>('[type="url"]')!;
    const key = form.querySelector<HTMLInputElement>('[type="password"]')!;
    for (const [el, value] of [[url, "https://gateway.example/v1"], [key, "example-key"]] as const) {
      await act(async () => {
        setValue.call(el, value);
        el.dispatchEvent(new Event("input", {bubbles: true}));
      });
    }
    await click("检测模型");
    expect(discoverImageModels).toHaveBeenCalledWith(expect.objectContaining({baseUrl: url.value, apiKey: "example-key"}));
    expect(saveImageChannels).not.toHaveBeenCalled();
    const scope = form.querySelector<HTMLSelectElement>("select")!;
    expect(scope.value).toBe("images");
    expect(form.textContent).not.toContain("company-chat");
    await act(async () => {
      scope.value = "all";
      scope.dispatchEvent(new Event("change", {bubbles: true}));
    });
    expect(form.textContent).toContain("company-chat");
    expect(form.textContent).not.toContain("deployment-99");
    await click("显示更多");
    expect(form.textContent).toContain("deployment-99");
    await act(async () => form.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    await act(async () => form.requestSubmit());
    expect(saveImageChannels.mock.lastCall?.[0].routes[0]?.model).toBe("custom-gpt");
    await click("添加渠道");
    const otherForm = host.querySelector("form")!;
    const address = otherForm.querySelector<HTMLInputElement>('[type="url"]')!;
    const manual = otherForm.querySelector<HTMLInputElement>('[aria-label="手动输入模型名"]')!;
    await act(async () => {
      setValue.call(address, "https://old.example/v1");
      address.dispatchEvent(new Event("input", {bubbles: true}));
      setValue.call(manual, "previous");
      manual.dispatchEvent(new Event("input", {bubbles: true}));
    });
    await click("添加");
    await act(async () => otherForm.requestSubmit());
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "0";
      select.dispatchEvent(new Event("change", {bubbles: true}));
    });
    await click("加入备用");
    expect(saveImageChannels.mock.lastCall?.[0].routes.map(route => route.model)).toEqual(["custom-gpt", "previous"]);
    await click("设为默认");
    expect(saveImageChannels.mock.lastCall?.[0].routes.map(route => route.model)).toEqual(["previous", "custom-gpt"]);
    expect(onSaved).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
