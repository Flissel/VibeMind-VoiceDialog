/**
 * Router-Tabelle der Direkt-Fassade (Plan 2026-12-04-rowboat-ohne-eigene-app, 3.3 B bis D und 12.4, Paket P5a).
 *
 * Jeder invoke-Kanal aus rowboat-kanal-manifest.json gehoert genau einer Klasse an:
 *   kern       die server-Liste des Manifests -> verbindung.rpc (POST /rpc/<kanal>)
 *   turns      turns:subscribe / turns:unsubscribe -> Abo der Turn-Deltas auf der WS-Verbindung
 *   stummel    feste Antworten fuer den Start der Oberflaeche (jede erfuellt das zod-Schema des Forks,
 *              packages/shared/src/ipc.ts)
 *   voice      beantwortet VibeMind selbst (Dateidialoge, Downloads usw., P5b: rowboat-direkt-dateien.js)
 *   (kern mit Vorstufe: sessions:sendMessage/sendOrQueueMessage laden lokale Anhaenge vorher hoch)
 *   abgelehnt  ausdruecklich nicht verfuegbar; Fehler wie im Embed-Weg (`embed_unsupported`)
 * Was in keiner Liste steht, liefert klassifiziere() als null; der Router lehnt es genauso ab, aber der
 * Abdeckungstest (rowboat-direkt-abdeckung.test.js) schlaegt fehl, bis der Kanal eingeordnet ist.
 *
 * Pushes an die Ansicht: kern (kommen ueber die WS, Manifest serverPush), eigen (schickt VibeMind selbst:
 * app:openUrl beim Klick auf eine Benachrichtigung und fuer den Space-Wechsel, menu:command fuer „Ueber“,
 * kalender:stand, freigaben:stand und meetings:stand fuer die Blaetter aus Sales)
 * und kommtNicht (Electron-Hauptprozess von Rowboat, entfaellt hier).
 */
const manifest = require('./rowboat-kanal-manifest.json');

const KLASSEN = Object.freeze(['kern', 'turns', 'stummel', 'voice', 'abgelehnt']);

const TURNS_KANAELE = Object.freeze(['turns:subscribe', 'turns:unsubscribe']);

/**
 * P5b: Datei-Kanaele fuer Chat und Notizen im Fern-Modus (Plan 3.3 B, 11.4 und 12.3). Die Handler kommen aus
 * rowboat-direkt-dateien.js (erzeugeDateiKanaele) ueber erzeugeRouter({ voice }).
 */
const VOICE_KANAELE = Object.freeze([
  'dialog:openDirectory', // Fern: klarer Fehler „nicht verfuegbar“
  'export:note',
  'runs:downloadLog',
  'sessions:downloadLog',
  'shell:openPath', // Fern: Download in den Temp-Ordner, ausfuehrbare Typen gesperrt
  'shell:previewFile', // Fern: app://workspace-Adresse
  'shell:readFileBase64',
  'shell:releaseFilePreview',
  'shell:showItemInFolder', // Fern: klarer Fehler „nicht verfuegbar“
  'workspace:exportCopy',
  'workspace:pickImage',
]);

/**
 * Kern-Kanaele mit Vorstufe: die Klasse bleibt kern, aber vor dem rpc laeuft kernVorstufe[kanal](args, ctx) und
 * liefert die Argumente, die wirklich gesendet werden (P5b: lokale Anhaenge hochladen, Pfade umschreiben).
 */
const KERN_VORSTUFE_KANAELE = Object.freeze(['sessions:sendMessage', 'sessions:sendOrQueueMessage']);

const STUMMEL_KANAELE = Object.freeze([
  'analytics:bootstrap',
  'app:consumePendingDeepLink',
  'app:consumePendingTrayCommand',
  'app:consumeUpdateInfo',
  'app:getVersions',
  // dock-sidebar.tsx ruft das bei jedem Start; ein Dock-Abzeichen gibt es in VibeMind nicht
  'app:setSpacesDockBadge',
  'models:checkRecommendationUpdate',
  'ptt:getStatus',
  'quickAsk:appReady',
  'quickAsk:getShortcut',
  'updater:getStatus',
]);

