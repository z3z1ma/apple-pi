import { islands } from "./voyage-plan.js";
import { breaker } from "./ocean-wave.js";

// Screen-space pigments, like the distant sky. World coordinates keep
// every ripple anchored as the camera moves along the boardwalk.
export const seaPaint = `
uniform float time,night,dusk,rain;
${breaker}
uniform vec3 solar,lunar;
uniform vec4 hulls[6],isles[${islands.length}];
uniform sampler2D shore,bubbles;
varying vec3 at;
varying vec2 tilt;

vec3 textureAt(vec2 p){return texture2D(bubbles,p/128.).rgb;}
vec2 chart(vec2 p){return (p+vec2(72.,-52.))/vec2(160.,80.);}
float sat(float x){return clamp(x,0.,1.);}

// Extend the sightline below the water to an upside-down harbor.
// The surface normal breaks each lamp into warm strokes of light.
float lamps(vec3 ray,vec2 drift){
 vec2 mirror=at.xz+ray.xz*(3.21+2.*drift.y)/max(.055,-ray.y)+drift;
 float d=texture2D(shore,chart(mirror)).b*8.;
 return 1.-smoothstep(.13,.74,d)+.19*(1.-smoothstep(.31,1.71,d));
}
float rings(vec2 p){
 vec3 seed=texture2D(bubbles,(floor(p)+.5)/128.).rgb;
 float t=fract(time*1.31+seed.b+seed.r*3.);
 float d=length(fract(p)-.5-.47*(seed.rg-.5));
 return (1.-smoothstep(.0,.035,abs(d-.29*t)))*(1.-t);
}
// Project the lantern room into a ragged, elongated light path.
float beacon(vec3 ray,float rough){
 vec2 d=vec2(-33.,104.)-at.xz;
 float t=dot(d,ray.xz)/max(.001,dot(ray.xz,ray.xz));
 float x=length(d-t*ray.xz+vec2(1.,.5)*rough*(1.+.13*t));
 float y=abs(16.65+ray.y*t);
 float a=time*.62831853;
 vec2 bearing=vec2(sin(a),cos(a));
 float pulse=pow(sat(-dot(d,bearing)/max(.01,length(d))),16.);
 return step(0.,t)*(1.-smoothstep(.1,.85,x))*(1.-smoothstep(1.,15.,y))*(.6+pulse);
}
// Stroke in an inverted silhouette. A half hull vector gives the
// reflected width as a sailboat swings on its mooring.
vec3 strait(vec3 sea,vec3 ray,float rough,float dark){
 vec2 dir=ray.xz/max(.0001,length(ray.xz)),side=vec2(dir.y,-dir.x);
 vec3 canvas=mix(vec3(1.,.916,.727),vec3(1.,.54,.3),dusk);
 canvas=mix(canvas,vec3(.38,.54,.78),dark);
 for(int i=0;i<6;i++){
   vec4 boat=hulls[i];
   vec2 delta=boat.xy-at.xz;
   float d=dot(delta,dir);
   float h=abs(dot(boat.zw,side))+(i==0?2.:.72);
   float x=abs(dot(delta,side)+rough*(1.+.22*d));
   if(x<h && d>0. && d<36.){
     float w=smoothstep(.0,.22,1.-x/h);
     float fall=i==0?34.:22.;
     // In a near-vertical survey the reflected mast nearly disappears
     // under its own hull instead of tracing a stripe to the camera.
     float elevation=max(0.,-ray.y)/max(.02,length(ray.xz));
     float t=sat(max(d/fall,d*elevation/(i==0?16.:10.))+.33*rough);
     float sail=smoothstep(.19,.26,t)*(1.-smoothstep(.46,.93,t+x/h*.67));
     vec3 shade=mix(vec3(.018,.076,.14),vec3(.056,.32,.423),t);
     vec3 ink=mix(shade,canvas,sail);
     if(i==0)w*=1.-smoothstep(453.,522.,abs(boat.x));
     sea=mix(sea,ink,w*sat(.64+.46*rough)*(1.-smoothstep(.09,1.,t)));
   }
 }
 // Darken the shallow bowl under the keel, even in the lee of a wave.
 vec2 r=hulls[5].xy-at.xz, keel=hulls[5].zw/3.25;
 float shadow=length(vec2(dot(r,vec2(keel.y,-keel.x))*.76,dot(r,keel)*.298));
 return sea*(.43+.57*smoothstep(.42,1.49,shadow+.17*rough));
}
vec3 glitter(vec3 ray,vec3 normal,float rough,float dark,float dist){
 vec3 light=mix(solar,lunar,dark);
 vec3 r=reflect(ray,normal);
 float shine=sat(dot(r,light));
 float star=pow(shine,86.)*.36+pow(shine,490.)*1.8;
 vec3 gold=mix(vec3(1.,.957,.775),vec3(1.,.515,.207),dusk);
 vec3 trail=mix(gold,vec3(.58,.81,1.),dark);
 float glint=smoothstep(.56,.72,rough+.11*r.y)*(1.-smoothstep(26.,103.,dist));
 return trail*(star+glint*.99)*(1.-rain*.91);
}
void main(){
 vec2 p=at.xz;
 if(p.y<74. && abs(p.x)<80.)discard;
 vec3 ray=at-cameraPosition;
 float dist=length(ray);ray/=dist;
 float dark=smoothstep(.52,1.,night);
 float farSea=smoothstep(16.,130.,dist);
 vec2 uv=chart(p);
 vec2 bank=texture2D(shore,uv).rg*8.;
 float edge=max(abs(uv.x-.5),abs(uv.y-.5));
 bank=mix(bank,vec2(8.),smoothstep(.46,.5,edge));

 // Continue the surf beyond the ends of the quay map. The outer
 // bluffs undulate from the city wall to a low broken shelf.
 float outcrop=abs(p.x)-78.;
 if(outcrop>-3. && outcrop<225. && p.y<100.){
   float rocks=87.6+2.*cos(outcrop*(.51/2.7))+.61*sin(outcrop*.78);
   float cliff=max(max(-outcrop,outcrop-221.),abs(p.y-rocks)-.48);
   bank.r=min(bank.r,cliff);
 }
 // A sandy shelf gives way to deep water outside each crown. The
 // same world-space chart the pilot uses also drives the breakers.
 float beach=100.;
 vec4 isle=vec4(0.);
 for(int i=0;i<${islands.length};i++){
   vec4 island=isles[i];
   float d=distance(p,island.xy)-island.z;
   if(d<beach){beach=d;isle=island;}
 }
 vec2 a=textureAt(p*vec2(.89,1.86)+vec2(.42,1.18)*time).rg-.5;
 vec2 b=textureAt(p*vec2(2.4,6.7)+1.3*a+vec2(-1.24,1.86)*time).rg-.5;
 vec2 c=textureAt(p*vec2(6.,22.)+2.*b+vec2(.27,3.)*time).rg-.5;
 vec2 drift=.66*a+.52*b+.24*c;
 float rough=drift.x+.67*drift.y;
 vec3 normal=normalize(vec3(-tilt.x,1.,-tilt.y)+vec3(drift.x,0.,drift.y)*(.44+.23*rain));
 float grazing=pow(sat(1.-dot(normal,-ray)),3.);
 float rip=sat(.4+rough+1.51*tilt.y);
 float caustic=smoothstep(.54,.63,rip);
 float crest=sin(phaseAt(p));
 float shelf=1.-smoothstep(1.,19.,beach+3.*rough+1.7*sin(.58*p.y+.3*p.x));
 bank.r=min(bank.r,beach+.7*sin(.54*p.x+.44*p.y)+.4*sin(.35*p.y-.81*p.x));
 float shallow=1.-smoothstep(.1,7.5,bank.r+.96*rough);
 vec3 floorInk=mix(vec3(.026,.274,.449),vec3(.015,.624,.622),.16+.73*shallow+.11*crest);
 floorInk=mix(floorInk,vec3(.011,.198,.415),.68*smoothstep(125.,182.,p.y)*(1.-shelf));
 floorInk=mix(floorInk,vec3(.015,.775,.708),.9*shelf);
 floorInk=mix(floorInk,vec3(.036,.132,.29)+vec3(.02,.138,.11)*shelf,dark);
 vec3 rim=mix(vec3(.448,.832,.934),vec3(.982,.561,.379),dusk);
 rim=mix(rim,vec3(.15,.31,.52),dark);
 vec3 sea=floorInk+(.10*rip+.11*caustic)*vec3(.58,.97,.97)*(1.-.71*dark);
 sea=mix(sea,rim,.12+grazing*.46+farSea*.26);
 sea=mix(sea,vec3(.22,.35,.434)+rip*.13,rain*.63*(1.-.84*dark));
 sea*=.46+.54*smoothstep(0.,1.8,bank.g+.38*rough);
 sea*=.73+.27*smoothstep(.0,1.4,bank.r);
 // A broken inverted wash beneath the headlands falls away in
 // proportion to the elevation of the eye above the waterline.
 if(beach<43.){
   vec2 toward=isle.xy-p;
   float nearFace=dot(ray.xz,toward)/max(.01,length(toward));
   float extent=clamp(.8*isle.w+6.,8.,34.)*smoothstep(.18,.94,nearFace);
   float tint=1.-smoothstep(.2,4.+extent,beach+rough*(2.+extent*.61));
   sea=mix(sea,vec3(.034,.126,.162),tint*(.54-.31*dark));
 }
 if(p.y>81.)sea=strait(sea,ray,rough,dark);
 sea+=glitter(ray,normal,rough,dark,dist);
 sea+=vec3(1.,.74,.24)*beacon(ray,rough)*(.1+.78*night);

 // The surge races around each outcrop and trails fine bubbles into
 // deep water. Larger combs cross the open sea in the same direction.
 float swash=.5+.5*crest;
 float reach=.71+swash*1.33+shelf*(1.06+.84*sin(beach*1.48+time*2.));
 float d=max(0.,bank.r+.47*a.y+.32*b.x+.14*c.y);
 vec2 wash=p+vec2(.11,.56)*time;
 float lace=textureAt(wash*17.+4.*a+1.5*b).b;
 float fizz=textureAt(wash*49.+5.*drift).b;
 float tide=1.-smoothstep(.0,reach,d);
 float seam=1.-smoothstep(.02,.18,abs(d-reach));
 float foam=smoothstep(.3,.55,tide+.42*seam+.18*swash-.93*lace+.42*fizz);
 float roller=smoothstep(.78,.99,crest+.28*rough);
 float flecks=smoothstep(.25,.44,rough+.16*caustic)*roller;
 foam=max(foam*(1.-smoothstep(2.,2.8,d)),flecks);
 foam*=.38+.62*smoothstep(.0,1.12,bank.g);
 vec3 froth=mix(vec3(.86,1.,.993),vec3(.27,.467,.606),dark)*(1.-rain*.21);
 sea=mix(sea,froth,foam*(.64+.36*swash));
 sea+=.076*roller*(1.-dark);
 sea+=vec3(.0,.37,.36)*shelf*foam*dark;
 if(night>.1)sea+=vec3(1.,.67,.24)*lamps(ray,drift)*smoothstep(.1,1.,night);
 if(rain>.0 && dist<19.)sea+=rings(p*1.31)*rain*(1.-smoothstep(8.,19.,dist))*(.21-.12*dark);
 vec3 horizon=mix(vec3(.344,.637,.784),vec3(.764,.447,.451),dusk);
 horizon=mix(horizon,vec3(.133,.222,.397),dark);
 horizon=mix(horizon,mix(vec3(.62,.719,.814),vec3(.17,.213,.298),dark),rain);
 // Keep the strait textured from the mountain, then join the sky's
 // matching band of distant water before the camera clips the plane.
 float swell=textureAt(p*vec2(.18,.61)+vec2(.03,.74)*time).x-.5;
 horizon+=.14*swell*(1.-smoothstep(158.,285.,dist))*(1.-dark)*(1.-rain);
 float openSea=smoothstep(86.,144.,cameraPosition.z);
 sea=mix(sea,horizon,smoothstep(32.,mix(192.-107.*rain,314.-167.*rain,openSea),dist));
 gl_FragColor=vec4(sea,1.);
}`;
