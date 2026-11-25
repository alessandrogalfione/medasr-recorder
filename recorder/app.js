// The Recorder page: consent first, then one sentence at a time.
//
// It is opened with a personal link, `?table=<name>&speaker=<anonymous ID>`,
// and shows that speaker's rows of the table, in table order. A retake ID
// (`S02b`) gets the sentences the retake list gives it.

import { buildArchive } from './archive.js';
import { TARGET_SAMPLE_RATE, encodeWav, levels, resample } from './audio.js';
import { openMicrophone } from './capture.js';
import { CONSENT_VERSION, DEVICES, GENDERS, consentRecord, consentText } from './consent.js';
import { openStore } from './store.js';
import { RETAKES, SENTENCE_TABLES, parseRetakes, parseSentenceTable, sentencesForSpeaker } from './tables.js';

const MIN_TAKE_SECONDS = 0.5; // shorter is a slip of the finger
const MAX_TAKE_SECONDS = 60; // a recording left running is stopped and discarded
const QUIET_PEAK = 0.01; // below this the microphone is probably muted
const CLIPPED_SHARE = 0.001; // share of samples at full scale that counts as clipping

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

const state = {
  speaker: '',
  /** @type {import('./tables.js').Sentence[]} */
  sentences: [],
  /** @type {Awaited<ReturnType<typeof openStore>>} */
  store: /** @type {any} */ (null), // set by init before any screen is shown
  /** @type {import('./store.js').Consent | undefined} */
  consent: undefined,
  /** @type {Map<string, import('./store.js').TakeInfo>} */
  takes: new Map(),
  index: 0,
  /** @type {Awaited<ReturnType<typeof openMicrophone>> | null} */
  microphone: null,
  /** @type {'idle' | 'opening' | 'starting' | 'recording' | 'saving' | 'deleting'} */
  phase: 'idle',
  startedAt: 0,
  ticker: 0,
  /** @type {File | null} */
  archive: null,
};

function show(/** @type {string} */ screen) {
  for (const section of document.querySelectorAll('.screen')) {
    /** @type {HTMLElement} */ (section).hidden = section.id !== `screen-${screen}`;
  }
  window.scrollTo(0, 0);
}

/** Show the message screen: the page cannot go on. */
function showProblem(/** @type {string} */ title, /** @type {string} */ body) {
  $('message-title').textContent = title;
  $('message-body').textContent = body;
  show('message');
}

const currentSentence = () => state.sentences[state.index];
const currentTake = () => state.takes.get(currentSentence().sentenceId);
const microphoneReady = () => state.microphone !== null && state.microphone.live;
/** The index of the first sentence without a take, or -1. */
const firstUnrecorded = () => state.sentences.findIndex((sentence) => !state.takes.has(sentence.sentenceId));

// ---- Start-up ----

async function init() {
  const params = new URLSearchParams(location.search);
  const table = params.get('table') ?? '';
  const speaker = params.get('speaker') ?? '';
  if (!Object.prototype.hasOwnProperty.call(SENTENCE_TABLES, table) || speaker === '') {
    return showProblem('Link incompleto', 'Apri questa pagina dal link personale che hai ricevuto: contiene il tuo codice.');
  }
  if (
    !navigator.mediaDevices?.getUserMedia ||
    !window.MediaRecorder ||
    !window.indexedDB ||
    !(window.AudioContext ?? window.webkitAudioContext)
  ) {
    return showProblem(
      'Questo browser non può registrare',
      'Apri il link con una versione aggiornata di Chrome, Safari, Firefox o Edge. L\'indirizzo deve iniziare con https.',
    );
  }
  try {
    const fetchText = async (/** @type {string} */ url) => {
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
      return response.text();
    };
    const [tableText, retakeText] = await Promise.all([fetchText(SENTENCE_TABLES[table]), fetchText(RETAKES)]);
    state.sentences = sentencesForSpeaker(parseSentenceTable(tableText), speaker, parseRetakes(retakeText));
  } catch (error) {
    console.error(error);
    return showProblem('Non riesco a caricare le frasi', 'Controlla la connessione a internet e ricarica la pagina.');
  }
  if (state.sentences.length === 0) {
    return showProblem(
      'Codice non riconosciuto',
      `Non ci sono frasi per il codice ${speaker}. Controlla di aver aperto il link giusto.`,
    );
  }
  state.speaker = speaker;
  $('speaker-code').textContent = `Codice ${speaker}`;
  $('speaker-code').hidden = false;

  try {
    state.store = await openStore(`${table}/${speaker}`);
    state.consent = await state.store.getConsent();
    state.takes = new Map((await state.store.listTakes()).map((take) => [take.sentenceId, take]));
  } catch (error) {
    console.error(error);
    return showProblem(
      'Non riesco a salvare su questo dispositivo',
      'Il browser non permette di salvare le registrazioni. Se stai usando la navigazione privata, apri il link in una finestra normale.',
    );
  }
  // Ask the browser not to evict the takes when storage runs short.
  navigator.storage?.persist?.().catch(() => {});

  // A consent given to an earlier wording is asked again.
  if (state.consent?.version === CONSENT_VERSION) resume();
  else showConsent();
}

