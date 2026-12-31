import * as T from "./graphics.js";

const { PI, sin, cos, min, max } = Math;
const count = 11;

// Stack closed rings along a meridian of the umbrella or down each of
// the eight oral arms. UVs follow the tissue, including during a pulse.
function skin(parts, slices, rows, surface) {
  const vertices = [],
    uv = [],
    colors = [],
    faces = [];
  function ring(part, j) {
    for (let i = 0; i <= slices; i++) {
      const u = i / slices,
        v = j / rows;
      const [x, y, z, color] = surface(part, u * 2 * PI, v);
      vertices.push(x, y, z);
      colors.push(color.r, color.g, color.b);
      uv.push(u, v);
      if (!i || !j) continue;
      const b = vertices.length / 3 - 1,
        a = b - slices - 1;
      faces.push(a - 1, a, b, b, b - 1, a - 1);
    }
  }
  for (let k = 0; k < parts; k++) for (let j = 0; j <= rows; j++) ring(k, j);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

function umbrella(_, a, v) {
  const r = 0.188 * sin(v * 1.91) * (1 + 0.018 * cos(8 * a));
  const y = 0.031 + 0.15 * cos(v * 1.91) + v ** 7 * (0.01 * cos(16 * a) + 0.005 * sin(8 * a));
  return [r * cos(a), y, r * sin(a), new T.Color(0xffba54).lerp(new T.Color(0xff7430), v ** 3)];
}

function arm(k, a, v) {
  const angle = (k * PI) / 4 + 0.14 * sin(k + 5 * v);
  const span = 0.055 + 0.044 * sin(3 * v) + 0.033 * v;
  const y = 0.074 - (0.319 + 0.041 * cos(k * 5)) * v;
  const end = v > 0.77;
  const lobe = (0.032 + 0.006 * cos(a * 3 + 20 * v) + 0.005 * cos(41 * v + k)) * min(1, v * 10);
  const r = end ? 0.026 * sin((PI * (v - 0.77)) / 0.23) : lobe;
  const c = end ? new T.Color(0xc2a3ff) : new T.Color(0xffd887).lerp(new T.Color(0x92deed), v);
  c.multiplyScalar(0.9 + 0.32 * cos(a * 3 + 23 * v));
  return [span * cos(angle) + r * cos(a), y, span * sin(angle) + r * sin(a), c];
}

const freckles = `
  vec2 p = vec2(mark.x*24., mark.y*8.);
  vec2 cell = floor(p);
  vec3 seed = fract(sin(vec3(dot(cell,vec2(17.1,37.3)),dot(cell,vec2(47.9,8.1)),dot(cell,vec2(7.1,2.9))))*854.45);
  vec2 q = fract(p)-.5+.43*(seed.xy-.5);
  q.x *= 1.28*sin(mark.y*1.91);
  float d = length(q);
  float soft = clamp(fwidth(d),.026,.19);
  float spot = smoothstep(.09,.35,mark.y)*(1.-smoothstep(.07+seed.z*.15-soft,.07+seed.z*.15+soft,d));
  float edge = pow(max(0.,1.-abs(dot(normalize(vViewPosition),normal))),2.5);
  float rim = smoothstep(.928,.986,mark.y);
  float vein = pow(.5+.5*cos(mark.x*100.531+sin(mark.y*14.)*.54),18.)*mark.y;
  float milk = min(1.,spot+edge*.61+rim*.69+vein*.38);
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(1.,.964,.76),milk);
  diffuseColor.a = min(.97,.47+.32*mark.y+.5*milk);
  totalEmissiveRadiance += vec3(.28,.13,.022)+vec3(.42,.52,.52)*milk;
`;

function bloom(scene, clock, bell) {
  const geo = bell ? skin(1, 48, 10, umbrella) : skin(8, 5, 16, arm);
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    transparent: bell,
    depthWrite: !bell,
  });
  mat.forceSinglePass = true;
  mat.customProgramCacheKey = () => (bell ? "umbrella" : "arms");
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.lagoon = clock;
    const stroke = bell
      ? `
      float squeeze = pow(.5+.5*sin(phase-.95*uv.y),2.);
      transformed.xz *= 1.06 - .26*squeeze*uv.y;
      transformed.y += .043*squeeze*(1.-uv.y);`
      : `
      transformed.xz += uv.y*uv.y*vec2(.054*sin(phase-3.*uv.y+position.z*9.),.041*cos(phase-2.*uv.y+position.x*8.));`;
    shader.vertexShader =
      `uniform float lagoon; varying vec2 mark;\n` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      mark=uv;
      float phase=lagoon*3.12+float(gl_InstanceID)*2.4;
      ${stroke}`,
      );
    if (bell)
      shader.fragmentShader =
        `varying vec2 mark;\n` + shader.fragmentShader.replace("#include <emissivemap_fragment>", freckles);
  };
  const mesh = new T.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}

function deflect(p, obstacle, radius) {
  const dx = p.x - obstacle.x,
    dy = p.y - obstacle.y,
    dz = p.z - obstacle.z;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= radius * radius - 1e-8) return false;
  if (!d2) {
    p.x += radius;
    return true;
  }
  const push = radius / Math.sqrt(d2) - 1;
  p.x += dx * push;
  p.y += dy * push;
  p.z += dz * push;
  return true;
}

function avoidDiver(p, eye) {
  const moved = deflect(p, eye, 0.73);
  if (p.y < -6.4 || p.y > -0.61) {
    p.y = max(-6.4, min(-0.61, p.y));
    // Slide sideways if the swimmer presses a jelly against the surface.
    const gap = 0.73 ** 2 - (p.y - eye.y) ** 2;
    if (gap > 0) deflect(p, { x: eye.x, y: p.y, z: eye.z }, Math.sqrt(gap));
  }
  return moved;
}

function drift(i, t, goal) {
  const a = 2.4 * i,
    r = 0.99 * Math.sqrt(i),
    tide = t * 0.16;
  return goal.set(
    6.25 + r * cos(a) + 0.75 * sin(a + tide),
    -3.68 + 1.09 * sin(2 * a + tide) + 0.065 * sin(a + t * 3.12),
    10.45 + r * sin(a) + 0.73 * cos(2 * a + tide),
  );
}

export function song(ctx) {
  const clock = { value: 0 };
  const arms = bloom(ctx.scene, clock, false),
    bells = bloom(ctx.scene, clock, true);
  const goal = new T.Vector3();
  const colony = Array.from({ length: count }, (_, i) => {
    const object = new T.Object3D();
    object.scale.setScalar(0.92 + 0.21 * cos(i * 1.75));
    drift(i, 0, object.position);
    ctx.targets.push({ id: "jelly", object, radius: 0.265 * object.scale.x });
    return object;
  });
  const shallows = ctx.rocks.filter((rock) => rock.y + rock.r > -6.9);
  // Resolve the school from front to back. Repeat only when another
  // surface pushed an animal back into the previous one's space.
  function separate(p, i) {
    let moved = false;
    for (let k = 0; k < i; k++) if (deflect(p, colony[k].position, 0.55)) moved = true;
    for (const rock of shallows) if (deflect(p, rock, rock.r + 0.46)) moved = true;
    for (const giant of ctx.moving) if (deflect(p, giant, giant.r + 0.49)) moved = true;
    return avoidDiver(p, ctx.pose) || moved;
  }
  function tick(t, dt) {
    clock.value = t;
    colony.forEach((body, i) => {
      const p = body.position;
      p.lerp(drift(i, t, goal), 1 - Math.exp(-1.7 * dt));
      for (let pass = 0; pass < 8; pass++) if (!separate(p, i)) break;
      body.rotation.set(0.32 * sin(t * 0.49 + i), t * 0.26 + i, 0.36 * cos(t * 0.6 + i * 3));
      body.updateMatrixWorld();
      arms.setMatrixAt(i, body.matrix);
      bells.setMatrixAt(i, body.matrix);
    });
    arms.instanceMatrix.needsUpdate = bells.instanceMatrix.needsUpdate = true;
  }
  tick(0, 0);
  return { tick };
}
