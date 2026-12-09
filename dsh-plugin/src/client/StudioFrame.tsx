import React, { useEffect, useRef } from "react";
import type { DeckSummary, DeckWorkflowSummary } from "../shared/types.ts";
import type { ReviewAction } from "../shared/review.ts";
import type { ReviewProps } from "./ReviewControls.tsx";

export type Translate = (zh: string, en: string) => string;
export type StudioDeck = DeckSummary & { workflow: DeckWorkflowSummary };
export interface StageProps extends ReviewProps {
  deck: StudioDeck;
  t: Translate;
  action: ReviewAction;
  request: (message: string, style?: boolean, selected?: number, inline?: boolean) => Promise<boolean>;
  open: (relPath: string) => void;
}
export const folio = (n: number) => String(n).padStart(2, "0");

export function Intro({ project, step, title, hint, children }: {
  project: string; step: number; title: string; hint: string; children?: React.ReactNode;
}) {
  return <header className="intro"><div><div className="eyebrow">{project} / {folio(step)}</div>
    <h1>{title}</h1><p>{hint}</p></div>{children}</header>;
}
export function Panel({ title, meta, children }: {
  title: string; meta?: React.ReactNode; children: React.ReactNode;
}) {
  return <aside className="panel rail"><div className="phead"><strong>{title}</strong>{meta}</div>{children}</aside>;
}
export function Badge({ children, tone = "" }: { children: React.ReactNode; tone?: "gray" | "warn" | "" }) {
  return <span className={"badge " + tone}>{children}</span>;
}
export function Footer({ status, hint, children }: { status: string; hint: string; children: React.ReactNode }) {
  return <footer className="foot"><div className="bottomnote" role="status"><b><i className="statusdot"/>{status}</b>
    <small>{hint}</small></div><div className="group">{children}</div></footer>;
}
export function Modal({ title, close, children, wide, ownHeader }: {
  title: string; close: () => void; children: React.ReactNode; wide?: boolean; ownHeader?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = ref.current; el?.showModal(); return () => el?.close(); }, []);
  return <dialog ref={ref} className={wide ? "studio-dialog wide" : "studio-dialog"} aria-label={title}
    onCancel={e => { e.preventDefault(); close(); }}>
    {!ownHeader && <div className="phead"><strong>{title}</strong><button type="button" onClick={close} aria-label="Close / 关闭">×</button></div>}
    <div className="dialog-body">{children}</div>
  </dialog>;
}
