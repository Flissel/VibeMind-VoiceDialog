/**
 * The four channels of the local page "Auftraege", main-process side.
 *
 * The page reads the project manager (pm-data.js) and Schedule, Research and Minibook through the
 * brain (orders-data.js); it chats with the project manager. Only that page may ask, and only while
 * the person may use the entry on the active brand (ExternalSpaceManager.has). The rule is asked
 * before the call and again when the answer is there: an answer or an error for a page that may no
 * longer ask is dropped, and the page gets the refusal. A chat message already on its way is not
 * called back. The keys of the project manager stay here and never reach the page.
 */
const NOT_ALLOWED = 'Nicht erlaubt.';

/**
 * `externalSpaces` returns the ExternalSpaceManager, or null while there is none. The reader, the
 * project and the chat are loaded and built at the first allowed call, the last two once.
 */
function registerOrders({ ipcMain, externalSpaces, readOrders, createPmProject, createPmChat, log = () => {} }) {
    const allowed = (event) => {
        const manager = externalSpaces();
        return Boolean(manager) && manager.has('orders') && manager.ownsPage('orders', event.sender);
    };
    const handle = (channel, refusal, answer) => ipcMain.handle(channel, async (event, value) => {
        if (!allowed(event)) return refusal;
        try {
            const result = await answer(value);
            return allowed(event) ? result : refusal;
        } catch (error) {
            if (!allowed(event)) return refusal;
            throw error;
        }
    });

    let project = null;
    const projectOf = () => project || (project = (createPmProject || require('./pm-data').createPmProject)());
    let chat = null;
    const chatOf = () => chat || (chat = (createPmChat || require('./pm-data').createPmChat)({ log }));

    handle('orders:read', { sections: [] },
        (teil) => (readOrders || require('./orders-data').readOrders)({ teil: teil === 'pm' ? 'pm' : undefined }));
    handle('orders:pm-project', { ok: false, text: NOT_ALLOWED }, (slug) => projectOf()(slug));
    handle('orders:pm-chat-state', { aktiv: false, text: '' }, () => chatOf().state());
    handle('orders:pm-chat-send', { ok: false, text: NOT_ALLOWED }, (text) => chatOf().send(text));
}

module.exports = { registerOrders };
