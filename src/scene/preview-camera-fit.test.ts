import { describe, expect, it } from "vitest";
import { PreviewCameraFitTracker } from "./preview-camera-fit";

describe("preview camera fit lifecycle", () => {
  it("fits once per engraving and preserves zoom across scene rebuilds", () => {
    const tracker = new PreviewCameraFitTracker();

    expect(tracker.shouldFit("0")).toBe(true);
    tracker.markFitted("0");
    expect(tracker.shouldFit("0")).toBe(false);
    expect(tracker.shouldFit("0")).toBe(false);
  });

  it("fits again after switching engravings", () => {
    const tracker = new PreviewCameraFitTracker();
    tracker.markFitted("0");

    expect(tracker.shouldFit("1")).toBe(true);
    tracker.markFitted("1");
    expect(tracker.shouldFit("1")).toBe(false);
    expect(tracker.shouldFit("0")).toBe(true);
  });
});
