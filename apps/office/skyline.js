import { airship } from "./voyage-sky-mail.js";
import { strait } from "./sky-sea.js";
import { wheel } from "./sky-wheel.js";
import { boats } from "./sky-boats.js";
import { almanac, sunPath, evening } from "./atmosphere.js";
import { streetLife } from "./sky-street.js";
import { air } from "./sky-air.js";
import { blocks, pigment, district, railway, train, tower, deckRise, railX } from "./sky-town.js";

export function trainPosition(time) {
  return { x: railX, z: ((time * 13 + 303) % 710) - 366 };
}
export function skyline({ group }) {
  let seed = 731;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const weather = almanac();
  const land = air(group, weather, rand);
  const material = pigment(weather, rand);
  blocks(group, material, (box) => district(box, rand));
  const traffic = streetLife(group, material, { ...weather, land }, rand);
  const mast = blocks(group, material, tower);
  mast.scale.setScalar(2.35);
  mast.position.set(126, 24, -166);
  mast.rotation.y = -0.87;
  const line = blocks(group, material, railway);
  line.rotation.y = -Math.PI / 2;
  line.position.x = railX - 17;
  const express = blocks(group, material, train);
  express.rotation.y = -Math.PI / 2;
  express.position.y = deckRise;
  wheel(group, weather);
  const fleet = boats(group, weather),
    passage = strait(group, weather),
    survey = airship(group, weather);
  return (frame) => {
    const { time, rain, night } = frame;
    traffic(time);
    sunPath(weather.solar.value, night);
    weather.dusk.value = evening(night);
    weather.time.value = time;
    weather.rain.value = rain;
    weather.night.value = night;
    fleet(frame);
    passage(time);
    survey(time);
    const position = trainPosition(time);
    express.position.x = position.x - 17;
    express.position.z = position.z - 24;
  };
}
