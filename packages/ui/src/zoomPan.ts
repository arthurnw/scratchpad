export interface ZoomPanState {
  scale: number;
  x: number;
  y: number;
}

export const DEFAULT_ZOOM_PAN: ZoomPanState = { scale: 1, x: 0, y: 0 };
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 1.25;

export function clampZoom(
  scale: number,
  min = MIN_ZOOM,
  max = MAX_ZOOM,
): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(max, Math.max(min, scale));
}

/**
 * Zoom to `nextScale` while keeping the content point under `(anchorX, anchorY)`
 * stationary. `anchorX` and `anchorY` are offsets in pixels from the stage center.
 */
export function zoomAtPoint(
  state: ZoomPanState,
  nextScale: number,
  anchorX: number,
  anchorY: number,
  min = MIN_ZOOM,
  max = MAX_ZOOM,
): ZoomPanState {
  const clamped = clampZoom(nextScale, min, max);
  if (clamped === state.scale) return state;
  const ratio = clamped / state.scale;
  return {
    scale: clamped,
    x: anchorX - (anchorX - state.x) * ratio,
    y: anchorY - (anchorY - state.y) * ratio,
  };
}

export function panBy(
  state: ZoomPanState,
  dx: number,
  dy: number,
): ZoomPanState {
  if (dx === 0 && dy === 0) return state;
  return {
    scale: state.scale,
    x: state.x + dx,
    y: state.y + dy,
  };
}

export function zoomFromWheelDelta(
  currentScale: number,
  deltaY: number,
  isPinch: boolean,
  min = MIN_ZOOM,
  max = MAX_ZOOM,
): number {
  const clampedDelta = Math.max(-240, Math.min(240, deltaY));
  const sensitivity = isPinch ? 0.01 : 0.0025;
  return clampZoom(currentScale * Math.exp(-clampedDelta * sensitivity), min, max);
}

export function toggleDoubleClickZoom(
  state: ZoomPanState,
  anchorX: number,
  anchorY: number,
  targetScale = 2,
): ZoomPanState {
  if (state.scale > 1.05) {
    return DEFAULT_ZOOM_PAN;
  }
  return zoomAtPoint(state, targetScale, anchorX, anchorY);
}

export function isTransformed(state: ZoomPanState): boolean {
  return (
    Math.abs(state.scale - 1) > 0.001 ||
    Math.abs(state.x) > 0.5 ||
    Math.abs(state.y) > 0.5
  );
}
