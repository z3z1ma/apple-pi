const { random } = Math;
export const tau = Math.PI * 2;
export const noise = () => 2 * random() - 1;

export function sample(ctx, seconds, wave, channels = 1, rate = 24000) {
  const buffer = ctx.createBuffer(channels, Math.ceil(seconds * rate), rate);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      data[i] = wave(t) * Math.min(1, t * 1500, (seconds - t) * 100);
    }
  }
  return buffer;
}

export function play(bus, buffer, at, volume, semitones = 0, pan = 0, earliest = at) {
  const rate = 2 ** (semitones / 12);
  const offset = Math.max(0, earliest - at) * rate;
  if (offset >= buffer.duration) return;
  const ctx = bus.context;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  const position = ctx.createStereoPanner();
  position.pan.value = pan;
  source.connect(gain).connect(position).connect(bus);
  source.start(Math.max(at, earliest), offset);
  return source;
}
