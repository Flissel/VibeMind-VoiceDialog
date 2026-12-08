/**
 * The conversation with the agent "abrechnung" over OpenFang (Pipeline Teil C, Aufgabe 7).
 *
 * The chat column in the tab "Abrechnung" talks through the main process; this module holds the agent's
 * name, the frame said in front of every sentence and the sentences the column shows. The talking itself is
 * openfang-agent-chat.js. The agent only drafts offers: sending, accepting and "Vertrag unterschrieben" stay
 * with the person, in the Abrechnung or in Sales.
 */
const { createOpenFangAgentChat } = require('./openfang-agent-chat');

const AGENT = 'abrechnung';

/** Said in front of every sentence. */
const FRAME = '[Abrechnung-Chat] Antworte auf Deutsch und knapp. Du legst nur Entwürfe an; senden, annehmen und „Vertrag unterschrieben“ macht der Mensch in der Abrechnung oder in Sales.\n---\n';

const TEXT = Object.freeze({
  keinOpenFang: 'OpenFang antwortet nicht. Ohne OpenFang kann der Abrechnungs-Agent nicht antworten; die Abrechnung links geht weiter.',
  keinAgent: 'Der Abrechnungs-Agent ist in OpenFang nicht eingerichtet.',
  fehlgeschlagen: 'Der Abrechnungs-Agent hat nicht geantwortet. Bitte noch einmal versuchen.',
  fehlgeschlagenMitGrund: (grund) => `Der Abrechnungs-Agent hat nicht geantwortet. OpenFang meldet: ${grund}`,
  neueSitzung: 'Verlauf neu begonnen: Die Sitzung des Abrechnungs-Agenten wurde zurückgesetzt, frühere Antworten kennt er nicht mehr.',
  leer: 'Die Nachricht ist leer.',
  zuLang: 'Die Nachricht ist zu lang: höchstens 4000 Zeichen.',
});

/** As the field of the column (maxLength), checked once more in the main process. */
const MAX_ZEICHEN = 4000;

/**
 * The main process checks a sentence of the column before it goes to the agent: { ok: false, error } for
 * anything but a string with text of at most MAX_ZEICHEN characters, null when it may go.
 */
function nachrichtFehler(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: TEXT.leer };
  if (text.length > MAX_ZEICHEN) return { ok: false, error: TEXT.zuLang };
  return null;
}

function createAbrechnungChat({ env = process.env, fetchImpl = globalThis.fetch, log = () => {}, now = Date.now } = {}) {
  const chat = createOpenFangAgentChat({ agent: AGENT, frame: FRAME, texte: TEXT, env, fetchImpl, log, now });

  /** What the column shows above the chat. */
  function state() {
    return { agent: AGENT };
  }

  return { state, send: (text) => chat.send(text) };
}

module.exports = { createAbrechnungChat, nachrichtFehler, MAX_ZEICHEN, AGENT, FRAME, TEXT };