const ABGELEHNT = Object.freeze([
  // app
  'app:focusMainWindow', 'app:getLoginItemSettings', 'app:getTelemetrySettings', 'app:openPrivacySettings', 'app:relaunch',
  'app:setLoginItemSettings', 'app:setTelemetrySettings',
  // apps
  'apps:publish',
  // browser (eingebauter Browser-Bereich faellt weg, Entscheidung 11.3)
  'browser:back', 'browser:closeTab', 'browser:displayMediaResponse', 'browser:forward', 'browser:getState',
  'browser:httpAuthResponse', 'browser:navigate', 'browser:newTab', 'browser:reload', 'browser:setBounds',
  'browser:setVisible', 'browser:switchTab',
  // codeMode
  'codeMode:provisionEngine',
  // dialog (openFiles ruft die Oberflaeche nicht auf; openDirectory ist voice)
  'dialog:openFiles',
  // freigaben: beantwortet attachEmbedIpc (rowboat-embed-view.js) vor dem Router, wie kalender und konzept
  'freigaben:aktion', 'freigaben:lage', 'freigaben:liste',
  // integrations
  'integrations:abmelden', 'integrations:add', 'integrations:anmelden', 'integrations:entfernen',
  'integrations:freigabenOeffnen', 'integrations:neuVerbinden', 'integrations:schluessel', 'integrations:status',
  // kalender, konzept: beantwortet attachEmbedIpc (rowboat-embed-view.js) vor dem Router; hier nur, falls er doch ankommt
  'kalender:aktion', 'kalender:lage',
  'konzept:gezeichnetLage', 'konzept:gezeichnetZeigen',
  // meeting-prep, meeting, meetingDetect (Meeting-Erkennung faellt weg)
  'meeting-prep:resolve',
  'meeting:checkScreenPermission', 'meeting:notifyNotesReady', 'meeting:openScreenRecordingSettings', 'meeting:setRecordingState',
  'meetingDetect:action', 'meetingDetect:getPayload',
  // meetings (Mitschriften und Termine aus Sales): beantwortet attachEmbedIpc vor dem Router, wie kalender und konzept
  'meetings:aktion', 'meetings:lage', 'meetings:termine',
  // models (Empfehlungs-Dialog: checkRecommendationUpdate ist ein Stummel mit shouldShow false)
  'models:markRecommendationSeen', 'models:resolveRecommendationUpdate',
  // permissions, power
  'permissions:getStatus', 'permissions:request',
  'power:getCaffeinate', 'power:setCaffeinate',
  // ptt (Sprechtaste faellt weg)
  'ptt:openInputMonitoringSettings', 'ptt:retryHook',
  // quickAsk (faellt weg)
  'quickAsk:chatContext', 'quickAsk:getMode', 'quickAsk:modeApplied', 'quickAsk:newChat', 'quickAsk:openChat',
  'quickAsk:selectChat', 'quickAsk:setInteractive', 'quickAsk:setPinnedCollapsed', 'quickAsk:setShortcut',
  'quickAsk:setShortcutCaptureActive', 'quickAsk:submit', 'quickAsk:tuck', 'quickAsk:tuckAck',
  // referral
  'referral:claim',
  // screenPointer
  'screenPointer:getState', 'screenPointer:setShareActive',
  // server (Server-Verwaltung bleibt dem Betreiber)
  'server:connectRemote', 'server:disconnectRemote', 'server:getConnection', 'server:getPairingInfo', 'server:rotateKey',
  'server:setLanEnabled',
  // slack
  'slack:importDesktopAuth', 'slack:quitAndImportDesktop',
  // spaces (Rowboat-Spaces sind aus, featureFlags.spaces false)
  'spaces:accountState', 'spaces:addAgent', 'spaces:addMembers', 'spaces:addOrgByAddress', 'spaces:agent37CreateInstance',
  'spaces:agent37Instances', 'spaces:cancelInvocation', 'spaces:clearAgentHook', 'spaces:createAgentKey',
  'spaces:getActivity', 'spaces:getAgentCapabilities', 'spaces:listAgents', 'spaces:listInvocations',
  'spaces:listOrgMembers', 'spaces:markActivitySeen', 'spaces:readAll', 'spaces:renameAgent', 'spaces:renameSpace',
  'spaces:revokeAgentKey', 'spaces:saveAsset', 'spaces:saveBlob', 'spaces:saveImageUrl', 'spaces:setAgentCredential',
  'spaces:setAgentHook', 'spaces:setAgentOptionDefaults', 'spaces:signInRowboat',
  // spreadsheet: das Original liest mit SheetJS (xlsx), das in voice keine Abhaengigkeit ist
  'spreadsheet:find', 'spreadsheet:load',
  // theme
  'theme:set',
  // updater (getStatus ist ein Stummel)
  'updater:check', 'updater:quitAndInstall',
  // video (Video-Fenster faellt weg)
  'video:getPopoutState', 'video:popoutAction', 'video:popoutLevels', 'video:popoutResize', 'video:popoutState',
  'video:setPopout',
  // voice (Rowboats Kamera/Mikrofon-Freigaben unter macOS)
  'voice:ensureCameraAccess', 'voice:ensureMicAccess', 'voice:setCallActive',
]);

