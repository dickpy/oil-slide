import { OutlineEditor } from "./OutlineEditor.tsx";
import type { ReviewAction } from "../shared/review.ts";
import React, { useState } from "react";
import type { DeckWorkflowSummary } from "../shared/types.ts";
import type { UiLocale } from "./i18n.ts";

export function DeckWorkflow({ workflow, locale, onRequest, onOpen, action }: {
  action: ReviewAction; workflow: DeckWorkflowSummary;
  locale: UiLocale;
  onRequest: (prompt: string) => void;
  onOpen: (path: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [count, setCount] = useState(0);
  const [sample, setSample] = useState(Math.min(2, workflow.outline.length));
  const zh = locale === "zh";
  const t = (a: string, b: string) => zh ? a : b;
  const stage = workflow.stage;
  const approval = stage === "outline_review";
  const showDrafts = stage === "style_review";
  const conversion = stage === "image_ready" || stage === "converting";
  const steps = [
    t("确认大纲", "Outline"), t("确认风格", "Style"), t("图片成稿", "Image deck"), t("可编辑 PPT", "Editable PPT"),
  ];
  const step = approval ? 0 : stage === "drafts" || showDrafts ? 1
    : stage === "production" || stage === "image_ready" ? 2 : 3;
  return (
    <section className="os-workflow" aria-label={t("PPT 制作流程", "PPT workflow")}>
      <ol className="os-workflow-steps">
        {steps.map((label, index) => (
          <li key={label} aria-current={index === step ? "step" : undefined}>
            {index < step ? "✓" : index + 1} {label}
          </li>
        ))}
      </ol>
      {approval && (<>
        <OutlineEditor workflow={workflow} locale={locale} action={action} sample={sample} onSample={setSample} onEditing={setEditing}/>
        <div className="os-workflow-actions">
          <label>{t("设计稿数量", "Style samples")}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              <option value={0}>{t("请选择", "Choose")}</option>
              {[1,2,3].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label>{t("样稿页面", "Sample page")}
            <select value={sample} onChange={(e) => setSample(Number(e.target.value))}>
              {workflow.outline.map((_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
          <button className="os-btn-primary os-btn-sm" type="button" disabled={!count || editing || sample > workflow.outline.length}
            onClick={() => onRequest(t(
              `我确认大纲版本 ${workflow.outlineRevision}。用第 ${sample} 页出 ${count} 张设计稿，生成后停下等我选；不要出整套。`,
              `I approve outline revision ${workflow.outlineRevision}. Use page ${sample} for ${count} design samples. Stop for style approval, before producing the deck.`,
            ))}>{t("确认大纲，出设计稿", "Approve outline and request samples")}</button>
        </div>
      </>)}
      {stage === "drafts" && <p>{t("设计稿", "Style samples")} {workflow.candidates.length}/{workflow.candidateCount}</p>}
      {showDrafts && <p>{t(
        "点击样稿可放大查看，在喜欢的图下方选择「采用设计稿」。",
        "Open a sample to inspect it, then choose Use design below the image.",
      )}</p>}
      {stage === "production" && <p>{t("已生成图片", "Rendered slides")} {workflow.produced}/{workflow.outline.length}</p>}
      <div className="os-workflow-actions">
        {workflow.imagePptxRelPath && (
          <button className="os-btn-surface os-btn-sm" type="button"
            onClick={() => onOpen(workflow.imagePptxRelPath!)}>{t("打开 / 下载纯图 PPTX", "Open / download image PPTX")}</button>
        )}
        {conversion && !workflow.regionProposal && workflow.imagePptxRelPath && (
          <button className="os-btn-primary os-btn-sm" type="button"
            onClick={() => onRequest(stage === "image_ready" ? t(
              "我确认这套图片成稿，请按原图还原成原生可编辑 PPTX，保留纯图版。请先检查并说明编辑转换所需的本地环境。",
              "I approve the image deck. Reconstruct the approved slides as a native editable PPTX and keep the image PPTX. Check the conversion prerequisites first.",
            ) : t("请继续当前可编辑 PPTX 转换，从已有进度继续，不要重新出图。",
              "Resume the current editable PPTX conversion without regenerating the approved slides."))}>
            {stage === "image_ready" ? (workflow.previousDownloads?.some(d=>d.editable) ? t("按页更新可编辑 PPT","Update editable slides") : t("生成可编辑 PPT", "Generate editable PPT")) : t("继续可编辑转换", "Resume editable conversion")}
          </button>
        )}
        {workflow.editablePptxRelPath && (
          <button className="os-btn-primary os-btn-sm" type="button"
            onClick={() => onOpen(workflow.editablePptxRelPath!)}>{t("打开 / 下载可编辑 PPTX", "Open / download editable PPTX")}</button>
        )}
      </div>
      {!!workflow.previousDownloads?.length && <details><summary>{t("历史成稿", "Previous exports")}</summary>
        {workflow.previousDownloads.map(item => <div className="os-workflow-actions" key={item.revision}>
          <span>v{item.revision}</span>
          <button type="button" className="os-btn-surface os-btn-sm" onClick={() => onOpen(item.image)}>{t("纯图 PPTX", "Image PPTX")}</button>
          {item.editable && <button type="button" className="os-btn-surface os-btn-sm" onClick={() => onOpen(item.editable!)}>{t("可编辑 PPTX", "Editable PPTX")}</button>}
        </div>)}</details>}
    </section>
  );
}
