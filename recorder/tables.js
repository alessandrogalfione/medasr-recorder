// CSV tables: reading the sentence table (the contract in data/sentences/README.md)
// and writing the manifests. Pure functions, no browser APIs.

// The sentence tables a personal link can name, as URLs relative to the page.
// The locked tables are read where they live in the repo; the published site
// (`python -m medasr.recorder build`) keeps the same layout.
export const SENTENCE_TABLES = {
  validation: '../data/sentences/validation.csv',
  test: '../data/sentences/test.csv',
  fixture: 'fixtures/sentences.csv',
};

// The sentences a speaker records again in a session of their own, under a
// retake ID (`S02b`): columns `retake`, `speaker`, `sentence_id`.
export const RETAKES = '../data/sentences/retakes.csv';

/**
 * Parse CSV text (standard quoting, LF or CRLF line endings) into rows of fields.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; // skip a byte-order mark
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (quoted) throw new Error('CSV: a quoted field is never closed');
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Write rows of fields as CSV with LF line endings, quoting where needed.
 * @param {(string | number)[][]} rows
 * @returns {string}
 */
export function formatCsv(rows) {
  const quote = (value) => {
    const s = String(value);
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return rows.map((row) => row.map(quote).join(',') + '\n').join('');
}

/**
 * @typedef {{ sentenceId: string, text: string, speaker: string }} Sentence
 */

/**
 * Read a sentence table, keeping the columns the Recorder uses, in table order.
 * @param {string} csvText
 * @returns {Sentence[]}
 */
export function parseSentenceTable(csvText) {
  const [header, ...rows] = parseCsv(csvText);
  if (!header) throw new Error('The sentence table is empty');
  const column = (name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`The sentence table has no "${name}" column`);
    return index;
  };
  const id = column('sentence_id');
  const text = column('text');
  const speaker = column('speaker');
  return rows.map((row, n) => {
    if (row.length !== header.length) {
      throw new Error(`Sentence table row ${n + 2} has ${row.length} fields, not ${header.length}`);
    }
    return { sentenceId: row[id], text: row[text], speaker: row[speaker] };
  });
}

/**
 * @typedef {{ retake: string, speaker: string, sentenceId: string }} Retake
 */

/**
 * Read the retake list.
 * @param {string} csvText
 * @returns {Retake[]}
 */
export function parseRetakes(csvText) {
  const [header, ...rows] = parseCsv(csvText);
  if (!header || header.join(',') !== 'retake,speaker,sentence_id') {
    throw new Error('The retake list does not have the columns retake, speaker, sentence_id');
  }
  return rows.map(([retake, speaker, sentenceId]) => ({ retake, speaker, sentenceId }));
}

/**
 * One speaker's sentences, in table order. A retake ID gets the sentences the
 * retake list gives it, in table order.
 * @param {Sentence[]} table
 * @param {string} speaker
 * @param {Retake[]} [retakes]
 * @returns {Sentence[]}
 */
export function sentencesForSpeaker(table, speaker, retakes = []) {
  const own = table.filter((sentence) => sentence.speaker === speaker);
  if (own.length > 0) return own;
  const again = new Set(retakes.filter((row) => row.retake === speaker).map((row) => row.sentenceId));
  return table.filter((sentence) => again.has(sentence.sentenceId));
}
