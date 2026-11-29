/**
 * Where the person is when a sentence goes to the Brain: the same for a typed and a spoken sentence.
 *
 * The context of a sentence is built in one place (ideas-chat.js contextNow, sentence-answer.js
 * contextFor): the space on screen, in the Ideas space the open bubble and its cards. This file adds
 * what the scene knows about the place itself, for the Brain's event of the sentence (vibemind-os
 * core/satz_ereignis.py):
 *
 *   ansicht            the view inside the space. For now only in Ideas: "bubble" (one is open) or
 *                      "uebersicht". Other spaces carry none yet.
 *   vorheriger_reiter  the space the person came from, when the scene knows it.
 *
 * Spoken sentences: the voice part (Python) knows nothing of the screen. When a sentence was spoken it
 * asks with `ort_frage`; the answer `ort_stand` is this same context, taken at that moment. It goes
 * over the generic channel to Python, which any page could use, so it proves nothing and carries no
 * mark of the person: the main process strips `eingabe` there (chat-input.js withoutTypedMark), and
 * Python drops it again (ipc/voice_manager.py ort_saeubern).
 */
(function (root) {
    'use strict';

    const PLAIN_SPACE = /^[a-z0-9_]{1,32}$/;

    /**
     * The context with the place added. `scene`: { previous } as the scene keeps it.
     * Returns the context unchanged when it names no space; never changes it in place.
     */
    function withPlace(context, scene) {
        if (!context || typeof context !== 'object' || Array.isArray(context)) return context;
        const space = typeof context.space === 'string' ? context.space : '';
        if (!PLAIN_SPACE.test(space)) return context;
        const placed = { ...context };
        if (space === 'ideas') placed.ansicht = context.bubble ? 'bubble' : 'uebersicht';
        const previous = scene && typeof scene.previous === 'string' ? scene.previous : '';
        if (PLAIN_SPACE.test(previous) && previous !== space) placed.vorheriger_reiter = previous;
        return placed;
    }

    /**
     * The answer to `ort_frage` of the voice part: { type: 'ort_stand', id, context } or null.
     * `contextNow`: the context a typed sentence would carry right now.
     */
    function answerFor(message, contextNow, scene) {
        const id = message && typeof message.id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(message.id) ? message.id : '';
        if (!id) return null;
        let context;
        try {
            context = typeof contextNow === 'function' ? contextNow() : undefined;
        } catch (e) {
            context = undefined;
        }
        return { type: 'ort_stand', id, context: withPlace(context, scene) || null };
    }

    const api = { withPlace, answerFor };
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

    // ── in the page ───────────────────────────────────────────────────────
    const scene = () => {
        const app = root.multiverseApp;
        return { previous: app && typeof app.spaceBefore === 'string' ? app.spaceBefore : '' };
    };
    /** The context a sentence carries right now, wherever it is typed or spoken. */
    const contextNow = () => {
        const chat = root.VibeIdeasChat;
        if (chat && typeof chat.contextNow === 'function') return chat.contextNow();
        const app = root.multiverseApp;
        return app && typeof app.currentSpace === 'string' ? { space: app.currentSpace } : undefined;
    };
    root.VibeSatzOrt = { withPlace: (context) => withPlace(context, scene()), answerFor };

    // The page has one listener per interest on the messages of Python (preload.js onPythonMessage);
    // this is the one for the question of the voice part.
    if (root.vibemind && typeof root.vibemind.onPythonMessage === 'function') {
        root.vibemind.onPythonMessage((message) => {
            if (!message || message.type !== 'ort_frage') return;
            const answer = answerFor(message, contextNow, scene());
            if (answer && typeof root.vibemind.sendToPython === 'function') root.vibemind.sendToPython(answer);
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
