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
        const group = new THREE.Group();

        const canvas = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.08, 40), kit.glowing(THREE, PAPER, 0.18));
        canvas.name = 'pinsel-leinwand';
        canvas.position.y = -1.9;
        group.add(canvas);

        // the stroke: a flat tube along a soft S on the canvas, drawn up to where the brush is
        const curve = new THREE.CatmullRomCurve3([[-1.15, 0.3], [-0.6, -0.45], [0, 0.05], [0.55, 0.5], [1.1, -0.2]]
            .map(([x, z]) => new THREE.Vector3(x, -1.82, z)));
        const SEGMENTS = 48, RADIAL = 6;
        const strokeGeometry = new THREE.TubeGeometry(curve, SEGMENTS, 0.09, RADIAL, false);
        strokeGeometry.scale(1, 0.35, 1);
        strokeGeometry.translate(0, -1.82 * (1 - 0.35), 0);          // keep it on the canvas after flattening
        const stroke = new THREE.Mesh(strokeGeometry, kit.glowing(THREE, PINK, 0.6));
        stroke.name = 'pinsel-strich';
        const strokeIndices = strokeGeometry.index.count;
        group.add(stroke);

        // blobs of paint beside the stroke: flattened spheres, one instanced mesh, coloured per blob
        const blobs = kit.instanced(THREE, new THREE.SphereGeometry(0.2, 12, 8).scale(1, 0.4, 1), kit.glowing(THREE, 0xffffff, 0.45),
            [[-0.9, -0.85, VIOLET, 1], [0.95, 0.75, CYAN, 0.85], [-0.2, 1.0, ORANGE, 0.75]]
                .map(([x, z, c, s]) => ({ p: [x, -1.84, z], s, c })));
        blobs.name = 'pinsel-kleckse';
        group.add(blobs);

        // the brush: handle, metal ferrule, bristles with paint at the tip; it leans and follows the stroke
        const brush = new THREE.Group();
        brush.name = 'pinsel-pinsel';
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 2.0, 12), kit.glowing(THREE, WOOD, 0.15));
        handle.position.y = 1.55;
        const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.35, 14), kit.glowing(THREE, STEEL, 0.25, { metalness: 0.7, roughness: 0.3 }));
        ferrule.position.y = 0.42;
        const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.5, 14), kit.glowing(THREE, PAPER, 0.2));
        bristles.rotation.x = Math.PI;      // the point down
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 12), kit.glowing(THREE, PINK, 0.7));
        tip.rotation.x = Math.PI;
        tip.position.y = -0.14;
        brush.add(handle, ferrule, bristles, tip);
        group.add(brush);

        kit.frame(THREE, group, color);

        const at = new THREE.Vector3();
        function tick(t) {
            const cycle = (t % (PAINT_S + REST_S));
            const k = Math.min(1, cycle / PAINT_S);
            // whole quads of the tube only: segments painted so far
            const painted = Math.max(1, Math.round(k * SEGMENTS));
            stroke.geometry.setDrawRange(0, Math.min(strokeIndices, painted * RADIAL * 6));
            curve.getPointAt(k, at);
            const lift = cycle > PAINT_S ? Math.min(0.6, (cycle - PAINT_S) * 0.8) : 0;   // lifted while the stroke rests
            brush.position.set(at.x, at.y + 0.3 + lift, at.z);
            brush.rotation.set(0.25 * Math.cos(t * 0.9), 0, -0.45 + 0.1 * Math.sin(t * 1.4));
        }
        return { group, tick };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = pinsel;
    else (root.VibeSpaceFigures = root.VibeSpaceFigures || {}).pinsel = pinsel;
})(typeof window !== 'undefined' ? window : globalThis);
