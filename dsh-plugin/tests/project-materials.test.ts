// @vitest-environment jsdom
import React, { act, useState } from "react";
import { expect, it, vi } from "vitest";
import { emptyLayout, ProjectMaterials } from "../src/client/ProjectMaterials.tsx";
import { operationSchema, type ProjectImage, type ReviewAction } from "../src/shared/review.ts";

it("selects saved images, uploads another, and controls header and logo independently", async () => {
  const modal = HTMLDialogElement.prototype;
  modal.showModal ??= function(){this.setAttribute("open","");};
  modal.close ??= function(){this.removeAttribute("open");};
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await vi.importActual<{
    createRoot(el: HTMLElement): {render(element: React.ReactNode): void; unmount(): void};
  }>("react-dom/client");
  const container=document.createElement("div");
  document.body.append(container);
  const root=createRoot(container);
  const image=(key:string,name:string): ProjectImage=>({id:key.repeat(64),name,preview:"data:image/png;base64,dGVzdA=="});
  const saved=[image("a","产品"),image("b","场景")], added=image("c","参考.png"), logo=image("d","Logo.png");
  const action:ReviewAction=vi.fn(async op=>{
    operationSchema.parse(op);
    if(op.kind==="project-images")return {images:[...saved,added,logo]};
    if(op.kind==="upload-project-image")return {image:op.name==="Logo.png"?logo:added};
    throw new Error(op.kind);
  });
  const busy=vi.fn();
  const t=(zh:string)=>zh;
  let layout=emptyLayout();
  function Test(){
    const [value,change]=useState(layout);
    layout=value;
    return React.createElement(ProjectMaterials,{action,t,value,change,disabled:false,onBusy:busy,legacy:false});
  }
  const click=async (selector:string,label?:string)=>{
    const btn=[...container.querySelectorAll<HTMLButtonElement>(selector)].find(b=>!label||b.textContent?.includes(label));
    expect(btn, label??selector).toBeTruthy();
    await act(async()=>{btn!.click();});
  };
  const file=async (selector:string,name:string)=>{
    const input=container.querySelector<HTMLInputElement>(selector)!;
    Object.defineProperty(input,"files",{configurable:true,value:[new File(["image"],name,{type:"image/png"})]});
    await act(async()=>{
      input.dispatchEvent(new Event("change",{bubbles:true}));
      await vi.waitFor(()=>expect(busy).toHaveBeenLastCalledWith(false));
    });
  };
  try{
    await act(async()=>root.render(React.createElement(Test)));
    expect(layout).toEqual(emptyLayout());
    await click("button","选择 / 上传");
    await click(".project-picker-grid button","产品");
    await click(".project-picker-grid button","场景");
    await file('.project-picker input[type="file"]',"参考.png");
    await click("dialog button","使用选中的素材");
    expect(layout.materialIds).toEqual([saved[0]!.id,saved[1]!.id,added.id]);
    await click('[role="switch"][aria-label="固定页眉"]');
    expect(layout.headerEnabled).toBe(true);
    expect(layout.logoEnabled).toBe(false);
    await click('[role="switch"][aria-label="右上角企业 Logo"]');
    await file('.project-layout input[type="file"]',"Logo.png");
    expect(layout.logoId).toBe(logo.id);
    expect(layout.logoEnabled).toBe(true);
    await click('[role="switch"][aria-label="固定页眉"]');
    expect(layout.headerEnabled).toBe(false);
    expect(layout.logoEnabled).toBe(true);
    await click('[role="switch"][aria-label="右上角企业 Logo"]');
    expect(layout.logoEnabled).toBe(false);
    expect(layout.logoId).toBe(logo.id);
  } finally {
    await act(async()=>root.unmount());
    container.remove();
  }
});
