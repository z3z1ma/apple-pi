// Let the ocean take an entire headland below the horizon before it
// reaches the far plane, rather than fading its roofs and trees separately.
export function horizonDrop(distance) {
  const reach = Math.max(0, (distance - 355) / 97);
  return Math.min(150, 80 * reach ** 3);
}
export const curvature = `float horizonDrop(float distanceToEye){
 float reach=max(0.,(distanceToEye-355.)/97.);
 return min(150.,80.*reach*reach*reach);
}`;
const coated = new WeakSet();
function mist(material) {
  if (!material.fog || material.isShaderMaterial || coated.has(material)) return;
  coated.add(material);
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + ":sea";
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      "#include <fog_vertex>",
      `#ifdef USE_FOG
   vFogDepth=length(mvPosition.xyz);
  #endif`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <fog_fragment>",
      `#ifdef USE_FOG
   float reach=max(fogFar,min(242.,1.46*fogFar));
   float curtain=smoothstep(fogNear,reach,vFogDepth);
   vec3 aerie=mix(fogColor,fogColor.bgr,.14);
   gl_FragColor.rgb=mix(gl_FragColor.rgb,aerie,.73*curtain);
  #endif`,
    );
  };
  material.needsUpdate = true;
}
export function seaMist(group) {
  group.traverse((node) => {
    if (Array.isArray(node.material)) node.material.forEach(mist);
    else if (node.material) mist(node.material);
  });
}
