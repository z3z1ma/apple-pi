import { shops, stallRows } from "./shore-plan.js";
import { boatPosition } from "./sky-boats.js";
import * as T from "./graphics.js";
import { sunPath, moon, evening } from "./atmosphere.js";

// Generate in shop-local coordinates, including the canvas on the front.
// Bake the dimensions into the shower program; the stalls never move.
function awning([x, z, w, d, h, yaw]) {
  const c = Math.round(Math.cos(yaw)),
    s = Math.round(Math.sin(yaw));
  return `{
   vec2 room=mat2(${c}.,${s}.,${-s}.,${c}.)*(xz-vec2(${x},${z}));
   if(abs(room.x)<${w / 2 + 0.28}){
    if(abs(room.y)<${d / 2 + 0.28})stop=${(h + 2.2).toFixed(2)};
    else if(room.y>0.&&room.y<${d / 2 + 1.34})stop=3.36;
   }
 }`;
}
// World-anchored columns wrap individually in the invisible outer band.
// Keep both ends of each streak clear of eaves, canopies and arcades; the
// indoor floor alone is a much smaller footprint than the shelter above it.
const rainfall = `uniform float time,rain,night;
uniform vec4 ferry;
varying float opacity;
void main(){
 float head=mod(float(gl_VertexID),2.);
 float speed=8.5+3.*fract(position.y*27.);
 float fall=fract(time*(speed/16.)+position.y);
 // Move the wrap, not the drops. A climb through the column must not
 // drag the rain upward with the observer.
 float base=max(0.,cameraPosition.y-5.);
 float height=base+mod(-16.*fall-base,16.);
 vec2 wind=vec2(.8-.1*height,0.);
 vec2 xz=mod(position.xz+wind-cameraPosition.xz+27.,54.)-27.+cameraPosition.xz;
 vec2 p=abs(xz);
 float bay=min(p.x,abs(p.x-24.));
 bool roof=bay<10.64&&abs(p.y-17.)<8.64;
 bool canopy=bay<3.46&&abs(p.y-9.)<1.49;
 bool arcade=abs(p.x-12.)<3.13&&abs(p.y-17.)<2.39;
 bool paper=abs(xz.x+45.37)<1.47&&abs(xz.y+5.65)<2.4;
 bool stall=abs(xz.x+45.25)<1.2&&(abs(xz.y-5.25)<2.||abs(xz.y-10.7)<2.);
 bool tailor=abs(xz.x+47.7)<.96&&abs(xz.y-24.55)<1.9;
 bool tea=abs(xz.x+24.)<6.35&&abs(xz.y+87.)<4.85;
 float stop=stall||paper||tailor?4.7:roof?11.4:(canopy||arcade?4.:0.);
 if(tea)stop=22.;
 if(xz.y>44.&&xz.y<71.){
   vec2 press=abs(xz-vec2(-21.,60.));
   if(press.x<6.14&&press.y<5.11)stop=6.91;
   if(press.x<14.64&&abs(xz.y-49.5)<3.45)stop=8.2;
   if(abs(press.x-11.64)<3.44&&abs(xz.y-60.3)<7.85)stop=8.;
   if(abs(p.x-3.78)<1.41&&(${stallRows.map((z) => `abs(xz.y-${z}.)<2.`).join("||")}))stop=3.1;
   if(xz.x>5.){${shops.map(awning).join("\n")}}
 }
 // Rotate the rain column into the launch's frame. The margin includes
 // motion of the roof in pitch and roll, and the slant of the streak.
 vec2 boat=abs(mat2(ferry.z,ferry.w,-ferry.w,ferry.z)*(xz-ferry.xy));
 if(boat.x<1.22 && boat.y<2.18)stop=2.46;
 // Follow the eastern slope, then the awning, gables and glazed dome.
 if(xz.x>37. && xz.x<67.5 && p.y<38.5){
   stop=1.2*min(1.,(xz.x-37.)/7.);
   vec2 house=abs(xz-vec2(55.,0.));
   if(xz.x>44.35 && xz.x<46. && p.y<2.95)stop=5.2;
   if(house.x<9.26 && house.y<15.26){
     float dome=sqrt(max(0.,8.65*8.65-dot(house,house)));
     float wing=house.y>8.86?3.-house.x/3.:0.;
     stop=7.25+max(wing,dome);
   }
 }
 vec3 point=vec3(xz.x+.025*head,height-.25*head,xz.y);
 float dist=distance(cameraPosition,point);
 opacity=(.29-.08*night)*rain*(.54+.46*head)*smoothstep(.55,2.5,dist)*(1.-smoothstep(14.,26.,dist));
 opacity*=smoothstep(stop+.26,stop+.43,height);
 opacity*=smoothstep(0.,1.3,height-base)*(1.-smoothstep(14.7,16.,height-base));
 gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
}`;
function drops(scene) {
  const seeds = [];
  for (let i = 0; i < 4100; i++) {
    const x = Math.random() * 54,
      y = Math.random(),
      z = Math.random() * 54;
    seeds.push(x, y, z, x, y, z);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(seeds, 3));
  const uniforms = { ferry: { value: new T.Vector4() }, time: { value: 0 }, rain: { value: 0 }, night: { value: 0 } };
  const lines = new T.LineSegments(
    geo,
    new T.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: rainfall,
      fragmentShader: `uniform float night;varying float opacity;
    void main(){gl_FragColor=vec4(mix(vec3(.84,.94,1.),vec3(.57,.76,.96),night),opacity);}`,
    }),
  );
  lines.frustumCulled = false;
  scene.add(lines);
  return ({ rain, time, night, editing }) => {
    lines.visible = rain > 0.01 && !editing;
    if (!lines.visible) return;
    const { x, z, yaw } = boatPosition(time);
    uniforms.ferry.value.set(x, z, Math.cos(yaw), Math.sin(yaw));
    uniforms.time.value = time;
    uniforms.rain.value = rain;
    uniforms.night.value = night;
  };
}
function sunLamp(scene, renderer) {
  const sun = new T.DirectionalLight();
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 20, bottom: -20, near: 1, far: 113 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.026;
  sun.shadow.bias = -0.00014;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  renderer.shadowMap.autoUpdate = false;
  let last = -5,
    lastNight = 0;
  const day = new T.Color(0xffdcab),
    gold = new T.Color(0xff9a50),
    blue = new T.Color(0xa1beff);
  return ({ time, night, rain, eye }, dusk) => {
    const dark = T.MathUtils.smoothstep(night, 0.56, 0.9);
    sun.color
      .copy(day)
      .lerp(gold, dusk)
      .lerp(blue, Math.max(dark, 0.8 * rain));
    sun.intensity = (2.16 + 0.42 * dusk) * (1 - 0.86 * dark) * (1 - 0.85 * rain);
    if (
      time - last > 0.06 ||
      Math.abs(night - lastNight) > 0.1 ||
      Math.abs(sun.target.position.x - eye.x) > 6 ||
      Math.abs(sun.target.position.z - eye.z) > 6
    ) {
      sun.target.position.set(Math.round(eye.x), eye.z < -38 ? Math.round(eye.y) : 0, Math.round(eye.z));
      sunPath(sun.position, night).lerp(moon, dark).normalize().multiplyScalar(52).add(sun.target.position);
      renderer.shadowMap.needsUpdate = true;
      last = time;
      lastNight = night;
    }
  };
}
export function weather(scene, renderer) {
  const hemi = new T.HemisphereLight();
  const bounce = new T.PointLight(0xffca85, 0, 12, 1.6);
  scene.add(hemi, bounce);
  const rainField = drops(scene),
    light = sunLamp(scene, renderer);
  const warm = new T.Color(0xfff6ed),
    blue = new T.Color(0x9db9ff),
    lavender = new T.Color(0xd9ccff),
    overcast = new T.Color(0xcadeef),
    ground = new T.Color(0xd0bbda),
    reflected = new T.Color(0xffad89),
    shade = new T.Color(0x9b98d6);
  const air = new T.Fog(0, 18, 118);
  scene.fog = air;
  const pearl = new T.Color(0xffe5d4),
    blush = new T.Color(0xffa47c),
    mist = new T.Color(0xadc3d6),
    ink = new T.Color(0x314470);
  return (frame) => {
    const { rain, night, eye, indoors } = frame;
    const dusk = evening(night),
      dark = T.MathUtils.smoothstep(night, 0.48, 1);
    air.color.copy(pearl).lerp(blush, dusk).lerp(mist, rain).lerp(ink, dark);
    // The seating plan lifts the camera high above the room, especially in portrait.
    air.near = frame.editing ? eye.y + 5 : 18;
    const ascent = T.MathUtils.smoothstep(-eye.z, 38, 104);
    const shore = T.MathUtils.smoothstep(eye.z, 36, 76);
    air.far = air.near + 100 - rain * 48 + ascent * (120 - 85 * rain) + shore * (36 - 26 * rain);
    // Open the view through the strait, smoothly on either side of the
    // pier. The same waterline is visible on foot and from the cockpit.
    const offshore = T.MathUtils.smoothstep(eye.z, 86, 144);
    air.near += 28 * offshore;
    air.far += (414 - 204 * rain - air.far) * offshore;
    hemi.color.copy(warm).lerp(lavender, dusk).lerp(overcast, rain).lerp(blue, dark);
    hemi.groundColor
      .copy(ground)
      .lerp(reflected, 0.63 * dusk * (1 - rain))
      .lerp(shade, dark);
    hemi.intensity = 1.84 - 0.76 * night - 0.24 * rain;
    light(frame, dusk);
    // Reuse the room light above the tea table. Keep its source fixed
    // under the rafters, fading it as the visitor leaves the verandah.
    const outsideTea = Math.max(Math.abs(eye.x + 24) - 5, Math.abs(eye.z + 87) - 3.5);
    const outsidePress = Math.max(Math.abs(eye.x + 21) - 4.7, Math.abs(eye.z - 60) - 3.6);
    if (outsidePress < 2.6) {
      bounce.position.set(-21, 3.17, 60.7);
      bounce.intensity = (3.7 + 4.1 * night + rain) * (1 - T.MathUtils.smoothstep(outsidePress, 0, 2.6));
    } else if (outsideTea < 3) {
      bounce.position.set(-22.8, 17.45, -87.05);
      bounce.intensity = (1.7 + 4 * night + rain) * (1 - T.MathUtils.smoothstep(outsideTea, 0, 3));
    } else {
      bounce.position.set(eye.x, 3.3, eye.z);
      bounce.intensity = indoors ? 2 + night * 5 : 0;
    }
    rainField(frame);
  };
}
