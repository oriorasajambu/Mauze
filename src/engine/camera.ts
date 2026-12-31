/**
 * 2D Viewport Camera supporting mouse-wheel cursor-centered zoom,
 * pointer click-drag panning, touch pinch-zoom, and fit-to-bounds framing.
 */

export interface CameraState {
  offsetX: number;
  offsetY: number;
  zoom: number;
  baseZoom: number;
}

export interface WorldHoverInfo {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

/** A finger or mouse that moves less than this, in pixels, is a tap or the start of a pinch and not a drag. */
const DRAG_THRESHOLD = 6;

export class Camera {
  private offsetX = 0;
  private offsetY = 0;
  private zoom = 1;
  private baseZoom = 1;
  private worldWidth = 100;
  private worldHeight = 100;
  private viewportWidth = 800;
  private viewportHeight = 600;

  private readonly onChangeListeners = new Set<() => void>();
  private readonly onDragListeners = new Set<() => void>();
  private readonly onHoverListeners = new Set<(info: WorldHoverInfo | null) => void>();

  getState(): CameraState {
    return {
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      zoom: this.zoom,
      baseZoom: this.baseZoom,
    };
  }

  getZoomRatio(): number {
    return this.baseZoom > 0 ? this.zoom / this.baseZoom : 1;
  }

  onChange(listener: () => void): () => void {
    this.onChangeListeners.add(listener);
    return () => this.onChangeListeners.delete(listener);
  }

  /** Tells once per drag that someone moves the view by hand. */
  onDrag(listener: () => void): () => void {
    this.onDragListeners.add(listener);
    return () => this.onDragListeners.delete(listener);
  }

  onHover(listener: (info: WorldHoverInfo | null) => void): () => void {
    this.onHoverListeners.add(listener);
    return () => this.onHoverListeners.delete(listener);
  }

  private emitChange(): void {
    for (const fn of this.onChangeListeners) {
      fn();
    }
  }

  private emitDrag(): void {
    for (const fn of this.onDragListeners) {
      fn();
    }
  }

  private emitHover(info: WorldHoverInfo | null): void {
    for (const fn of this.onHoverListeners) {
      fn(info);
    }
  }

  setViewport(width: number, height: number, refit = false): void {
    const prevW = this.viewportWidth;
    const prevH = this.viewportHeight;
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);

    if (refit) {
      this.fitToWorld(this.worldWidth, this.worldHeight);
      return;
    }

    // Recompute baseZoom for clamp bounds while preserving world center
    const padding = 28;
    const availW = Math.max(40, this.viewportWidth - padding * 2);
    const availH = Math.max(40, this.viewportHeight - padding * 2);
    this.baseZoom = Math.max(0.02, Math.min(availW / this.worldWidth, availH / this.worldHeight));

    this.offsetX += (this.viewportWidth - prevW) * 0.5;
    this.offsetY += (this.viewportHeight - prevH) * 0.5;
    this.emitChange();
  }

  fitToWorld(worldWidth: number, worldHeight: number, padding = 28): void {
    this.worldWidth = Math.max(1, worldWidth);
    this.worldHeight = Math.max(1, worldHeight);

    const availW = Math.max(40, this.viewportWidth - padding * 2);
    const availH = Math.max(40, this.viewportHeight - padding * 2);
    const fitScale = Math.max(0.02, Math.min(availW / this.worldWidth, availH / this.worldHeight));

    this.baseZoom = fitScale;
    this.zoom = fitScale;
    this.offsetX = (this.viewportWidth - this.worldWidth * this.zoom) * 0.5;
    this.offsetY = (this.viewportHeight - this.worldHeight * this.zoom) * 0.5;
    this.emitChange();
  }

  resetView(): void {
    this.fitToWorld(this.worldWidth, this.worldHeight);
  }

  zoomAt(screenX: number, screenY: number, scaleFactor: number): void {
    const minZoom = Math.min(0.15, this.baseZoom * 0.35);
    const maxZoom = Math.max(16, this.baseZoom * 32);
    const nextZoom = Math.min(maxZoom, Math.max(minZoom, this.zoom * scaleFactor));
    if (Math.abs(nextZoom - this.zoom) < 1e-7) return;

    const worldX = (screenX - this.offsetX) / this.zoom;
    const worldY = (screenY - this.offsetY) / this.zoom;

    this.zoom = nextZoom;
    this.offsetX = screenX - worldX * this.zoom;
    this.offsetY = screenY - worldY * this.zoom;
    this.emitChange();
  }

  zoomStep(scaleFactor: number): void {
    this.zoomAt(this.viewportWidth * 0.5, this.viewportHeight * 0.5, scaleFactor);
  }

  panBy(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.offsetX += dx;
    this.offsetY += dy;
    this.emitChange();
  }

