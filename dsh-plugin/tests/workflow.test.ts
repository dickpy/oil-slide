import { describe, expect, it, vi } from "vitest";
import { dispatchWorkflowRequest } from "../src/client/rpc.ts";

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
