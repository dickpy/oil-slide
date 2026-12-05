import React from "react";
import type { NativePage } from "../shared/review.ts";
import { ComparisonSlider } from "./ComparisonSlider.tsx";
import { ColumnsIcon } from "./icons.tsx";
import { type ReviewAsset, type ReviewProps, useReviewImage } from "./ReviewControls.tsx";
import type { Translate } from "./StudioFrame.tsx";

export type ComparisonMode = "split" | "original" | "editable";

export function EditableComparison({
  face, workspaceRoot, t, original, editable, mode, onMode, split, onSplit, object, missingPreview, renderPreview,
}: Pick<ReviewProps, "face" | "workspaceRoot"> & {
  t: Translate;
  original?: ReviewAsset;
  editable?: ReviewAsset;
  mode: ComparisonMode;
  onMode: (mode: ComparisonMode) => void;
  split: number;
  onSplit: (value: number) => void;
  object?: NativePage["objects"][number];
  missingPreview: string;
  renderPreview?: () => void;
}) {
  const source = useReviewImage(face, workspaceRoot, original);
  const native = useReviewImage(face, workspaceRoot, editable);
  const canCompare = Boolean(source.src && native.src);
  const visibleMode = canCompare ? mode : native.src ? "editable" : "original";
  const showSplit = canCompare && visibleMode === "split";
  const showEditable = visibleMode !== "original";
  const baseSrc = showEditable ? native.src : source.src;
  let status: string | undefined;
  if (!native.src) {
    status = native.failed ? t("可编辑预览加载失败", "Could not load the editable preview")
      : editable ? t("正在载入可编辑版…", "Loading the editable version…") : missingPreview;
  } else if (!source.src) {
    status = source.failed || !original ? t("暂无这一页的原图", "Original image unavailable")
      : t("正在载入原图…", "Loading the original…");
  }

  const originalLabel = t("原图", "Original");
  const editableLabel = t("可编辑版", "Editable");
  const compareLabel = t("滑动对照", "Compare");
  return (
    <>
      <div className="preview-tabs seg" role="group" aria-label={t("预览方式", "Preview mode")}>
        <button type="button" aria-pressed={showSplit} className={showSplit ? "active" : ""}
          disabled={!canCompare} onClick={() => onMode("split")}>
          <ColumnsIcon size={14} />{compareLabel}
        </button>
        <button type="button" aria-pressed={visibleMode === "original" && !!source.src}
          className={visibleMode === "original" && source.src ? "active" : ""}
          disabled={!source.src} onClick={() => onMode("original")}>{originalLabel}</button>
        <button type="button" aria-pressed={visibleMode === "editable" && !!native.src}
          className={visibleMode === "editable" && native.src ? "active" : ""}
          disabled={!native.src} onClick={() => onMode("editable")}>{editableLabel}</button>
      </div>
      <div className="stagebody editable-compare-body">
        {baseSrc && (
          <div className="editable-compare-frame">
            <img className="editable-compare-base" src={baseSrc} alt={showEditable ? editableLabel : originalLabel} draggable={false} />
            {showEditable && object && <span className="object-box" style={{
              left: object.box[0] * 100 + "%", top: object.box[1] * 100 + "%",
              width: object.box[2] * 100 + "%", height: object.box[3] * 100 + "%",
            }} aria-hidden="true" />}
            {showSplit && (
              <div className="os-compare-overlay">
                <img className="os-compare-img editable-compare-layer" src={source.src} alt={originalLabel}
                  draggable={false} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
                <ComparisonSlider value={split} onChange={onSplit} label={t("原图显示比例", "Original image reveal")} />
                {split >= 23 && <span className="os-compare-badge os-compare-badge-left">{originalLabel}</span>}
                {split <= 74 && <span className="os-compare-badge os-compare-badge-right">{editableLabel}</span>}
              </div>
            )}
          </div>
        )}
        {status && (
          <div className="editable-compare-status" role="status">
            <span>{status}</span>
            {!editable && renderPreview && (
              <button type="button" onClick={renderPreview}>{t("生成渲染预览", "Render preview")}</button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
