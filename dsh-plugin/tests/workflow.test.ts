import { describe, expect, it, vi } from "vitest";
import { createOilSlideClientFace, dispatchWorkflowRequest } from "../src/client/rpc.ts";

describe("staged workflow submission", () => {
  it("submits a clicked step only through the active empty composer", () => {
    let draft = "";
    const input = {
      state: { getSnapshot: () => ({ draft, phase: "plain", attachmentIds: [] }) },
      setDraft: vi.fn((next: string) => { draft = next; }),
      submit: vi.fn(),
    };
    expect(dispatchWorkflowRequest(input, "Rebuild the approved slides")).toBe(true);
    expect(input.setDraft).toHaveBeenCalledWith("Rebuild the approved slides");
    expect(input.submit).toHaveBeenCalledWith("queue", "click");
  });
  it.each([
    { draft: "existing draft", phase: "plain", attachmentIds: [] },
    { draft: "", phase: "plain", attachmentIds: ["attachment"] },
    { draft: "", phase: "submitting", attachmentIds: [] },
  ])("never touches a non-empty or busy composer", (state) => {
    const input = { state: { getSnapshot: () => state }, setDraft: vi.fn(), submit: vi.fn() };
    expect(dispatchWorkflowRequest(input, "new request")).toBe(false);
    expect(input.setDraft).not.toHaveBeenCalled();
    expect(input.submit).not.toHaveBeenCalled();
  });
});

describe.each(["legacy", "split"])("workflow review with the %s DSH session service", (host) => {
  function setup() {
    const answer = vi.fn().mockResolvedValue(undefined);
    const dismiss = vi.fn().mockResolvedValue(undefined);
    const question = { id: "oil_style_feed", question: "Which design?", multiSelect: false,
      options: [{ label: "设计稿 2 · 第二种（推荐）" }, { label: "设计稿 1 · 第一种" }] };
    const card = { sessionId: "s", kind: "question", questions: [question], answer, dismiss,
      snapshot: () => ({ channel: "rpc", closed: false }) };
    const scope = vi.fn();
    const uiSession = host === "legacy"
      ? { sessionStatus: { getSnapshot: () => new Map([["s", { pendingInteraction: card }]]) } }
      : {
          pendingInteractions: { getSnapshot: () => new Map([["s", card]]) },
          get sessionStatus(): never { throw new Error("cannot get property uiSession.sessionStatus without inject"); },
        };
    const face = createOilSlideClientFace({ uiSession, sessions: { scope } });
    const review = { reviewId: question.id, candidates: [1, 2], selected: 1 };
    return { face, card, question, review, answer, dismiss, scope };
  }
  it("submits through the target session's composer when only a different session has a card", async () => {
    const { face, scope, answer } = setup();
    let draft = "";
    const input = {
      state: { getSnapshot: () => ({ draft, phase: "plain", attachmentIds: [] }) },
      setDraft: (text: string) => { draft = text; },
      submit: vi.fn(),
    };
    scope.mockReturnValue({ conversation: { input: { for: () => input } } });
    expect(await face.requestWorkflow!("other", "continue")).toBe("requested");
    expect(scope).toHaveBeenCalledWith("other");
    expect(input.submit).toHaveBeenCalledTimes(1);
    expect(answer).not.toHaveBeenCalled();
  });
  it("settles and closes the matching card once using its real label, without touching the queue", async () => {
    const { face, review, question, answer, dismiss, scope } = setup();
    expect(await face.requestWorkflow!("s", "approve", review)).toBe("answered");
    expect(answer.mock.calls).toEqual([[{ answers: [{ id: question.id, selected: ["设计稿 1 · 第一种"] }] }]]);
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(scope).not.toHaveBeenCalled();
  });
  it("answers the matching outline question with the saved revision and sample choices", async () => {
    const { face, question, answer, dismiss, scope } = setup();
    question.id = "oil_outline_0123456789abcdef";
    const message = "确认更新后的版本，第 3 页出 2 张设计稿";
    expect(await face.requestWorkflow!("s", message, { outlineId: "oil_outline_aaaaaaaaaaaaaaaa" })).toBe("blocked");
    expect(await face.requestWorkflow!("s", message, { outlineId: question.id })).toBe("answered");
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer).toHaveBeenCalledWith({ answers: [{ id: question.id, selected: [], custom: message }] });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(scope).not.toHaveBeenCalled();
  });
  it("returns edits as the native question's custom answer", async () => {
    const { face, review, question, answer, card, dismiss } = setup();
    card.snapshot = () => ({ channel: "waterfall", closed: false });
    await face.requestWorkflow!("s", "保留背景", { ...review, selected: undefined });
    expect(answer).toHaveBeenCalledWith({ answers: [{ id: question.id, selected: [], custom: "保留背景" }] });
    expect(dismiss).not.toHaveBeenCalled();
  });
  it("blocks stale, ambiguous, unrelated and multi-question cards without queueing", async () => {
    const { face, review, card, question, answer, scope } = setup();
    expect(await face.requestWorkflow!("s", "", { ...review, reviewId: "stale" })).toBe("blocked");
    expect(await face.requestWorkflow!("s", "")).toBe("blocked");
    card.questions.push(question);
    expect(await face.requestWorkflow!("s", "", review)).toBe("blocked");
    card.questions.pop();
    question.options.push({ label: "设计稿 1 · 重复" });
    expect(await face.requestWorkflow!("s", "", review)).toBe("blocked");
    expect(answer).not.toHaveBeenCalled();
    expect(scope).not.toHaveBeenCalled();
  });
  it("handles an existing single-deck session with the old numbered Chinese labels", async () => {
    const { face, review, question, answer } = setup();
    question.id = "cover_choice"; question.question = "两张封面定稿，选哪一张进终稿？";
    question.options = [{ label: "方向二 · 官方字场" }, { label: "方向一 · 四枚元素方块" }, { label: "两个都不满意" }];
    expect(await face.requestWorkflow!("s", "选稿", { ...review, reviewId: undefined, legacySingleDeck: true })).toBe("answered");
    expect(answer.mock.calls[0]?.[0].answers[0].selected).toEqual(["方向一 · 四枚元素方块"]);
  });
});
