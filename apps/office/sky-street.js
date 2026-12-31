import { foothills } from "./sky-foothills.js";
import { river, reflections, halos, streamers } from "./sky-quay.js";
import * as T from "./graphics.js";
import { blocks, boulevard } from "./sky-town.js";

const steel = 0x374053,
  ivory = 0xe6d6b9,
  light = 0xffebac;
function street(box) {
  box(0, -0.61, 0, 520, 0.42, 520, 0x4e6667);
  box(13.25, -0.33, 46, 115.5, 0.18, 8, 0x575869);
  for (let x = -42; x <= 68; x += 6) box(x, -0.21, 46, 3, 0.038, 0.13, ivory);
  for (let x = -42; x <= 56; x += 14) {
    const z = 50.8;
    box(x, 3.4, z, 0.162, 7.6, 0.162, steel);
    box(x, 6.77, z, 0.14, 0.14, 1.7, steel);
    box(x, 6.4, z, 0.14, 0.13, 1.4, steel);
    box(x, 5.65, z, 0.29, 0.6, 0.32, steel);
    box(x, 4.2, z - 0.7, 0.13, 0.12, 1.46, steel);
    box(x, 4.1, z - 1.43, 0.34, 0.14, 0.64, light);
    if (x < 56) wires(box, x, z);
  }
  avenue(box);
}
function avenue(box) {
  const x = boulevard;
  box(x, -0.35, 0, 8, 0.16, 364, 0x454958);
  for (const lane of [-3.4, 3.4]) box(x + lane, -0.25, 0, 0.12, 0.036, 143, ivory);
  for (let z = -69; z <= 69; z += 6) box(x, -0.22, z, 0.15, 0.034, 3, ivory);
  for (const curb of [-5.6, 5, 8]) box(x + curb, -0.24, 0, 0.62, 0.26, 82, 0x797885);
  for (let z = -41; z <= 41; z += 10) {
    box(x + 5, 2.3, z, 0.12, 5, 0.12, steel);
    box(x + 4.4, 4.78, z, 1.35, 0.142, 0.15, steel);
    box(x + 3.9, 4.69, z, 0.86, 0.15, 0.35, light);
  }
  for (const z of [-43, 43]) {
    for (let lane = -3; lane <= 3; lane += 0.86) box(x + lane, -0.193, z, 0.51, 0.03, 2.85, ivory);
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
function crown(c, rand, blossom) {
  const palette = blossom
    ? ["#653748", "#9d4f5d", "#c56579", "#f39994", "#ffc0a9", "#ffe2b9"]
    : ["#214545", "#285947", "#537456", "#709953", "#a9bb5b", "#d7da77"];
  c.fillStyle = "#443741";
  c.fillRect(125, 107, 7, 277);
  for (let t = 0; t < 23; t++) {
    const x = 128 + (rand() - 0.5) * 165,
      y = 49 + rand() * 202;
    c.strokeStyle = "#443741";
    c.lineWidth = 2 + rand() * 4;
    c.beginPath();
    c.moveTo(127, 334);
    c.quadraticCurveTo(128, y + 55, x, y);
    c.stroke();
  }
  for (let n = 0; n < 132; n++) {
    const t = rand() * Math.PI * 2,
      radius = Math.sqrt(rand());
    const x = 128 + radius * 90 * Math.cos(t),
      y = 161 + radius * 111 * Math.sin(t);
    const tone = 3.2 - y / 87 + (x - 123) * 0.011 + rand() * 1.6;
    for (let j = 0; j < 57; j++) {
      const a = rand() * Math.PI * 2,
        r = rand() * 31;
      const dy = r * Math.sin(a);
      c.fillStyle = palette[T.MathUtils.clamp(Math.floor(tone - dy * 0.063 + rand() * 1.7), 0, 5)];
      c.beginPath();
      c.ellipse(x + r * Math.cos(a), y + dy, 4 + rand() * 6, 3 + rand() * 5, a, 0, Math.PI * 2);
      c.fill();
    }
  }
}
function foliage(rand) {
  const paper = document.createElement("canvas");
  paper.width = 768;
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
  c.translate(256, 0);
  crown(c, rand, false);
  c.translate(256, 0);
  crown(c, rand, true);
  return new T.CanvasTexture(paper);
}
function woodline(weather, rand) {
  return new T.ShaderMaterial({
    uniforms: { ...weather, foliage: { value: foliage(rand) } },
    vertexShader: `
 varying vec2 leaf;varying float fade;varying vec3 tint;
 void main(){
 vec4 center=modelViewMatrix*instanceMatrix[3];
 // Rotate only around the trunk: pitch must not lift the root off
 // its planting site when looking steeply down from the tower walk.
 center.x+=position.x*instanceMatrix[0].x;
 center.xyz+=modelViewMatrix[1].xyz*(position.y*instanceMatrix[1].y);
 leaf=vec2((uv.x+instanceMatrix[2].z-1.)/3.,uv.y);tint=instanceColor;fade=smoothstep(4.,177.,length(center.xyz));
 float h=instanceMatrix[3].y;
 fade+=(1.-fade)*.36*smoothstep(2.,6.,h)*(1.-smoothstep(6.,30.,h));
 gl_Position=projectionMatrix*center;
 }`,
    fragmentShader: `varying vec2 leaf;varying float fade;varying vec3 tint;
 uniform sampler2D foliage;uniform float rain,night,dusk;
 void main(){
 vec4 c=texture2D(foliage,leaf);if(c.a<.41)discard;
 vec3 day=mix(c.rgb*tint/sqrt(c.a),vec3(.93,.77,.76),fade*.72);
 day=mix(day,vec3(.61,.69,.79),rain*(.36+fade*.58));
 day=mix(day,day*vec3(1.14,.719,.661)+vec3(.142,.055,.137)*leaf.y,dusk*(1.-rain));
 vec3 nightInk=mix(vec3(.027,.037,.092)+c.rgb*tint*.21,vec3(.15,.214,.386),fade*.83);
 gl_FragColor=vec4(mix(day,nightInk,smoothstep(.17,1.,night)),1.);
 }`,
  });
}
function ridgeTrees(grove, rand, sign) {
  // Deep tree line on the two ends of the ridge. The express
  // and the tower remain in view from the raised garden walk.
  for (let x = sign < 0 ? 52 : 39; x <= 69; x += 1.3) grove(x, sign * (52 + rand() * 0.93), 2.1 + rand() ** 2 * 4.1);
  for (let z = 56; z < 154; z += 2.5) {
    grove(67 + rand() * 2, sign * z, 2.7 + rand() * 4);
    grove(81 + rand() * 1.4, sign * z, 1.7 + rand() * 3.1);
  }
  for (let x = sign < 0 ? 52 : 44; x <= 66; x += 2.3) grove(x, sign * (80 + rand() * 7), 3.1 + rand() * 5.6);
  for (let z = 1; z < 59; z += 1.9) grove(105 + rand() * 3, sign * z, 3 + rand() * 4.5);
  for (let i = 0; i < 175; i++) grove(116 + rand() * 91, sign * (rand() * 60), 4 + rand() * 6.5);
}
function bridgeTrees(grove, rand) {
  for (let z = 61; z < 80; z += 1.34) grove(-42.7 + rand(), z, 2.5 + rand() * 3.6);
  for (let z = 33; z <= 40; z += 1.77) grove(-43.3, z, 1.1 + rand() ** 2 * 2.1);
}
function stationTrees(grove, rand) {
  for (let i = 0; i < 250; i++) grove(92 + rand() * 81, -113 - rand() * 91, 4 + rand() * 7.4);
  for (let z = -194; z < -130; z += 2.3) grove(68 + rand() * 2, z, 4 + rand() * 4);
  for (let z = -188; z < -59; z += 2.3) grove(93 + rand() * 2, z, 2 + rand() * 5);
}
function trees(group, weather, rand) {
  // Low riverbank cedars in two planes of colour. Keep a gap in the near
  // screen for the mountain lookout and the matching railway overlook.
  blocks(
    group,
    woodline(weather, rand),
    (bush) => {
      function grove(x, z, s) {
        const c = rand() < 0.45 ? 0xbadfdd : 0xfff6c8;
        // Depth is unused by a card; carry the species in its place.
        const species = rand() < 0.14 ? 3 : 1 + Math.round(rand());
        const spread = species === 1 ? 0.47 : 0.92;
        bush(x, s * 0.55 - 0.16, z, 1.05 + s * spread, s * 1.32, species, c);
        bush(x + 0.68, s * 0.19 - 0.16, z, 1.6 + s * 0.45, s * 0.74, 2, 0xe5f5d4);
      }
      for (let z = -51; z < 54; z += 1.8) {
        grove(-67.45 - rand() * 0.24, z, 0.68 + rand() ** 2 * 1.55);
        grove(81 + rand(), z, 1.32 + rand() * 3.8);
        if (Math.abs(z) > 12) grove(69.6, z, 0.8 + rand() ** 2 * 2.5);
      }
      for (let x = -40; x <= 48; x += 1.3) {
        grove(x, 51.3 + rand() * 0.45, 1.1 + rand() ** 3 * 4.2);
      }
      for (let z = -50; z <= 50; z += 2) grove(-78 - rand() * 16, z, 2 + rand() * 5);
      for (const sign of [-1, 1]) {
        ridgeTrees(grove, rand, sign);
        for (let z = 0; z < 30; z += 1.2) grove(-71, sign * z, 1.63 + rand() * 0.74);
        for (let x = -72; x <= (sign < 0 ? -48 : -34); x += 1.4) grove(x, sign * (81 + rand() * 2), 2 + rand() * 5);
        for (const z of [7.7, 6.6, 27, 28, 52, 54, 62, 63, 69, 71, 73]) grove(-69, sign * z, 2.9 + rand() * 3.5);
      }
      bridgeTrees(grove, rand);
      stationTrees(grove, rand);
      foothills(group, weather, bush, rand);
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
  const lane = boulevard + 1.74 * sign;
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
    axles.position.z = cars.position.z = sign * (((time * (9.2 + sign) + sign * 32 + 148) % 300) - 150);
  };
}
function current(group, weather, rand) {
  // Reflection as broken bands of painted light: no extra scene pass.
  const surface = new T.Mesh(
    new T.PlaneGeometry(21.25, 160),
    new T.ShaderMaterial({
      uniforms: { ...weather, inns: { value: reflections() } },
      vertexShader: `varying vec2 river;
   void main(){vec4 p=modelMatrix*vec4(position,1.);river=p.xz;gl_Position=projectionMatrix*viewMatrix*p;}`,
      fragmentShader: `varying vec2 river;
      uniform sampler2D land,inns;
      uniform vec3 solar,lunar;
      uniform float time,rain,night,dusk;
   void main(){
    vec3 ray=vec3(river.x,-.186,river.y)-cameraPosition;
    ray.y=-ray.y;
    float x=river.x,z=river.y;
    float crossSea=sin(z*4.+x*2.38-time*.82)+.62*sin(z*12.-x*.97+time*1.62);
    float r=z+.16*sin(time+x*9.)+.052*cos(time+x*27.);
    float chop=.73*sin(x*17.+r*1.42-time+crossSea)+.28*cos(x*47.-r*3.+time*1.76)+.38*crossSea;
    vec3 d=normalize(ray);
    d.y+=chop*(.018+.019*rain);
    d.z+=.014*sin(r*2.-time);
    float dark=smoothstep(.52,1.,night);
    float warm=dusk*(1.-rain);
    float u=atan(d.z,-d.x)*.15915+.5;
    vec4 mountain=textureLod(land,vec2(u,(d.y*662.+28.)/384.),1.);
    float sun=length(d-solar);
    vec3 sky=mix(vec3(.487,.798,.856),vec3(1.,.629,.427),warm);
    vec3 paint=mix(sky,mountain.rgb*vec3(.58,.74,.94),mountain.a*.78);
    paint=mix(paint,vec3(.48,.589,.728),rain*.7);
    paint=mix(paint,vec3(.106,.175,.35)-mountain.a*.039,dark);
    // A broken sun path widens as the water approaches the bank.
    float glint=exp(-sun*7.)+.66*(1.-smoothstep(.02,.083,sun));
    paint+=vec3(1.,.692,.24)*glint*(1.-dark)*(1.-rain);
    paint+=vec3(.72,.823,.97)*exp(-length(d-lunar)*9.)*dark*(1.-rain);
    float slope=x+62.5+.6*sin(r*2.)+.33*cos(4.6*r)+.26*sin(r*.67)+chop*.47;
    float shade=smoothstep(-1.4,2.1,slope);
    vec3 pines=mix(vec3(.15,.364,.383),vec3(.114,.201,.316),warm);
    pines=mix(pines,vec3(.054,.097,.217),dark);
    vec3 water=mix(pines,paint,shade*.84+.16);
    float edge=max(0.,x+66.);
    // Reflect regularly spaced lanterns from the opposite promenade.
    float bank=z+d.z*edge/max(.04,-d.x);
    float stripe=abs(mod(bank+.31*chop,8.)-4.);
    vec2 reflected=vec2(z,-.186)+d.zy*(x+69.)/max(.05,-d.x);
    reflected+=vec2(.31*crossSea,.48*chop);
    vec2 mask=texture2D(inns,vec2(reflected.x/128.+.5,clamp(reflected.y*.0625,0.,.498))).rg;
    float cover=mask.r*smoothstep(.06,.25,-d.x);
    vec3 timber=mix(vec3(.25,.29,.373),vec3(.095,.116,.238),dark);
    water=mix(water,timber,.61*cover);
    water+=mask.g*cover*vec3(.677,.36,.14)*(.28+.63*night)*(.64+.24*chop);
    // Quieter, cooler under the two bridges.
    water*=.69+.31*smoothstep(.2,3.6,abs(abs(z)-58.)+.44*chop);
    float lamps=(1.-smoothstep(.03,.24+.032*edge,stripe))*smoothstep(-65.9,-64.8,x)*(1.-smoothstep(-60.,-53.,x));
    water+=lamps*vec3(.93,.522,.213)*night*(.68+.32*chop)*smoothstep(.05,.47,-d.x)*(1.-smoothstep(76.,79.,abs(bank)));
    // Second band of the same map: the red promenade, gate and stalls.
    vec2 deck=vec2(z,-.186)+d.zy*(-49.6-x)/max(.05,d.x)+vec2(.28*crossSea,.37*chop);
    vec2 market=texture2D(inns,vec2(deck.x/128.+.5,max(.502,deck.y*.0625+.5))).rg;
    float shore=smoothstep(.0,.25,d.x)*(1.-smoothstep(-49.8,-49.,x));
    water=mix(water,timber+vec3(.14,.018,.0)*(1.-dark),market.r*.83*shore);
    water+=market.g*shore*vec3(.97,.42,.085)*(.48+.5*night)*(.79+.18*chop);
    // Tip the red span and its lanterns into the channel.
    vec2 arch=vec2(x+55.375,-.186)+d.xy*(56.4-sign(d.z)*z)/max(.05,abs(d.z));
    float h=arch.y+.0149*arch.x*arch.x+.35*chop;
    float span=(1.-smoothstep(10.,12.,abs(arch.x)))*smoothstep(.28,.64,abs(d.z))*(1.-smoothstep(56.,57.,abs(z)));
    water=mix(water,mix(vec3(.435,.19,.213),vec3(.078,.101,.209),dark),span*(1.-smoothstep(.41,1.,abs(h-6.1)))*.84);
    float lights=1.-smoothstep(.07,.39,abs(mod(arch.x+.72+.16*crossSea,1.44)-.72));
    water+=span*lights*vec3(.98,.53,.186)*(.22+.65*night)*(1.-smoothstep(.24,.77,abs(h-4.48)))*step(d.z,0.);
    water*=.58+.42*smoothstep(-.5,2.,-49.88-x+.23*chop+5.1*smoothstep(29.,31.,abs(z)));
    water*=.73+.27*smoothstep(0.,5.,78.8-abs(z)+.47*chop);
    water+=chop*.017;
    if(rain>.001){
      // A new impact point each cycle. Keep the expanding ring inside its cell.
      vec2 tile=mat2(.94,.47,-.47,.94)*river;
      float seed=dot(floor(tile),vec2(37.16,17.37));
      float clock=time*1.42+fract(sin(seed)*851.73);
      float age=fract(clock);
      vec2 jitter=fract(sin(seed+floor(clock)*1.37+vec2(3.,9.))*1178.19)-.5;
      float radius=length(fract(tile)-.5-.581*jitter);
      float ring=1.-smoothstep(.003,.027,abs(radius-.19*age));
      water+=vec3(.18,.215,.235)*ring*rain*(1.-age)*(1.-smoothstep(6.,16.,length(ray)));
    }
    gl_FragColor=vec4(water,1.);
   }`,
    }),
  );
  surface.rotation.x = -Math.PI / 2;
  surface.position.set(-55.375, -0.186, 0);
  surface.raycast = () => {};
  group.add(surface);
  const points = [];
  for (let i = 0; i < 1320; i++) {
    const x = -65.4 + rand() * 19.95,
      z = rand() * 140 - 70,
      s = rand() ** 3;
    points.push(x, 0, z, x + s * 0.074 + 0.032, 0, z + 0.04, x, 0, z + s * 0.82 + 0.12);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  const glints = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
      uniforms: weather,
      vertexShader: `uniform float time;
 varying float shine;
 void main(){
 float u=time+position.z*.49+position.x*3.;
 vec3 p=position+vec3(.05*sin(u),-.16,.56*sin(u*.36));
 shine=.5+.5*cos(u);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
 }`,
      fragmentShader: `uniform float rain,night,dusk;varying float shine;
 void main(){vec3 day=mix(vec3(.34,.61,.67),vec3(1.,.925,.73),shine*(1.-rain*.76));
 day=mix(day,mix(vec3(.528,.346,.535),vec3(1.,.823,.433),shine),dusk*(1.-rain));
 gl_FragColor=vec4(mix(day,vec3(.074,.14,.269)+pow(shine,9.)*vec3(.39,.51,.68),smoothstep(.52,1.,night)),.87-.77*rain);}`,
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
  halos(group, weather);
  streamers(group, weather);
  trees(group, weather, rand);
  const inbound = traffic(group, material, 1),
    outbound = traffic(group, material, -1);
  return (time) => {
    inbound(time);
    outbound(time);
  };
}
