/* ================================================================
   ScenoPlan — Canvas Engine
   Handles canvas rendering, pan/zoom, grid, and element interaction.
   ================================================================ */

import { renderFurnitureOnCanvas, computePolygonArea, computePolygonCentroid } from '../catalog/index.js';
import { computeBOMInventory, formatBOMCSV, downloadBOMCSVFile, openBOMPrintSheet } from './bom.js';
import { buildChairBlockElements } from './chair-generator.js';

export class CanvasEngine {
    constructor(canvasId, containerId) {
        this.canvas = document.getElementById(canvasId);
        this.container = document.getElementById(containerId);
        this.ctx = this.canvas.getContext('2d');

        // Scene dimensions in meters
        this.sceneWidth = 30;
        this.sceneHeight = 20;

        // Pixels per meter (scale)
        this.ppm = 50;

        // Viewport (pan)
        this.panX = 0;
        this.panY = 0;

        // Zoom
        this.zoom = 1;
        this.minZoom = 0.1;
        this.maxZoom = 5;

        // Grid
        this.showGrid = true;
        this.snapToGrid = true;
        this.gridSize = 0.5; // meters
        this.showDimensions = true;

        // Elements (placed furniture)
        this.elements = [];
        this.selectedElement = null;
        this.selectedElements = [];
        this.hoveredElement = null;

        // Background floorplan image & 2-point calibration
        this.backgroundImage = null;
        this.isCalibrating = false;
        this.calibrationPoints = [];
        this.calibrationCursor = null;
        this.onCalibrationReady = null;

        // Cable routing tool
        this.isDrawingCable = false;
        this.cablePoints = [];
        this.cableCursorScene = null;
        this.cableKind = '16A';

        // Interaction state
        this.currentTool = 'select';
        this.isDragging = false;
        this.isPanning = false;
        this.isResizing = false;
        this.isRotating = false;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.dragOffsetX = 0;
        this.dragOffsetY = 0;
        this.resizeHandle = -1;

        // Measure tool
        this.measureStart = null;
        this.measureEnd = null;
        this.isMeasuring = false;

        // Wall tool
        this.wallStart = null;
        this.isDrawingWall = false;

        // Zone tool
        this.zoneStart = null;
        this.isDrawingZone = false;

        // Polygon zone tool
        this.polygonPoints = [];
        this.isDrawingPolygonZone = false;
        this.polygonCursorScene = null;
        this.isEditingVertex = false;
        this.draggingVertexIndex = -1;

        // Text tool
        this.isPlacingText = false;

        // Drop target (drag from library)
        this.dropPreview = null;

        // Undo/Redo
        this.undoStack = [];
        this.redoStack = [];
        this.maxUndoSteps = 50;

        // Callbacks
        this.onSelectionChange = null;
        this.onElementsChange = null;

        // ID counter
        this._nextId = 1;

        this.init();
    }

    init() {
        this.resizeCanvas();
        this.centerView();

        window.addEventListener('resize', () => this.resizeCanvas());
        this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.onMouseMove(e));
        this.canvas.addEventListener('mouseup', (e) => this.onMouseUp(e));
        this.canvas.addEventListener('mouseleave', (e) => this.onMouseUp(e));
        this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
        this.canvas.addEventListener('dblclick', (e) => this.onDblClick(e));

