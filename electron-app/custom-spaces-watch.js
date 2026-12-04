/**
 * Notices changes of the custom spaces file (custom-spaces.js) while the app runs.
 *
 * The writer replaces the file atomically (a .tmp file, then a rename over the old one), so a watch
 * on the file itself would be lost with the first new version. The folder of the file is watched
 * instead, and only events for the file's own name (or without a name) count. Many events in a row
 * give one call. When the folder cannot be watched (it does not exist yet, or the watch fails), the
 * file is polled instead. The log never names the path or anything of the content.
 */
const path = require('node:path');

function watchCustomSpaces(filePath, onChange, {
  fs = require('node:fs'), debounceMs = 400, pollMs = 5000, logger = console,
  setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout,
} = {}) {
  if (!filePath) return { close() {} };
  const base = path.basename(filePath);
  const windows = process.platform === 'win32';
  const isOurs = (name) => name === null || name === undefined
    || (windows ? String(name).toLowerCase() === base.toLowerCase() : String(name) === base);

  let closed = false;
  let timer = null;
  let watcher = null;
  let polling = false;

  const failed = (error) => logger.log(`[CustomSpaces] Aenderung nicht uebernommen (${(error && error.name) || 'Fehler'})`);
  const fire = () => {
    timer = null;
    if (closed) return;
    try {
      const result = onChange();
      if (result && typeof result.catch === 'function') result.catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  const kick = () => {
    if (closed) return;
    if (timer) cancel(timer);
    timer = later(fire, debounceMs);
  };
  const onPoll = (current, previous) => {
    if (!current || !previous) return;
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) kick();
  };
  const stopWatch = () => {
    if (!watcher) return;
    try { watcher.close(); } catch (_) { /* already gone */ }
    watcher = null;
  };
  const poll = () => {
    if (polling || closed) return;
    stopWatch();
    polling = true;
    fs.watchFile(filePath, { interval: pollMs, persistent: false }, onPoll);
    logger.log(`[CustomSpaces] Ordner nicht beobachtbar, Datei wird alle ${pollMs} ms geprueft`);
  };

  try {
    watcher = fs.watch(path.dirname(filePath), { persistent: false }, (_type, name) => { if (isOurs(name)) kick(); });
    watcher.on('error', poll);
  } catch (_) {
    watcher = null;
    poll();
  }

  return {
    close() {
      if (closed) return;
      closed = true;
      if (timer) cancel(timer);
      timer = null;
      stopWatch();
      if (polling) fs.unwatchFile(filePath, onPoll);
      polling = false;
    },
  };
}

module.exports = { watchCustomSpaces };