/** Pushes, die VibeMind selbst an die Ansicht schickt (nicht ueber die WS). */
const EIGENE_PUSHES = Object.freeze(['app:openUrl', 'freigaben:stand', 'kalender:stand', 'meetings:stand', 'menu:command']);

/** Pushes aus Rowboats Electron-Hauptprozess; im Direkt-Modus gibt es keinen Absender. */
const KOMMT_NICHT_PUSHES = Object.freeze([
  'app:takeMeetingNotes', 'app:toggleMeetingNotes', 'apps:progress',
  'browser:didUpdateState', 'browser:displayMediaRequest', 'browser:displayMediaResolved', 'browser:httpAuthRequest',
  'browser:httpAuthResolved',
  'codeMode:engineProgress', 'meeting:externalCallEnded', 'meetingDetect:payload', 'menu:toggleSidebar',
  'power:caffeinateChanged',
  'quick-ask:chat-context', 'quick-ask:cursor', 'quick-ask:dragging', 'quick-ask:mode', 'quick-ask:new-chat',
  'quick-ask:open-chat', 'quick-ask:select-chat', 'quick-ask:shortcut-changed', 'quick-ask:submit', 'quick-ask:tuck',
  'screen-pointer:state', 'shortcuts:switcherKey', 'theme:changed', 'updater:status',
  'video:popout-action', 'video:popout-levels', 'video:popout-state', 'voice:ptt-key',
]);

const KERN = new Set(manifest.server);
const TURNS = new Set(TURNS_KANAELE);
const STUMMEL = new Set(STUMMEL_KANAELE);
const VOICE = new Set(VOICE_KANAELE);
const KERN_VORSTUFE = new Set(KERN_VORSTUFE_KANAELE);
const ABGELEHNT_SET = new Set(ABGELEHNT);
const KERN_PUSH = new Set(manifest.serverPush);
const EIGENE_PUSH_SET = new Set(EIGENE_PUSHES);
const KOMMT_NICHT_SET = new Set(KOMMT_NICHT_PUSHES);

const DEEPLINK_MAX = 2048;
const ROWBOAT_URL = /^rowboat:\/\//i;
let paketVersion = '0.0.0';
try {
  // eslint-disable-next-line global-require
  paketVersion = String(require('./package.json').version || paketVersion);
} catch {
  // ohne package.json bleibt die Vorgabe
}

/** Klasse eines invoke-Kanals oder null, wenn er in keiner Liste steht. */
function klassifiziere(kanal) {
  if (typeof kanal !== 'string') return null;
  if (TURNS.has(kanal)) return 'turns';
  if (STUMMEL.has(kanal)) return 'stummel';
  if (VOICE.has(kanal)) return 'voice';
  if (KERN.has(kanal)) return 'kern';
  if (ABGELEHNT_SET.has(kanal)) return 'abgelehnt';
  return null;
}

/** Herkunft eines Push-Kanals: kern (WS), eigen (VibeMind), kommtNicht, sonst null. */
function klassifizierePush(kanal) {
  if (typeof kanal !== 'string') return null;
  if (KERN_PUSH.has(kanal)) return 'kern';
  if (EIGENE_PUSH_SET.has(kanal)) return 'eigen';
  if (KOMMT_NICHT_SET.has(kanal)) return 'kommtNicht';
  return null;
}

function turnId(kanal, args) {
  const id = args && typeof args === 'object' ? args.turnId : undefined;
  if (typeof id !== 'string' || !id) {
    const err = new Error(`${kanal} braucht turnId`);
    err.code = 'invalid_args';
    throw err;
  }
  return id;
}

function text(wert) {
  return typeof wert === 'string' ? wert : '';
}

/**
 * erzeugeRouter({ vibemindVersion?, rendererVersion?, deepLink?, voice?, kernVorstufe?, aufraeumen?, prozessVersionen? })
 *   deepLink          () => string|null; nur rowboat://-Verweise kommen durch (P6: Space-Auswahl, Plan 5.3)
 *   voice             { kanal: (args, ctx) => Promise } nur fuer Kanaele aus VOICE_KANAELE
 *   kernVorstufe      { kanal: (args, ctx) => Promise<args> } nur fuer KERN_VORSTUFE_KANAELE
 *   aufraeumen        () => Promise, laeuft bei router.stop() (Temp-Ordner der Datei-Kanaele)
 * Passt zu erzeugeRouter({ ...erzeugeDateiKanaele(deps) }) aus rowboat-direkt-dateien.js.
 * Liefert router(kanal, args, ctx) fuer RowboatDirektClient; router.pushKanaele = EIGENE_PUSHES, router.stop().
 */
