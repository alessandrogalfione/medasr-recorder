// From a take's decoded samples to the saved file: 16 kHz mono 16-bit PCM WAV.
// Pure functions, no browser APIs.

export const TARGET_SAMPLE_RATE = 16000;

// The resampling filter is a sinc under a Blackman window, ZERO_CROSSINGS wide on
// each side, with its cutoff at CUTOFF of the lower Nyquist frequency. For
// 48 kHz to 16 kHz that is flat up to about 6.7 kHz and silent (below -70 dB)
// from 8 kHz, so nothing aliases.
const ZERO_CROSSINGS = 32;
const CUTOFF = 0.92;
// The filter is tabulated once, KERNEL_STEPS points per zero crossing, and read
// with linear interpolation.
const KERNEL_STEPS = 256;
const KERNEL = new Float32Array(ZERO_CROSSINGS * KERNEL_STEPS + 2);
for (let i = 0; i <= ZERO_CROSSINGS * KERNEL_STEPS; i++) {
  const x = i / KERNEL_STEPS;
  const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
  const w = (Math.PI * x) / ZERO_CROSSINGS; // 0..π across half the window
  KERNEL[i] = sinc * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w));
}

/**
 * Join captured chunks into one array.
 * @param {Float32Array[]} chunks
 * @returns {Float32Array}
 */
export function concatSamples(chunks) {
  const joined = new Float32Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/**
 * Resample mono audio with a windowed-sinc low-pass filter (band-limited, so
 * downsampling does not alias).
 * @param {Float32Array} samples
 * @param {number} fromRate
 * @param {number} toRate
 * @returns {Float32Array}
 */
export function resample(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples.slice();
  const step = fromRate / toRate; // input samples per output sample
  const scale = Math.min(1, toRate / fromRate) * CUTOFF; // zero crossings per input sample
  const halfWidth = ZERO_CROSSINGS / scale; // in input samples
  const output = new Float32Array(Math.floor(samples.length / step));
  for (let n = 0; n < output.length; n++) {
    const centre = n * step;
    const first = Math.max(0, Math.ceil(centre - halfWidth));
    const last = Math.min(samples.length - 1, Math.floor(centre + halfWidth));
    let sum = 0;
    let weights = 0;
    for (let k = first; k <= last; k++) {
      const position = Math.abs(k - centre) * scale * KERNEL_STEPS;
      const i = Math.floor(position);
      const weight = KERNEL[i] + (KERNEL[i + 1] - KERNEL[i]) * (position - i);
      sum += samples[k] * weight;
      weights += weight;
    }
    output[n] = weights === 0 ? 0 : sum / weights; // unit gain at DC, also at the edges
  }
  return output;
}

/**
 * Encode mono samples in [-1, 1] as a 16-bit PCM WAV file.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @returns {ArrayBuffer}
 */
export function encodeWav(samples, sampleRate) {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // size of the fmt chunk
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // bytes per second
  view.setUint16(32, bytesPerSample, true); // bytes per frame
  view.setUint16(34, 8 * bytesPerSample, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * bytesPerSample, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return buffer;
}

/**
 * How loud a take is: its peak, and the share of samples at full scale.
 * @param {Float32Array} samples
 * @returns {{ peak: number, clippedShare: number }}
 */
export function levels(samples) {
  let peak = 0;
  let atFullScale = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    if (a >= 0.99) atFullScale++;
  }
  return { peak, clippedShare: samples.length === 0 ? 0 : atFullScale / samples.length };
}
