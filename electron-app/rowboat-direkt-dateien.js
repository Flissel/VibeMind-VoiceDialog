/**
 * Datei-Kanaele der Rowboat-Oberflaeche im Fern-Modus (Plan 2026-12-04-rowboat-ohne-eigene-app, 3.3 B, 11.4 und
 * 12.3, Paket P5b). Der Kern liegt auf einem anderen Rechner; Dateien des PCs kennt er nicht, Dateien des Kerns
 * liegen nicht auf dem PC. Vorbild fuer Formen und Verhalten: apps/main/src/ipc.ts im Fork.
 *
 *   erzeugeDateiKanaele(deps) -> { voice, kernVorstufe, aufraeumen(), tempOrdner() }
 *     voice         { kanal: (args, ctx) => Promise } fuer erzeugeRouter({ voice }) (rowboat-direkt-router.js)
 *     kernVorstufe  { 'sessions:sendMessage' | 'sessions:sendOrQueueMessage': (args, ctx) => Promise<args> }:
 *                   laedt lokale Anhaenge hoch und schreibt ihre Pfade um, bevor der Router an den Kern sendet
 *     aufraeumen()  loescht den Temp-Ordner dieser Sitzung (beim Stopp der Fassade)
 *     deps          dialog { showOpenDialog, showSaveDialog }, shell { openPath }, fsp (node:fs/promises-artig),
 *                   tempVerzeichnis() (app.getPath('temp')), fenster() (BrowserWindow oder null),
 *                   druckePdf(html) -> Buffer (fuer export:note pdf; fehlt -> „nicht verfuegbar“),
 *                   plattform, zufall(), anhangMax, downloadMax, logger. Alles einspritzbar fuer Tests.
 *
 * Lokale Lesepfade (P6): shell:readFileBase64 und der Anhang-Upload lesen eine Datei des PCs nur, wenn
 * ctx.lokalFreigegeben(pfad) === true, also wenn genau diese Ansicht den Pfad vorher per electronUtils.getPathForFile
 * (Ziehen oder Dateiauswahl) bekommen hat (rowboat-direkt-preload.js meldet ihn, RowboatDirektClient fuehrt die Liste
 * je Ansicht). Sonst Fehler `lokal_nicht_freigegeben`. Pfade aus Dialogen des Hauptprozesses (workspace:pickImage)
 * sind ohne Meldung erlaubt, denn der Hauptprozess hat sie selbst geoeffnet.
 *
 * Pfade: Laufwerkspfade (Windows) bzw. absolute Pfade ausserhalb der Kernwurzel (sonst) sind lokal; relative
 * Pfade und absolute unter workspace:getRoot sind Workspace-Pfade des Kerns. Netzwerk-, Geraete- und
 * Datenstrompfade, `..`, `~` und Adressen werden abgelehnt. Alle Kernzugriffe gehen ueber ctx.verbindung.rpc.
 */
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

const MB = 1024 * 1024;
/** Wie MAX_ATTACHMENT_SIZE in chat-input-with-mentions.tsx und die 10-MB-Grenze von shell:readFileBase64. */
const ANHANG_MAX = 10 * MB;
/** Grenze fuer Downloads vom Kern (Oeffnen, Export, Logs); der Inhalt kommt als base64 im JSON. */
const DOWNLOAD_MAX = 25 * MB;
const PFAD_MAX = 4096;
const NAME_MAX = 120;
const ENDUNG_MAX = 16;
const TEMP_UNTERORDNER = 'vibemind-rowboat';

/** Nie oeffnen: ausfuehrbare Dateien, Skripte, Verknuepfungen und Systemdateien (Vergleich ohne Gross/klein). */
const GESPERRTE_ENDUNGEN = Object.freeze([
  'exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'scr', 'hta',
  'lnk', 'url', 'reg', 'cpl', 'jar', 'appref-ms', 'application', 'gadget', 'pif', 'dll', 'sys', 'inf', 'scf',
  // dazu weitere Windows-Ausfuehrer
  'chm', 'msc', 'vb', 'ws', 'ps1xml', 'psd1', 'psc1', 'settingcontent-ms', 'library-ms', 'xbap', 'appx', 'msix',
  'appxbundle', 'msixbundle',
]);
const GESPERRT = new Set(GESPERRTE_ENDUNGEN);