/** Go to the first sentence without a take, or to the export screen when there is none. */
function resume() {
  const next = firstUnrecorded();
  if (next < 0) showExport();
  else showSentence(next);
}

// ---- Consent ----

function showConsent() {
  state.consent = undefined;
  const text = consentText(state.speaker, state.sentences.length);
  $('consent-title').textContent = text.title;
  $('consent-intro').textContent = text.intro;
  $('consent-points').replaceChildren(
    ...text.points.flatMap((point) => {
      const heading = document.createElement('h2');
      heading.textContent = point.heading;
      const body = document.createElement('p');
      body.textContent = point.body;
      return [heading, body];
    }),
  );
  $('consent-statement').textContent = text.statement;
  const fill = (/** @type {string} */ id, /** @type {string[][]} */ options) => {
    const select = /** @type {HTMLSelectElement} */ ($(id));
    if (select.options.length > 1) return;
    for (const [value, label] of options) select.add(new Option(label, value));
  };
  fill('gender', GENDERS);
  fill('device', DEVICES);
  show('consent');
}

async function acceptConsent(/** @type {SubmitEvent} */ event) {
  event.preventDefault();
  if (!(/** @type {HTMLInputElement} */ ($('consent-check')).checked)) return;
  const timestamp = new Date().toISOString();
  const consent = {
    timestamp,
    version: CONSENT_VERSION,
    gender: /** @type {HTMLSelectElement} */ ($('gender')).value,
    device: /** @type {HTMLSelectElement} */ ($('device')).value,
    // The text as accepted, kept word for word for the returned archive.
    text: consentRecord(state.speaker, state.sentences.length, timestamp),
  };
  await state.store.saveConsent(consent);
  state.consent = consent;
  state.archive = null;
  resume();
}

// ---- One sentence at a time ----

async function showSentence(/** @type {number} */ index) {
  state.index = index;
  const total = state.sentences.length;
  $('progress-text').textContent = `Frase ${index + 1} di ${total}`;
  const bar = /** @type {HTMLProgressElement} */ ($('progress-bar'));
  bar.max = total;
  bar.value = state.takes.size;
  $('sentence-text').textContent = currentSentence().text;
  setStatus('');
  setPlayback(null);
  updateControls();
  show('record');
  const take = currentTake();
  if (take) {
    const wav = await state.store.getAudio(take.sentenceId);
    if (wav && state.index === index && state.phase === 'idle') setPlayback(wav);
  }
}

function setStatus(/** @type {string} */ message, warning = false) {
  $('status').textContent = message;
  $('status').classList.toggle('warning', warning);
}

function setPlayback(/** @type {ArrayBuffer | null} */ wav) {
  const audio = /** @type {HTMLAudioElement} */ ($('playback'));
  audio.pause();
  if (audio.src) URL.revokeObjectURL(audio.src);
  audio.removeAttribute('src');
  audio.hidden = wav === null;
  if (wav) audio.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
}

function updateControls() {
  const record = /** @type {HTMLButtonElement} */ ($('record-button'));
  const recording = state.phase === 'recording';
  const idle = state.phase === 'idle';
  record.disabled = !idle && !recording;
  record.classList.toggle('recording', recording);
  if (recording) record.textContent = 'Ferma';
  else if (state.phase === 'opening') record.textContent = 'Attivo il microfono…';
  else if (state.phase === 'saving') record.textContent = 'Salvo…';
  else record.textContent = microphoneReady() ? 'Registra' : 'Attiva il microfono';

  // A sentence with a take cannot be recorded over: the take is deleted first,
  // so that pressing a button never starts a recording the speaker did not expect.
  const hasTake = currentTake() !== undefined;
  record.hidden = hasTake;
  $('delete-button').hidden = !hasTake;
  /** @type {HTMLButtonElement} */ ($('delete-button')).disabled = !idle;
  /** @type {HTMLElement} */ (document.querySelector('.meter')).hidden = hasTake;

  /** @type {HTMLButtonElement} */ ($('previous-button')).disabled = !idle || state.index === 0;
  /** @type {HTMLButtonElement} */ ($('next-button')).disabled = !idle || !currentTake();
  /** @type {HTMLButtonElement} */ ($('export-button')).disabled = !idle;
  $('next-button').textContent = state.index === state.sentences.length - 1 ? 'Fine →' : 'Avanti →';
  if (!recording) $('level').style.width = '0';
}

