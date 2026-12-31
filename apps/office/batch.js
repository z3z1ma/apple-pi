import { Mesh, Matrix4, mergeGeometries } from "./graphics.js";

// Collapse rigid assemblies in their own coordinate system. Don't merge across
// shadow layers, vertex layouts or transparency/render-order boundaries.
export function batch(group) {
  const buckets = new Map();
  group.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(group.matrixWorld).invert();
  group.traverse((m) => {
    if (!m.isMesh || Array.isArray(m.material) || m.isInstancedMesh) return;
    const key = [
      m.material.uuid,
      m.castShadow,
      m.receiveShadow,
      m.renderOrder,
      ...Object.keys(m.geometry.attributes).sort(),
    ].join(":");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(m);
  });
  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const pieces = meshes.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      return g.applyMatrix4(new Matrix4().multiplyMatrices(inverse, m.matrixWorld));
    });
    const first = meshes[0],
      mesh = new Mesh(mergeGeometries(pieces), first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    for (const m of meshes) m.removeFromParent();
    group.add(mesh);
  }
  return group;
}
