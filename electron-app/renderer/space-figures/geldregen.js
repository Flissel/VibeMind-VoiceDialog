/**
 * Figure "geldregen" (Sales): a small, calm rain of money. Coins and notes fall slowly from a soft
 * cloud, turning as they fall, and gather on a stack of coins that glows a little.
 *
 * make(THREE, color, kit) -> { group, tick(t) }; kit comes from space-models.js.
 */
(function (root) {
    'use strict';

    const TOP = 1.75;        // where coins and notes leave the cloud
    const BOTTOM = -1.55;    // where they reach the stack and start again

    function geldregen(THREE, color, kit) {
        const { GOLD, GREEN, CYAN } = kit.COLORS;
        const group = new THREE.Group();

        // the cloud: a few soft spheres in the colour of the space
        const cloud = kit.instanced(THREE, new THREE.SphereGeometry(0.5, 12, 8), kit.glowing(THREE, CYAN, 0.35, { transparent: true, opacity: 0.55 }),
            [[-0.55, 0, 0, 1], [0.05, 0.12, 0.1, 1.2], [0.6, 0, -0.05, 0.95], [0.1, -0.05, -0.35, 0.9]]
                .map(([x, y, z, s]) => ({ p: [x, TOP + 0.35 + y, z], s })));
        cloud.name = 'geldregen-wolke';
        group.add(cloud);

        // falling coins and notes: one instanced mesh each, placed anew every frame
        const coinCount = 12;
        const coins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.16, 0.035, 18),
            kit.glowing(THREE, GOLD, 0.55, { metalness: 0.7, roughness: 0.3 }), coinCount);
        coins.name = 'geldregen-muenzen';
        const noteCount = 6;
        const notes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.012, 0.22),
            kit.glowing(THREE, GREEN, 0.4, { side: THREE.DoubleSide }), noteCount);
        notes.name = 'geldregen-scheine';
        group.add(coins, notes);

        // the stack below: coins on top of each other, three small piles
        const piles = [[-0.35, 0.1, 5], [0.25, -0.15, 7], [0.05, 0.38, 3]];
        const stacked = [];
        for (const [x, z, n] of piles) for (let i = 0; i < n; i++) stacked.push({ p: [x + (kit.hash(i + x * 10) - 0.5) * 0.04, -1.9 + i * 0.045, z] });
        const stack = kit.instanced(THREE, new THREE.CylinderGeometry(0.16, 0.16, 0.04, 18),
            kit.glowing(THREE, GOLD, 0.3, { metalness: 0.7, roughness: 0.3 }), stacked);
        stack.name = 'geldregen-stapel';
        group.add(stack);

        kit.frame(THREE, group, color);

        // each falling piece: its column, its own speed and phase (fixed, no chance in the scene)
        const fall = (i, salt) => ({
            x: (kit.hash(i * 3 + salt) - 0.5) * 1.6,
            z: (kit.hash(i * 5 + salt + 1) - 0.5) * 1.2,
            speed: 0.32 + kit.hash(i * 7 + salt + 2) * 0.18,
            phase: kit.hash(i * 11 + salt + 3),
        });
        const coinFalls = Array.from({ length: coinCount }, (_, i) => fall(i, 0));
        const noteFalls = Array.from({ length: noteCount }, (_, i) => fall(i, 50));
        const place = new THREE.Object3D();
        const span = TOP - BOTTOM;

        function tick(t) {
            coinFalls.forEach((f, i) => {
                const k = (f.phase + t * f.speed / span) % 1;
                place.position.set(f.x, TOP - k * span, f.z);
                place.rotation.set(t * 2.4 + i, 0, Math.PI / 2 * 0.8);
                place.updateMatrix();
                coins.setMatrixAt(i, place.matrix);
            });
            noteFalls.forEach((f, i) => {
                const k = (f.phase + t * f.speed * 0.8 / span) % 1;   // notes float down slower, swaying
                place.position.set(f.x + Math.sin(t * 1.3 + i) * 0.25, TOP - k * span, f.z);
                place.rotation.set(Math.sin(t * 1.6 + i) * 0.6, t * 0.5 + i, Math.cos(t * 1.1 + i) * 0.4);
                place.updateMatrix();
                notes.setMatrixAt(i, place.matrix);
            });
            coins.instanceMatrix.needsUpdate = true;
            notes.instanceMatrix.needsUpdate = true;
            stack.material.emissiveIntensity = 0.25 + 0.12 * Math.sin(t * 1.5);
        }
        return { group, tick };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = geldregen;
    else (root.VibeSpaceFigures = root.VibeSpaceFigures || {}).geldregen = geldregen;
})(typeof window !== 'undefined' ? window : globalThis);