  getViewport(): { width: number; height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  /** The place in the world that is in the middle of the view */
  getCenter(): { x: number; y: number } {
    return this.screenToWorld(this.viewportWidth * 0.5, this.viewportHeight * 0.5);
  }

  /**
   * The nearest place to `center` where the view shows no more than `margin` beyond the edges of the world. If all of the
   * world fits in the view, that is its middle.
   */
  keepInside(center: { x: number; y: number }, zoom: number, margin: number): { x: number; y: number } {
    const keep = (value: number, world: number, viewport: number) => {
      const nearest = viewport / 2 / zoom - margin;
      return nearest * 2 >= world ? world / 2 : Math.min(world - nearest, Math.max(nearest, value));
    };
    return {
      x: keep(center.x, this.worldWidth, this.viewportWidth),
      y: keep(center.y, this.worldHeight, this.viewportHeight),
    };
  }

  moveTo(center: { x: number; y: number }, zoom: number): void {
    const offsetX = this.viewportWidth * 0.5 - center.x * zoom;
    const offsetY = this.viewportHeight * 0.5 - center.y * zoom;
    const isSame = zoom === this.zoom && Math.abs(offsetX - this.offsetX) < 1e-3 && Math.abs(offsetY - this.offsetY) < 1e-3;
    if (isSame) return; // Nothing to draw again
    this.zoom = zoom;
    this.offsetX = offsetX;
    this.offsetY = offsetY;
    this.emitChange();
  }

  screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    return {
      x: (screenX - this.offsetX) / this.zoom,
      y: (screenY - this.offsetY) / this.zoom,
    };
  }

  worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    return {
      x: worldX * this.zoom + this.offsetX,
      y: worldY * this.zoom + this.offsetY,
    };
  }

  /**
   * Apply DPR + camera world-to-screen matrix onto a 2D canvas context.
   */
  applyTransform(ctx: CanvasRenderingContext2D, dpr: number): void {
    ctx.setTransform(
      this.zoom * dpr,
      0,
      0,
      this.zoom * dpr,
      this.offsetX * dpr,
      this.offsetY * dpr,
    );
  }

  /**
   * Attach wheel zoom, pointer drag-pan, and pinch-zoom listeners to an interaction surface.
   * Returns a cleanup function.
   */
  attach(element: HTMLElement): () => void {
    const activePointers = new Map<number, { x: number; y: number }>();
    let lastPinchDist = 0;
    /** Where the only finger went down, until it has moved far enough to be a drag */
    let dragOrigin: { x: number; y: number } | null = null;

    element.style.touchAction = 'none';
    element.style.cursor = 'grab';

    const getLocalCoords = (clientX: number, clientY: number) => {
      const rect = element.getBoundingClientRect();
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y } = getLocalCoords(e.clientX, e.clientY);
      const delta = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      const factor = Math.exp(-delta * 0.0014);
      this.zoomAt(x, y, factor);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 1) return;
      const pos = getLocalCoords(e.clientX, e.clientY);
      activePointers.set(e.pointerId, pos);
      element.setPointerCapture(e.pointerId);
      element.style.cursor = 'grabbing';

      dragOrigin = activePointers.size === 1 ? pos : null;
      if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values());
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const pos = getLocalCoords(e.clientX, e.clientY);
      const world = this.screenToWorld(pos.x, pos.y);
      this.emitHover({
        worldX: world.x,
        worldY: world.y,
        screenX: pos.x,
        screenY: pos.y,
      });

      const prev = activePointers.get(e.pointerId);
      if (!prev) return;

      if (activePointers.size === 1) {
        const dx = pos.x - prev.x;
        const dy = pos.y - prev.y;
        activePointers.set(e.pointerId, pos);
        if (dragOrigin && Math.hypot(pos.x - dragOrigin.x, pos.y - dragOrigin.y) > DRAG_THRESHOLD) {
          dragOrigin = null;
          this.emitDrag();
        }
        this.panBy(dx, dy);
      } else if (activePointers.size === 2) {
        activePointers.set(e.pointerId, pos);
        const pts = Array.from(activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        if (lastPinchDist > 4 && dist > 4) {
          this.zoomAt(midX, midY, dist / lastPinchDist);
        }
        lastPinchDist = dist;
      }
    };

    const endPointer = (e: PointerEvent) => {
      activePointers.delete(e.pointerId);
      if (element.hasPointerCapture(e.pointerId)) {
        element.releasePointerCapture(e.pointerId);
      }
      if (activePointers.size === 0) {
        element.style.cursor = 'grab';
        lastPinchDist = 0;
      } else if (activePointers.size === 1) {
        lastPinchDist = 0;
        [dragOrigin] = activePointers.values();
      }
    };

    const onPointerLeave = () => {
      if (activePointers.size === 0) {
        this.emitHover(null);
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      const { x, y } = getLocalCoords(e.clientX, e.clientY);
      this.zoomAt(x, y, 1.65);
    };

    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('pointerdown', onPointerDown);
    element.addEventListener('pointermove', onPointerMove);
    element.addEventListener('pointerup', endPointer);
    element.addEventListener('pointercancel', endPointer);
    element.addEventListener('pointerleave', onPointerLeave);
    element.addEventListener('dblclick', onDoubleClick);

    return () => {
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('pointerdown', onPointerDown);
      element.removeEventListener('pointermove', onPointerMove);
      element.removeEventListener('pointerup', endPointer);
      element.removeEventListener('pointercancel', endPointer);
      element.removeEventListener('pointerleave', onPointerLeave);
      element.removeEventListener('dblclick', onDoubleClick);
    };
  }
}
