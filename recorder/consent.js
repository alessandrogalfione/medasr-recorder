// The consent wording, in one place. The page shows it, the speaker manifest
// records its version, and the returned archive carries the accepted text.
//
// The wording must be approved by the researcher. Any change to it after a
// speaker has consented needs a new CONSENT_VERSION.

export const CONSENT_VERSION = 'v1';

export const RESEARCHER = 'Alessandro Galfione';

export const GENDERS = [
  ['female', 'Donna'],
  ['male', 'Uomo'],
  ['other', 'Altro'],
  ['undisclosed', 'Preferisco non dirlo'],
];

export const DEVICES = [
  ['phone', 'Smartphone'],
  ['tablet', 'Tablet'],
  ['laptop', 'Computer portatile'],
  ['desktop', 'Computer fisso'],
];

/**
 * The consent text for one speaker.
 * @param {string} speaker  The anonymous speaker ID.
 * @param {number} sentenceCount
 * @returns {{ title: string, intro: string, points: { heading: string, body: string }[], statement: string }}
 */
export function consentText(speaker, sentenceCount) {
  return {
    title: 'Consenso alla registrazione della voce',
    intro:
      `Grazie per l'aiuto! Ti chiedo di registrare la tua voce mentre leggi ${sentenceCount} brevi frasi ` +
      'che contengono nomi di farmaci. Le registrazioni servono per un progetto di ricerca universitario ' +
      `che misura quanto bene un sistema di riconoscimento vocale trascrive i nomi dei ` +
      'farmaci in italiano. Prima di iniziare, leggi queste informazioni.',
    points: [
      {
        heading: 'La partecipazione è volontaria',
        body:
          'Partecipare non è un obbligo. Puoi interrompere in qualsiasi momento, senza dare spiegazioni ' +
          'e senza alcuna conseguenza.',
      },
      {
        heading: 'Che cosa viene raccolto',
        body:
          'Le registrazioni audio delle frasi che leggi, il genere che indichi e il tipo di dispositivo ' +
          'che usi. Non vengono raccolti il tuo nome, la tua email o altri dati di contatto. Le frasi sono ' +
          'inventate: non riguardano te né la tua salute. Le registrazioni restano su questo dispositivo ' +
          'finché non sei tu a inviarle.',
      },
      {
        heading: 'Codice anonimo',
        body:
          `Le tue registrazioni sono identificate solo dal codice anonimo ${speaker}. Il tuo nome non ` +
          'compare né nei dati né nella relazione del progetto. La voce però è una caratteristica ' +
          'personale: chi ti conosce potrebbe riconoscerti ascoltando le registrazioni.',
      },
      {
        heading: 'Pubblicazione con licenza CC BY 4.0',
        body:
          'Le registrazioni, insieme al genere e al tipo di dispositivo, potranno essere pubblicate come ' +
          'dati di ricerca aperti con licenza Creative Commons Attribuzione 4.0 Internazionale (CC BY 4.0). ' +
          'Chiunque potrà scaricarle, riutilizzarle e ridistribuirle, anche a scopo commerciale, citando la fonte.',
      },
      {
        heading: 'Diritto di ritirarti',
        body:
          `Fino alla pubblicazione dei dati puoi ritirare il consenso: basta comunicare il tuo codice ` +
          `(${speaker}) al responsabile del progetto, ${RESEARCHER}, e le tue registrazioni saranno ` +
          'cancellate. Dopo la pubblicazione non è più possibile ritirare le copie già diffuse.',
      },
    ],
    statement:
      'Ho almeno 18 anni, ho letto le informazioni qui sopra e acconsento alla registrazione della mia ' +
      'voce e alla sua pubblicazione con licenza CC BY 4.0.',
  };
}

/**
 * The accepted consent as plain text, for the returned archive.
 * @param {string} speaker
 * @param {number} sentenceCount
 * @param {string} acceptedAt  ISO 8601 timestamp.
 * @returns {string}
 */
export function consentRecord(speaker, sentenceCount, acceptedAt) {
  const text = consentText(speaker, sentenceCount);
  return [
    text.title,
    `Versione del testo: ${CONSENT_VERSION}`,
    '',
    text.intro,
    '',
    ...text.points.flatMap((point) => [`${point.heading}. ${point.body}`, '']),
    `[x] ${text.statement}`,
    '',
    `Codice anonimo: ${speaker}`,
    `Consenso dato il: ${acceptedAt}`,
    '',
  ].join('\n');
}
