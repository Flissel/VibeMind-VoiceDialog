/**
 * Figure "pinsel" (Marketing): a brush paints a curved stroke onto a round canvas, the sign for
 * creativity. The stroke grows behind the tip, rests a moment, and is painted anew; three blobs
 * of paint lie beside it.
 *
 * make(THREE, color, kit) -> { group, tick(t) }; kit comes from space-models.js.
 */
(function (root) {
    'use strict';

    const PAINT_S = 4;      // seconds to paint the stroke
    const REST_S = 1.5;     // the finished stroke stays, then it starts again

    function pinsel(THREE, color, kit) {
        const { PINK, VIOLET, CYAN, ORANGE, PAPER, STEEL } = kit.COLORS;
        const WOOD = 0x8a5a3c;
        const TILT = 1.0;                  // the canvas leans towards the viewer, so the stroke reads
        const group = new THREE.Group();

        // the painting: canvas, stroke and blobs lie in its own plane (local y = up from the canvas)
        const painting = new THREE.Group();
        painting.position.set(0, -0.65, -0.3);
        painting.rotation.x = TILT;
        const canvas = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.08, 40), kit.glowing(THREE, PAPER, 0.18));
        canvas.name = 'pinsel-leinwand';
        painting.add(canvas);

        // the stroke: a flat tube along a soft S, drawn up to where the brush is
        const curve = new THREE.CatmullRomCurve3([[-1.0, 0.25], [-0.55, -0.45], [0, 0.05], [0.5, 0.45], [1.0, -0.2]]
            .map(([x, z]) => new THREE.Vector3(x, 0, z)));
        const SEGMENTS = 48, RADIAL = 6;
        const strokeGeometry = new THREE.TubeGeometry(curve, SEGMENTS, 0.14, RADIAL, false);
        strokeGeometry.scale(1, 0.35, 1);
        strokeGeometry.translate(0, 0.07, 0);                       // on the canvas
        const stroke = new THREE.Mesh(strokeGeometry, kit.glowing(THREE, PINK, 0.7));
        stroke.name = 'pinsel-strich';
        const strokeIndices = strokeGeometry.index.count;
        painting.add(stroke);

        // blobs of paint beside the stroke: flattened spheres, one instanced mesh, coloured per blob
        const blobs = kit.instanced(THREE, new THREE.SphereGeometry(0.22, 12, 8).scale(1, 0.4, 1), kit.glowing(THREE, 0xffffff, 0.08),
            [[-0.8, -0.85, VIOLET, 1], [0.85, 0.7, CYAN, 0.85], [-0.25, 0.95, ORANGE, 0.75]]
                .map(([x, z, c, s]) => ({ p: [x, 0.06, z], s, c })));
        blobs.name = 'pinsel-kleckse';
        painting.add(blobs);
        group.add(painting);

        // the brush: handle, metal ferrule, bristles with paint at the tip; it follows the stroke
        const brush = new THREE.Group();
        brush.name = 'pinsel-pinsel';
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 1.9, 12), kit.glowing(THREE, WOOD, 0.2));
        handle.position.y = 1.45;
        const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.17, 0.4, 14), kit.glowing(THREE, STEEL, 0.3, { metalness: 0.7, roughness: 0.3 }));
        ferrule.position.y = 0.38;
        const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 14), kit.glowing(THREE, PAPER, 0.25));
        bristles.rotation.x = Math.PI;      // the point down
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.25, 12), kit.glowing(THREE, PINK, 0.8));
        tip.rotation.x = Math.PI;
        tip.position.y = -0.17;
        brush.add(handle, ferrule, bristles, tip);
        group.add(brush);

        kit.frame(THREE, group, color);

        painting.updateMatrix();
        const at = new THREE.Vector3();
        const normal = new THREE.Vector3(0, Math.cos(TILT), Math.sin(TILT));   // up from the canvas, in the group
        function tick(t) {
            const cycle = (t % (PAINT_S + REST_S));
            const k = Math.min(1, cycle / PAINT_S);
            // whole quads of the tube only: segments painted so far
            const painted = Math.max(1, Math.round(k * SEGMENTS));
            stroke.geometry.setDrawRange(0, Math.min(strokeIndices, painted * RADIAL * 6));
            curve.getPointAt(k, at).applyMatrix4(painting.matrix);
            const lift = cycle > PAINT_S ? Math.min(0.6, (cycle - PAINT_S) * 0.8) : 0;   // lifted while the stroke rests
            brush.position.copy(at).addScaledVector(normal, 0.38 + lift);
            brush.rotation.set(TILT + 0.2 * Math.cos(t * 0.9), 0, -0.35 + 0.1 * Math.sin(t * 1.4));
        }
        return { group, tick };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = pinsel;
    else (root.VibeSpaceFigures = root.VibeSpaceFigures || {}).pinsel = pinsel;
})(typeof window !== 'undefined' ? window : globalThis);
