/**
 * The context a sentence from the chat of the app carries to the Brain.
 *
 * `eingabe: "getippt"` tells the Brain that a person typed the sentence into a chat field of the
 * app and sent it themselves. The Brain lets a Desktop task run only then. So the mark is set here,
 * in the main process, and nowhere else: whatever `eingabe` a context brings along is dropped, and
 * it is set only when the chat field reported a send by the person (`typed === true`). Voice,
 * follow-ups, repeats by the app and anything automatic never set it.
 *
 * Python cannot tell where a message came from: the generic `to-python` channel lets any page
 * forward any message. So a typed sentence also carries `eingabe_beleg`, a random value that
 * only this main process knows and hands to the Python process in its environment at spawn
 * (VIBEMIND_EINGABE_BELEG). Python keeps the mark only with that value (python/ipc/clawport_handlers.py).
 */
'use strict';

const crypto = require('crypto');

const TYPED = 'getippt';
const PROOF_ENV = 'VIBEMIND_EINGABE_BELEG';
const NATIVE = 'bestaetigt_nativ';
const REMOTE = 'fernsteuerung_offen';
const PROOF = crypto.randomBytes(32).toString('hex'); // new with every start, never sent to a renderer

/**
 * @param {unknown} context   what the renderer sends (open bubble, cards), may be missing
 * @param {unknown} typed     true only for a send by the person in a chat field
 * @returns {object|undefined} the context to pass on, undefined when there is nothing to pass
 */
function chatContext(context, typed, { remoteOpen = false } = {}) {
    const base = context && typeof context === 'object' && !Array.isArray(context) ? { ...context } : {};
    delete base.eingabe;
    // a native confirmation and the test mode are said only by this process (fernsteuerung.js)
    delete base[NATIVE];
    delete base[REMOTE];
    if (remoteOpen) base[REMOTE] = true;
    else if (typed === true) base.eingabe = TYPED;
    return Object.keys(base).length ? base : undefined;
}

/** The message for Python for a sentence of a chat field of the app. */
function chatMessage(text, context, typed, proof = PROOF, { remoteOpen = false } = {}) {
    const message = { type: 'chat_text_input', text };
    const passed = chatContext(context, typed, { remoteOpen });
    if (passed) message.context = passed;
    if (passed && passed.eingabe === TYPED) message.eingabe_beleg = proof;
    return message;
}

/**
 * A message from the generic `to-python` channel never carries the mark nor the proof: only
 * chatMessage() of the main process may. Returns a cleaned copy (or the message as it is).
 */
function withoutTypedMark(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
    const clean = { ...message };
    delete clean.eingabe_beleg;
    // `eingabe_art` and `sitzung` are said by the main process as well (withOrigin), never by a page
    if (clean.context && typeof clean.context === 'object' && !Array.isArray(clean.context)
        && ['eingabe', NATIVE, 'eingabe_art', 'sitzung'].some((key) => key in clean.context)) {
        clean.context = { ...clean.context };
        delete clean.context.eingabe;
        delete clean.context[NATIVE];
        delete clean.context.eingabe_art;
        delete clean.context.sitzung;
    }
    return clean;
}

/**
 * The answer of the person from the native dialog (fernsteuerung.js), for the question `frage_id` of
 * the Brain. Carries the proof like a typed sentence; Python keeps `bestaetigt_nativ` only with it.
 */
function nativeConfirmation(question, ja, context, proof = PROOF) {
    const base = chatContext(context, false) || {};
    base[NATIVE] = { art: question.art, frage_id: question.frage_id, ja: ja === true };
    return { type: 'chat_text_input', text: ja === true ? 'Ja, freigeben' : 'Nein', context: base, eingabe_beleg: proof };
}

/**
 * Where a sentence came from, for the Brain's event of the sentence (vibemind-os core/satz_ereignis.py):
 *
 *   sitzung      one id per start of the app. Every sentence of this start carries it, typed or spoken
 *                (Python gets it in its environment, SESSION_ENV), so the Brain can tell which
 *                sentences belong together.
 *   eingabe_art  "getippt" for a sentence the person sent themselves from the app (the same sends that
 *                carry the mark `eingabe`). Anything else carries none: the app cannot tell a repeat
 *                from a follow-up, so it claims nothing.
 *
 * Both are information only. No right hangs on them: the Brain lets a Desktop task run on the mark
 * `eingabe` with its proof, as before, and on nothing here.
 */
const SESSION_ENV = 'VIBEMIND_SITZUNG';
const SESSION = crypto.randomBytes(16).toString('hex'); // new with every start

function withOrigin(message, session = SESSION) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
    // A sentence without any context stays without one: for the Brain a context is a signal of its
    // own (it then looks for fixed sentences of the Ideas space), so none is made up here.
    const given = message.context && typeof message.context === 'object' && !Array.isArray(message.context)
        ? message.context : null;
    if (!given || !Object.keys(given).length) return message;
    const context = { ...given, sitzung: session };
    delete context.eingabe_art; // said only here, never by the page
    if (given.eingabe === TYPED) context.eingabe_art = TYPED;
    return { ...message, context };
}

/**
 * For the one way to Python of the main process (main.js sendToPython): a sentence of a chat field
 * gets its origin, every other message stays as it is. A sentence that came over the generic
 * channel of the page has lost `eingabe` before (withoutTypedMark), so it says no "getippt" here.
 */
function withChatOrigin(message, session = SESSION) {
    return message && typeof message === 'object' && message.type === 'chat_text_input' ? withOrigin(message, session) : message;
}

const PREVIEW_CHARS = 150;
// Messages whose content never goes into the renderer console: the place of the person (open
// bubble with its title, cards, selection) that the page answers for a spoken sentence, and a
// typed sentence with its text and its place.
const PREVIEW_WITHOUT_CONTENT = new Set(['ort_stand', 'chat_text_input']);

/**
 * What the renderer console shows of a message to Python: the first characters of it. For a
 * message in PREVIEW_WITHOUT_CONTENT only its kind and length. The proof of a typed sentence
 * never goes into a log or a renderer.
 */
function logPreview(message, json = JSON.stringify(message)) {
    const type = message && typeof message === 'object' ? message.type : undefined;
    if (PREVIEW_WITHOUT_CONTENT.has(type)) return JSON.stringify({ type, laenge: String(json).length });
    const shown = message && message.eingabe_beleg ? JSON.stringify({ ...message, eingabe_beleg: '***' }) : String(json);
    return shown.substring(0, PREVIEW_CHARS);
}

/**
 * What the renderer console shows of a message from Python: only its kind and length. Answers,
 * lists with titles and transcripts stay out of the console, whatever the kind.
 */
function incomingPreview(message, length) {
    const type = message && typeof message === 'object' ? message.type : undefined;
    return JSON.stringify({ type, laenge: Number.isFinite(length) ? length : String(JSON.stringify(message)).length });
}

/** The environment of the Python process with the session of this start (for spoken sentences). */
function withSession(env, session = SESSION) {
    return { ...env, [SESSION_ENV]: session };
}

/** The environment of the Python process with the proof of this start. */
function withProof(env, proof = PROOF) {
    return { ...env, [PROOF_ENV]: proof };
}

module.exports = { chatContext, chatMessage, nativeConfirmation, withoutTypedMark, withProof, withOrigin, withChatOrigin, withSession, logPreview, incomingPreview, TYPED, PROOF_ENV, SESSION_ENV, NATIVE, REMOTE };