const VOICE_HANDLER = Object.freeze([
  'dialog:openDirectory', 'export:note', 'runs:downloadLog', 'sessions:downloadLog', 'shell:openPath',
  'shell:previewFile', 'shell:readFileBase64', 'shell:releaseFilePreview', 'shell:showItemInFolder',
  'workspace:exportCopy', 'workspace:pickImage',
]);
const KERN_VORSTUFE_HANDLER = Object.freeze(['sessions:sendMessage', 'sessions:sendOrQueueMessage']);

// Wie shell:readFileBase64 in ipc.ts
const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.pdf': 'application/pdf', '.json': 'application/json',
  '.txt': 'text/plain', '.md': 'text/markdown',
};

const LOG_FILTER = Object.freeze([
  { name: 'Chat Log', extensions: ['log'] },
  { name: 'JSONL', extensions: ['jsonl'] },
  { name: 'All Files', extensions: ['*'] },
]);
const EXPORT_FILTER = {
  md: [{ name: 'Markdown', extensions: ['md'] }],
  pdf: [{ name: 'PDF', extensions: ['pdf'] }],
  docx: [{ name: 'Word Document', extensions: ['docx'] }],
};
const BILD_ENDUNGEN = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tiff'];

// eslint-disable-next-line no-control-regex
const STEUER = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const NAME_WEG = /[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g;
const GERAET = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;
const ADRESSE = /^[A-Za-z][A-Za-z0-9+.-]+:/;
const LAUFWERK = /^[A-Za-z]:[\\/]/;
const ID_RE = /^[A-Za-z0-9_-]{2,64}$/;

function fehler(code, text) {
  const err = new Error(text);
  err.code = code;
  return err;
}

function mbText(bytes) {
  return bytes >= MB ? `${Math.round((bytes / MB) * 10) / 10} MB` : `${bytes} Bytes`;
}

function zuGross(max) {
  return fehler('zu_gross', `Datei zu groß (über ${mbText(max)})`);
}

function letztesSegment(p) {
  const teile = String(p).split(/[\\/]/).filter(Boolean);
  return teile.length ? teile[teile.length - 1] : '';
}

/** Dateiname ohne Trenner, Steuerzeichen, `..`, Windows-Sonderzeichen und Geraetenamen; hoechstens NAME_MAX Zeichen. */
function bereinigeName(roh) {
  if (typeof roh !== 'string') return 'datei';
  let n = roh.replace(NAME_WEG, '').replace(/[\\/:*?"<>|]/g, '_').replace(/\.{2,}/g, '.');
  n = n.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!n) return 'datei';
  if (GERAET.test(n)) n = `_${n}`;
  if (n.length > NAME_MAX) {
    const punkt = n.lastIndexOf('.');
    const endung = punkt > 0 && n.length - punkt <= ENDUNG_MAX + 1 ? n.slice(punkt) : '';
    n = `${n.slice(0, NAME_MAX - endung.length).replace(/[. ]+$/, '')}${endung}`;
  }
  return n || 'datei';
}

/** true, wenn die (letzte) Endung ausfuehrbar oder ein Skript ist; Punkte/Leerzeichen am Ende zaehlen nicht. */
function istGesperrt(name) {
  if (typeof name !== 'string') return true;
  const n = name.replace(NAME_WEG, '').replace(/[. ]+$/, '').toLowerCase();
  const punkt = n.lastIndexOf('.');
  if (punkt < 0) return false;
  return GESPERRT.has(n.slice(punkt + 1));
}

function pruefeRel(rel) {
  if (!rel || STEUER.test(rel) || rel.startsWith('/') || rel.startsWith('\\')) {
    throw fehler('pfad_ungueltig', 'Ungültiger Workspace-Pfad');
  }
  const segs = rel.split(/[\\/]/);
  if (segs.some((s) => s === '..')) throw fehler('pfad_ungueltig', 'Pfade mit .. sind nicht erlaubt');
  return rel;
}

/** Rest unter der Kernwurzel (mit /), oder null. */
function unterWurzel(p, wurzel) {
  if (typeof wurzel !== 'string' || !wurzel.startsWith('/')) return null;
  const w = wurzel.replace(/\/+$/, '');
  if (!w || !p.startsWith(`${w}/`)) return null;
  const rest = p.slice(w.length + 1).replace(/^\/+/, '');
  return rest || null;
}

function pruefeLokal(p, win) {
  if (win) {
    if (p.indexOf(':', 2) !== -1) throw fehler('pfad_ungueltig', 'Datenströme (:) sind nicht erlaubt');
    const segs = p.slice(3).split(/[\\/]/).filter(Boolean);
    if (segs.some((s) => GERAET.test(s.replace(/[. ]+$/, '')))) throw fehler('pfad_ungueltig', 'Gerätenamen sind keine Dateien');
  } else if (/^\/(dev|proc|sys)(\/|$)/.test(p)) {
    throw fehler('pfad_ungueltig', 'Gerätepfade sind keine Dateien');
  }
  return p;
}

/**
 * Ordnet einen Pfad aus der Oberflaeche ein: { art:'lokal', pfad } oder { art:'kern', rel }.
 * wurzel: async () => Wurzel des Kern-Workspace oder null; nur fuer absolute Pfade mit / gefragt.
 */
async function ordnePfadEin(pfad, { plattform = process.platform, wurzel = async () => null } = {}) {
  if (typeof pfad !== 'string' || !pfad || pfad.length > PFAD_MAX || STEUER.test(pfad)) {
    throw fehler('pfad_ungueltig', 'Pfad fehlt oder ist ungültig');
  }
  const win = plattform === 'win32';
  if (win && /^[\\/]{2}/.test(pfad)) throw fehler('pfad_ungueltig', 'Netzwerk- und Gerätepfade sind nicht erlaubt');
  if (win && LAUFWERK.test(pfad)) return { art: 'lokal', pfad: pruefeLokal(pfad, true) };
  if (ADRESSE.test(pfad)) throw fehler('pfad_ungueltig', 'Das ist eine Adresse, kein Dateipfad');
  if (pfad.startsWith('~')) throw fehler('pfad_ungueltig', 'Pfade im Heimordner des Kerns sind im Fern-Modus nicht erreichbar');
  if (pfad.startsWith('/')) {
    let w = null;
    try {
      w = await wurzel();
    } catch {
      w = null;
    }
    const rest = unterWurzel(pfad, w);
    if (rest !== null) return { art: 'kern', rel: pruefeRel(rest) };
    if (!win) return { art: 'lokal', pfad: pruefeLokal(pfad, false) };
    throw fehler('pfad_ungueltig', 'Pfad liegt außerhalb des Workspace des Rowboat-Kerns');
  }
  if (pfad.startsWith('\\') || /^[A-Za-z]:/.test(pfad)) throw fehler('pfad_ungueltig', 'Pfad ohne Laufwerk oder Wurzel');
  return { art: 'kern', rel: pruefeRel(pfad) };
}

function sieht(win, p) {
  // Sieht nach einem PC-Pfad aus (dann darf er nie ungeprueft an den Kern gehen)
  if (typeof p !== 'string') return false;
  return win ? /^([A-Za-z]:|[\\/]{2})/.test(p) : p.startsWith('/');
}

function maskiere(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** markdownToHtml aus apps/main/src/ipc.ts (Export als PDF), Titel zusaetzlich maskiert. */
function markdownZuHtml(markdown, titel) {
  let html = String(markdown)
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _p, anzeige) => anzeige.trim())
    .replace(/\[\[([^\]]+)\]\]/g, (_m, link) => {
      const segs = link.trim().split('/');
      return segs[segs.length - 1];
    })
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  html = html.replace(/^######\s+(.+)$/gm, '<h6>$1</h6>');
  html = html.replace(/^#####\s+(.+)$/gm, '<h5>$1</h5>');
  html = html.replace(/^####\s+(.+)$/gm, '<h4>$1</h4>');
  html = html.replace(/^###\s+(.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^##\s+(.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^#\s+(.+)$/gm, '<h1>$1</h1>');
  html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/^---$/gm, '<hr>');
  html = html.replace(/^[-*]\s+(.+)$/gm, '<li>$1</li>');
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  html = html.replace(/^&gt;\s+(.+)$/gm, '<blockquote>$1</blockquote>');
  html = html.replace(/^(?!<[a-z/])((?!^\s*$).+)$/gm, '<p>$1</p>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, (treffer) => `<ul>${treffer}</ul>`);
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${maskiere(titel)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 700px; margin: 40px auto; padding: 0 20px; color: #1a1a1a; line-height: 1.6; font-size: 14px; }
  h1 { font-size: 1.8em; margin-top: 1em; } h2 { font-size: 1.4em; margin-top: 1em; } h3 { font-size: 1.2em; }
  code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-size: 0.9em; }
  blockquote { border-left: 3px solid #ddd; margin: 1em 0; padding: 0.5em 1em; color: #555; }
  hr { border: none; border-top: 1px solid #ddd; margin: 2em 0; }
  ul { padding-left: 1.5em; }
  a { color: #0066cc; }
</style></head><body>${html}</body></html>`;
}

function fehlerText(err, ersatz) {
  return err instanceof Error && err.message ? err.message : ersatz;
}

function erzeugeDateiKanaele(deps = {}) {
  const dialog = deps.dialog || null;
  const shell = deps.shell || null;
  const fsp = deps.fsp || require('node:fs/promises');
  const tempVerzeichnis = typeof deps.tempVerzeichnis === 'function' ? deps.tempVerzeichnis : () => os.tmpdir();
  const fenster = typeof deps.fenster === 'function' ? deps.fenster : () => null;
  const druckePdf = typeof deps.druckePdf === 'function' ? deps.druckePdf : null;
  const plattform = deps.plattform || process.platform;
  const win = plattform === 'win32';
  const pfadModul = win ? path.win32 : path.posix;
  const anhangMax = Number.isInteger(deps.anhangMax) && deps.anhangMax > 0 ? deps.anhangMax : ANHANG_MAX;
  const downloadMax = Number.isInteger(deps.downloadMax) && deps.downloadMax > 0 ? deps.downloadMax : DOWNLOAD_MAX;
  const logger = deps.logger || console;
  const zufallRoh = typeof deps.zufall === 'function' ? deps.zufall : () => crypto.randomBytes(8).toString('hex');

  const warn = (text) => {
    if (logger && typeof logger.warn === 'function') logger.warn(`[RowboatDirekt] ${text}`);
  };
  const zufall = () => {
    const id = String(zufallRoh());
    return ID_RE.test(id) ? id : crypto.randomBytes(8).toString('hex');
  };

  // ---------- Kernwurzel (nur fuer absolute Pfade) ----------

  let wurzelVersprechen = null;
  function wurzelVon(ctx) {
    return async () => {
      if (!wurzelVersprechen) {
        wurzelVersprechen = Promise.resolve()
          .then(() => ctx.verbindung.rpc('workspace:getRoot', null))
          .then((r) => (r && typeof r.root === 'string' && r.root ? r.root : null))
          .catch(() => {
            wurzelVersprechen = null;
            return null;
          });
      }
      return wurzelVersprechen;
    };
  }

  const ordne = (p, ctx) => ordnePfadEin(p, { plattform, wurzel: wurzelVon(ctx) });

  async function kernPfad(p, ctx) {
    const ort = await ordne(p, ctx);
    if (ort.art !== 'kern') {
      throw fehler('fern_lokal', 'Im Fern-Modus geht das nur mit Dateien aus dem Workspace des Rowboat-Kerns');
    }
    return ort.rel;
  }

  // ---------- Lesen ----------

  /** Nur Pfade, die diese Ansicht ueber getPathForFile bekommen hat (P6); fehlt die Pruefung: abgelehnt. */
  function pruefeFreigabe(p, ctx) {
    const pruefe = ctx && typeof ctx.lokalFreigegeben === 'function' ? ctx.lokalFreigegeben : null;
    let ok = false;
    try {
      ok = pruefe ? pruefe(p) === true : false;
    } catch {
      ok = false;
    }
    if (!ok) {
      throw fehler('lokal_nicht_freigegeben', `Lokale Datei nicht freigegeben: ${pfadModul.basename(p)} – nur Dateien, die hier hineingezogen oder ausgewählt wurden`);
    }
  }

  async function leseLokal(p, max) {
    const name = pfadModul.basename(p);
    let st;
    try {
      st = await fsp.stat(p);
    } catch (err) {
      throw fehler('nicht_lesbar', `Datei nicht lesbar: ${name} (${(err && err.code) || 'Fehler'})`);
    }
    if (!st.isFile()) throw fehler('keine_datei', `Nur reguläre Dateien, keine Ordner oder Geräte: ${name}`);
    if (st.size > max) throw zuGross(max);
    const fh = await fsp.open(p, 'r');
    try {
      const st2 = await fh.stat();
      if (!st2.isFile()) throw fehler('keine_datei', `Nur reguläre Dateien, keine Ordner oder Geräte: ${name}`);
      if (st2.size > max) throw zuGross(max);
      const buf = await fh.readFile();
      if (buf.length > max) throw zuGross(max);
      return buf;
    } finally {
      await fh.close();
    }
  }

  async function leseKern(ctx, rel, max) {
    const st = await ctx.verbindung.rpc('workspace:stat', { path: rel });
    if (!st || st.kind !== 'file') {
      throw fehler('keine_datei', 'Nur Dateien – Ordner lassen sich im Fern-Modus nicht öffnen oder lesen');
    }
    if (typeof st.size !== 'number' || st.size > max) throw zuGross(max);
    const r = await ctx.verbindung.rpc('workspace:readFile', { path: rel, encoding: 'base64' });
    if (!r || typeof r.data !== 'string') throw fehler('kern_antwort', 'Der Rowboat-Kern hat keinen Inhalt geliefert');
    const buf = Buffer.from(r.data, 'base64');
    if (buf.length > max) throw zuGross(max);
    return { buf, stat: st };
  }

  // ---------- Dialoge und Temp ----------

  function brauche(objekt, methode, was) {
    if (!objekt || typeof objekt[methode] !== 'function') throw fehler('nicht_eingerichtet', `${was} ist nicht eingerichtet`);
  }

  async function speichernDialog(opts) {
    brauche(dialog, 'showSaveDialog', 'Speichern-Dialog');
    const w = fenster();
    return w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts);
  }

  async function oeffnenDialog(opts) {
    brauche(dialog, 'showOpenDialog', 'Datei-Dialog');
    const w = fenster();
    return w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts);
  }

  let sitzungsOrdner = null;
  async function neuerTempOrdner() {
    if (!sitzungsOrdner) sitzungsOrdner = path.join(tempVerzeichnis(), TEMP_UNTERORDNER, zufall());
    const ziel = path.join(sitzungsOrdner, zufall());
    await fsp.mkdir(ziel, { recursive: true });
    return ziel;
  }

  async function aufraeumen() {
    const ordner = sitzungsOrdner;
    sitzungsOrdner = null;
    wurzelVersprechen = null;
    if (!ordner) return;
    try {
      await fsp.rm(ordner, { recursive: true, force: true, maxRetries: 2 });
    } catch (err) {
      // Unter Windows haelt ein noch offenes Programm die Datei fest; dann bleibt der Ordner liegen.
      warn(`Temp-Ordner nicht ganz geloescht (${(err && err.code) || 'Fehler'})`);
    }
  }

  // ---------- Anhaenge vor dem Senden ----------

  async function ladeAnhaengeHoch(args, ctx) {
    const input = args && typeof args === 'object' ? args.input : null;
    if (!input || typeof input !== 'object' || !Array.isArray(input.content)) return args;
    const schonHoch = new Map();
    let geaendert = false;
    const content = [];
    for (const teil of input.content) {
      if (!teil || typeof teil !== 'object' || teil.type !== 'attachment' || typeof teil.path !== 'string') {
        content.push(teil);
        continue;
      }
      const anzeige = bereinigeName(typeof teil.filename === 'string' && teil.filename ? teil.filename : letztesSegment(teil.path));
      const scheitern = (err) => fehler('anhang_upload', `Anhang „${anzeige}“ nicht gesendet: ${fehlerText(err, 'Fehler')}`);
      let ort;
      try {
        ort = await ordne(teil.path, ctx);
      } catch (err) {
        // Ein PC-Pfad, den wir nicht hochladen koennen, darf nie haengend beim Kern ankommen.
        if (sieht(win, teil.path)) throw scheitern(err);
        content.push(teil);
        continue;
      }
      if (ort.art !== 'lokal') {
        content.push(teil);
        continue;
      }
      let hoch = schonHoch.get(ort.pfad);
      if (!hoch) {
        try {
          pruefeFreigabe(ort.pfad, ctx);
          const buf = await leseLokal(ort.pfad, anhangMax);
          const rel = `uploads/${zufall()}/${bereinigeName(pfadModul.basename(ort.pfad))}`;
          await ctx.verbindung.rpc('workspace:writeFile', {
            path: rel,
            data: buf.toString('base64'),
            opts: { encoding: 'base64', mkdirp: true },
          });
          hoch = { rel, size: buf.length };
        } catch (err) {
          throw scheitern(err);
        }
        schonHoch.set(ort.pfad, hoch);
      }
      content.push({ ...teil, path: hoch.rel, size: hoch.size });
      geaendert = true;
    }
    if (!geaendert) return args;
    return { ...args, input: { ...input, content } };
  }

  // ---------- Kanaele ----------

  const nurFern = (was) => async () => {
    throw fehler('fern_nicht_verfuegbar', `${was} ist im Fern-Modus nicht verfügbar – die Dateien liegen auf dem Rowboat-Kern`);
  };

  const pfadArg = (args) => (args && typeof args === 'object' ? args.path : undefined);

  const voice = {
    'shell:readFileBase64': async (args, ctx) => {
      const ort = await ordne(pfadArg(args), ctx);
      if (ort.art === 'lokal') pruefeFreigabe(ort.pfad, ctx);
      const buf = ort.art === 'lokal' ? await leseLokal(ort.pfad, anhangMax) : (await leseKern(ctx, ort.rel, anhangMax)).buf;
      const name = ort.art === 'lokal' ? ort.pfad : ort.rel;
      const mimeType = MIME[pfadModul.extname(name).toLowerCase()] || 'application/octet-stream';
      return { data: buf.toString('base64'), mimeType, size: buf.length };
    },

    'shell:openPath': async (args, ctx) => {
      const rel = await kernPfad(pfadArg(args), ctx);
      const roh = letztesSegment(rel);
      const name = bereinigeName(roh);
      if (istGesperrt(roh) || istGesperrt(name)) {
        const punkt = name.lastIndexOf('.');
        const endung = punkt >= 0 ? name.slice(punkt) : '';
        throw fehler('typ_gesperrt', `Dateityp ${endung || '(unbekannt)'} wird aus Sicherheitsgründen nicht geöffnet`);
      }
      brauche(shell, 'openPath', 'Oeffnen');
      const { buf } = await leseKern(ctx, rel, downloadMax);
      const ordner = await neuerTempOrdner();
      const ziel = path.join(ordner, name);
      await fsp.writeFile(ziel, buf, { flag: 'wx' });
      const meldung = await shell.openPath(ziel);
      return meldung ? { error: String(meldung) } : {};
    },

    // Wie im Original eine app://-Adresse fuer die Vorschau im Fenster, aber ueber den vorhandenen
    // app://workspace-Proxy (rowboat-direkt-protokoll.js) statt app://file-preview: kein Download noetig.
    'shell:previewFile': async (args, ctx) => {
      const rel = await kernPfad(pfadArg(args), ctx);
      const st = await ctx.verbindung.rpc('workspace:stat', { path: rel });
      if (!st || st.kind !== 'file') throw fehler('keine_datei', 'Nur Dateien lassen sich als Vorschau zeigen');
      const segs = rel.split('/').filter(Boolean);
      return {
        url: `app://workspace/${segs.map(encodeURIComponent).join('/')}`,
        path: rel,
        name: segs[segs.length - 1],
        size: typeof st.size === 'number' ? st.size : 0,
        mtimeMs: typeof st.mtimeMs === 'number' ? st.mtimeMs : 0,
      };
    },

    'shell:releaseFilePreview': async (args) => {
      if (!args || typeof args.url !== 'string') throw fehler('pfad_ungueltig', 'url fehlt');
      return { success: true };
    },

    'shell:showItemInFolder': nurFern('„Im Ordner zeigen“'),
    'dialog:openDirectory': nurFern('Die Ordnerauswahl'),

    'sessions:downloadLog': async (args, ctx) => {
      const sessionId = args && typeof args === 'object' ? args.sessionId : undefined;
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 256) throw fehler('invalid_args', 'sessionId fehlt');
      const state = await ctx.verbindung.rpc('sessions:get', { sessionId });
      const result = await speichernDialog({ defaultPath: bereinigeName(`${sessionId}.jsonl.log`), filters: LOG_FILTER.map((f) => ({ ...f })) });
      if (result.canceled || !result.filePath) return { success: false };
      try {
        const zeilen = [];
        const turns = state && Array.isArray(state.turns) ? state.turns : [];
        for (const ref of turns) {
          const turn = await ctx.verbindung.rpc('sessions:getTurn', { turnId: ref.turnId });
          for (const ereignis of (turn && Array.isArray(turn.events) ? turn.events : [])) zeilen.push(JSON.stringify(ereignis));
        }
        await fsp.writeFile(result.filePath, `${zeilen.join('\n')}\n`);
        return { success: true };
      } catch (err) {
        return { success: false, error: fehlerText(err, 'Failed to download chat log') };
      }
    },

    'runs:downloadLog': async (args, ctx) => {
      const runId = args && typeof args === 'object' ? args.runId : undefined;
      const datei = `${runId}.jsonl`;
      if (typeof runId !== 'string' || !runId || path.posix.basename(datei) !== datei || path.win32.basename(datei) !== datei
        || runId.includes('..')) {
        return { success: false, error: 'Invalid run id' };
      }
      const result = await speichernDialog({ defaultPath: `${datei}.log`, filters: LOG_FILTER.map((f) => ({ ...f })) });
      if (result.canceled || !result.filePath) return { success: false };
      try {
        const { buf } = await leseKern(ctx, `runs/${datei}`, downloadMax);
        await fsp.writeFile(result.filePath, buf);
        return { success: true };
      } catch (err) {
        return { success: false, error: fehlerText(err, 'Failed to download chat log') };
      }
    },

    // Wie im Original kommt der Inhalt als markdown in den Argumenten, nicht vom Kern.
    'export:note': async (args) => {
      const { markdown, format, title } = args && typeof args === 'object' ? args : {};
      if (typeof markdown !== 'string' || typeof title !== 'string') throw fehler('invalid_args', 'markdown und title fehlen');
      if (!EXPORT_FILTER[format]) return { success: false, error: 'Unknown format' };
      if (format === 'docx') return { success: false, error: 'Export als Word-Datei ist in VibeMind nicht verfügbar' };
      if (format === 'pdf' && !druckePdf) return { success: false, error: 'Export als PDF ist in VibeMind noch nicht verfügbar' };
      const titel = title.replace(/[/\\?%*:|"<>]/g, '-').trim() || 'Untitled';
      const result = await speichernDialog({ defaultPath: `${titel}.${format}`, filters: EXPORT_FILTER[format].map((f) => ({ ...f })) });
      if (result.canceled || !result.filePath) return { success: false };
      try {
        if (format === 'md') {
          await fsp.writeFile(result.filePath, markdown, 'utf8');
        } else {
          const pdf = await druckePdf(markdownZuHtml(markdown, titel));
          await fsp.writeFile(result.filePath, Buffer.from(pdf));
        }
        return { success: true };
      } catch (err) {
        return { success: false, error: fehlerText(err, 'Export fehlgeschlagen') };
      }
    },

    'workspace:exportCopy': async (args, ctx) => {
      const rel = await kernPfad(pfadArg(args), ctx);
      const result = await speichernDialog({ defaultPath: letztesSegment(rel) });
      if (result.canceled || !result.filePath) return { saved: false };
      try {
        const { buf } = await leseKern(ctx, rel, downloadMax);
        await fsp.writeFile(result.filePath, buf);
        return { saved: true, dest: result.filePath };
      } catch (err) {
        return { saved: false, error: fehlerText(err, 'Failed to export a copy') };
      }
    },

    // Wie im Original: Bytes zurueck an die Oberflaeche (sie haelt sie bis zum Speichern), kein Upload hier.
    'workspace:pickImage': async () => {
      const result = await oeffnenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: [...BILD_ENDUNGEN] }],
      });
      const datei = result && Array.isArray(result.filePaths) ? result.filePaths[0] : undefined;
      if (result.canceled || !datei) return { picked: false };
      try {
        const ext = pfadModul.extname(datei).slice(1).toLowerCase();
        if (!ext) return { picked: false, error: 'That file has no extension' };
        const buf = await leseLokal(datei, anhangMax);
        return { picked: true, name: pfadModul.basename(datei), ext, dataBase64: buf.toString('base64') };
      } catch (err) {
        return { picked: false, error: fehlerText(err, 'Failed to read the image') };
      }
    },
  };

  const kernVorstufe = {
    'sessions:sendMessage': ladeAnhaengeHoch,
    'sessions:sendOrQueueMessage': ladeAnhaengeHoch,
  };

  return {
    voice,
    kernVorstufe,
    aufraeumen,
    tempOrdner: () => sitzungsOrdner,
  };
}

module.exports = {
  ANHANG_MAX,
  DOWNLOAD_MAX,
  GESPERRTE_ENDUNGEN,
  KERN_VORSTUFE_HANDLER,
  VOICE_HANDLER,
  bereinigeName,
  erzeugeDateiKanaele,
  istGesperrt,
  markdownZuHtml,
  ordnePfadEin,
};
