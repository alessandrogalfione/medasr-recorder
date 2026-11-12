// The microphone. Each take is recorded by the browser's MediaRecorder, then
// decoded back to samples.
//
// Reading raw samples through a Web Audio graph (an AudioWorklet) was tried
// first. In headless Chrome it left stretches of zeros, a few milliseconds
// long, in the audio, one or two a minute; MediaRecorder on the same stream had
// none. The price of MediaRecorder is one pass through a lossy codec (Opus or
// AAC), at a high bitrate.

const BITS_PER_SECOND = 128_000;

/**
 * @typedef {{ samples: Float32Array, sampleRate: number, format: string }} Captured
 *   A take's mono samples, their rate, and the format it was recorded in.
 */

/**
 * Ask for the microphone and keep it open. Call it from a click handler, so
 * that the browser lets the audio context start.
 */
export async function openMicrophone() {
  const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
  const context = new AudioContextClass(); // decodes the takes and feeds the level meter
  context.resume().catch(() => {});
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // The browser's call processing is asked off: echo cancellation and noise
      // suppression distort speech, and automatic gain pushes it into its limiter.
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (error) {
    context.close();
    throw error;
  }

  // The level meter is a convenience: recording works without it.
  /** @type {AnalyserNode | null} */
  let analyser = null;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
  } catch (error) {
    console.warn(error);
    analyser = null;
  }
  const meter = new Uint8Array(analyser ? analyser.fftSize : 0);

  /** @type {MediaRecorder | null} */
  let recorder = null;
  /** @type {Blob[]} */
  let parts = [];

  return {
    /** False once the browser or the system has taken the microphone away. */
    get live() {
      return stream.getAudioTracks().every((track) => track.readyState === 'live');
    },

    /** The microphone's level right now, 0 to 1. */
    level() {
      if (!analyser) return 0;
      analyser.getByteTimeDomainData(meter);
      let peak = 0;
      for (let i = 0; i < meter.length; i++) peak = Math.max(peak, Math.abs(meter[i] - 128));
      return peak / 128;
    },

    /** Start a take. Resolves once the browser is recording. */
    start() {
      context.resume().catch(() => {}); // a phone suspends the context in the background
      const starting = new MediaRecorder(stream, { audioBitsPerSecond: BITS_PER_SECOND });
      parts = [];
      starting.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data);
      };
      recorder = starting;
      return new Promise((resolve, reject) => {
        starting.onstart = () => resolve(undefined);
        starting.onerror = (event) => reject(/** @type {any} */ (event).error ?? new Error('The recorder failed'));
        starting.start();
      });
    },

    /**
     * End the take.
     * @returns {Promise<Captured>}
     */
    async stop() {
      const stopping = recorder;
      if (!stopping) throw new Error('No take is being recorded');
      recorder = null;
      if (stopping.state !== 'inactive') {
        await new Promise((resolve) => {
          stopping.onstop = resolve;
          stopping.stop();
        });
      }
      const encoded = await new Blob(parts).arrayBuffer();
      parts = [];
      /** @type {AudioBuffer} */
      const audio = await new Promise((resolve, reject) => context.decodeAudioData(encoded, resolve, reject));
      const samples = new Float32Array(audio.length);
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        const data = audio.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) samples[i] += data[i] / audio.numberOfChannels;
      }
      return { samples, sampleRate: audio.sampleRate, format: stopping.mimeType };
    },

    close() {
      for (const track of stream.getTracks()) track.stop();
      context.close();
    },
  };
}
