import React from "react";

import type { BrandAssetsResult } from "../shared/types.ts";
import { OilSlideIcon } from "./icons.tsx";

interface EmptyEaselProps {
  brand: BrandAssetsResult;
}

const STEPS = [
  { num: "01", title: "定调封面", desc: "按品牌与主题匹配画风" },
  { num: "02", title: "整套视觉稿", desc: "每页都能放大或单页重画" },
  { num: "03", title: "画布预览", desc: "逐页浏览并导出原生 PPTX" },
] as const;

/**
 * Empty state for the 16:9 canvas.
 */
export function EmptyEasel({ brand }: EmptyEaselProps) {
  return (
    <div className="os-empty-stage" data-testid="empty-canvas-stage">
      <div className="os-empty-inner">
        <div className="os-easel">
          <div className="os-easel-veil" aria-hidden="true" />

          <div className="os-easel-chrome">
            <div className="os-easel-top">
              <div className="os-easel-brand">
                {brand.markDataUrl !== "" ? (
                  <img src={brand.markDataUrl} alt="Oil Slide" draggable={false} />
                ) : (
                  <OilSlideIcon size={20} />
                )}
                <span className="os-easel-brand-name">Oil Slide</span>
              </div>
              <span className="os-easel-ratio">16 : 9</span>
            </div>

            <div className="os-easel-copy">
              <h2 className="os-easel-heading">第一页，从这里开始</h2>
              <p className="os-easel-desc">
                在左侧说说主题或丢份资料，定调封面会先画在这里。
              </p>
            </div>

            <div className="os-easel-status">
              <span className="os-easel-dot" />
              <span>等待开始</span>
            </div>
          </div>
        </div>

        <div className="os-empty-steps">
          {STEPS.map((step) => (
            <div key={step.num}>
              <div className="os-empty-step-head">
                <span className="os-empty-step-num">{step.num}</span>
                <span className="os-empty-step-title">{step.title}</span>
              </div>
              <p className="os-empty-step-desc">{step.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
