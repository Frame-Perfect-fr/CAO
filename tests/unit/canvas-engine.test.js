const path = require('path');
const { pathToFileURL } = require('url');

function installCanvasMockGlobals() {
    const fakeCtx = {
        save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
        setTransform() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
        arc() {}, ellipse() {}, rect() {}, fill() {}, stroke() {}, strokeRect() {},
        fillRect() {}, clearRect() {}, fillText() {}, strokeText() {},
        setLineDash() {}, clip() {}, quadraticCurveTo() {}, bezierCurveTo() {},
        measureText: () => ({ width: 40 }),
        drawImage() {}
    };

    const fakeCanvas = {
        width: 1200,
        height: 800,
        style: {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
        getContext: () => fakeCtx,
        addEventListener() {},
        removeEventListener() {}
    };

    const fakeContainer = {
        clientWidth: 1200,
        clientHeight: 800,
        className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        appendChild() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
        addEventListener() {}
    };

    global.document = {
        body: {},
        getElementById: (id) => {
            if (id === 'plan-canvas') return fakeCanvas;
            if (id === 'canvas-container') return fakeContainer;
            return {
                value: id === 'project-name' ? 'Mon Projet' : '30',
                style: {},
                textContent: '',
                classList: { add() {}, remove() {}, toggle() {} },
                addEventListener() {}
            };
        },
        querySelectorAll: () => [],
        createElement: () => ({
            width: 100, height: 100,
            getContext: () => fakeCtx,
            toDataURL: () => 'data:image/png;base64,mock'
        })
    };

    global.window = {
        devicePixelRatio: 1,
        addEventListener() {},
        removeEventListener() {},
        getComputedStyle: () => ({ getPropertyValue: () => '#181b22' })
    };
    global.getComputedStyle = () => ({ getPropertyValue: () => '#181b22' });
}

registerAsyncSuite(async () => {
    const canvasUrl = pathToFileURL(path.join(__dirname, '..', '..', 'src', 'canvas', 'index.js')).href;
    const { CanvasEngine, auditERPLayout, extractNammPosts } = await import(canvasUrl);

    function createEngineInstance() {
        installCanvasMockGlobals();
        return new CanvasEngine('plan-canvas', 'canvas-container');
    }

    describe('Moteur Canvas 2D & Logique Métier', () => {
        test('Initialisation correcte de CanvasEngine', () => {
            const engine = createEngineInstance();
            assert.ok(engine, 'L instance CanvasEngine doit être créée');
            assert.strictEqual(engine.sceneWidth, 30);
            assert.strictEqual(engine.sceneHeight, 20);
            assert.strictEqual(engine.elements.length, 0);
        });

        test('Ajout, duplication et suppression d éléments (CRUD)', () => {
            const engine = createEngineInstance();

            const template = { id: 'table', name: 'Table Régie', width: 2, height: 1, color: '#333333', shape: 'rect' };
            const el = engine.addElement(template, 5, 5);
            assert.strictEqual(engine.elements.length, 1);
            assert.strictEqual(el.name, 'Table Régie');

            const dup = engine.duplicateElement(el);
            assert.strictEqual(engine.elements.length, 2);
            assert.ok(dup.uid !== el.uid, 'Le duplicata doit avoir un UID unique');
            assert.strictEqual(dup.x, el.x + 0.5);

            engine.removeElement(dup);
            assert.strictEqual(engine.elements.length, 1);
            engine.removeElement(el);
            assert.strictEqual(engine.elements.length, 0);
        });

        test('Gestion des calques : masquage, verrouillage, ordre et centrage', () => {
            const engine = createEngineInstance();
            const template1 = { id: 'chair-1', name: 'A-1', width: 0.45, height: 0.45, color: '#4A607A', shape: 'chair' };
            const template2 = { id: 'chair-2', name: 'A-2', width: 0.45, height: 0.45, color: '#4A607A', shape: 'chair' };
            const el1 = engine.addElement(template1, 2, 2);
            const el2 = engine.addElement(template2, 3, 2);

            engine.setElementHidden(el1, true);
            assert.strictEqual(el1.hidden, true);
            assert.strictEqual(engine.hitTest(2.2, 2.2), null, 'Un élément masqué ne doit pas être cliquable');

            engine.setElementLocked(el2, true);
            assert.strictEqual(el2.locked, true);

            assert.strictEqual(engine.elements[0], el1);
            assert.strictEqual(engine.elements[1], el2);
            engine.moveElementLayer(el1, 1);
            assert.strictEqual(engine.elements[0], el2);
            assert.strictEqual(engine.elements[1], el1);

            engine.panToElement(el2);
            assert.ok(typeof engine.panX === 'number' && !isNaN(engine.panX));
        });

        test('Undo / Redo restaure fidèlement l état', () => {
            const engine = createEngineInstance();
            const t = { id: 'chair', name: 'Chaise 1', width: 0.45, height: 0.45, color: '#4A607A', shape: 'chair' };

            engine.addElement(t, 2, 2);
            assert.strictEqual(engine.elements.length, 1);

            engine.addElement(t, 4, 4);
            assert.strictEqual(engine.elements.length, 2);

            engine.undo();
            assert.strictEqual(engine.elements.length, 1);

            engine.redo();
            assert.strictEqual(engine.elements.length, 2);
        });

        test('Générateur automatique de rangées de chaises (Parterre)', () => {
            const engine = createEngineInstance();

            const result = engine.generateChairBlock({
                rows: 4,
                seatsPerRow: 6,
                hasAisle: true,
                aisleWidth: 1.40,
                numberSeats: true
            });

            assert.strictEqual(result.totalChairs, 24, '4 rangées de 6 = 24 chaises');
            assert.strictEqual(engine.elements.length, 24);

            const chair1 = engine.elements[0];
            const chair6 = engine.elements[5];
            const chair7 = engine.elements[6];
            assert.strictEqual(chair1.name, 'A-1');
            assert.strictEqual(chair6.name, 'A-6');
            assert.strictEqual(chair7.name, 'B-1');

            engine.undo();
            assert.strictEqual(engine.elements.length, 0, 'Undo atomique doit retirer les 24 chaises d un coup');
        });

        test('Sérialisation et désérialisation JSON', () => {
            const engine = createEngineInstance();
            engine.addElement({ id: 'scene', name: 'Scène 6x4', width: 6, height: 4, color: '#2C3E50', shape: 'rect' }, 10, 5);

            const json = engine.serialize();
            assert.ok(json.includes('Scène 6x4'));

            const newInstance = createEngineInstance();
            const success = newInstance.deserialize(json);
            assert.strictEqual(success, true);
            assert.strictEqual(newInstance.elements.length, 1);
            assert.strictEqual(newInstance.elements[0].name, 'Scène 6x4');
        });

        test('Nomenclature & Inventaire Matériel (getBOMInventory)', () => {
            const engine = createEngineInstance();

            for (let i = 0; i < 10; i++) {
                engine.addElement({ id: 'chair', name: `A-${i+1}`, category: 'chairs', shape: 'chair', width: 0.45, height: 0.45, color: '#4A607A' }, i, 2);
            }
            engine.addElement({ id: 'table-rect-6', name: 'Table 1', category: 'tables', shape: 'rect', width: 2, height: 1, seats: 6, color: '#888888' }, 2, 5);
            engine.addElement({ id: 'table-rect-6', name: 'Table 2', category: 'tables', shape: 'rect', width: 2, height: 1, seats: 6, color: '#888888' }, 5, 5);
            engine.addElement({ id: 'barrier-vauban', name: 'Barrière Vauban', category: 'deco', shape: 'barrier', width: 2.5, height: 0.5, isWall: false, color: '#aaaaaa' }, 0, 10);
            engine.addElement({ id: 'par-stand', name: 'Projecteur PAR', category: 'tech', shape: 'stand', width: 0.8, height: 0.8, color: '#333333' }, 0, 0);

            const bom = engine.getBOMInventory();

            assert.strictEqual(bom.totalItems, 14, '10 chaises + 2 tables + 1 barrière + 1 projecteur = 14');
            assert.strictEqual(bom.totalSeats, 22, '10 chaises + 2 x 6 places sur tables = 22');
            assert.strictEqual(bom.totalLinear, 2.5, 'Linéaire barrière = 2.5m');
            assert.isAbove(bom.totalOccupiedArea, 5, 'Surface occupée positive');
            assert.isAbove(bom.freeArea, 500, 'Surface libre calculée');

            const chairGroup = bom.items.find(i => i.id === 'chair');
            assert.ok(chairGroup, 'Groupe de chaises présent');
            assert.strictEqual(chairGroup.count, 10);

            const tableGroup = bom.items.find(i => i.id === 'table-rect-6');
            assert.ok(tableGroup, 'Groupe de tables présent');
            assert.strictEqual(tableGroup.count, 2);
        });

        test('Export CSV de la Nomenclature avec encodage UTF-8 BOM', () => {
            const engine = createEngineInstance();
            engine.addElement({ id: 'chair', name: 'Chaise VIP', category: 'chairs', shape: 'chair', width: 0.45, height: 0.45, color: '#4A607A' }, 2, 2);

            const csv = engine.exportBOMCSV();
            assert.ok(csv.startsWith('\uFEFF'), 'Doit démarrer par le BOM UTF-8 pour Excel');
            assert.ok(csv.includes('Nomenclature Matériel'), 'En-tête présent');
            assert.ok(csv.includes('Chaise VIP') || csv.includes('chair'), 'Élément listé dans le CSV');
        });

        test('Zone polygonale non rectangulaire (L-shape), hit-test, duplication et sérialisation', () => {
            const engine = createEngineInstance();
            engine.setTool('polygon-zone');
            engine.isDrawingPolygonZone = true;
            engine.polygonPoints = [
                { x: 2, y: 2 },
                { x: 4, y: 2 },
                { x: 4, y: 4 },
                { x: 6, y: 4 },
                { x: 6, y: 6 },
                { x: 2, y: 6 }
            ];

            const zone = engine.finishPolygonZone();
            assert.ok(zone, 'La zone polygonale doit être créée');
            assert.strictEqual(zone.shape, 'polygon');
            assert.strictEqual(zone.isZone, true);
            assert.strictEqual(zone.x, 2);
            assert.strictEqual(zone.y, 2);
            assert.strictEqual(zone.width, 4);
            assert.strictEqual(zone.height, 4);
            assert.strictEqual(zone.points.length, 6);
            assert.strictEqual(zone.name, 'Zone 12m²');

            assert.strictEqual(engine.hitTest(3, 5), zone, 'Un point dans la forme en L doit toucher la zone');
            assert.strictEqual(engine.hitTest(5, 3), null, 'Un point dans la découpe vide ne doit pas toucher la zone');

            const dup = engine.duplicateElement(zone);
            assert.ok(dup, 'La duplication doit réussir');
            assert.ok(dup.points !== zone.points, 'Les points dupliqués doivent être clonés indépendamment');
            assert.strictEqual(dup.points.length, 6);

            const json = engine.serialize();
            engine.clearAll();
            assert.strictEqual(engine.deserialize(json), true);
            assert.strictEqual(engine.elements.length, 2);
            assert.strictEqual(engine.elements[0].shape, 'polygon');
            assert.strictEqual(engine.elements[0].points.length, 6);
        });

        test('freeArea BOM exclut zones/tapis/textes et calcule le bilan électrique & CSV sécurisé', () => {
            const engine = createEngineInstance();
            engine.addElement({ id: 'zone', name: 'Zone Libre', isZone: true, category: 'zone', shape: 'carpet', width: 20, height: 15, color: '#6c8cff' }, 10, 10);
            engine.addElement({ id: 'setup-gamer', name: '=Poste 01 "VIP"', category: 'tech', shape: 'computer', width: 1.2, height: 0.7, powerWatts: 750, color: '#141720' }, 5, 5);
            engine.addElement({ id: 'tv-stand-switch', name: 'Poste 02 Switch', category: 'tech', shape: 'tv-switch', width: 1.4, height: 0.55, powerWatts: 220, color: '#1e222b' }, 8, 5);

            const bom = engine.getBOMInventory();
            assert.ok(bom.freeArea > 595, `La zone 20x15 ne doit pas réduire freeArea (obtenu ${bom.freeArea})`);
            assert.strictEqual(bom.totalPowerWatts, 970);
            assert.strictEqual(bom.circuits16A, 1);

            const csv = engine.exportBOMCSV();
            assert.ok(csv.includes('""VIP""'), 'Les guillemets doivent être doublés dans le CSV');
            assert.ok(csv.includes("\"'=Poste 01"), 'Les formules CSV (=, +, -, @) doivent être neutralisées');

            const nammExport = extractNammPosts(engine.elements);
            assert.strictEqual(nammExport.totalPosts, 2);
            assert.strictEqual(nammExport.posts[1].label, 'Poste 02 Switch');
        });

        test('Redimensionnement d un élément pivoté 90° préserve les dimensions locales', () => {
            const engine = createEngineInstance();
            const wall = engine.addElement({ id: 'wall', name: 'Mur', isWall: true, shape: 'rect', width: 4, height: 0.2, color: '#9A9AAA' }, 10, 10);
            wall.rotation = 90;
            engine.selectElement(wall);
            engine.resizeHandle = 5; // right-center (local +width)
            engine._resizeOriginal = { x: wall.x, y: wall.y, width: wall.width, height: wall.height, rotation: 90 };

            // Local right-center on 90° element corresponds to +Y in world space
            const centerWorld = { x: wall.x + wall.width / 2, y: wall.y + wall.height / 2 };
            const targetWorld = { x: centerWorld.x, y: centerWorld.y + 3.0 };
            const targetScreen = engine.sceneToScreen(targetWorld.x, targetWorld.y);

            engine.snapToGrid = false;
            engine.performResize(targetScreen.x, targetScreen.y, false);
            assert.ok(Math.abs(wall.width - 5.0) < 0.05, `La largeur locale doit passer de 4m à 5m (obtenu ${wall.width})`);
            assert.ok(Math.abs(wall.height - 0.2) < 0.05, `L épaisseur locale doit rester 0.2m (obtenu ${wall.height})`);
        });

        test('Groupement, câblage linéaire et calibration 2 points', () => {
            const engine = createEngineInstance();
            const a = engine.addElement({ id: 'chair', name: 'C1', width: 0.45, height: 0.45, shape: 'chair', color: '#4A607A' }, 2, 2);
            const b = engine.addElement({ id: 'chair', name: 'C2', width: 0.45, height: 0.45, shape: 'chair', color: '#4A607A' }, 3, 2);
            engine.selectElement(a, false);
            engine.selectElement(b, true);
            const gid = engine.groupSelection();
            assert.ok(gid && a.groupId === gid && b.groupId === gid);
            assert.strictEqual(engine.ungroupSelection(), true);
            assert.strictEqual(a.groupId, undefined);

            engine.setTool('cable');
            engine.cableKind = 'DMX';
            engine.isDrawingCable = true;
            engine.cablePoints = [{ x: 1, y: 1 }, { x: 4, y: 1 }, { x: 4, y: 5 }];
            const cable = engine.finishCable();
            assert.strictEqual(cable.shape, 'cable');
            assert.strictEqual(engine.getBOMInventory().totalCableLinear, 7);

            const bg = engine.setBackgroundImage('data:image/png;base64,abc', 1000, 500);
            assert.strictEqual(bg.width, 30);
            assert.strictEqual(engine.calibrateBackground({ x: 0, y: 0 }, { x: 2, y: 0 }, 4), true);
            assert.strictEqual(engine.backgroundImage.width, 60);
        });

        test('Audit ERP (Art. AM 18 > 16 chaises, sortie bloquée, PMR) et validation stricte deserialize', () => {
            const engine = createEngineInstance();
            engine.generateChairBlock({ rows: 2, seatsPerRow: 20, hasAisle: false, rotation: 180 });
            engine.addElement({ id: 'exit-sign', name: 'Sortie', shape: 'iso-sign', width: 0.6, height: 0.2, color: '#22BB44' }, 1, 1);
            engine.addElement({ id: 'table-rect-6', name: 'Obstacle', shape: 'rect', width: 1.8, height: 0.8, color: '#8B7355' }, 1, 1.4);

            const bom = engine.getBOMInventory();
            const audit = auditERPLayout(engine.elements, bom);
            assert.strictEqual(audit.status, 'error');
            assert.ok(audit.findings.some(f => f.code === 'ERP_AM18'));
            assert.ok(audit.findings.some(f => f.code === 'ERP_EXIT_BLOCKED'));

            assert.strictEqual(engine.deserialize('{"version":1,"elements":[{"x":"bad"}]}'), true);
            assert.strictEqual(engine.elements.length, 0, 'Un élément corrompu sans dimensions valides doit être ignoré');
            assert.strictEqual(engine.deserialize('{invalid'), false);
        });
    });
});
