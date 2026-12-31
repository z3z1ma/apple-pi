const { sin, cos, random } = Math;

// Camera right projected onto the horizontal plane. Keep sounds in both
// ears, even when standing right beside an emitter.
export function source({ x = 0, y = 0, z = 0, yaw = 0 }, sx, sz, radius, sy = y) {
  const dx = sx - x,
    dz = sz - z;
  const distance = Math.hypot(dx, dz, sy - y);
  return { pan: (dx * cos(yaw) - dz * sin(yaw)) / (1 + distance), gain: 1 / (1 + (distance / radius) ** 2) };
}

export function wash(output, buffer, rate, hz) {
  const ctx = output.context;
  const loop = ctx.createBufferSource();
  loop.buffer = buffer;
  loop.loop = true;
  loop.playbackRate.value = rate;
  const color = ctx.createBiquadFilter();
  color.frequency.value = hz;
  const level = ctx.createGain();
  level.gain.value = 0;
  const position = ctx.createStereoPanner();
  loop.connect(color).connect(level).connect(position).connect(output);
  loop.start(0, random() * buffer.duration);
  function update(volume, cutoff = hz, pan = 0, pitch) {
    const now = ctx.currentTime;
    if (pitch !== undefined) loop.playbackRate.setTargetAtTime(pitch, now, 0.23);
    color.frequency.setTargetAtTime(cutoff, now, 0.21);
    level.gain.setTargetAtTime(volume, now, 0.19);
    position.pan.setTargetAtTime(pan, now, 0.085);
  }
  update.stop = () => {
    level.gain.setTargetAtTime(0, ctx.currentTime, 0.085);
    loop.stop(ctx.currentTime + 0.85);
  };
  return update;
}
