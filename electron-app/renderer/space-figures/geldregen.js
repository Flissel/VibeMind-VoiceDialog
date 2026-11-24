/**
 * Figure "geldregen" (Sales): a small, calm rain of bank notes. Notes float down from a soft cloud,
 * fluttering and turning as they fall; a few that have landed lie on the ground below.
 *
 * make(THREE, color, kit) -> { group, tick(t) }; kit comes from space-models.js.
 */
(function (root) {
    'use strict';

    const TOP = 1.75;        // where the notes leave the cloud
    const BOTTOM = -1.7;     // where they reach the ground and start again
    const FALLING = 16;

    function geldregen(THREE, color, kit) {
        const { GREEN, CYAN } = kit.COLORS;
        const NOTE = 0x8fd18a;
        const group = new THREE.Group();

        // the cloud: a few soft spheres in the colour of the space
        const cloud = kit.instanced(THREE, new THREE.SphereGeometry(0.5, 12, 8), kit.glowing(THREE, CYAN, 0.35, { transparent: true, opacity: 0.55 }),
            [[-0.55, 0, 0, 1], [0.05, 0.12, 0.1, 1.2], [0.6, 0, -0.05, 0.95], [0.1, -0.05, -0.35, 0.9]]
                .map(([x, y, z, s]) => ({ p: [x, TOP + 0.35 + y, z], s })));
        cloud.name = 'geldregen-wolke';
        group.add(cloud);

        // a note: a thin sheet with a darker band in the middle (two boxes, merged into one instanced mesh each)
        const sheet = new THREE.BoxGeometry(0.46, 0.012, 0.24);
        const band = new THREE.BoxGeometry(0.12, 0.016, 0.24);
        const paper = kit.glowing(THREE, NOTE, 0.4, { side: THREE.DoubleSide });
        const ink = kit.glowing(THREE, GREEN, 0.25);

        const notes = new THREE.InstancedMesh(sheet, paper, FALLING);
        notes.name = 'geldregen-scheine';
        const bands = new THREE.InstancedMesh(band, ink, FALLING);
        group.add(notes, bands);

        // landed notes: lying flat, a little turned, some overlapping
        const landed = [[-0.5, 0.2, 0.4], [0.35, -0.25, 1.9], [0.05, 0.45, 2.8], [-0.2, -0.45, 1.1], [0.7, 0.3, 0.2], [-0.8, -0.1, 2.3], [0.25, 0.05, 0.9]]
            .map(([x, z, r], i) => ({ p: [x, -1.94 + i * 0.004, z], r: [0, r, 0] }));
        const ground = kit.instanced(THREE, sheet, paper, landed);
        ground.name = 'geldregen-gelandet';
        const groundBands = kit.instanced(THREE, band, ink, landed.map((one) => ({ ...one, p: [one.p[0], one.p[1] + 0.002, one.p[2]] })));
        group.add(ground, groundBands);

        kit.frame(THREE, group, color);

        // each falling note: its column, its own speed and phase (fixed, no chance in the scene)
        const falls = Array.from({ length: FALLING }, (_, i) => ({
            x: (kit.hash(i * 3) - 0.5) * 1.7,
            z: (kit.hash(i * 5 + 1) - 0.5) * 1.3,
            speed: 0.22 + kit.hash(i * 7 + 2) * 0.14,
            phase: kit.hash(i * 11 + 3),
        }));
        const place = new THREE.Object3D();
        const span = TOP - BOTTOM;

        function tick(t) {
            falls.forEach((f, i) => {
                const k = (f.phase + t * f.speed / span) % 1;
                // flutter: swaying sideways, tipping to and fro, turning slowly
                place.position.set(f.x + Math.sin(t * 1.3 + i) * 0.22, TOP - k * span, f.z + Math.cos(t * 0.9 + i) * 0.12);
                place.rotation.set(Math.sin(t * 2.1 + i) * 0.7, t * 0.6 + i, Math.cos(t * 1.7 + i * 1.3) * 0.5);
                place.updateMatrix();
                notes.setMatrixAt(i, place.matrix);
                bands.setMatrixAt(i, place.matrix);
            });
            notes.instanceMatrix.needsUpdate = true;
            bands.instanceMatrix.needsUpdate = true;
        }
        return { group, tick };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = geldregen;
    else (root.VibeSpaceFigures = root.VibeSpaceFigures || {}).geldregen = geldregen;
})(typeof window !== 'undefined' ? window : globalThis);
