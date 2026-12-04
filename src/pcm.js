(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.pcm = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function mixToMono(input) {
    if (input instanceof Float32Array) return input;
    const channels = Array.isArray(input) ? input.filter((channel) => channel && channel.length) : [];
    if (!channels.length) return new Float32Array(0);
    if (channels.length === 1) {
      return channels[0] instanceof Float32Array ? channels[0] : new Float32Array(channels[0]);
    }
    const length = channels[0].length;
    const mixed = new Float32Array(length);
    for (const channel of channels) {
      const count = Math.min(length, channel.length);
      for (let i = 0; i < count; i += 1) mixed[i] += channel[i];
    }
    const scale = 1 / channels.length;
    for (let i = 0; i < length; i += 1) mixed[i] *= scale;
    return mixed;
  }

  function downsample(buffer, inputRate, outputRate) {
    const samples = buffer instanceof Float32Array ? buffer : new Float32Array(buffer || []);
    if (!samples.length || !inputRate || !outputRate || outputRate >= inputRate) return samples;
    const ratio = inputRate / outputRate;
    const length = Math.floor(samples.length / ratio);
    const result = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j += 1) {
        sum += samples[j];
        count += 1;
      }
      result[i] = count ? sum / count : 0;
    }
    return result;
  }

  function floatTo16BitPCM(buffer) {
    const samples = buffer instanceof Float32Array ? buffer : new Float32Array(buffer || []);
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  return { mixToMono, downsample, floatTo16BitPCM };
});