async function onRecordButton() {
  if (state.phase === 'recording') return stopRecording();
  if (state.phase !== 'idle' || currentTake()) return;
  if (!state.consent) return showConsent(); // no recording before consent
  if (!microphoneReady()) return activateMicrophone();
  await startRecording();
}

async function activateMicrophone() {
  state.phase = 'opening';
  updateControls();
  try {
    state.microphone?.close();
    state.microphone = null;
    state.microphone = await openMicrophone();
    setStatus('Microfono attivo. Premi «Registra», leggi la frase, poi premi «Ferma».');
  } catch (error) {
    console.error(error);
    const name = error instanceof Error ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      setStatus('Il browser non ha il permesso di usare il microfono. Consentilo nelle impostazioni del sito e riprova.', true);
    } else if (name === 'NotFoundError') {
      setStatus('Non trovo nessun microfono su questo dispositivo.', true);
    } else {
      setStatus('Non riesco ad attivare il microfono. Chiudi le altre app che lo usano e riprova.', true);
    }
  }
  state.phase = 'idle';
  updateControls();
}

async function startRecording() {
  const microphone = /** @type {NonNullable<typeof state.microphone>} */ (state.microphone);
  state.phase = 'starting'; // set before waiting, so that a second tap does nothing
  updateControls();
  setPlayback(null);
  try {
    await microphone.start();
  } catch (error) {
    console.error(error);
    state.phase = 'idle';
    setStatus('Non riesco ad avviare la registrazione. Riprova.', true);
    updateControls();
    return;
  }
  state.phase = 'recording';
  state.startedAt = performance.now();
  updateControls();
  tick();
  state.ticker = window.setInterval(tick, 100);
}

/** While recording: the timer, the level meter and the time limit. */
function tick() {
  const seconds = (performance.now() - state.startedAt) / 1000;
  setStatus(`Sto registrando… ${seconds.toFixed(0)} s`);
  const level = state.microphone?.level() ?? 0;
  $('level').style.width = `${Math.min(100, Math.round(Math.sqrt(level) * 100))}%`;
  if (seconds >= MAX_TAKE_SECONDS) {
    stopRecording('La registrazione è durata troppo ed è stata scartata. Registra ancora la frase.');
  }
}

/**
 * End the take and save it.
 * @param {string} [discard]  Why the take is not kept, when it was cut short
 *   rather than ended by the speaker.
 */
async function stopRecording(discard) {
  if (state.phase !== 'recording') return;
  const microphone = /** @type {NonNullable<typeof state.microphone>} */ (state.microphone);
  window.clearInterval(state.ticker);
  const { sentenceId } = currentSentence();
  state.phase = 'saving';
  updateControls();
  try {
    const captured = await microphone.stop();
    if (discard) {
      setStatus(discard, true);
    } else if (captured.samples.length / captured.sampleRate < MIN_TAKE_SECONDS) {
      setStatus('La registrazione è troppo breve. Premi «Registra», leggi tutta la frase, poi premi «Ferma».', true);
    } else {
      const samples = resample(captured.samples, captured.sampleRate, TARGET_SAMPLE_RATE);
      const wav = encodeWav(samples, TARGET_SAMPLE_RATE);
      const take = {
        sentenceId,
        durationSeconds: samples.length / TARGET_SAMPLE_RATE,
        recordedAt: new Date().toISOString(),
        format: captured.format,
      };
      await state.store.saveTake(take, wav);
      state.takes.set(sentenceId, take);
      state.archive = null;
      /** @type {HTMLProgressElement} */ ($('progress-bar')).value = state.takes.size;
      setPlayback(wav);
      const { peak, clippedShare } = levels(samples);
      if (peak < QUIET_PEAK) {
        setStatus('Non si sente quasi niente: controlla il microfono, poi cancella la registrazione e rifalla.', true);
      } else if (clippedShare > CLIPPED_SHARE) {
        setStatus('Il volume è troppo alto: allontanati un po\' dal microfono, poi cancella la registrazione e rifalla.', true);
      } else {
        setStatus('Registrazione salvata. Riascoltala qui sotto: se va bene vai avanti, altrimenti cancellala e rifalla.');
      }
    }
  } catch (error) {
    console.error(error);
    setStatus('Non sono riuscito a salvare la registrazione. Registra ancora la frase.', true);
  } finally {
    state.phase = 'idle';
    updateControls();
  }
}

