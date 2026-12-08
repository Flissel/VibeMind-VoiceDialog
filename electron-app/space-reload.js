/**
 * Ctrl+R and F5 reload the space view in front of the main window.
 *
 * The app sets no menu of its own, so the default Reload (Ctrl+R) reloaded the 3D scene behind a
 * space, or nothing, and F5 was not bound at all: a page whose service had restarted stayed stale.
 * Here every webContents gets a key hook; when a view is in front of the main window, the key
 * reloads that view (through the manager that owns it, so the check and the status card work as on
 * first opening) and goes no further. With no view in front the key is left alone. The log names
 * the owner, never an address.
 */

/** True for F5, or R with Ctrl (Cmd on macOS) and without Alt; key down only, no auto-repeat. */
function isReloadKey(input, platform = process.platform) {
  if (!input || typeof input !== 'object' || input.type !== 'keyDown' || input.isAutoRepeat) return false;
  if (input.key === 'F5') return true;
  const letter = typeof input.key === 'string' ? input.key.toLowerCase() : '';
  const command = Boolean(input.control) || (platform === 'darwin' && Boolean(input.meta));
  return letter === 'r' && command && !input.alt;
}

/** The view in front of a window, or null (with several attached, the last one is on top). */
function frontViewOf(win) {
  if (!win) return null;
  try {
    if (typeof win.getBrowserView === 'function') return win.getBrowserView() || null;
  } catch (_) {
    // several views attached: getBrowserView refuses, the list says which is on top
  }
  if (typeof win.getBrowserViews === 'function') {
    const views = win.getBrowserViews() || [];
    return views.length ? views[views.length - 1] : null;
  }
  return null;
}

/** Every view attached to a window; never throws. */
function viewsOf(win) {
  try {
    if (typeof win.getBrowserViews === 'function') return win.getBrowserViews() || [];
  } catch (_) {
    return [];
  }
  const front = frontViewOf(win);
  return front ? [front] : [];
}

/**
 * Reloads the view in front. owners: [{ name, owns(view), reload() }]; the first that owns the
 * view reloads it, else the page itself is reloaded. Returns false when no view is in front.
 */
function reloadFront({ frontView, owners = [], logger = console }) {
  if (!frontView) return false;
  const owner = owners.find((candidate) => {
    try {
      return Boolean(candidate && typeof candidate.owns === 'function' && candidate.owns(frontView));
    } catch (_) {
      return false;
    }
  });
  try {
    if (owner) {
      logger.log(`[Reload] ${owner.name}`);
      owner.reload();
      return true;
    }
    const contents = frontView.webContents;
    if (contents && !(typeof contents.isDestroyed === 'function' && contents.isDestroyed()) && typeof contents.reload === 'function') {
      logger.log('[Reload] unbekannte Ansicht');
      contents.reload();
    }
  } catch (error) {
    logger.log(`[Reload] nicht moeglich (${(error && error.name) || 'Fehler'})`);
  }
  return true;
}

/** The owner whose side column `view` is (owner.ownsColumn), or null. An owner that throws counts as none. */
function columnOwner(owners, view) {
  return (owners || []).find((candidate) => {
    try {
      return Boolean(candidate && typeof candidate.ownsColumn === 'function' && candidate.ownsColumn(view));
    } catch (_) {
      return false;
    }
  }) || null;
}

/**
 * Hooks the reload keys into every webContents (app 'web-contents-created') and into the main
 * window's own one if it exists already. Only input of the main window or of a view on it counts.
 * owners: () => the owner list of reloadFront.
 */
function installReloadKeys({ app, getMainWindow, owners = () => [], logger = console, platform = process.platform }) {
  const hooked = new WeakSet();
  const attach = (contents) => {
    if (!contents || typeof contents.on !== 'function' || hooked.has(contents)) return;
    hooked.add(contents);
    contents.on('before-input-event', (event, input) => {
      if (!isReloadKey(input, platform)) return;
      const win = getMainWindow();
      if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return;
      let target = null;
      if (contents === win.webContents) {
        target = frontViewOf(win); // typed in the scene: the view in front
      } else {
        // typed inside a view: that view, even when another (the eyeTerm preview) lies on top
        target = viewsOf(win).find((view) => view && view.webContents === contents) || null;
      }
      if (!target) return; // the scene keeps the key; other windows (DevTools) are left alone
      event.preventDefault();
      // Typed inside a side column (the chat of a tab): only the column is reloaded. The page beside it
      // stays as it is, with whatever the person has typed there and not saved yet.
      const column = target.webContents === contents ? columnOwner(owners(), target) : null;
      if (column) {
        try {
          logger.log(`[Reload] ${column.name}: Spalte`);
          if (!(typeof contents.isDestroyed === 'function' && contents.isDestroyed())) contents.reload();
        } catch (error) {
          logger.log(`[Reload] nicht moeglich (${(error && error.name) || 'Fehler'})`);
        }
        return;
      }
      reloadFront({ frontView: target, owners: owners(), logger });
    });
  };
  app.on('web-contents-created', (_event, contents) => attach(contents));
  const win = getMainWindow();
  if (win && win.webContents) attach(win.webContents);
  return attach;
}

module.exports = { isReloadKey, frontViewOf, reloadFront, installReloadKeys };
