import * as T from "./graphics.js";

function paint(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"));
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
function grain(c) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 800; i++) {
    const x = Math.random() * 600 - 140,
      y = Math.random() * 256;
    c.fillStyle = i % 7 ? "#79422a0e" : "#69351c1e";
    c.fillRect(x, y, Math.random() * 196, 1 + Math.random());
  }
}
function paving(stone) {
  const chip = stone ? 4 : 98;
  const map = paint(1024, 1024, (c) => {
    c.fillStyle = stone ? "#e0d8c9" : "#deab7d";
    c.fillRect(0, 0, 1024, 1024);
    const h = stone ? 256 : 64,
      w = stone ? 256 : 512;
    for (let y = 0; y < 1024; y += h) {
      const start = stone ? 0 : -Math.floor(Math.random() * w);
      for (let x = start; x < 1024; x += w) {
        c.fillStyle = `rgba(255,245,219,${Math.random() * 0.3})`;
        c.fillRect(x, y, w, h);
        c.strokeStyle = "#623e2a5a";
        c.strokeRect(x, y, w, h);
        c.strokeStyle = "#fff6c352";
        c.strokeRect(x + 1, y + 1, w - 2, h - 2);
      }
    }
    for (let i = 0; i < 18000; i++) {
      c.fillStyle = i % 2 ? "#69462b19" : "#fff9e633";
      c.fillRect(Math.random() * 1024, Math.random() * 1024, Math.random() * chip, Math.random() * (stone ? 4 : 2));
    }
  });
  map.repeat.set(5, 4);
  return new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffb56b, emissiveIntensity: 0 });
}

// Fresnel tint with a pale horizon and streaks of skylight. Keep the far
// wall visible: most panes are viewed through a second pane across the room.
function glazing() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { night: { value: 0 }, rain: { value: 0 } },
    vertexShader: `varying vec3 eye, n;
    void main(){
      mat4 m=modelMatrix;
      #ifdef USE_INSTANCING
      m*=instanceMatrix;
      #endif
      vec4 p=m*vec4(position,1.); eye=cameraPosition-p.xyz;
      n=mat3(m)*normal; gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `varying vec3 eye,n;
    uniform float night,rain;
    void main(){
      vec3 v=normalize(eye), normalDir=normalize(n);
      float edge=pow(1.-abs(dot(v,normalDir)),3.);
      vec3 r=reflect(-v,normalDir);
      float sky=smoothstep(-.14,.17,r.y);
      float streak=smoothstep(.985,1.,cos(25.*r.y-10.*(r.x+r.z)));
      vec3 color=mix(vec3(.055,.24,.23),vec3(.47,.79,.93),sky);
      color+=vec3(.35,.22,.08)*(1.-smoothstep(0.,.19,abs(r.y)));
      float dusk=smoothstep(0.,.52,night)*(1.-smoothstep(.52,.93,night));
      vec3 skyInk=mix(vec3(1.,.31,.108),vec3(.281,.158,.42),smoothstep(.09,.56,r.y));
      color=mix(color,skyInk,dusk*(.28+.66*sky));
      color=mix(color,vec3(.16,.24,.33),rain*.76);
      color=mix(color,vec3(.03,.07,.14),smoothstep(.43,1.,night));
      gl_FragColor=vec4(color,.105+.36*edge+.07*sky+.075*streak+.05*rain);
      #include <colorspace_fragment>
    }`,
  });
}
let shared;
function materials() {
  return (shared ??= {
    shell: new T.MeshLambertMaterial({ vertexColors: true, map: paint(512, 256, grain), side: T.DoubleSide }),
    glow: new T.MeshBasicMaterial({ color: 0xffdf9c }),
    glass: glazing(),
    wood: paving(false),
    stone: paving(true),
  });
}
function place(group, x, y, z, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  group.add(g);
  return g;
}
function mesh(g, geometry, finish, x, y, z) {
  const { shell } = materials();
  if (typeof finish === "number") {
    const color = new T.Color(finish),
      n = geometry.attributes.position.count;
    const values = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(values, i * 3);
    geometry.setAttribute("color", new T.BufferAttribute(values, 3));
    finish = shell;
  }
  const m = new T.Mesh(geometry, finish);
  m.position.set(x, y, z);
  m.castShadow = finish === shell;
  m.receiveShadow = !!finish.isMeshLambertMaterial;
  g.add(m);
  return m;
}
function box(g, c, x, y, z, w, h, d) {
  return mesh(g, new T.BoxGeometry(w, h, d), c, x, y, z);
}
function pane(g, x, y, z, w, h) {
  return mesh(g, new T.PlaneGeometry(w, h), materials().glass, x, y, z);
}
function beam(g, c, a, b, w, h = w) {
  const p = new T.Vector3(...a),
    q = new T.Vector3(...b),
    mid = p.clone().lerp(q, 0.5);
  const m = box(g, c, mid.x, mid.y, mid.z, w, h, p.distanceTo(q));
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), q.sub(p).normalize());
  return m;
}
function panel(g, c, a, b, d, e) {
  const geo = new T.PlaneGeometry(1, 1);
  [a, b, d, e].forEach((v, i) => geo.attributes.position.setXYZ(i, ...v));
  geo.computeVertexNormals();
  mesh(g, geo, c, 0, 0, 0);
}
export { paint, materials, place, mesh, box, pane, beam, panel };
