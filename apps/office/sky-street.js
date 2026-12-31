import * as T from "./graphics.js";
import { blocks } from "./sky-town.js";

const steel = 0x374053,
  ivory = 0xe6d6b9,
  light = 0xffebac;
function street(box) {
  box(0, -0.61, 0, 520, 0.42, 520, 0x4e6667);
  for (const sign of [-1, 1]) {
    box(0, -0.33, 46 * sign, 107, 0.18, 8, 0x575869);
    for (let x = -48; x <= 48; x += 6) box(x, -0.21, 46 * sign, 3, 0.038, 0.13, ivory);
    for (let x = -42; x <= 42; x += 14) {
      const z = sign * 50.8;
      box(x, 3.4, z, 0.162, 7.6, 0.162, steel);
      box(x, 6.77, z, 0.14, 0.14, 1.7, steel);
      box(x, 6.4, z, 0.14, 0.13, 1.4, steel);
      box(x, 5.65, z, 0.29, 0.6, 0.32, steel);
      box(x, 4.2, z - sign * 0.7, 0.13, 0.12, 1.46, steel);
      box(x, 4.1, z - sign * 1.43, 0.34, 0.14, 0.64, light);
      if (x < 42) wires(box, x, z);
    }
  }
  avenue(box);
}
function avenue(box) {
  box(54, -0.35, 0, 8, 0.16, 294, 0x454958);
  for (const x of [50.6, 57.4]) box(x, -0.25, 0, 0.12, 0.036, 143, ivory);
  for (let z = -69; z <= 69; z += 6) box(54, -0.22, z, 0.15, 0.034, 3, ivory);
  for (const x of [48.4, 59, 62]) box(x, -0.24, 0, 0.62, 0.26, 82, 0x797885);
  for (let z = -41; z <= 41; z += 10) {
    box(59, 2.3, z, 0.12, 5, 0.12, steel);
    box(58.4, 4.78, z, 1.35, 0.142, 0.15, steel);
    box(57.9, 4.69, z, 0.86, 0.15, 0.35, light);
  }
  for (const z of [-43, 43]) {
    for (let x = 51; x <= 57; x += 0.86) box(x, -0.193, z, 0.51, 0.03, 2.85, ivory);
  }
}
function wires(box, x, z) {
  for (const [y, offset] of [
    [6.77, 0.79],
    [6.77, -0.79],
    [6.4, -0.61],
  ]) {
    const dip = (t) => y - 1.38 * t * (1 - t);
    for (let i = 0; i < 6; i++) {
      const a = dip(i / 6),
        b = dip((i + 1) / 6);
      box(x + ((i + 0.5) * 14) / 6, (a + b) / 2, z + offset, 2.38, 0.042, 0.042, steel, Math.atan(((b - a) * 6) / 14));
    }
  }
}
function river(box) {
  for (const x of [-59, -44.75]) {
    box(x, -0.17, 0, 0.9, 0.5, 109, 0x73737f);
    box(x, 0.114, 0, 1.08, 0.108, 109, ivory);
  }
  for (const z of [-45, 45]) {
    box(-51.6, 0.3, z, 16, 0.53, 4.7, 0x653746);

    for (const edge of [-2.32, 2.32]) {
      for (let x = -59; x < -44; x++) box(x, 0.94, z + edge, 0.14, 1.21, 0.14, 0x982d20);
      box(-51.6, 1.53, z + edge, 16, 0.145, 0.164, 0xda3920);
      box(-51.6, 1.1, z + edge, 16, 0.095, 0.098, 0xda3920);
    }
  }
}
function needles(rand) {
  const paper = document.createElement("canvas");
  paper.width = 256;
  paper.height = 384;
  const c = paper.getContext("2d");
  c.fillStyle = "#3f5550";
  c.fillRect(123, 102, 9, 282);
  const palette = ["#244a47", "#325e53", "#417256", "#5f9557", "#99b660", "#c4cc7a"];
  // Little fans of foliage bending down and outwards from the leader.
  for (let n = 0; n < 250; n++) {
    const t = rand(),
      sign = n % 2 ? 1 : -1,
      x = 128 + sign * rand() * 88 * t ** 0.65,
      y = 19 + t * 300 + Math.abs(x - 128) * 0.3;
    const brightness = Math.floor(2.7 - t * 1.65 + rand() * 1.5 - sign * 0.62);
    for (let i = 0; i < 34; i++) {
      const a = rand() * 2 * Math.PI,
        r = (6 + t * 22) * rand(),
        dx = r * Math.cos(a),
        dy = r * Math.sin(a);
      c.fillStyle = palette[T.MathUtils.clamp(brightness + Math.floor(rand() * 2 - dy * 0.084), 0, 5)];
      c.beginPath();
      c.ellipse(x + dx, y + dy * 0.73 + sign * dx * 0.4, 3 + rand() * 7, 2 + rand() * 4, sign * 0.49, 0, Math.PI * 2);
      c.fill();
    }
  }
  return new T.CanvasTexture(paper);
}
function cedars(weather, rand) {
  return new T.ShaderMaterial({
    uniforms: { ...weather, foliage: { value: needles(rand) } },
    vertexShader: `
 varying vec2 leaf;varying float fade;varying vec3 tint;
 void main(){
 vec4 center=modelViewMatrix*instanceMatrix[3];
 center.xy+=position.xy*vec2(instanceMatrix[0].x,instanceMatrix[1].y);
 leaf=uv;tint=instanceColor;fade=smoothstep(3.,135.,-center.z);
 gl_Position=projectionMatrix*center;
 }`,
    fragmentShader: `varying vec2 leaf;varying float fade;varying vec3 tint;
 uniform sampler2D foliage;uniform float rain,night;
 void main(){
 vec4 c=texture2D(foliage,leaf);if(c.a<.41)discard;
 vec3 day=mix(c.rgb*tint,vec3(.92,.773,.72),fade*.64);
 day=mix(day,vec3(.61,.69,.79),rain*(.36+fade*.58));
 vec3 nightInk=vec3(.044,.083,.155)+c.rgb*.12+fade*.07;
 gl_FragColor=vec4(mix(day,nightInk,night),1.);
 }`,
  });
}
function trees(group, weather, rand) {
  // Low riverbank cedars in two planes of colour. Keep a gap in the near
  // screen for the mountain lookout and the matching railway overlook.
  blocks(
    group,
    cedars(weather, rand),
    (bush) => {
      function grove(x, z, s) {
        const c = rand() < 0.45 ? 0xbadfdd : 0xfff6c8;
        bush(x, s * 0.51, z, 1.2 + s * 0.52, s * 1.33, 1, c);
        bush(x + 0.86, s * 0.19, z, 1.6 + s * 0.33, s * 0.74, 1, 0xe5f5d4);
      }
      for (let z = -51; z < 54; z += 1.8) {
        grove(-60.4 - rand(), z, 1.1 + rand() ** 2 * 4.2);
        grove(61 + rand(), z, 1 + rand() * 3.8);
        if (Math.abs(z) > 12) grove(46.6, z, 0.8 + rand() ** 2 * 3.6);
      }
      for (let x = -40; x <= 48; x += 1.3) {
        for (const sign of [-1, 1]) grove(x, sign * (51.3 + rand() * 0.45), 1.1 + rand() ** 3 * 4.2);
      }
      for (let z = -50; z <= 50; z += 2) grove(-80 - rand() * 16, z, 3 + rand() * 7);
    },
    new T.PlaneGeometry(),
  );
}
function car(box, x, z, sign, color) {
  box(x, -0.184, z, 2, 0.04, 4.46, 0x28273c);
  box(x, 0.42, z, 1.74, 0.72, 4.1, color);
  box(x, 0.973, z - 0.17 * sign, 1.54, 0.58, 2.78, 0x36465b);
  box(x, 1.284, z - 0.17 * sign, 1.61, 0.114, 2.62, color);
  box(x, 1.031, z, 1.58, 0.54, 0.107, color);
  box(x, 0.742, z, 1.765, 0.068, 4.13, ivory);
  box(x, -0.021, z, 1.65, 0.13, 3.74, steel);
  box(x, 0.144, z, 1.73, 0.056, 4.21, steel);
  box(x, 1.02, z - 1.53 * sign, 1.59, 0.56, 0.11, color);
  box(x, 1.02, z + 1.21 * sign, 1.59, 0.56, 0.09, color);
  box(x, 1, z + 0.78 * sign, 1.49, 0.24, 0.28, 0x363748);
  box(x, 0.832, z + 0.81 * sign, 1.5, 0.13, 0.37, 0x2e3144);
  for (const side of [-1, 1]) {
    box(x + 0.595 * side, 0.48, z + 2.05 * sign, 0.43, 0.22, 0.09, light);
    box(x + 0.594 * side, 0.48, z - 2.05 * sign, 0.43, 0.22, 0.09, 0xf03e20);

    box(x + 0.875 * side, 0.88, z + 0.74 * sign, 0.16, 0.132, 0.184, color);
    box(x + 0.877 * side, 0.584, z + 0.46 * sign, 0.039, 0.047, 0.24, steel);
  }
}
function traffic(group, material, sign) {
  const lane = 54 + 1.74 * sign;
  const axles = blocks(
    group,
    material,
    (wheel) => {
      for (const z of [0, 14, -24]) {
        for (const side of [-1, 1]) {
          wheel(lane, 0.063, z + 1.29 * side, 1.79, 0.644, 0.644, 0x181f2a);
          wheel(lane, 0.063, z + 1.29 * side, 1.82, 0.33, 0.33, 0xbbbab9);
        }
      }
    },
    new T.CylinderGeometry(0.5, 0.5, 1, 12).rotateZ(Math.PI / 2),
  );
  const cars = blocks(group, material, (box) => {
    car(box, lane, 0, sign, ivory);
    car(box, lane, 14, sign, sign === 1 ? 0x275864 : 0xb74139);
    car(box, lane, -24, sign, steel);
  });
  return (time) => {
    axles.position.z = cars.position.z = sign * (((time * (9.2 + sign) + sign * 32 + 104) % 212) - 106);
  };
}
function current(group, weather, rand) {
  // Reflection as broken bands of painted light: no extra scene pass.
  const surface = new T.Mesh(
    new T.PlaneGeometry(14.8, 110),
    new T.ShaderMaterial({
      uniforms: weather,
      vertexShader: `varying vec2 river;
   void main(){vec4 p=modelMatrix*vec4(position,1.);river=p.xz;gl_Position=projectionMatrix*viewMatrix*p;}`,
      fragmentShader: `varying vec2 river;uniform float time,rain,night;
   void main(){
    float r=river.y+.39*sin(time+river.x*9.)+.08*cos(time+river.x*57.);
    float slope=river.x+54.+.95*sin(r*2.)+.44*cos(4.6*r)+.26*sin(r*.67);
    float shore=smoothstep(-2.,1.3,slope);
    vec3 water=mix(vec3(.179,.396,.412),vec3(.468,.744,.799),shore);
    water+=sin(river.x*27.+r*3.+time)*.028;
    water=mix(water,vec3(.46,.56,.68),rain*.62);
    vec3 moon=vec3(.071,.14,.239)+vec3(.07,.09,.19)*shore;
    gl_FragColor=vec4(mix(water,moon,night),1.);
   }`,
    }),
  );
  surface.rotation.x = -Math.PI / 2;
  surface.position.set(-51.6, -0.186, 0);
  surface.raycast = () => {};
  group.add(surface);
  const points = [];
  for (let i = 0; i < 790; i++) {
    const x = -58 + rand() * 12.6,
      z = rand() * 85 - 42.5,
      s = rand() ** 3;
    points.push(x, 0, z, x + s * 0.16 + 0.044, 0, z + 0.06, x, 0, z + s * 2 + 0.16);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  const glints = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      uniforms: weather,
      vertexShader: `uniform float time;
 varying float shine;
 void main(){
 float u=time+position.z*.49+position.x*3.;
 vec3 p=position+vec3(.05*sin(u),-.16,.56*sin(u*.36));
 shine=.5+.5*cos(u);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
 }`,
      fragmentShader: `uniform float rain,night;varying float shine;
 void main(){vec3 day=mix(vec3(.34,.61,.67),vec3(1.,.925,.73),shine*(1.-rain*.76));
 gl_FragColor=vec4(mix(day,vec3(.074,.14,.269)+pow(shine,9.)*vec3(.63,.45,.28),night),1.);}`,
    }),
  );
  glints.raycast = () => {};
  group.add(glints);
}
export function streetLife(group, material, weather, rand) {
  blocks(group, material, (box) => {
    street(box);
    river(box);
  });
  current(group, weather, rand);
  trees(group, weather, rand);
  const inbound = traffic(group, material, 1),
    outbound = traffic(group, material, -1);
  return (time) => {
    inbound(time);
    outbound(time);
  };
}
