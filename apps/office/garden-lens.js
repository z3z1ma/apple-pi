// On a shoulder camera the downhill verge can lie between the lens and
// the walker. Dissolve nearby foliage in screen space; its shadow stays put.
function clearLens(shader, near = 0.54, far = 1.15) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <alphatest_fragment>",
    `#include <alphatest_fragment>
    if (vViewPosition.z < ${far}) {
      float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
      if (grain >= smoothstep(${near},${far},vViewPosition.z)) discard;
    }`,
  );
}
export function foliage(group, stones = false) {
  for (const mesh of group.children) {
    if (!mesh.isInstancedMesh || !mesh.material.isMeshLambertMaterial) continue;
    const pebble = stones && mesh.geometry.type === "IcosahedronGeometry";
    if (!mesh.material.alphaTest && !pebble) continue;
    mesh.material = mesh.material.clone();
    mesh.material.onBeforeCompile = pebble ? (shader) => clearLens(shader, 0.09, 0.32) : (shader) => clearLens(shader);
  }
}
