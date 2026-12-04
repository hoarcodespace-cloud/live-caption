const test = require("node:test");
const assert = require("node:assert/strict");
const pcm = require("../src/pcm");

test("mixes stereo Windows audio to mono", () => {
  const mixed = pcm.mixToMono([new Float32Array([0, 1]), new Float32Array([1, 1])]);
  assert.deepEqual(Array.from(mixed), [0.5, 1]);
});

test("downsamples microphone audio to 16 kHz", () => {
  const input = new Float32Array(48000).fill(0.5);
  const output = pcm.downsample(input, 48000, 16000);
  assert.equal(output.length, 16000);
  assert.ok(Math.abs(output[0] - 0.5) < 0.0001);
});

test("converts samples to 16-bit PCM", () => {
  const output = pcm.floatTo16BitPCM(new Float32Array([0, 1, -1, 2]));
  assert.deepEqual(Array.from(output), [0, 32767, -32768, 32767]);
});
