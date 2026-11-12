// What survives closing the page: each session's consent and takes, in the
// browser's IndexedDB. Nothing leaves the device.
//
// A session is one speaker reading one table. A take can only be saved for a
// session whose consent is stored: the store itself refuses it otherwise.

const DATABASE = 'medasr-recorder';

/**
 * @typedef {{ timestamp: string, version: string, gender: string, device: string, text: string }} Consent
 *   `text` is the consent text as it was accepted.
 * @typedef {{ sentenceId: string, durationSeconds: number, recordedAt: string, format: string }} TakeInfo
 *   `format` is the format the browser recorded the take in, before it became a WAV.
 */

/** @param {IDBRequest} request */
function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** @param {IDBTransaction} transaction */
function completed(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(undefined);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error('The transaction was aborted'));
  });
}

/**
 * Open the store of one session.
 * @param {string} session  The session's key, e.g. `test/S03`.
 */
export async function openStore(session) {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => {
    const db = opening.result;
    db.createObjectStore('consents'); // key: session
    // The takes' details and audio are stored apart, so that listing the takes
    // does not load every recording.
    db.createObjectStore('takes', { keyPath: ['session', 'sentenceId'] });
    db.createObjectStore('audio'); // key: [session, sentenceId]
  };
  /** @type {IDBDatabase} */
  const db = await result(opening);
  const ofSession = IDBKeyRange.bound([session], [session, []]);

  return {
    /** @returns {Promise<Consent | undefined>} */
    getConsent() {
      return result(db.transaction('consents').objectStore('consents').get(session));
    },

    /** @param {Consent} consent */
    async saveConsent(consent) {
      const transaction = db.transaction('consents', 'readwrite');
      transaction.objectStore('consents').put(consent, session);
      await completed(transaction);
    },

    /** @returns {Promise<TakeInfo[]>} */
    async listTakes() {
      const takes = await result(db.transaction('takes').objectStore('takes').getAll(ofSession));
      return takes.map(({ session: _, ...take }) => take);
    },

    /**
     * Save a sentence's take.
     * @param {TakeInfo} take
     * @param {ArrayBuffer} wav
     */
    async saveTake(take, wav) {
      const transaction = db.transaction(['consents', 'takes', 'audio'], 'readwrite');
      const done = completed(transaction);
      const consent = await result(transaction.objectStore('consents').get(session));
      if (!consent) {
        transaction.abort();
        await done.catch(() => {});
        throw new Error('A take cannot be saved before consent is given');
      }
      transaction.objectStore('takes').put({ session, ...take });
      transaction.objectStore('audio').put(wav, [session, take.sentenceId]);
      await done;
    },

    /** @param {string} sentenceId */
    async deleteTake(sentenceId) {
      const transaction = db.transaction(['takes', 'audio'], 'readwrite');
      transaction.objectStore('takes').delete([session, sentenceId]);
      transaction.objectStore('audio').delete([session, sentenceId]);
      await completed(transaction);
    },

    /**
     * @param {string} sentenceId
     * @returns {Promise<ArrayBuffer | undefined>}
     */
    getAudio(sentenceId) {
      return result(db.transaction('audio').objectStore('audio').get([session, sentenceId]));
    },

    /** Delete the session's consent and takes from this device. */
    async clear() {
      const transaction = db.transaction(['consents', 'takes', 'audio'], 'readwrite');
      transaction.objectStore('consents').delete(session);
      transaction.objectStore('takes').delete(ofSession);
      transaction.objectStore('audio').delete(ofSession);
      await completed(transaction);
    },
  };
}
