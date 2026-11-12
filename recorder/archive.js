// What a speaker returns: one ZIP archive holding a folder named by the
// anonymous speaker ID, with a WAV per recorded sentence, the speaker manifest,
// the recordings manifest and the accepted consent text.

import { formatCsv } from './tables.js';
import { zip } from './zip.js';

/**
 * @param {object} session
 * @param {string} session.speaker  The anonymous speaker ID.
 * @param {import('./tables.js').Sentence[]} session.sentences  The speaker's list, in table order.
 * @param {import('./store.js').Consent} session.consent
 * @param {import('./store.js').TakeInfo[]} session.takes
 * @param {(sentenceId: string) => Promise<ArrayBuffer | undefined>} session.getAudio
 * @returns {Promise<{ name: string, parts: Uint8Array[] }>}
 */
export async function buildArchive({ speaker, sentences, consent, takes, getAudio }) {
  const encoder = new TextEncoder();
  const takeOf = new Map(takes.map((take) => [take.sentenceId, take]));
  const recorded = sentences.filter((sentence) => takeOf.has(sentence.sentenceId));

  const speakerManifest = formatCsv([
    ['speaker', 'consent_timestamp', 'consent_version', 'gender', 'device'],
    [speaker, consent.timestamp, consent.version, consent.gender, consent.device],
  ]);
  const recordingsManifest = formatCsv([
    ['sentence_id', 'speaker', 'audio', 'duration_seconds', 'recorded_at', 'source_format'],
    ...recorded.map(({ sentenceId }) => {
      const take = takeOf.get(sentenceId);
      return [sentenceId, speaker, `${sentenceId}.wav`, take.durationSeconds.toFixed(3), take.recordedAt, take.format];
    }),
  ]);

  const files = [
    { name: `${speaker}/speaker.csv`, data: encoder.encode(speakerManifest) },
    { name: `${speaker}/recordings.csv`, data: encoder.encode(recordingsManifest) },
    { name: `${speaker}/consent.txt`, data: encoder.encode(consent.text) },
  ];
  for (const { sentenceId } of recorded) {
    const wav = await getAudio(sentenceId);
    if (!wav) throw new Error(`The recording of ${sentenceId} is missing`);
    files.push({ name: `${speaker}/${sentenceId}.wav`, data: new Uint8Array(wav) });
  }
  return { name: `${speaker}.zip`, parts: zip(files, new Date()) };
}