        // Context menu
        this.canvas.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.onContextMenu(e);
        });

        this.render();
    }

    resizeCanvas() {
        const rect = this.container.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = rect.width * dpr;
        this.canvas.height = rect.height * dpr;
        this.canvas.style.width = rect.width + 'px';
        this.canvas.style.height = rect.height + 'px';
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.canvasWidth = rect.width;
        this.canvasHeight = rect.height;
        this.render();
    }

    centerView() {
        const totalW = this.sceneWidth * this.ppm * this.zoom;
        const totalH = this.sceneHeight * this.ppm * this.zoom;
        this.panX = (this.canvasWidth - totalW) / 2;
        this.panY = (this.canvasHeight - totalH) / 2;
    }

    fitView() {
        const padding = 60;
        const scaleX = (this.canvasWidth - padding * 2) / (this.sceneWidth * this.ppm);
        const scaleY = (this.canvasHeight - padding * 2) / (this.sceneHeight * this.ppm);
        this.zoom = Math.min(scaleX, scaleY);
        this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));
        this.centerView();
        this.render();
        this.updateZoomDisplay();
    }

    // ─── Coordinate Conversion ─────────────────────────────────────

    /** Screen coordinates to scene coordinates (meters) */
    screenToScene(sx, sy) {
        const px = (sx - this.panX) / (this.zoom * this.ppm);
        const py = (sy - this.panY) / (this.zoom * this.ppm);
        return { x: px, y: py };
    }

    /** Scene coordinates (meters) to screen coordinates */
    sceneToScreen(mx, my) {
        const sx = mx * this.ppm * this.zoom + this.panX;
        const sy = my * this.ppm * this.zoom + this.panY;
        return { x: sx, y: sy };
    }

    /** Snap to grid */
    snapPoint(x, y) {
        if (!this.snapToGrid) return { x, y };
        const gs = this.gridSize;
        return {
            x: Math.round(x / gs) * gs,
            y: Math.round(y / gs) * gs
        };
    }

    // ─── Element Management ────────────────────────────────────────

    addElement(templateItem, x, y) {
        const snapped = this.snapPoint(x, y);
        const element = {
            ...templateItem,
            uid: this._nextId++,
            x: snapped.x - templateItem.width / 2,
            y: snapped.y - templateItem.height / 2,
            rotation: 0,
            opacity: 1,
            locked: false,
            name: templateItem.name
        };

        this.saveUndoState();
        this.elements.push(element);
        this.selectElement(element);
        this.render();
        this.notifyElementsChange();
        return element;
    }

    removeElement(element) {
        if (!element) return;
        this.saveUndoState();
        const idx = this.elements.indexOf(element);
        if (idx >= 0) {
            this.elements.splice(idx, 1);
            if (this.selectedElement === element) {
                this.selectElement(null);
            }
            this.render();
            this.notifyElementsChange();
        }
    }

    duplicateElement(element) {
        if (!element) return;
        this.saveUndoState();
        const dup = { ...element, uid: this._nextId++ };
        if (Array.isArray(element.points)) {
            dup.points = element.points.map(p => ({ x: p.x, y: p.y }));
        }
        dup.x += 0.5;
        dup.y += 0.5;
        this.elements.push(dup);
        this.selectElement(dup);
        this.render();
        this.notifyElementsChange();
        return dup;
    }

    selectElement(element, additive = false) {
        if (additive && element) {
            const idx = this.selectedElements.indexOf(element);
            if (idx >= 0) {
                this.selectedElements.splice(idx, 1);
                this.selectedElement = this.selectedElements[this.selectedElements.length - 1] || null;
            } else {
                this.selectedElements.push(element);
                this.selectedElement = element;
            }
        } else {
            this.selectedElement = element || null;
            this.selectedElements = element ? [element] : [];
        }
        if (this.onSelectionChange) {
            this.onSelectionChange(this.selectedElement);
        }
        this.render();
    }

    groupSelection() {
        const targets = this.selectedElements.length >= 2
            ? this.selectedElements
            : (this.selectedElement ? [this.selectedElement] : []);
        if (targets.length < 2) return null;
        this.saveUndoState();
        const groupId = `grp-${this._nextId++}`;
        for (const el of targets) {
            el.groupId = groupId;
        }
        this.render();
        this.notifyElementsChange();
        return groupId;
    }

    ungroupSelection() {
        if (!this.selectedElement) return false;
        const gid = this.selectedElement.groupId;
        if (!gid && this.selectedElements.every(e => !e.groupId)) return false;
        this.saveUndoState();
        for (const el of this.elements) {
            if ((gid && el.groupId === gid) || this.selectedElements.includes(el)) {
                delete el.groupId;
            }
        }
        this.render();
        this.notifyElementsChange();
        return true;
    }

    setBackgroundImage(dataUrl, naturalW = 1600, naturalH = 1000) {
        const ratio = naturalH > 0 ? naturalH / Math.max(1, naturalW) : 0.66;
        const w = this.sceneWidth;
        const h = w * ratio;
        const bg = {
            img: null,
            dataUrl,
            x: 0,
            y: 0,
            width: w,
            height: h,
            opacity: 0.45
        };
        if (typeof Image !== 'undefined') {
            const img = new Image();
            img.onload = () => {
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    bg.height = bg.width * (img.naturalHeight / img.naturalWidth);
                }
                this.render();
            };
            img.src = dataUrl;
            bg.img = img;
        }
        this.backgroundImage = bg;
        this.render();
        return bg;
    }

    clearBackgroundImage() {
        this.backgroundImage = null;
        this.render();
    }

    calibrateBackground(p1, p2, realMeters) {
        if (!this.backgroundImage || !p1 || !p2 || !(realMeters > 0)) return false;
        const measured = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (measured <= 0.01) return false;
        const factor = realMeters / measured;
        this.backgroundImage.width *= factor;
        this.backgroundImage.height *= factor;
        this.backgroundImage.x *= factor;
        this.backgroundImage.y *= factor;
        this.isCalibrating = false;
        this.calibrationPoints = [];
        this.calibrationCursor = null;
        this.setTool('select');
        this.render();
        return true;
    }

    _computeMaxUid(elements) {
        let max = 0;
        for (const el of elements) {
            if (el && typeof el.uid === 'number' && el.uid > max) {
                max = el.uid;
            }
        }
        return max;
    }

    bringToFront(element) {
        if (!element) return;
        const idx = this.elements.indexOf(element);
        if (idx >= 0 && idx < this.elements.length - 1) {
            this.saveUndoState();
            this.elements.splice(idx, 1);
            this.elements.push(element);
            this.render();
            this.notifyElementsChange();
        }
    }

    sendToBack(element) {
        if (!element) return;
        const idx = this.elements.indexOf(element);
        if (idx > 0) {
            this.saveUndoState();
            this.elements.splice(idx, 1);
            this.elements.unshift(element);
            this.render();
            this.notifyElementsChange();
        }
    }

    moveElementLayer(element, delta) {
        if (!element) return;
        const idx = this.elements.indexOf(element);
        if (idx === -1) return;
        const newIdx = idx + delta;
        if (newIdx < 0 || newIdx >= this.elements.length) return;
        this.saveUndoState();
        this.elements.splice(idx, 1);
        this.elements.splice(newIdx, 0, element);
        this.render();
        this.notifyElementsChange();
    }

    setElementHidden(element, hidden) {
        if (!element) return;
        this.saveUndoState();
        element.hidden = !!hidden;
        if (element.hidden && this.selectedElement === element) {
            this.selectElement(null);
        }
        this.render();
        this.notifyElementsChange();
    }

    setElementLocked(element, locked) {
        if (!element) return;
        this.saveUndoState();
        element.locked = !!locked;
        this.render();
        this.notifyElementsChange();
        this.notifySelectionUpdate();
    }

    panToElement(element) {
        if (!element) return;
        const cx = (element.x + element.width / 2) * this.ppm;
        const cy = (element.y + element.height / 2) * this.ppm;
        this.panX = this.canvasWidth / 2 - cx * this.zoom;
        this.panY = this.canvasHeight / 2 - cy * this.zoom;
        this.render();
    }

    updateElement(element, props) {
        if (!element) return;
        this.saveUndoState();
        if (element.shape === 'polygon' && Array.isArray(element.points)) {
            if (props.width !== undefined && element.width > 0 && props.width > 0) {
                const sx = props.width / element.width;
                element.points = element.points.map(p => ({ x: p.x * sx, y: p.y }));
            }
            if (props.height !== undefined && element.height > 0 && props.height > 0) {
                const sy = props.height / element.height;
                element.points = element.points.map(p => ({ x: p.x, y: p.y * sy }));
            }
        }
        Object.assign(element, props);
        this.render();
        this.notifyElementsChange();
    }

    // ─── Hit Testing ───────────────────────────────────────────────

    hitTest(sceneX, sceneY) {
        // Iterate in reverse (top-most first)
        for (let i = this.elements.length - 1; i >= 0; i--) {
            const el = this.elements[i];
            if (el.hidden) continue;
            if (this.isPointInElement(sceneX, sceneY, el)) {
                return el;
            }
        }
        return null;
    }

    isPointInElement(px, py, el) {
        // Transform point to element local coords (handle rotation)
        const cx = el.x + el.width / 2;
        const cy = el.y + el.height / 2;
        const rad = -(el.rotation || 0) * Math.PI / 180;

        const dx = px - cx;
        const dy = py - cy;
        const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
        const localY = dx * Math.sin(rad) + dy * Math.cos(rad);

        if (el.shape === 'circle' || el.shape === 'carpet-circle') {
            const rx = el.width / 2;
            const ry = el.height / 2;
            return (localX * localX) / (rx * rx) + (localY * localY) / (ry * ry) <= 1;
        }

        if (el.shape === 'polygon' && Array.isArray(el.points) && el.points.length >= 3) {
            const lx = localX + el.width / 2;
            const ly = localY + el.height / 2;
            let inside = false;
            const pts = el.points;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const xi = pts[i].x, yi = pts[i].y;
                const xj = pts[j].x, yj = pts[j].y;
                const intersect = ((yi > ly) !== (yj > ly)) &&
                    (lx < (xj - xi) * (ly - yi) / ((yj - yi) || 1e-9) + xi);
                if (intersect) inside = !inside;
            }
            return inside;
        }

        return Math.abs(localX) <= el.width / 2 && Math.abs(localY) <= el.height / 2;
    }

    hitTestHandle(screenX, screenY) {
        if (!this.selectedElement) return -1;
        const el = this.selectedElement;
        const w = el.width * this.ppm * this.zoom;
        const h = el.height * this.ppm * this.zoom;
        const pos = this.sceneToScreen(el.x, el.y);
        const x = pos.x;
        const y = pos.y;

        const handles = [
            { x: x, y: y },
            { x: x + w, y: y },
            { x: x + w, y: y + h },
            { x: x, y: y + h },
            { x: x + w / 2, y: y },
            { x: x + w, y: y + h / 2 },
            { x: x + w / 2, y: y + h },
            { x: x, y: y + h / 2 }
        ];

        const centerX = x + w / 2;
        const centerY = y + h / 2;
        const rad = (el.rotation || 0) * Math.PI / 180;

        // Check rotation handle
        const rotY = y - 24 * this.zoom;
        const rdx = x + w / 2 - centerX;
        const rdy = rotY - centerY;
        const rrx = rdx * Math.cos(rad) - rdy * Math.sin(rad) + centerX;
        const rry = rdx * Math.sin(rad) + rdy * Math.cos(rad) + centerY;

        if (Math.sqrt((screenX - rrx) ** 2 + (screenY - rry) ** 2) <= 8) {
            return 99; // rotation handle
        }

        // Polygon vertex handles
        if (el.shape === 'polygon' && Array.isArray(el.points) && el.points.length >= 3) {
            for (let i = 0; i < el.points.length; i++) {
                const pt = el.points[i];
                const dx = pt.x * this.ppm * this.zoom - w / 2;
                const dy = pt.y * this.ppm * this.zoom - h / 2;
                const rx = dx * Math.cos(rad) - dy * Math.sin(rad) + centerX;
                const ry = dx * Math.sin(rad) + dy * Math.cos(rad) + centerY;
                if (Math.sqrt((screenX - rx) ** 2 + (screenY - ry) ** 2) <= 7) {
                    return 1000 + i;
                }
            }
            return -1;
        }

        for (let i = 0; i < handles.length; i++) {
            const dx = handles[i].x - centerX;
            const dy = handles[i].y - centerY;
            const rx = dx * Math.cos(rad) - dy * Math.sin(rad) + centerX;
            const ry = dx * Math.sin(rad) + dy * Math.cos(rad) + centerY;

            if (Math.abs(screenX - rx) <= 6 && Math.abs(screenY - ry) <= 6) {
                return i;
            }
        }

        return -1;
    }

    // ─── Mouse Events ──────────────────────────────────────────────

    onMouseDown(e) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const scene = this.screenToScene(sx, sy);

        // Close context menu
        document.getElementById('context-menu').style.display = 'none';

        if (e.button === 1 || (e.button === 0 && (this.currentTool === 'pan' || e.spaceKey))) {
            // Middle click or pan tool: start panning
            this.isPanning = true;
            this.dragStartX = e.clientX;
            this.dragStartY = e.clientY;
            this.container.classList.add('panning');
            return;
        }

        if (e.button !== 0) return;

        switch (this.currentTool) {
            case 'select':
                // Check resize/rotation handles first
                if (this.selectedElement) {
                    const handle = this.hitTestHandle(sx, sy);
                    if (handle === 99) {
                        this.isRotating = true;
                        this.dragStartX = sx;
                        this.dragStartY = sy;
                        this.saveUndoState();
                        return;
                    } else if (handle >= 1000) {
                        if (!this.selectedElement.locked) {
                            this.isEditingVertex = true;
                            this.draggingVertexIndex = handle - 1000;
                            this.saveUndoState();
                        }
                        return;
                    } else if (handle >= 0) {
                        this.isResizing = true;
                        this.resizeHandle = handle;
                        this.dragStartX = sx;
                        this.dragStartY = sy;
                        this._resizeOriginal = {
                            x: this.selectedElement.x,
                            y: this.selectedElement.y,
                            width: this.selectedElement.width,
                            height: this.selectedElement.height,
                            rotation: this.selectedElement.rotation || 0
                        };
                        this.saveUndoState();
                        return;
                    }
                }

                // Hit test elements
                const hit = this.hitTest(scene.x, scene.y);
                if (hit) {
                    if (hit.locked) {
                        this.selectElement(hit, e.shiftKey);
                        return;
                    }
                    this.selectElement(hit, e.shiftKey);
                    this.isDragging = !e.shiftKey;
                    this.dragOffsetX = scene.x - hit.x;
                    this.dragOffsetY = scene.y - hit.y;
                    if (this.isDragging) this.saveUndoState();
                } else if (!e.shiftKey) {
                    this.selectElement(null);
                }
                break;

            case 'measure':
                this.isMeasuring = true;
                this.measureStart = { ...scene };
                this.measureEnd = { ...scene };
                break;

            case 'wall':
                if (!this.isDrawingWall) {
                    const snapped = this.snapPoint(scene.x, scene.y);
                    this.wallStart = snapped;
                    this.isDrawingWall = true;
                }
                break;

            case 'zone':
                if (!this.isDrawingZone) {
                    const snapped = this.snapPoint(scene.x, scene.y);
                    this.zoneStart = snapped;
                    this.isDrawingZone = true;
                }
                break;

            case 'polygon-zone': {
                const snapped = this.snapPoint(scene.x, scene.y);
                if (!this.isDrawingPolygonZone) {
                    this.isDrawingPolygonZone = true;
                    this.polygonPoints = [snapped];
                    this.polygonCursorScene = snapped;
                    this.render();
                } else {
                    // Check if clicking near the first vertex to close polygon
                    if (this.polygonPoints.length >= 3) {
                        const firstScreen = this.sceneToScreen(this.polygonPoints[0].x, this.polygonPoints[0].y);
                        const distPx = Math.hypot(sx - firstScreen.x, sy - firstScreen.y);
                        if (distPx <= 12) {
                            this.finishPolygonZone();
                            return;
                        }
                    }
                    const last = this.polygonPoints[this.polygonPoints.length - 1];
                    if (Math.hypot(snapped.x - last.x, snapped.y - last.y) >= 0.01) {
                        this.polygonPoints.push(snapped);
                    }
                    this.polygonCursorScene = snapped;
                    this.render();
                }
                break;
            }

            case 'text':
                this.addTextElement(scene.x, scene.y);
                break;

            case 'cable': {
                const snapped = this.snapPoint(scene.x, scene.y);
                if (!this.isDrawingCable) {
                    this.isDrawingCable = true;
                    this.cablePoints = [snapped];
                    this.cableCursorScene = snapped;
                } else {
                    const last = this.cablePoints[this.cablePoints.length - 1];
                    if (Math.hypot(snapped.x - last.x, snapped.y - last.y) >= 0.05) {
                        this.cablePoints.push(snapped);
                    }
                    this.cableCursorScene = snapped;
                }
                this.render();
                break;
            }

            case 'calibrate': {
                this.isCalibrating = true;
                this.calibrationPoints.push({ x: scene.x, y: scene.y });
                this.calibrationCursor = { x: scene.x, y: scene.y };
                if (this.calibrationPoints.length === 2) {
                    const [p1, p2] = this.calibrationPoints;
                    const measured = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                    if (typeof this.onCalibrationReady === 'function') {
                        this.onCalibrationReady(p1, p2, measured);
                    } else {
                        const raw = prompt(`Distance mesurée sur le fond: ${measured.toFixed(2)} m. Quelle est la distance réelle en mètres ?`, measured.toFixed(2));
                        const val = parseFloat(raw);
                        if (val > 0) this.calibrateBackground(p1, p2, val);
                        else {
                            this.calibrationPoints = [];
                            this.isCalibrating = false;
                            this.setTool('select');
                        }
                    }
                }
                this.render();
                break;
            }
        }
    }

    onMouseMove(e) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const scene = this.screenToScene(sx, sy);

        // Update status bar coordinates
        this.updateCoords(scene.x, scene.y);

        if (this.isPanning) {
            const dx = e.clientX - this.dragStartX;
            const dy = e.clientY - this.dragStartY;
            this.panX += dx;
            this.panY += dy;
            this.dragStartX = e.clientX;
            this.dragStartY = e.clientY;
            this.render();
            return;
        }

        if (this.isRotating && this.selectedElement) {
            const el = this.selectedElement;
            const cx = el.x + el.width / 2;
            const cy = el.y + el.height / 2;
            const centerScreen = this.sceneToScreen(cx, cy);
            const angle = Math.atan2(sy - centerScreen.y, sx - centerScreen.x);
            let deg = angle * 180 / Math.PI + 90;
            if (e.shiftKey) {
                deg = Math.round(deg / 15) * 15;
            }
            if (deg < 0) deg += 360;
            if (deg >= 360) deg -= 360;
            el.rotation = deg;
            this.render();
            this.notifySelectionUpdate();
            return;
        }

        if (this.isEditingVertex && this.selectedElement && this.draggingVertexIndex >= 0) {
            this.performVertexMove(sx, sy);
            return;
        }

        if (this.isResizing && this.selectedElement) {
            this.performResize(sx, sy, e.shiftKey);
            return;
        }

        if (this.isDragging && this.selectedElement) {
            let newX = scene.x - this.dragOffsetX;
            let newY = scene.y - this.dragOffsetY;
            if (this.snapToGrid) {
                const snapped = this.snapPoint(newX, newY);
                newX = snapped.x;
                newY = snapped.y;
            }
            const dx = newX - this.selectedElement.x;
            const dy = newY - this.selectedElement.y;
            const gid = this.selectedElement.groupId;

            if (gid) {
                for (const member of this.elements) {
                    if (member.groupId === gid && !member.locked) {
                        member.x += dx;
                        member.y += dy;
                    }
                }
            } else if (this.selectedElements.length > 1) {
                for (const member of this.selectedElements) {
                    if (!member.locked) {
                        member.x += dx;
                        member.y += dy;
                    }
                }
            } else {
                this.selectedElement.x = newX;
                this.selectedElement.y = newY;
            }
            this.render();
            this.notifySelectionUpdate();
            return;
        }

        if (this.isMeasuring) {
            this.measureEnd = { ...scene };
            this.render();
            this.showMeasureTooltip(e.clientX, e.clientY);
            return;
        }

        if (this.isDrawingWall) {
            this.render();
            this.drawWallPreview(scene);
            return;
        }

        if (this.isDrawingZone) {
            this.render();
            this.drawZonePreview(scene);
            return;
        }

        if (this.isDrawingPolygonZone) {
            this.polygonCursorScene = this.snapPoint(scene.x, scene.y);
            this.render();
            return;
        }

        if (this.isDrawingCable) {
            this.cableCursorScene = this.snapPoint(scene.x, scene.y);
            this.render();
            return;
        }

        if (this.currentTool === 'calibrate' && this.calibrationPoints.length === 1) {
            this.calibrationCursor = { x: scene.x, y: scene.y };
            this.render();
            return;
        }

        // Drop preview
        if (this.dropPreview) {
            const snapped = this.snapPoint(scene.x, scene.y);
            this.dropPreview.x = snapped.x - this.dropPreview.width / 2;
            this.dropPreview.y = snapped.y - this.dropPreview.height / 2;
            this.render();
            return;
        }

        // Hover state
        if (this.currentTool === 'select') {
            const hovered = this.hitTest(scene.x, scene.y);
            if (hovered !== this.hoveredElement) {
                this.hoveredElement = hovered;
                this.canvas.style.cursor = hovered ? 'move' : 'default';
                this.render();
            }

            // Check handles cursor
            if (this.selectedElement) {
                const handle = this.hitTestHandle(sx, sy);
                if (handle === 99) {
                    this.canvas.style.cursor = 'grab';
                } else if (handle >= 1000) {
                    this.canvas.style.cursor = 'pointer';
                } else if (handle >= 0) {
                    const cursors = ['nw-resize', 'ne-resize', 'se-resize', 'sw-resize', 'n-resize', 'e-resize', 's-resize', 'w-resize'];
                    this.canvas.style.cursor = cursors[handle];
                }
            }
        }
    }

    onMouseUp(e) {
        if (this.isPanning) {
            this.isPanning = false;
            this.container.classList.remove('panning');
            return;
        }

        if (this.isRotating) {
            this.isRotating = false;
            this.notifyElementsChange();
            return;
        }

        if (this.isEditingVertex) {
            this.isEditingVertex = false;
            this.draggingVertexIndex = -1;
            this.notifyElementsChange();
            return;
        }

        if (this.isResizing) {
            this.isResizing = false;
            this.resizeHandle = -1;
            this.notifyElementsChange();
            return;
        }

        if (this.isDragging) {
            this.isDragging = false;
            this.notifyElementsChange();
            return;
        }

        if (this.isMeasuring) {
            this.isMeasuring = false;
            // Keep measurement visible
            setTimeout(() => {
                this.measureStart = null;
                this.measureEnd = null;
                document.getElementById('measure-tooltip').style.display = 'none';
                this.render();
            }, 3000);
            return;
        }

        if (this.isDrawingWall) {
            const rect = this.canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const scene = this.screenToScene(sx, sy);
            const snapped = this.snapPoint(scene.x, scene.y);
            this.finishWall(snapped);
            return;
        }

        if (this.isDrawingZone) {
            const rect = this.canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const scene = this.screenToScene(sx, sy);
            const snapped = this.snapPoint(scene.x, scene.y);
            this.finishZone(snapped);
            return;
        }

        if (this.dropPreview) {
            this.addElement(this.dropPreview, this.dropPreview.x + this.dropPreview.width / 2, this.dropPreview.y + this.dropPreview.height / 2);
            this.dropPreview = null;
            this.render();
        }
    }

    onWheel(e) {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        const oldZoom = this.zoom;
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        this.zoom *= delta;
        this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom));

        // Zoom towards mouse
        this.panX = mx - (mx - this.panX) * (this.zoom / oldZoom);
        this.panY = my - (my - this.panY) * (this.zoom / oldZoom);

        this.render();
        this.updateZoomDisplay();
    }

    onDblClick(e) {
        if (this.currentTool === 'polygon-zone' && this.isDrawingPolygonZone) {
            if (this.polygonPoints.length >= 3) {
                this.finishPolygonZone();
            }
            return;
        }
        if (this.currentTool === 'cable' && this.isDrawingCable) {
            if (this.cablePoints.length >= 2) {
                this.finishCable();
            }
            return;
        }
        // Double click on element to edit name
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const scene = this.screenToScene(sx, sy);
        const hit = this.hitTest(scene.x, scene.y);
        if (hit) {
            const newName = prompt('Renommer l\'élément:', hit.name || hit.id);
            if (newName !== null) {
                this.saveUndoState();
                hit.name = newName;
                this.render();
                this.notifySelectionUpdate();
            }
        }
    }

    onContextMenu(e) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const scene = this.screenToScene(sx, sy);
        const hit = this.hitTest(scene.x, scene.y);

        if (hit) {
            this.selectElement(hit);
            const menu = document.getElementById('context-menu');
            menu.style.display = 'block';
            menu.style.left = e.clientX + 'px';
            menu.style.top = e.clientY + 'px';

            // Update lock button text
            const lockBtn = menu.querySelector('[data-action="lock"]');
            lockBtn.textContent = hit.locked ? 'Déverrouiller' : 'Verrouiller';
        }
    }

    // ─── Resize ────────────────────────────────────────────────────

    performResize(sx, sy, proportional) {
        const el = this.selectedElement;
        if (!el || !this._resizeOriginal) return;

        const scene = this.screenToScene(sx, sy);
        const snapped = this.snapPoint(scene.x, scene.y);
        const orig = this._resizeOriginal;
        const handle = this.resizeHandle;
        const rad = (orig.rotation || el.rotation || 0) * Math.PI / 180;

        const origCx = orig.x + orig.width / 2;
        const origCy = orig.y + orig.height / 2;
        const dx = snapped.x - origCx;
        const dy = snapped.y - origCy;
        const localX = dx * Math.cos(-rad) - dy * Math.sin(-rad);
        const localY = dx * Math.sin(-rad) + dy * Math.cos(-rad);

        let left = -orig.width / 2;
        let right = orig.width / 2;
        let top = -orig.height / 2;
        let bottom = orig.height / 2;

        switch (handle) {
            case 0: // top-left
                left = localX; top = localY; break;
            case 1: // top-right
                right = localX; top = localY; break;
            case 2: // bottom-right
                right = localX; bottom = localY; break;
            case 3: // bottom-left
                left = localX; bottom = localY; break;
            case 4: // top-center
                top = localY; break;
            case 5: // right-center
                right = localX; break;
            case 6: // bottom-center
                bottom = localY; break;
            case 7: // left-center
                left = localX; break;
        }

        if (right - left < 0.1) {
            if (handle === 0 || handle === 3 || handle === 7) left = right - 0.1;
            else right = left + 0.1;
        }
        if (bottom - top < 0.1) {
            if (handle === 0 || handle === 1 || handle === 4) top = bottom - 0.1;
            else bottom = top + 0.1;
        }

        let newW = right - left;
        let newH = bottom - top;

        if (proportional && orig.height > 0) {
            const ratio = orig.width / orig.height;
            if (handle <= 3) {
                newH = newW / ratio;
                if (handle === 0 || handle === 1) top = bottom - newH;
                else bottom = top + newH;
            }
        }

        const localShiftX = (left + right) / 2;
        const localShiftY = (top + bottom) / 2;
        const worldCx = origCx + localShiftX * Math.cos(rad) - localShiftY * Math.sin(rad);
        const worldCy = origCy + localShiftX * Math.sin(rad) + localShiftY * Math.cos(rad);

        el.width = newW;
        el.height = newH;
        el.x = worldCx - newW / 2;
        el.y = worldCy - newH / 2;

        this.render();
        this.notifySelectionUpdate();
    }

    // ─── Wall & Zone Tools ─────────────────────────────────────────

    drawWallPreview(scenePos) {
        const snapped = this.snapPoint(scenePos.x, scenePos.y);
        const start = this.sceneToScreen(this.wallStart.x, this.wallStart.y);
        const end = this.sceneToScreen(snapped.x, snapped.y);

        this.ctx.save();
        this.ctx.strokeStyle = '#6c8cff';
        this.ctx.lineWidth = 3;
        this.ctx.setLineDash([8, 4]);
        this.ctx.beginPath();
        this.ctx.moveTo(start.x, start.y);
        this.ctx.lineTo(end.x, end.y);
        this.ctx.stroke();
        this.ctx.setLineDash([]);

        // Length label
        const dist = Math.sqrt((snapped.x - this.wallStart.x) ** 2 + (snapped.y - this.wallStart.y) ** 2);
        const midX = (start.x + end.x) / 2;
        const midY = (start.y + end.y) / 2;
        this.ctx.fillStyle = '#6c8cff';
        this.ctx.font = '600 12px "JetBrains Mono", monospace';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(`${dist.toFixed(2)}m`, midX, midY - 10);

        this.ctx.restore();
    }

    finishWall(endPoint) {
        const dx = endPoint.x - this.wallStart.x;
        const dy = endPoint.y - this.wallStart.y;
        const length = Math.sqrt(dx * dx + dy * dy);

        if (length < 0.1) {
            this.isDrawingWall = false;
            this.wallStart = null;
            return;
        }

        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        const midX = (this.wallStart.x + endPoint.x) / 2;
        const midY = (this.wallStart.y + endPoint.y) / 2;
        const wallElement = {
            id: 'wall',
            isWall: true,
            category: 'walls',
            name: `Mur ${length.toFixed(1)}m`,
            width: length,
            height: 0.12,
            color: '#9A9AAA',
            shape: 'rect',
            x: midX - length / 2,
            y: midY - 0.06,
            rotation: angle,
            opacity: 1,
            locked: false,
            uid: this._nextId++
        };

        this.saveUndoState();
        this.elements.push(wallElement);
        this.selectElement(wallElement);
        this.isDrawingWall = false;
        this.wallStart = null;
        this.render();
        this.notifyElementsChange();
    }

    drawZonePreview(scenePos) {
        const snapped = this.snapPoint(scenePos.x, scenePos.y);
        const start = this.sceneToScreen(this.zoneStart.x, this.zoneStart.y);
        const end = this.sceneToScreen(snapped.x, snapped.y);

        const x = Math.min(start.x, end.x);
        const y = Math.min(start.y, end.y);
        const w = Math.abs(end.x - start.x);
        const h = Math.abs(end.y - start.y);

        this.ctx.save();
        this.ctx.fillStyle = 'rgba(108, 140, 255, 0.08)';
        this.ctx.strokeStyle = '#6c8cff';
        this.ctx.lineWidth = 1.5;
        this.ctx.setLineDash([6, 4]);
        this.ctx.fillRect(x, y, w, h);
        this.ctx.strokeRect(x, y, w, h);
        this.ctx.setLineDash([]);

        // Dimensions
        const zoneW = Math.abs(snapped.x - this.zoneStart.x);
        const zoneH = Math.abs(snapped.y - this.zoneStart.y);
        this.ctx.fillStyle = '#6c8cff';
        this.ctx.font = '600 12px "JetBrains Mono", monospace';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(`${zoneW.toFixed(2)} × ${zoneH.toFixed(2)}m = ${(zoneW * zoneH).toFixed(1)}m²`, x + w / 2, y + h / 2);

        this.ctx.restore();
    }

    finishZone(endPoint) {
        const x = Math.min(this.zoneStart.x, endPoint.x);
        const y = Math.min(this.zoneStart.y, endPoint.y);
        const w = Math.abs(endPoint.x - this.zoneStart.x);
        const h = Math.abs(endPoint.y - this.zoneStart.y);

        if (w < 0.2 || h < 0.2) {
            this.isDrawingZone = false;
            this.zoneStart = null;
            return;
        }

        const zoneElement = {
            id: 'zone',
            isZone: true,
            category: 'zone',
            name: `Zone ${(w * h).toFixed(0)}m²`,
            width: w,
            height: h,
            color: '#6c8cff',
            shape: 'carpet',
            x: x,
            y: y,
            rotation: 0,
            opacity: 0.15,
            locked: false,
            uid: this._nextId++
        };

        this.saveUndoState();
        this.elements.unshift(zoneElement); // Add behind
        this.selectElement(zoneElement);
        this.isDrawingZone = false;
        this.zoneStart = null;
        this.render();
        this.notifyElementsChange();
    }

    drawPolygonZonePreview(scenePos) {
        if (!this.polygonPoints || this.polygonPoints.length === 0) return;
        const snapped = this.snapPoint(scenePos.x, scenePos.y);
        const screenPts = this.polygonPoints.map(p => this.sceneToScreen(p.x, p.y));
        const cursorScreen = this.sceneToScreen(snapped.x, snapped.y);

        // Check if cursor is close to first point to close
        let isClosing = false;
        if (this.polygonPoints.length >= 3) {
            const rawCursorScreen = this.sceneToScreen(scenePos.x, scenePos.y);
            const distToFirst = Math.hypot(rawCursorScreen.x - screenPts[0].x, rawCursorScreen.y - screenPts[0].y);
            const distSnappedToFirst = Math.hypot(cursorScreen.x - screenPts[0].x, cursorScreen.y - screenPts[0].y);
            if (distToFirst <= 12 || distSnappedToFirst <= 12) {
                isClosing = true;
            }
        }

        const previewPts = isClosing ? this.polygonPoints : [...this.polygonPoints, snapped];
        const previewScreenPts = isClosing ? screenPts : [...screenPts, cursorScreen];

        this.ctx.save();

        // Fill preview if at least 3 points
        if (previewScreenPts.length >= 3) {
            this.ctx.fillStyle = 'rgba(108, 140, 255, 0.12)';
            this.ctx.beginPath();
            previewScreenPts.forEach((p, idx) => {
                if (idx === 0) this.ctx.moveTo(p.x, p.y);
                else this.ctx.lineTo(p.x, p.y);
            });
            this.ctx.closePath();
            this.ctx.fill();
        }

        // Placed segments (solid)
        if (screenPts.length >= 2) {
            this.ctx.strokeStyle = '#6c8cff';
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            screenPts.forEach((p, idx) => {
                if (idx === 0) this.ctx.moveTo(p.x, p.y);
                else this.ctx.lineTo(p.x, p.y);
            });
            this.ctx.stroke();
        }

        // Active segment to cursor (dashed)
        const lastPt = this.polygonPoints[this.polygonPoints.length - 1];
        const lastScreen = screenPts[screenPts.length - 1];
        const targetPt = isClosing ? this.polygonPoints[0] : snapped;
        const targetScreen = isClosing ? screenPts[0] : cursorScreen;

        this.ctx.strokeStyle = isClosing ? '#4ade80' : '#6c8cff';
        this.ctx.lineWidth = 1.5;
        this.ctx.setLineDash([6, 4]);
        this.ctx.beginPath();
        this.ctx.moveTo(lastScreen.x, lastScreen.y);
        this.ctx.lineTo(targetScreen.x, targetScreen.y);
        this.ctx.stroke();
        this.ctx.setLineDash([]);

        // Segment length label
        const segLen = Math.hypot(targetPt.x - lastPt.x, targetPt.y - lastPt.y);
        if (segLen > 0.05) {
            const midX = (lastScreen.x + targetScreen.x) / 2;
            const midY = (lastScreen.y + targetScreen.y) / 2;
            this.ctx.fillStyle = isClosing ? '#4ade80' : '#6c8cff';
            this.ctx.font = '600 12px "JetBrains Mono", monospace';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(`${segLen.toFixed(2)}m`, midX, midY - 10);
        }

        // Vertices
        screenPts.forEach((p, idx) => {
            const isFirst = idx === 0;
            this.ctx.beginPath();
            this.ctx.arc(p.x, p.y, isFirst && isClosing ? 7 : 4.5, 0, Math.PI * 2);
            this.ctx.fillStyle = isFirst && isClosing ? '#4ade80' : '#ffffff';
            this.ctx.fill();
            this.ctx.strokeStyle = isFirst && isClosing ? '#ffffff' : '#6c8cff';
            this.ctx.lineWidth = 2;
            this.ctx.stroke();
        });

        // Live area label
        if (previewPts.length >= 3) {
            const area = computePolygonArea(previewPts);
            const centroid = computePolygonCentroid(previewPts);
            const cScreen = this.sceneToScreen(centroid.x, centroid.y);
            this.ctx.fillStyle = '#6c8cff';
            this.ctx.font = '600 12px "JetBrains Mono", monospace';
            this.ctx.textAlign = 'center';
            this.ctx.textBaseline = 'middle';
            this.ctx.fillText(`${area.toFixed(1)} m²`, cScreen.x, cScreen.y);
        }

        // Hint banner at bottom-center of canvas
        const hint = this.polygonPoints.length >= 3
            ? 'Clic sur le 1er point, Double-clic ou Entrée pour fermer • Retour: annuler point • Échap: annuler'
            : `Clic pour placer un sommet (${this.polygonPoints.length}/3 min.) • Retour: annuler point • Échap: annuler`;
        this.ctx.font = '500 11px Inter, sans-serif';
        const textW = this.ctx.measureText(hint).width + 20;
        const hx = (this.canvasWidth - textW) / 2;
        const hy = this.canvasHeight - 36;
        this.ctx.fillStyle = 'rgba(15, 17, 23, 0.82)';
        this.ctx.beginPath();
        this.ctx.rect(hx, hy, textW, 24);
        this.ctx.fill();
        this.ctx.strokeStyle = 'rgba(108, 140, 255, 0.4)';
        this.ctx.lineWidth = 1;
        this.ctx.stroke();
        this.ctx.fillStyle = '#e2e6f0';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(hint, this.canvasWidth / 2, hy + 12);

        this.ctx.restore();
    }

    finishPolygonZone() {
        if (!this.isDrawingPolygonZone || this.polygonPoints.length < 3) {
            this.cancelPolygonZone();
            return null;
        }

        // Deduplicate consecutive identical/near-identical points
        const cleaned = [];
        for (const pt of this.polygonPoints) {
            if (cleaned.length === 0) {
                cleaned.push({ x: pt.x, y: pt.y });
            } else {
                const prev = cleaned[cleaned.length - 1];
                if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.01) {
                    cleaned.push({ x: pt.x, y: pt.y });
                }
            }
        }
        // Check last vs first
        if (cleaned.length >= 2) {
            const first = cleaned[0];
            const last = cleaned[cleaned.length - 1];
            if (Math.hypot(last.x - first.x, last.y - first.y) < 0.01) {
                cleaned.pop();
            }
        }

        if (cleaned.length < 3) {
            this.cancelPolygonZone();
            return null;
        }

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of cleaned) {
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x;
            if (p.y > maxY) maxY = p.y;
        }
        const w = maxX - minX;
        const h = maxY - minY;
        const relPoints = cleaned.map(p => ({ x: p.x - minX, y: p.y - minY }));
        const area = computePolygonArea(relPoints);

        if ((w < 0.2 && h < 0.2) || area < 0.04) {
            this.cancelPolygonZone();
            return null;
        }

        const zoneElement = {
            id: 'zone',
            isZone: true,
            category: 'zone',
            name: `Zone ${area >= 10 ? area.toFixed(0) : area.toFixed(1)}m²`,
            width: w,
            height: h,
            color: '#6c8cff',
            shape: 'polygon',
            points: relPoints,
            x: minX,
            y: minY,
            rotation: 0,
            opacity: 0.15,
            locked: false,
            uid: this._nextId++
        };

        this.saveUndoState();
        this.elements.unshift(zoneElement); // Add behind
        this.selectElement(zoneElement);
        this.isDrawingPolygonZone = false;
        this.polygonPoints = [];
        this.polygonCursorScene = null;
        this.render();
        this.notifyElementsChange();
        return zoneElement;
    }

    undoLastPolygonPoint() {
        if (!this.isDrawingPolygonZone) return;
        this.polygonPoints.pop();
        if (this.polygonPoints.length === 0) {
            this.isDrawingPolygonZone = false;
            this.polygonCursorScene = null;
        }
        this.render();
    }

    cancelPolygonZone() {
        this.isDrawingPolygonZone = false;
        this.polygonPoints = [];
        this.polygonCursorScene = null;
        this.render();
    }

    performVertexMove(sx, sy) {
        const el = this.selectedElement;
        if (!el || !Array.isArray(el.points) || this.draggingVertexIndex < 0 || this.draggingVertexIndex >= el.points.length) return;

        const scene = this.screenToScene(sx, sy);
        const snapped = this.snapPoint(scene.x, scene.y);

        // Convert world snapped point to element's current local top-left space
        const oldCx = el.x + el.width / 2;
        const oldCy = el.y + el.height / 2;
        const rad = (el.rotation || 0) * Math.PI / 180;
        const dx = snapped.x - oldCx;
        const dy = snapped.y - oldCy;
        const localX = dx * Math.cos(-rad) - dy * Math.sin(-rad) + el.width / 2;
        const localY = dx * Math.sin(-rad) + dy * Math.cos(-rad) + el.height / 2;

        el.points[this.draggingVertexIndex] = { x: localX, y: localY };

        // Recompute bounding box in local space
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of el.points) {
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x;
            if (p.y > maxY) maxY = p.y;
        }

        const newW = Math.max(0.1, maxX - minX);
        const newH = Math.max(0.1, maxY - minY);

        // Shift center in world space so non-dragged vertices stay fixed
        const localCenterShiftX = (minX + newW / 2) - el.width / 2;
        const localCenterShiftY = (minY + newH / 2) - el.height / 2;
        const worldShiftX = localCenterShiftX * Math.cos(rad) - localCenterShiftY * Math.sin(rad);
        const worldShiftY = localCenterShiftX * Math.sin(rad) + localCenterShiftY * Math.cos(rad);

        el.points = el.points.map(p => ({ x: p.x - minX, y: p.y - minY }));
        el.width = newW;
        el.height = newH;
        el.x = (oldCx + worldShiftX) - newW / 2;
        el.y = (oldCy + worldShiftY) - newH / 2;

        this.render();
        this.notifySelectionUpdate();
    }

    finishCable() {
        if (!this.isDrawingCable || this.cablePoints.length < 2) {
            this.isDrawingCable = false;
            this.cablePoints = [];
            this.cableCursorScene = null;
            this.render();
            return null;
        }

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of this.cablePoints) {
            if (p.x < minX) minX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x;
            if (p.y > maxY) maxY = p.y;
        }
        const w = Math.max(0.2, maxX - minX);
        const h = Math.max(0.2, maxY - minY);
        const relPoints = this.cablePoints.map(p => ({ x: p.x - minX, y: p.y - minY }));
        const kind = this.cableKind || '16A';
        const colorMap = { '16A': '#f59e0b', '32A': '#ef4444', 'DMX': '#ec4899', 'RJ45': '#38bdf8' };

        const cableElement = {
            id: `cable-${kind.toLowerCase()}`,
            category: 'cables',
            cableKind: kind,
            name: `Câble ${kind}`,
            width: w,
            height: h,
            color: colorMap[kind] || '#f59e0b',
            shape: 'cable',
            points: relPoints,
            x: minX,
            y: minY,
            rotation: 0,
            opacity: 1,
            locked: false,
            uid: this._nextId++
        };

        this.saveUndoState();
        this.elements.push(cableElement);
        this.selectElement(cableElement);
        this.isDrawingCable = false;
        this.cablePoints = [];
        this.cableCursorScene = null;
        this.render();
        this.notifyElementsChange();
        return cableElement;
    }

    addTextElement(x, y) {
        const text = prompt('Texte à ajouter:');
        if (!text) return;

        const textElement = {
            id: 'text',
            name: text,
            width: Math.max(1, text.length * 0.15),
            height: 0.4,
            color: '#CCCCCC',
            shape: 'text',
            x: x - 0.5,
            y: y - 0.2,
            rotation: 0,
            opacity: 1,
            locked: false,
            uid: this._nextId++,
            textContent: text
        };

        this.saveUndoState();
        this.elements.push(textElement);
        this.selectElement(textElement);
        this.render();
        this.notifyElementsChange();
    }


    // ─── Chair Block Generator ─────────────────────────────────────

    generateChairBlock(options = {}) {
        let cx = options.originX;
        let cy = options.originY;
        if (cx === undefined || cy === undefined) {
            const center = this.screenToScene(this.canvas.width / 2, this.canvas.height / 2);
            cx = center.x;
            cy = center.y;
        }

        const result = buildChairBlockElements(options, () => this._nextId++, { x: cx, y: cy });
        this.saveUndoState();
        this.elements.push(...result.elements);
        this.selectElement(result.elements[0] || null);
        this.render();
        this.notifyElementsChange();
        return result;
    }

    // ─── Nomenclature Matériel (BOM) & Fiches Prestataires ─────────

    getBOMInventory() {
        return computeBOMInventory(this.elements, this.sceneWidth, this.sceneHeight);
    }

    exportBOMCSV() {
        const bom = this.getBOMInventory();
        const rawName = document.getElementById('project-name')?.value || 'Projet';
        return formatBOMCSV(bom, rawName);
    }

    downloadBOMCSV() {
        const bom = this.getBOMInventory();
        const rawName = document.getElementById('project-name')?.value || 'Nomenclature';
        downloadBOMCSVFile(bom, rawName);
    }

    printBOMTechnicalSheet() {
        const bom = this.getBOMInventory();
        const projectName = document.getElementById('project-name')?.value || 'Mon Projet Scénographique';
        openBOMPrintSheet(bom, projectName);
    }

    // ─── Undo / Redo ───────────────────────────────────────────────

    saveUndoState() {
        const state = JSON.stringify(this.elements.map(el => ({ ...el })));
        this.undoStack.push(state);
        if (this.undoStack.length > this.maxUndoSteps) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    undo() {
        if (this.undoStack.length === 0) return;
        const currentState = JSON.stringify(this.elements.map(el => ({ ...el })));
        this.redoStack.push(currentState);
        const prevState = JSON.parse(this.undoStack.pop());
        this.elements = prevState;
        this._nextId = this._computeMaxUid(this.elements) + 1;
        this.selectElement(null);
        this.render();
        this.notifyElementsChange();
    }

    redo() {
        if (this.redoStack.length === 0) return;
        const currentState = JSON.stringify(this.elements.map(el => ({ ...el })));
        this.undoStack.push(currentState);
        const nextState = JSON.parse(this.redoStack.pop());
        this.elements = nextState;
        this._nextId = this._computeMaxUid(this.elements) + 1;
        this.selectElement(null);
        this.render();
        this.notifyElementsChange();
    }

    // ─── Rendering ─────────────────────────────────────────────────

    render() {
        const ctx = this.ctx;
        const w = this.canvasWidth;
        const h = this.canvasHeight;

        // Clear
        ctx.clearRect(0, 0, w, h);

        // Get theme colors from CSS
        const style = getComputedStyle(document.body);
        const canvasBg = style.getPropertyValue('--canvas-bg').trim();
        const sceneBg = style.getPropertyValue('--scene-bg').trim();
        const sceneBorder = style.getPropertyValue('--scene-border').trim();
        const gridLine = style.getPropertyValue('--grid-line').trim();
        const gridLineMajor = style.getPropertyValue('--grid-line-major').trim();

        // Background
        ctx.fillStyle = canvasBg;
        ctx.fillRect(0, 0, w, h);

        ctx.save();

        // Scene area
        const sceneScreenX = this.panX;
        const sceneScreenY = this.panY;
        const sceneScreenW = this.sceneWidth * this.ppm * this.zoom;
        const sceneScreenH = this.sceneHeight * this.ppm * this.zoom;

        // Scene shadow
        ctx.shadowColor = 'rgba(0,0,0,0.3)';
        ctx.shadowBlur = 20;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;
        ctx.fillStyle = sceneBg;
        ctx.fillRect(sceneScreenX, sceneScreenY, sceneScreenW, sceneScreenH);
        ctx.shadowColor = 'transparent';

        // Scene border
        ctx.strokeStyle = sceneBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(sceneScreenX, sceneScreenY, sceneScreenW, sceneScreenH);

        // Clip to scene
        ctx.save();
        ctx.beginPath();
        ctx.rect(sceneScreenX, sceneScreenY, sceneScreenW, sceneScreenH);
        ctx.clip();

        // Background Floorplan Image (drawn before grid & furniture)
        if (this.backgroundImage && this.backgroundImage.img && this.backgroundImage.img.complete) {
            ctx.save();
            ctx.translate(this.panX, this.panY);
            ctx.scale(this.zoom, this.zoom);
            ctx.globalAlpha = this.backgroundImage.opacity ?? 0.45;
            ctx.drawImage(
                this.backgroundImage.img,
                (this.backgroundImage.x || 0) * this.ppm,
                (this.backgroundImage.y || 0) * this.ppm,
                this.backgroundImage.width * this.ppm,
                this.backgroundImage.height * this.ppm
            );
            ctx.restore();
        }

        // Grid
        if (this.showGrid) {
            this.renderGrid(ctx, sceneScreenX, sceneScreenY, sceneScreenW, sceneScreenH, gridLine, gridLineMajor);
        }

        // Elements
        ctx.save();
        ctx.translate(this.panX, this.panY);
        ctx.scale(this.zoom, this.zoom);

        for (const element of this.elements) {
            if (element.hidden) continue;
            const isSelected = element === this.selectedElement || this.selectedElements.includes(element);
            renderFurnitureOnCanvas(ctx, element, this.ppm, isSelected, this.showDimensions);

            // Hover highlight
            if (element === this.hoveredElement && !isSelected) {
                const ew = element.width * this.ppm;
                const eh = element.height * this.ppm;
                const ex = element.x * this.ppm;
                const ey = element.y * this.ppm;
                ctx.save();
                ctx.translate(ex + ew / 2, ey + eh / 2);
                ctx.rotate((element.rotation || 0) * Math.PI / 180);
                ctx.strokeStyle = 'rgba(108, 140, 255, 0.4)';
                ctx.lineWidth = 1.5;
                ctx.setLineDash([4, 4]);
                ctx.strokeRect(-ew / 2 - 2, -eh / 2 - 2, ew + 4, eh + 4);
                ctx.setLineDash([]);
                ctx.restore();
            }
        }

        // Drop preview
        if (this.dropPreview) {
            ctx.save();
            ctx.globalAlpha = 0.5;
            renderFurnitureOnCanvas(ctx, this.dropPreview, this.ppm, false, false);
            ctx.restore();
        }

        ctx.restore();

        // Measurement line
        if (this.measureStart && this.measureEnd) {
            this.renderMeasurement(ctx);
        }

        // Polygon zone preview
        if (this.isDrawingPolygonZone && this.polygonCursorScene) {
            this.drawPolygonZonePreview(this.polygonCursorScene);
        }

        // Cable routing preview
        if (this.isDrawingCable && this.cablePoints.length > 0) {
            ctx.save();
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 2.5;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            this.cablePoints.forEach((p, idx) => {
                const sp = this.sceneToScreen(p.x, p.y);
                if (idx === 0) ctx.moveTo(sp.x, sp.y);
                else ctx.lineTo(sp.x, sp.y);
            });
            if (this.cableCursorScene) {
                const cp = this.sceneToScreen(this.cableCursorScene.x, this.cableCursorScene.y);
                ctx.lineTo(cp.x, cp.y);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
        }

        // Calibration preview
        if (this.currentTool === 'calibrate' && this.calibrationPoints.length === 1 && this.calibrationCursor) {
            const p1 = this.sceneToScreen(this.calibrationPoints[0].x, this.calibrationPoints[0].y);
            const p2 = this.sceneToScreen(this.calibrationCursor.x, this.calibrationCursor.y);
            ctx.save();
            ctx.strokeStyle = '#51cf66';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();
            ctx.restore();
        }

        ctx.restore(); // clip
        ctx.restore(); // save
    }

    renderGrid(ctx, sx, sy, sw, sh, lineColor, majorColor) {
        const gridPx = this.gridSize * this.ppm * this.zoom;

        // Don't draw grid if too small
        if (gridPx < 4) return;

        ctx.save();

        // Minor grid lines
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 0.5;
        ctx.beginPath();

        for (let x = sx; x <= sx + sw; x += gridPx) {
            ctx.moveTo(Math.round(x) + 0.5, sy);
            ctx.lineTo(Math.round(x) + 0.5, sy + sh);
        }
        for (let y = sy; y <= sy + sh; y += gridPx) {
            ctx.moveTo(sx, Math.round(y) + 0.5);
            ctx.lineTo(sx + sw, Math.round(y) + 0.5);
        }
        ctx.stroke();

        // Major grid lines (every 5 grid units)
        const majorGridPx = gridPx * (this.gridSize < 1 ? Math.round(1 / this.gridSize) : 5);
        if (majorGridPx > gridPx) {
            ctx.strokeStyle = majorColor;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = sx; x <= sx + sw; x += majorGridPx) {
                ctx.moveTo(Math.round(x) + 0.5, sy);
                ctx.lineTo(Math.round(x) + 0.5, sy + sh);
            }
            for (let y = sy; y <= sy + sh; y += majorGridPx) {
                ctx.moveTo(sx, Math.round(y) + 0.5);
                ctx.lineTo(sx + sw, Math.round(y) + 0.5);
            }
            ctx.stroke();
        }

        // Ruler labels
        ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--text-muted').trim();
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';

        const labelStep = Math.max(1, Math.ceil(40 / gridPx) * this.gridSize);
        const labelStepPx = labelStep * this.ppm * this.zoom;

        // Top ruler
        for (let i = 0, x = sx; x <= sx + sw; i += labelStep, x += labelStepPx) {
            if (x > sx + 10) {
                ctx.fillText(`${i}`, x, sy - 4);
            }
        }

        // Left ruler
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let i = 0, y = sy; y <= sy + sh; i += labelStep, y += labelStepPx) {
            if (y > sy + 10) {
                ctx.fillText(`${i}`, sx - 6, y);
            }
        }

        ctx.restore();
    }

    renderMeasurement(ctx) {
        if (!this.measureStart || !this.measureEnd) return;

        const start = this.sceneToScreen(this.measureStart.x, this.measureStart.y);
        const end = this.sceneToScreen(this.measureEnd.x, this.measureEnd.y);

        ctx.save();
        ctx.strokeStyle = '#ff6b6b';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Endpoints
        ctx.fillStyle = '#ff6b6b';
        ctx.beginPath();
        ctx.arc(start.x, start.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(end.x, end.y, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    }

    showMeasureTooltip(cx, cy) {
        if (!this.measureStart || !this.measureEnd) return;
        const dx = this.measureEnd.x - this.measureStart.x;
        const dy = this.measureEnd.y - this.measureStart.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        const tooltip = document.getElementById('measure-tooltip');
        tooltip.style.display = 'block';
        tooltip.style.left = (cx + 16) + 'px';
        tooltip.style.top = (cy - 16) + 'px';
        tooltip.textContent = `${dist.toFixed(2)} m`;
    }

    // ─── Helpers ───────────────────────────────────────────────────

    updateCoords(x, y) {
        const el = document.getElementById('status-coords');
        if (el) {
            el.textContent = `X: ${x.toFixed(2)}m — Y: ${y.toFixed(2)}m`;
        }
    }

    updateZoomDisplay() {
        const el = document.getElementById('zoom-level');
        if (el) {
            el.textContent = `${Math.round(this.zoom * 100)}%`;
        }
    }

    notifySelectionUpdate() {
        if (this.onSelectionChange && this.selectedElement) {
            this.onSelectionChange(this.selectedElement);
        }
    }

    notifyElementsChange() {
        if (this.onElementsChange) {
            this.onElementsChange(this.elements);
        }
    }

    setTool(toolName) {
        this.currentTool = toolName;

        // Reset states
        this.isMeasuring = false;
        this.isDrawingWall = false;
        this.isDrawingZone = false;
        this.isDrawingPolygonZone = false;
        this.isDrawingCable = false;
        this.isCalibrating = false;
        this.isEditingVertex = false;
        this.draggingVertexIndex = -1;
        this.measureStart = null;
        this.measureEnd = null;
        this.wallStart = null;
        this.zoneStart = null;
        this.polygonPoints = [];
        this.polygonCursorScene = null;
        this.cablePoints = [];
        this.cableCursorScene = null;
        this.calibrationPoints = [];
        this.calibrationCursor = null;

        document.getElementById('measure-tooltip').style.display = 'none';

        // Update container class
        this.container.className = '';
        if (toolName !== 'select') {
            this.container.classList.add('tool-' + toolName);
        }

        // Update toolbar
        document.querySelectorAll('.canvas-tool[data-tool]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tool === toolName);
        });

        this.render();
    }

    setZoom(newZoom) {
        const centerX = this.canvasWidth / 2;
        const centerY = this.canvasHeight / 2;
        const oldZoom = this.zoom;
        this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, newZoom));
        this.panX = centerX - (centerX - this.panX) * (this.zoom / oldZoom);
        this.panY = centerY - (centerY - this.panY) * (this.zoom / oldZoom);
        this.render();
        this.updateZoomDisplay();
    }

    // ─── Export ─────────────────────────────────────────────────────

    exportPNG() {
        // Create a temporary high-res canvas
        const dpr = 2;
        const tempCanvas = document.createElement('canvas');
        const padding = 40;
        const w = this.sceneWidth * this.ppm * dpr + padding * 2;
        const h = this.sceneHeight * this.ppm * dpr + padding * 2;
        tempCanvas.width = w;
        tempCanvas.height = h;
        const ctx = tempCanvas.getContext('2d');

        // White background
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);

        // Scene border
        ctx.strokeStyle = '#cccccc';
        ctx.lineWidth = 2;
        ctx.strokeRect(padding, padding, w - padding * 2, h - padding * 2);

        // Grid
        const gridPx = this.gridSize * this.ppm * dpr;
        ctx.strokeStyle = 'rgba(0,0,0,0.06)';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        for (let x = padding; x <= w - padding; x += gridPx) {
            ctx.moveTo(x, padding);
            ctx.lineTo(x, h - padding);
        }
        for (let y = padding; y <= h - padding; y += gridPx) {
            ctx.moveTo(padding, y);
            ctx.lineTo(w - padding, y);
        }
        ctx.stroke();

        // Elements
        ctx.save();
        ctx.translate(padding, padding);
        ctx.scale(dpr, dpr);
        for (const element of this.elements) {
            if (element.hidden) continue;
            renderFurnitureOnCanvas(ctx, element, this.ppm, false, true);
        }
        ctx.restore();

        // Title
        ctx.fillStyle = '#333333';
        ctx.font = 'bold 16px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(document.getElementById('project-name').value, padding, padding - 12);

        // Scale info
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#888888';
        ctx.textAlign = 'right';
        ctx.fillText(`Échelle: 1px = ${(1/this.ppm).toFixed(3)}m | Grille: ${this.gridSize}m`, w - padding, padding - 12);

        // Download
        const link = document.createElement('a');
        link.download = `${document.getElementById('project-name').value.replace(/\s+/g, '_')}.png`;
        link.href = tempCanvas.toDataURL('image/png');
        link.click();
    }

    exportPDF() {
        // Simple PDF export using print
        // For a proper PDF we'd need jsPDF, but let's keep it dependency-free
        const tempCanvas = document.createElement('canvas');
        const dpr = 2;
        const padding = 40;
        const w = this.sceneWidth * this.ppm * dpr + padding * 2;
        const h = this.sceneHeight * this.ppm * dpr + padding * 2;
        tempCanvas.width = w;
        tempCanvas.height = h;
        const ctx = tempCanvas.getContext('2d');

        // White background
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = '#cccccc';
        ctx.lineWidth = 2;
        ctx.strokeRect(padding, padding, w - padding * 2, h - padding * 2);

        const gridPx = this.gridSize * this.ppm * dpr;
        ctx.strokeStyle = 'rgba(0,0,0,0.06)';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        for (let x = padding; x <= w - padding; x += gridPx) {
            ctx.moveTo(x, padding);
            ctx.lineTo(x, h - padding);
        }
        for (let y = padding; y <= h - padding; y += gridPx) {
            ctx.moveTo(padding, y);
            ctx.lineTo(w - padding, y);
        }
        ctx.stroke();

        ctx.save();
        ctx.translate(padding, padding);
        ctx.scale(dpr, dpr);
        for (const element of this.elements) {
            if (element.hidden) continue;
            renderFurnitureOnCanvas(ctx, element, this.ppm, false, true);
        }
        ctx.restore();

        ctx.fillStyle = '#333333';
        ctx.font = 'bold 16px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(document.getElementById('project-name').value, padding, padding - 12);

        // Open in new window for printing (safely escaped title)
        const imgData = tempCanvas.toDataURL('image/png');
        const printWin = window.open('', '_blank');
        if (!printWin) {
            alert('Veuillez autoriser les fenêtres pop-up pour exporter le PDF.');
            return;
        }
        const safeTitle = String(document.getElementById('project-name').value || 'Projet')
            .replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
        printWin.document.write(`
            <!DOCTYPE html>
            <html lang="fr">
            <head><meta charset="UTF-8"><title>${safeTitle} - ScenoPlan</title>
            <style>
                @page { size: landscape; margin: 1cm; }
                body { margin: 0; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
                img { max-width: 100%; max-height: 100vh; }
            </style>
            </head>
            <body><img src="${imgData}" onload="window.print()"></body>
            </html>
        `);
        printWin.document.close();
    }


    // ─── Serialization ─────────────────────────────────────────────

    serialize() {
        return JSON.stringify({
            version: 1,
            projectName: document.getElementById('project-name').value,
            sceneWidth: this.sceneWidth,
            sceneHeight: this.sceneHeight,
            gridSize: this.gridSize,
            elements: this.elements
        }, null, 2);
    }

    deserialize(json) {
        try {
            const data = JSON.parse(json);
            if (!data || typeof data !== 'object' || data.version !== 1) {
                throw new Error('Version incompatible');
            }
            if (!Array.isArray(data.elements)) {
                throw new Error('Format elements invalide');
            }

            const validElements = [];
            for (const raw of data.elements) {
                if (!raw || typeof raw !== 'object') continue;
                const x = Number(raw.x);
                const y = Number(raw.y);
                const w = Number(raw.width);
                const h = Number(raw.height);
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
                    continue;
                }
                const sanitized = {
                    ...raw,
                    x,
                    y,
                    width: w,
                    height: h,
                    rotation: Number.isFinite(Number(raw.rotation)) ? Number(raw.rotation) : 0,
                    opacity: Number.isFinite(Number(raw.opacity)) ? Math.max(0.05, Math.min(1, Number(raw.opacity))) : 1,
                    name: typeof raw.name === 'string' ? raw.name.slice(0, 120) : 'Élément',
                    color: typeof raw.color === 'string' ? raw.color.slice(0, 24) : '#5D7A99'
                };
                if (typeof raw.textContent === 'string') {
                    sanitized.textContent = raw.textContent.slice(0, 240);
                }
                validElements.push(sanitized);
            }

            const clamp = (v, min, max, def) => (Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : def);
            document.getElementById('project-name').value = typeof data.projectName === 'string'
                ? data.projectName.slice(0, 120)
                : 'Projet';
            this.sceneWidth = clamp(data.sceneWidth, 5, 250, 30);
            this.sceneHeight = clamp(data.sceneHeight, 5, 250, 20);
            this.gridSize = clamp(data.gridSize, 0.1, 10, 0.5);
            this.elements = validElements;
            this._nextId = this._computeMaxUid(this.elements) + 1;
            this.selectedElement = null;
            this.selectedElements = [];
            this.undoStack = [];
            this.redoStack = [];
            this.fitView();
            this.notifyElementsChange();
            return true;
        } catch (e) {
            console.error('Failed to load project:', e);
            if (typeof alert === 'function') {
                alert('Erreur lors du chargement du projet : fichier invalide.');
            }
            return false;
        }
    }

    clearAll() {
        this.saveUndoState();
        this.elements = [];
        this.selectedElement = null;
        this._nextId = 1;
        this.render();
        this.notifyElementsChange();
        if (this.onSelectionChange) this.onSelectionChange(null);
    }
}
