/**
 * Eine eigene Ansicht der App ueber einem Bereich der Rowboat-Seite. Rowboat meldet, wo der Bereich liegt
 * (`{ lage: 'sichtbar'|'verdeckt'|'weg', flaeche?: { x, y, width, height } }` in Bildpunkten der Rowboat-Ansicht), die
 * App legt ihre Ansicht dorthin. Hier steht nur das Allgemeine; Sitzung, Sperren und Inhalt gehoeren zur Ansicht selbst.
 */

/** Flaeche aus Rowboats Oberflaeche: vier endliche Zahlen mit echter Groesse, sonst null. */
function flaechePruefen(wert) {
  if (!wert || typeof wert !== 'object') return null;
  const { x, y, width, height } = wert;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/** Lage-Meldung: { lage, flaeche } oder null, wenn sie nicht zu gebrauchen ist. */
function lagePruefen(args) {
  if (!args || typeof args !== 'object') return null;
  if (args.lage === 'weg' || args.lage === 'verdeckt') return { lage: args.lage, flaeche: null };
  const flaeche = args.lage === 'sichtbar' ? flaechePruefen(args.flaeche) : null;
  return flaeche && { lage: 'sichtbar', flaeche };
}

/** Kanal, den die App selbst beantwortet, nur fuer Rowboats Hauptrahmen (Unterrahmen haben ohnehin kein Preload). */
function nurHauptrahmen(webContents, antwort) {
  return (event, args) => {
    if (!event || event.senderFrame !== webContents.mainFrame) throw new Error('Nur aus Rowboats Oberflaeche');
    return antwort(args);
  };
}

/** Flaeche (Bildpunkte der Rowboat-Ansicht) im Fenster, auf den Reiter begrenzt; null, wenn kein Platz bleibt. */
function ausschnitt(reiter, flaeche, mindestHoehe = 0) {
  const links = Math.max(0, Math.round(flaeche.x));
  const oben = Math.max(0, Math.round(flaeche.y));
  const rechts = Math.min(reiter.width, Math.round(flaeche.x + flaeche.width));
  const unten = Math.min(reiter.height, Math.round(flaeche.y + flaeche.height));
  if (rechts <= links || unten - oben <= mindestHoehe) return null;
  return { x: reiter.x + links, y: reiter.y + oben, width: rechts - links, height: unten - oben };
}

/**
 * Legt `ansicht` ({ setBounds(rect, { eingepasst }), verbergen(ja) }) auf die gemeldete Flaeche, ohne Flaeche auf den
 * ganzen Reiter. Verdeckt oder ohne Platz wird sie nur abgenommen.
 */
function ansichtLegen(ansicht, { reiter, flaeche = null, verdeckt = false, mindestHoehe = 0 }) {
  const ziel = flaeche ? ausschnitt(reiter, flaeche, mindestHoehe) : reiter;
  const weg = verdeckt || ziel === null;
  if (!weg) ansicht.setBounds(ziel, { eingepasst: ziel !== reiter });
  ansicht.verbergen(weg);
}

/** Haengt BrowserViews an das Fenster oder nimmt sie ab, ohne sie zu schliessen. */
function anhaengen(fenster, ansichten, an) {
  for (const ansicht of ansichten) {
    if (an) fenster.addBrowserView(ansicht);
    else fenster.removeBrowserView(ansicht);
  }
}

module.exports = { anhaengen, ansichtLegen, ausschnitt, flaechePruefen, lagePruefen, nurHauptrahmen };
