import React, { useState } from "react";
import type { DeckSummary, DeckWorkflowSummary } from "../shared/types.ts";
import { FeedbackForm, ReviewImage } from "./ReviewControls.tsx";
import type { OilSlideClientFace } from "./rpc.ts";
import type { UiLocale } from "./i18n.ts";

export type DesignRequest = (message: string, selected?: number) => Promise<boolean>;

export function DesignReview({ face, workspaceRoot, deck, candidate, locale, onRequest, disabled, submitting, hideApprove }: {
  face: OilSlideClientFace; workspaceRoot?: string; deck: DeckSummary;
  candidate: DeckWorkflowSummary["candidates"][number]; locale: UiLocale;
  onRequest: DesignRequest; disabled: boolean; submitting: boolean; hideApprove?: boolean;
}) {
  const [mode, setMode] = useState<"edit" | "history" | null>(null);
  const [version, setVersion] = useState("");
  const history = candidate.history ?? [];
  const sha = history.includes(version) ? version : history.at(-1);
  const zh = locale === "zh";
  const n = candidate.number;
  return <div className="os-design-controls">
    <div className="os-review-actions">
      {!hideApprove && <button type="button" className="os-btn-primary os-btn-sm" disabled={disabled} onClick={() =>
        void onRequest(zh ? `采用设计稿 ${n}（${candidate.sha256}），以它为参考生成其余页面，先导出纯图 PPTX。`
          : `Approve design ${n} (${candidate.sha256}) and produce the image PPTX.`, n)}>
        {submitting ? (zh ? "已提交选择" : "Selection sent") : (zh ? "采用设计稿" : "Use design")}</button>}
      <button type="button" className="os-btn-surface os-btn-sm" disabled={disabled} onClick={() => setMode(mode === "edit" ? null : "edit")}>{zh ? `修改 ${String(n).padStart(2,"0")} 稿` : `Revise design ${n}`}</button>
      {history.length > 0 && <button type="button" className="os-btn-surface os-btn-sm" onClick={() => setMode(mode === "history" ? null : "history")}>{zh ? "历史版本" : "History"}</button>}
    </div>
    {mode === "edit" && <FeedbackForm locale={locale} onCancel={() => setMode(null)} onSend={feedback =>
      onRequest(zh ? `修改设计稿 ${n}。用 render-draft --number ${n} --from-sha256 ${candidate.sha256} --feedback 传入以下意见，保留其余候选。更新风格说明，出图后停下让我选。我的意见：${JSON.stringify(feedback)}`
        : `Revise design ${n} using render-draft --from-sha256 ${candidate.sha256} --feedback with these notes. Update the style spec, keep the other candidates and ask again: ${JSON.stringify(feedback)}`)}/>}
    {mode === "history" && sha && <div className="os-design-history">
      <select aria-label={zh ? "对比历史版本" : "Compare previous design"} value={sha} onChange={e => setVersion(e.target.value)}>
        {history.map((hash, i) => <option key={hash} value={hash}>{zh ? "历史设计" : "Past design"} {i + 1}</option>)}
      </select>
      <ReviewImage face={face} workspaceRoot={workspaceRoot} path={`${deck.relPath}/assets/design-history/${n}/${sha}.png`}
        stamp={0} label={zh ? "历史设计稿" : "Previous design"} />
      <button className="os-btn-surface os-btn-sm" type="button" disabled={disabled} onClick={() => void onRequest(
        `restore-draft --number ${n} --version ${sha} --from-sha256 ${candidate.sha256}. ${zh ? "恢复后让我重新确认。" : "Show the restored design for review."}`)}>
        {zh ? "恢复这版" : "Restore this version"}</button>
    </div>}
  </div>;
}
