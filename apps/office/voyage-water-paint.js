import * as T from "./graphics.js";
import { swell } from "./ocean-wave.js";

// A feathered bow wave, a pair of diverging ridges and the frothing
// slick behind the rudder. Anchor bubbles in the water, not on the hull.
export function wash(uniforms) {
  return new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    vertexShader: `uniform float time;
 ${swell}
 attribute vec4 trail;
 varying vec4 mark;
 varying vec2 sea;
 void main(){
  mark=trail;
  sea=position.xz;
  float crest=abs(abs(mark.x)-.32*mark.y-.33);
  float ridge=(1.-smoothstep(.04,.72,crest))*.083*mark.z;
  vec3 p=vec3(position.x,seaLevel(sea).x+.027+ridge,position.z);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
    fragmentShader: `uniform float time,night,rain;
 uniform sampler2D bubbles;
 varying vec4 mark;
 varying vec2 sea;
 void main(){
  vec2 wash=sea+vec2(.31,.53)*time;
  vec3 eddy=texture2D(bubbles,wash*.023).rgb-.5;
  float lace=texture2D(bubbles,wash*.133+.027*eddy.xy).b;
  vec3 fleck=texture2D(bubbles,wash*.43+.035*eddy.xy).rgb;
  float d=mark.y;
  float x=abs(mark.x+.35*eddy.x+.19*eddy.y);
  float ridge=x-.32*d-.33;
  float rim=1.-smoothstep(.03,.41+.056*d,abs(ridge));
  float curl=1.-smoothstep(0.,.22+.041*d,abs(ridge+.94+.05*d));
  float froth=1.-smoothstep(.33,1.22+.062*d,x);
  float water=max(rim,.69*curl+.89*froth*smoothstep(4.,7.,d));
  float boil=water-.68*lace+.28*fleck.b+.31*eddy.y;
  float body=smoothstep(.05,.65,boil);
  float gain=mark.z*smoothstep(0.,.68,d)*(1.-smoothstep(1.5,5.8,mark.w));
  float alpha=gain*water*(.34+.66*body);
  vec3 day=mix(vec3(.28,.83,.87),vec3(.97,1.,.99),body);
  vec3 glow=mix(vec3(.0,.48,.93),vec3(.14,1.,.98),body);
  float dark=smoothstep(.53,.94,night);
  glow+=vec3(.84,.28,.05)*smoothstep(.72,.91,fleck.r);
  gl_FragColor=vec4(mix(day*(1.-rain*.17),glow,dark),sqrt(gain)*alpha+dark*.14*alpha);
 }`,
  });
}

// Two small sheets of spray. Faster sailing lifts their arcs, while a
// passing crest raises the source even on the low side of a heeled boat.
export function spray(group, uniforms) {
  const mesh = new T.InstancedMesh(
    new T.PlaneGeometry(),
    new T.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `uniform float time,power;
  ${swell}
  varying vec2 at;
  varying float alpha;
  void main(){
   float i=float(gl_InstanceID),side=mod(i,2.)*2.-1.;
   vec3 seed=fract(i*vec3(.3197,.6281,.0891));
   float u=fract(time*(1.48+.42*seed.z)+i*.137);
   float lift=u*(1.-u)*power*(.63+1.98*seed.x);
   float aft=.85*seed.z+u*(1.6+3.3*power);
   vec3 p=vec3(side*(.42+.35*aft+u*seed.y),0.,aft-2.82);
   vec4 world=modelMatrix*vec4(p,1.);
   world.y=seaLevel(world.xz).x+lift;
   vec4 v=viewMatrix*world;
   at=position.xy;
   v.xy+=at*vec2(.86,1.28)*(.046+.087*seed.y)*(1.-.56*u);
   alpha=(1.-smoothstep(.45,1.,u))*power;
   gl_Position=projectionMatrix*v;
  }`,
      fragmentShader: `uniform float night;
  varying vec2 at; varying float alpha;
  void main(){
   vec3 ink=mix(vec3(.91,1.,1.),vec3(.31,.96,1.),night);
   gl_FragColor=vec4(ink,alpha*(1.-smoothstep(.065,.25,dot(at,at))));
  }`,
    }),
    244,
  );
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  group.add(mesh);
  return mesh;
}
