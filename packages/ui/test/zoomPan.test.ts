import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_ZOOM_PAN,
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  isTransformed,
  panBy,
  toggleDoubleClickZoom,
  zoomAtPoint,
  zoomFromWheelDelta,
} from "../src/zoomPan.ts";

describe("zoomPan math", () => {
  it("clamps zoom scale to bounds and handles non-finite inputs", () => {
    assert.equal(clampZoom(0.01), MIN_ZOOM);
    assert.equal(clampZoom(100), MAX_ZOOM);
    assert.equal(clampZoom(2.5), 2.5);
    assert.equal(clampZoom(Number.NaN), 1);
    assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1);
  });

  it("zoomAtPoint keeps the content point under the anchor stationary", () => {
    const start = { scale: 1, x: 0, y: 0 };
    const anchorX = 120;
    const anchorY = -60;
    const zoomed = zoomAtPoint(start, 2, anchorX, anchorY);
    assert.equal(zoomed.scale, 2);
    assert.equal(zoomed.x, -120);
    assert.equal(zoomed.y, 60);

    // Zooming back out to 1 around the same anchor restores origin
    const restored = zoomAtPoint(zoomed, 1, anchorX, anchorY);
    assert.equal(restored.scale, 1);
    assert.equal(restored.x, 0);
    assert.equal(restored.y, 0);
  });

  it("zoomAtPoint preserves state reference when clamped scale is unchanged", () => {
    const atMax = { scale: MAX_ZOOM, x: 10, y: -20 };
    assert.equal(zoomAtPoint(atMax, MAX_ZOOM * 2, 50, 50), atMax);
  });

  it("panBy translates x and y without changing scale", () => {
    const state = { scale: 2, x: 10, y: -5 };
    assert.deepEqual(panBy(state, -30, 15), { scale: 2, x: -20, y: 10 });
    assert.equal(panBy(state, 0, 0), state);
  });

  it("zoomFromWheelDelta zooms in on negative deltaY and out on positive deltaY", () => {
    const zoomedIn = zoomFromWheelDelta(1, -100, false);
    const zoomedOut = zoomFromWheelDelta(1, 100, false);
    assert.ok(zoomedIn > 1);
    assert.ok(zoomedOut < 1);

    const pinchIn = zoomFromWheelDelta(1, -50, true);
    const wheelIn = zoomFromWheelDelta(1, -50, false);
    assert.ok(pinchIn > wheelIn);
  });

  it("toggleDoubleClickZoom zooms into clicked point and resets when already zoomed", () => {
    const zoomed = toggleDoubleClickZoom(DEFAULT_ZOOM_PAN, 80, -40, 2);
    assert.deepEqual(zoomed, { scale: 2, x: -80, y: 40 });

    const reset = toggleDoubleClickZoom(zoomed, 80, -40, 2);
    assert.deepEqual(reset, DEFAULT_ZOOM_PAN);
  });

  it("isTransformed detects non-default scale or pan", () => {
    assert.equal(isTransformed(DEFAULT_ZOOM_PAN), false);
    assert.equal(isTransformed({ scale: 1.25, x: 0, y: 0 }), true);
    assert.equal(isTransformed({ scale: 1, x: 10, y: 0 }), true);
    assert.equal(isTransformed({ scale: 1, x: 0, y: -10 }), true);
  });
});