function erzeugeRouter(opts = {}) {
  const vibemind = typeof opts.vibemindVersion === 'string' && opts.vibemindVersion ? opts.vibemindVersion : paketVersion;
  const renderer = typeof opts.rendererVersion === 'string' && opts.rendererVersion ? opts.rendererVersion : null;
  const deepLink = typeof opts.deepLink === 'function' ? opts.deepLink : () => null;
  const prozess = opts.prozessVersionen || process.versions;
  const aufraeumen = typeof opts.aufraeumen === 'function' ? opts.aufraeumen : async () => {};
  const voice = new Map();
  for (const [kanal, handler] of Object.entries(opts.voice || {})) {
    if (!VOICE.has(kanal)) throw new Error(`voice-Handler fuer ${kanal}: Kanal steht nicht in VOICE_KANAELE`);
    if (typeof handler !== 'function') throw new Error(`voice-Handler fuer ${kanal} ist keine Funktion`);
    voice.set(kanal, handler);
  }
  const vorstufe = new Map();
  for (const [kanal, handler] of Object.entries(opts.kernVorstufe || {})) {
    if (!KERN_VORSTUFE.has(kanal)) throw new Error(`Vorstufe fuer ${kanal}: Kanal steht nicht in KERN_VORSTUFE_KANAELE`);
    if (typeof handler !== 'function') throw new Error(`Vorstufe fuer ${kanal} ist keine Funktion`);
    vorstufe.set(kanal, handler);
  }

  const stummel = {
    'analytics:bootstrap': () => ({ installationId: '', apiUrl: '', appVersion: vibemind, telemetryOptOut: true }),
    'app:consumePendingDeepLink': () => {
      let url = null;
      try {
        url = deepLink();
      } catch {
        url = null;
      }
      const gut = typeof url === 'string' && url.length <= DEEPLINK_MAX && ROWBOAT_URL.test(url);
      return { url: gut ? url : null };
    },
    'app:consumePendingTrayCommand': () => ({ toggleMeetingNotes: false }),
    'app:consumeUpdateInfo': () => ({ version: vibemind, updatedFrom: null }),
    'app:getVersions': (_args, ctx) => {
      const kern = ctx.verbindung && typeof ctx.verbindung.versionen === 'function' ? ctx.verbindung.versionen() : {};
      return {
        chrome: text(prozess.chrome),
        node: text(prozess.node),
        electron: text(prozess.electron),
        vibemind,
        renderer,
        kern: kern.serverVersion ?? null,
        kernApi: kern.apiVersion ?? null,
      };
    },
    'app:setSpacesDockBadge': () => ({}),
    'models:checkRecommendationUpdate': () => ({ shouldShow: false }),
    'ptt:getStatus': () => ({ supported: false, running: false, eventsSeen: false }),
    'quickAsk:appReady': () => ({}),
    // registered:true: bei false zeigt App.tsx beim Start die Warnung „Hover shortcut unavailable“
    'quickAsk:getShortcut': () => ({ accelerator: '', registered: true, isDefault: true }),
    // „von VibeMind verwaltet“ kennt das Schema nicht; disabled ist der stille Zustand ohne Download-Verweis
    'updater:getStatus': () => ({ state: 'disabled', version: vibemind }),
  };

  async function router(kanal, args, ctx) {
    switch (klassifiziere(kanal)) {
      case 'kern': {
        const stufe = vorstufe.get(kanal);
        const gesendet = stufe ? await stufe(args, ctx) : args;
        return ctx.verbindung.rpc(kanal, gesendet === undefined ? null : gesendet);
      }
      case 'turns':
        if (kanal === 'turns:subscribe') ctx.verbindung.abonniereTurn(turnId(kanal, args));
        else ctx.verbindung.kuendigeTurn(turnId(kanal, args));
        return { success: true };
      case 'stummel':
        return stummel[kanal](args, ctx);
      case 'voice': {
        const handler = voice.get(kanal);
        if (!handler) throw ctx.nichtVerfuegbar(kanal);
        return handler(args, ctx);
      }
      default:
        throw ctx.nichtVerfuegbar(kanal);
    }
  }
  router.pushKanaele = EIGENE_PUSHES;
  // beginnt sofort (beim Beenden der App zaehlt jeder Tick), Fehler kommen als verworfenes Versprechen
  router.stop = () => {
    try {
      return Promise.resolve(aufraeumen());
    } catch (err) {
      return Promise.reject(err);
    }
  };
  return router;
}

module.exports = {
  ABGELEHNT,
  EIGENE_PUSHES,
  KERN_VORSTUFE_KANAELE,
  KLASSEN,
  KOMMT_NICHT_PUSHES,
  STUMMEL_KANAELE,
  TURNS_KANAELE,
  VOICE_KANAELE,
  erzeugeRouter,
  klassifiziere,
  klassifizierePush,
};
