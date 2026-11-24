/**
 * Figure "datentresor" (Rowboat, business data): a filing cabinet as a data vault. Its four drawers
 * light up in turn; the lit one slides out a little and small data cards rise from it and fade.
 *
 * make(THREE, color, kit) -> { group, tick(t) }; kit comes from space-models.js. Rowboat is a space
 * of the scene itself (multiverse.js), not a gate; it builds this figure in createRoarbootSpace().
 */
(function (root) {
    'use strict';

    const DRAWERS = 4;
    const TURN_S = 2.2;        // seconds per drawer
    const CARDS = 6;

    function datentresor(THREE, color, kit) {
        const { STEEL, DARK } = kit.COLORS;
        const group = new THREE.Group();

        const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.6, 1.3), kit.glowing(THREE, DARK, 0.12, { metalness: 0.55, roughness: 0.35 }));
        body.name = 'datentresor-schrank';
        body.position.y = -0.6;
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.42), kit.glowing(THREE, color, 0.35, { metalness: 0.5 }));
        top.position.y = 0.74;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.14, 1.42), kit.glowing(THREE, STEEL, 0.1, { metalness: 0.6 }));
        plinth.position.y = -1.95;
        group.add(body, top, plinth);

        // drawers: front, handle and a glowing label strip each; the strip carries the colour
        const drawers = new THREE.Group();
        drawers.name = 'datentresor-schubladen';
        const strips = [];
        for (let i = 0; i < DRAWERS; i++) {
            const drawer = new THREE.Group();
            drawer.position.set(0, 0.35 - i * 0.6, 0.66);
            const front = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.5, 0.06), kit.glowing(THREE, STEEL, 0.12, { metalness: 0.6, roughness: 0.3 }));
            const handle = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.06), kit.glowing(THREE, STEEL, 0.3, { metalness: 0.8 }));
            handle.position.set(0, -0.08, 0.05);
            const strip = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.02), kit.glowing(THREE, color, 0.3));
            strip.position.set(0, 0.12, 0.04);
            drawer.add(front, handle, strip);
            drawers.add(drawer);
            strips.push(strip);
        }
        group.add(drawers);

        // data cards rising from the open drawer: one instanced mesh, additive so they fade softly
        const cards = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.02, 0.24), kit.additive(THREE, color, 0.55), CARDS);
        cards.name = 'datentresor-daten';
        group.add(cards);

        kit.frame(THREE, group, color);

        const place = new THREE.Object3D();
        function tick(t) {
            const open = Math.floor(t / TURN_S) % DRAWERS;
            const k = (t % TURN_S) / TURN_S;                       // 0..1 within the turn of this drawer
            const out = Math.sin(Math.PI * k) * 0.35;               // out and back in
            drawers.children.forEach((drawer, i) => {
                drawer.position.z = 0.66 + (i === open ? out : 0);
                strips[i].material.emissiveIntensity = i === open ? 0.6 + 0.8 * Math.sin(Math.PI * k) : 0.25;
            });
            const from = drawers.children[open].position;
            for (let c = 0; c < CARDS; c++) {
                const rise = ((k + c / CARDS) % 1);
                place.position.set((kit.hash(c) - 0.5) * 0.7, from.y + 0.2 + rise * 2.1, from.z + 0.15 + (kit.hash(c + 9) - 0.5) * 0.3);
                place.rotation.set(0.3, t * 0.8 + c, 0.15);
                place.scale.setScalar(1 - rise * 0.6);
                place.updateMatrix();
                cards.setMatrixAt(c, place.matrix);
            }
            cards.instanceMatrix.needsUpdate = true;
        }
        return { group, tick };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = datentresor;
    else (root.VibeSpaceFigures = root.VibeSpaceFigures || {}).datentresor = datentresor;
})(typeof window !== 'undefined' ? window : globalThis);
