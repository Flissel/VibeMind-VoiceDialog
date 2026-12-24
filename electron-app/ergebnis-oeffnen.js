'use strict';
/**
 * „Öffnen“ auf der Karte eines Ergebnisses im Ideen-Bereich (Hauptprozess, ipc 'app:ergebnis-oeffnen').
 *
 * Die Seite nennt nur den zustaendigen Dienst und die Kennung; beide stammen aus der Datenbank. Hier werden sie
 * geprueft, und das Ziel entsteht hier: nie eine Adresse oder ein Reiter aus den Kartendaten.
 *   entwurf   16 Zeichen a-z0-9          die Auslieferung des Entwurfsdienstes, im Browser des Systems
 *   rowboat   knowledge/….html           die Datei in Rowboat
 *   werkbank  8 Zeichen 0-9a-f           der Reiter Sales
 */

const ENTWURF_PORT = 8181;
const PFAD_ZEICHEN = 400;
// eslint-disable-next-line no-control-regex
const PFAD_VERBOTEN = /[\\:*?"<>|%\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u;

const NICHT_ZU_OEFFNEN = 'Dieses Ergebnis lässt sich nicht öffnen.';
const DATEI_FEHLT = 'Die Datei gibt es in Rowboat nicht mehr.';
const KEIN_REITER = 'Der Reiter ist nicht eingerichtet.';

/**
 * Eine HTML-Datei unter knowledge/ und nichts anderes, sonst null. Dieselbe Regel wie _ist_rowboat_pfad im
 * Ideen-Dienst (vibemind-os, spaces/ideas/mcp_server.py); beide aendern sich zusammen:
 * - beginnt mit "knowledge/", endet auf ".html" (genau so geschrieben), hoechstens 400 Zeichen (Codepunkte);
 * - kein Teil zwischen "/" ist leer oder beginnt mit einem Punkt;
 * - keines der Zeichen \ : * ? " < > | %, keine Steuer-, Zeilentrenn- und Richtungszeichen, keine einzelnen Surrogate.
 */
function wissenPfadPruefen(pfad) {
  if (typeof pfad !== 'string' || !pfad.startsWith('knowledge/') || !pfad.endsWith('.html')) return null;
  if ([...pfad].length > PFAD_ZEICHEN || PFAD_VERBOTEN.test(pfad)) return null;
  return pfad.split('/').every((teil) => teil && !teil.startsWith('.')) ? pfad : null;
}

function entwurfPort(env) {
  const text = String(env.ENTWURF_AUSLIEFERUNG_PORT || '').trim();
  const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65535 ? port : ENTWURF_PORT;
}

/** Das Ziel zu Dienst und Kennung, oder null: { art: 'adresse', url } | { art: 'wissen', pfad } | { art: 'space', space }. */
function zielVon(dienst, kennung, env = process.env) {
  if (typeof kennung !== 'string') return null;
  switch (dienst) {
    case 'entwurf':
      return /^[a-z0-9]{16}$/.test(kennung) ? { art: 'adresse', url: `http://127.0.0.1:${entwurfPort(env)}/${kennung}/` } : null;
    case 'rowboat':
      return wissenPfadPruefen(kennung) === null ? null : { art: 'wissen', pfad: kennung };
    case 'werkbank':
      return /^[0-9a-f]{8}$/.test(kennung) ? { art: 'space', space: 'sales' } : null;
    default:
      return null;
  }
}

/**
 * Oeffnet das Ergebnis. wege = { adresse(url), wissen(pfad), space(id) }, je true (offen) oder false: die Datei gibt es
 * nicht, der Reiter ist nicht eingerichtet. Wirft ein Weg (Rowboat nicht da), heisst es nur, dass es nicht ging.
 * Wirft nie; der Satz nennt weder Pfad noch Adresse.
 */
async function ergebnisOeffnen(anfrage, wege) {
  const nein = (error) => ({ success: false, error });
  try {
    const { dienst, kennung } = anfrage || {};
    const ziel = zielVon(dienst, kennung);
    if (!ziel) return nein(NICHT_ZU_OEFFNEN);
    if (ziel.art === 'adresse') return await wege.adresse(ziel.url) ? { success: true } : nein(NICHT_ZU_OEFFNEN);
    if (ziel.art === 'wissen') return await wege.wissen(ziel.pfad) ? { success: true } : nein(DATEI_FEHLT);
    return await wege.space(ziel.space) ? { success: true } : nein(KEIN_REITER);
  } catch (_) {
    return nein(NICHT_ZU_OEFFNEN);
  }
}

module.exports = { ergebnisOeffnen, wissenPfadPruefen, zielVon };
