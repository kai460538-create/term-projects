// collision.js —— 球体与静态几何的碰撞
//
// 本项目的碰撞只做两件事：球 vs AABB（撞障碍）、球是否还站在地板上（踩空）。
// 都用「球心到盒子的最近点距离」这一条公式，教材里属于包围球/包围盒的组合用法。

(function (RS) {
    "use strict";

    /**
     * 球心到 AABB 的最近点距离。
     * @returns {null|{normal:number[], depth:number, point:number[]}}
     *          命中时返回推出法线与穿透深度，法线用于碎片飞散方向与击退。
     */
    function sphereAabb(cx, cy, cz, radius, box) {
        const px = Math.max(box.x0, Math.min(cx, box.x1));
        const py = Math.max(box.y0, Math.min(cy, box.y1));
        const pz = Math.max(box.z0, Math.min(cz, box.z1));
        const dx = cx - px, dy = cy - py, dz = cz - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > radius * radius) return null;

        let nx, ny, nz;
        const d = Math.sqrt(d2);
        if (d > 1e-6) {
            nx = dx / d; ny = dy / d; nz = dz / d;
        } else {
            // 球心已经在盒子内部：沿最浅的那个轴推出去
            const ox = Math.min(cx - box.x0, box.x1 - cx);
            const oy = Math.min(cy - box.y0, box.y1 - cy);
            const oz = Math.min(cz - box.z0, box.z1 - cz);
            if (ox <= oy && ox <= oz) { nx = cx < (box.x0 + box.x1) / 2 ? -1 : 1; ny = 0; nz = 0; }
            else if (oy <= oz) { nx = 0; ny = cy < (box.y0 + box.y1) / 2 ? -1 : 1; nz = 0; }
            else { nx = 0; ny = 0; nz = cz < (box.z0 + box.z1) / 2 ? -1 : 1; }
        }
        return {
            normal: [nx, ny, nz],
            depth: radius - d,
            point: [px, py, pz]
        };
    }

    /** 只做粗筛：先按 z 距离剔除远处的盒子，再做精确判定。 */
    function findHit(solids, cx, cy, cz, radius) {
        const reach = radius + 1.2;
        for (let i = 0; i < solids.length; i++) {
            const b = solids[i];
            if (cz + reach < b.z0 || cz - reach > b.z1) continue;
            if (cx + reach < b.x0 || cx - reach > b.x1) continue;
            const hit = sphereAabb(cx, cy, cz, radius, b);
            if (hit) return hit;
        }
        return null;
    }

    RS.Collision = {
        sphereAabb: sphereAabb,
        findHit: findHit
    };

})(window.RS = window.RS || {});