/** Delete the current sentence's take, so that the sentence can be recorded again. */
async function deleteTake() {
  const take = currentTake();
  if (state.phase !== 'idle' || !take) return;
  state.phase = 'deleting';
  updateControls();
  try {
    await state.store.deleteTake(take.sentenceId);
    state.takes.delete(take.sentenceId);
    state.archive = null;
    /** @type {HTMLProgressElement} */ ($('progress-bar')).value = state.takes.size;
    setPlayback(null);
    setStatus(
      microphoneReady()
        ? 'Registrazione cancellata. Quando vuoi, premi «Registra» e leggi di nuovo la frase.'
        : 'Registrazione cancellata. Attiva il microfono per registrare di nuovo la frase.',
    );
  } catch (error) {
    console.error(error);
    setStatus('Non sono riuscito a cancellare la registrazione. Riprova.', true);
  } finally {
    state.phase = 'idle';
    updateControls();
  }
}

function goNext() {
  if (!currentTake()) return; // a sentence is not skipped
  if (state.index === state.sentences.length - 1) resume();
  else showSentence(state.index + 1);
}

// ---- Returning the recordings ----

const EXPORT_FAILED = 'Non riesco a preparare il file. Ricarica la pagina e riprova.';

async function showExport() {
  setPlayback(null);
  const total = state.sentences.length;
  const recorded = state.takes.size;
  const complete = recorded === total;
  $('export-title').textContent = complete ? 'Hai finito, grazie!' : 'Invio delle registrazioni';
  $('export-summary').textContent = complete
    ? `Hai registrato tutte le ${total} frasi. Manca solo l'invio.`
    : `Hai registrato ${recorded} frasi su ${total}. Puoi tornare alle frasi e finire, oppure inviare quelle già fatte.`;
  $('export-status').textContent = '';
  /** @type {HTMLButtonElement} */ ($('download-button')).disabled = recorded === 0;
  $('share-button').hidden = true;
  /** @type {HTMLDetailsElement} */ (document.querySelector('#screen-export details')).open = false;
  show('export');
  if (recorded === 0) return;
  // The archive is built now, so that the buttons act at once when pressed:
  // browsers only let a page share files right after a tap.
  try {
    const archive = await currentArchive();
    $('share-button').hidden = !navigator.canShare?.({ files: [archive] });
  } catch (error) {
    console.error(error);
    $('export-status').textContent = EXPORT_FAILED;
  }
}

async function currentArchive() {
  if (!state.archive) {
    const { name, parts } = await buildArchive({
      speaker: state.speaker,
      sentences: state.sentences,
      consent: /** @type {import('./store.js').Consent} */ (state.consent),
      takes: [...state.takes.values()],
      getAudio: (sentenceId) => state.store.getAudio(sentenceId),
    });
    state.archive = new File(parts, name, { type: 'application/zip' });
  }
  return state.archive;
}

async function downloadArchive() {
  let archive;
  try {
    archive = await currentArchive();
  } catch (error) {
    console.error(error);
    $('export-status').textContent = EXPORT_FAILED;
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(archive);
  link.download = archive.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  $('export-status').textContent = `Ho scaricato ${archive.name}: lo trovi tra i download. Ora caricalo nella cartella condivisa.`;
}

async function shareArchive() {
  if (!state.archive) return;
  try {
    await navigator.share({ files: [state.archive] });
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortError')) console.error(error);
  }
}

async function clearDevice() {
  state.microphone?.close();
  await state.store.clear();
  location.reload();
}

// ---- Wiring ----

$('consent-form').addEventListener('submit', acceptConsent);
$('record-button').addEventListener('click', onRecordButton);
$('delete-button').addEventListener('click', deleteTake);
$('previous-button').addEventListener('click', () => showSentence(state.index - 1));
$('next-button').addEventListener('click', goNext);
$('export-button').addEventListener('click', showExport);
$('download-button').addEventListener('click', downloadArchive);
$('share-button').addEventListener('click', shareArchive);
$('back-button').addEventListener('click', () => {
  const next = firstUnrecorded();
  showSentence(next < 0 ? state.sentences.length - 1 : next);
});
$('clear-button').addEventListener('click', clearDevice);
// A phone silences the microphone of a page in the background, so a take that
// was running there is not kept.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopRecording('La registrazione è stata interrotta perché la pagina è passata in secondo piano. Registra ancora la frase.');
  }
});

init().catch((error) => {
  console.error(error);
  showProblem('Qualcosa non ha funzionato', 'Ricarica la pagina. Se il problema continua, avvisa chi ti ha mandato il link.');
});
