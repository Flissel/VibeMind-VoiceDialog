/**
 * VibeMind Electron Main Process
 *
 * Manages the main window, Python backend process,
 * and IPC communication between renderer and Python.
 */

// Sentry error tracking (lazy-init after app.whenReady)
const sentry = require('./sentry');

const { app, BrowserWindow, dialog, ipcMain, Tray, Menu, globalShortcut, shell, protocol, net, session, safeStorage } = require('electron');
const { spawn } = require('child_process');
const { pathToFileURL } = require('node:url');

const path = require('path');
const fs = require('fs');
const { createLauraEmbedHost } = require('./laura-embed-host');
const {
    LAURA_SESSION_PARTITION,
    isAllowedLauraIpcEvent,
    resolveLauraRendererPath,
} = require('./laura-embed-config');
const { APP_PARTITION: ROWBOAT_PARTITION, APP_SCHEME_PRIVILEGES: ROWBOAT_APP_SCHEME, registerAppProtocol: registerRowboatAppProtocol, focusWindow: focusRowboatWindow } = require('./rowboat-embed-view');
const { RowboatEmbedClient } = require('./rowboat-embed-client');
const {
    baueRowboatStapel,
    rowboatSpaceWaehlen,
    standardPruefungen: rowboatStandardPruefungen,
    starteDirektPruefungen: starteRowboatPruefungen,
    waehleModus: waehleRowboatModus,
} = require('./rowboat-modus');

protocol.registerSchemesAsPrivileged([
    {
        scheme: 'laura-media',
        privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
    },
    ROWBOAT_APP_SCHEME,
]);

// .env: VIBEMIND_ENV_FILE (Launcher: <Vibemind_V1>\.env) oder Vibemind_V1/.env relativ,
// danach vibemind-os/voice/.env (nur fehlende Schluessel). Startprofil nur aus dem Prozess.
const { loadEnvFiles } = require('./env-files');
const _envFiles = loadEnvFiles({
    dirname: __dirname,
    env: process.env,
    dotenv: require('dotenv'),
    existsSync: fs.existsSync,
});
console.log('[Main] .env-Dateien:', _envFiles.rootEnv, '+', _envFiles.voiceEnv);
const {
    ISOLATED_PRE_QUIT_VIDEO_CLEANUP_MARKER,
    buildPythonBackendEnv,
    createStartupAudit,
    createStartupPolicy,
} = require('./startup-policy');
const {
    killZombiePythonProcesses,
    provisionN8nOwner,
    startMediaCompose,
    startMiroFishLocal,
    startN8nLocal,
} = require('./local-startup');
const startupPolicy = createStartupPolicy(process.env);
const startupAudit = createStartupAudit();

// Coding Engine Dashboard Integration
const DockerManager = require('./docker-manager');
const PortAllocator = require('./port-allocator');
const DashboardManager = require('./dashboard-manager');

// Rowboat (Roarboot Space) Integration
const RowboatManager = require('./rowboat-manager');
// Gezeichnete Konzepte ueber dem Rowboat-Reiter: abgeschottete Ansicht (kein Preload, eigene Sitzung, toter Proxy)
const { KonzeptAnsicht } = require('./konzept-ansicht');
// Das Kalenderblatt von Sales in Rowboats Bereich „Kalender“, nur mit ROWBOAT_KALENDER=an
const { KalenderAnsicht, kalenderAn } = require('./kalender-ansicht');
// Was in Sales auf Freigabe wartet, in Rowboats Seite „Todos“, nur mit ROWBOAT_FREIGABEN=an
const { FreigabenListe, freigabeAnsicht, freigabenAn } = require('./freigaben');
// Mitschriften und kommende Termine aus Sales in Rowboats Seite „Meetings“, nur mit ROWBOAT_MEETINGS=an
const { meetingsAn, meetingsAnsicht } = require('./meetings-blatt');
const { TermineListe } = require('./meetings-termine');
const { ergebnisOeffnen } = require('./ergebnis-oeffnen');

// SWE Design (Factory Space) Integration
const SweDesignManager = require('./swe-design-manager');

// ClawPort Dashboard Integration
const ClawPortManager = require('./clawport-manager');

// Brain Dashboard Integration
const BrainManager = require('./brain-manager');

// OpenFang Agent OS Integration
const OpenFangManager = require('./openfang-manager');

// Supabase Realtime Subscriptions (live DB -> UI updates)
const { initRealtimeSubscriptions, destroyRealtimeSubscriptions } = require('./supabase-realtime');
const { initBrainEventBridge } = require('./brain-event-bridge');
const { initTaskNavigation, closeTaskNavigation } = require('./task-navigation');
const { initAnliegen, closeAnliegen } = require('./anliegen');
const { chatMessage, nativeConfirmation, withoutTypedMark, withProof, withSession, withChatOrigin, logPreview, incomingPreview } = require('./chat-input');
const { remoteControlOpen, showBanner, nativeQuestion, askNatively, TEXT: REMOTE_TEXT } = require('./fernsteuerung');
// How long a chat field waits for its answer. Longer than the limit of the Brain bridge in Python
// (VOICE_BRAIN_MULTIHOP_TIMEOUT_S, 45 s in operation): with 30 s an answer after 33 s (first call
// after an OpenFang restart, measured) was lost, and the bridge's own sentence came too late as well.
const CHAT_ANSWER_MS = 60000;
// What a chat field shows when Python gives no answer in time; the technical reason goes to the log.
const NO_ANSWER_IN_TIME = 'Keine Antwort in 60 Sekunden. Bitte noch einmal versuchen.';

// Agent Farm Integration
const AgentFarmManager = require('./agentfarm-manager');

// MiroFish Integration
const MiroFishManager = require('./mirofish-manager');
const { ExternalSpaceManager, describeForRenderer, followCustomSpaces, pythonMayForward, allSpaceIds } = require('./external-spaces');
const { einrichten: anmeldungEinrichten, KEIN_KONTO, markeFuerSeite } = require('./anmeldung-start');
const { verborgeneBereiche, startBereich } = require('./zugang-bereiche');
const { customSpacesFile } = require('./custom-spaces');
const { watchCustomSpaces } = require('./custom-spaces-watch');
const { installReloadKeys } = require('./space-reload');
const { registerDesktopKlicks } = require('./desktop-klicks');
const { createPrototypStand } = require('./prototyp-stand');
const prototypStand = createPrototypStand();   // state of a prototype card when its idea is opened

// Flowzen Diary (Blue Rose Journal) Integration
const FlowzenManager = require('./flowzen-manager');

// Video Space Integration
const VideoManager = require('./video-manager');

// eyeTerm Camera Preview Integration
const EyeTermManager = require('./eyeterm-manager');

// Enable remote debugging port for CDP (Chrome DevTools Protocol).
// This lets local tools (vibemind-notify, rowboat-ui MCP, cdp_eval) drive the
// renderer over ws://127.0.0.1:9223.
//
// SECURITY: remote-allow-origins must NOT be '*'. With a wildcard, ANY web page
// the user opens can WebSocket to localhost:9223 and fully control the app (CDP
// = RCE). Chromium 111+ requires the switch when a client sends an Origin header,
// so we allow exactly the loopback CDP origins our own clients use:
//   - mcp_server_rowboat_ui.py uses websocket.create_connection(ws_url) WITHOUT
//     suppress_origin -> sends Origin http://127.0.0.1:9223 (derived from ws_url).
//   - cdp_eval.py uses suppress_origin=True -> sends no Origin (no allowlist hit).
//   - devtools://devtools for the DevTools frontend.
// A browser-based attacker always sends its own (http(s)://...) origin -> blocked.
//
// Gated behind VIBEMIND_ENABLE_CDP=1 (the test-run start; K9): the normal start leaves the port out.
// Whoever opened it (this switch or a --remote-debugging-port in a start line), REMOTE_CONTROL_OPEN
// below sees it: then the window shows a strip, nothing counts as typed, no desktop click is signed
// and Sales approvals are refused (fernsteuerung.js).
if (app && app.commandLine && process.env.VIBEMIND_ENABLE_CDP === '1') {
    const CDP_PORT = process.env.VIBEMIND_CDP_PORT || '9223';
    app.commandLine.appendSwitch('remote-debugging-port', CDP_PORT);
    app.commandLine.appendSwitch(
        'remote-allow-origins',
        `http://127.0.0.1:${CDP_PORT},http://localhost:${CDP_PORT},devtools://devtools`
    );
}

const REMOTE_CONTROL_OPEN = remoteControlOpen(app && app.commandLine);
if (REMOTE_CONTROL_OPEN) console.log('[Main] Pruefmodus: Fernsteuerung offen (getippt, Hand-Klick und Sales-Freigaben gesperrt)');

// Note: GPU flags are now passed via command line when starting electron:
// electron . --disable-gpu --enable-unsafe-swiftshader --enable-webgl --ignore-gpu-blocklist

let mainWindow = null;
let desktopKlicks = null;   // desktop-klicks.js: watches the real mouse input of the window
// K8: "Ja, bauen" of the coding way, signed here after a real input in the visible window (coding-bauen.js)
const codingConfirm = require('./coding-bauen').createCodingConfirm({
    env: process.env,
    isVisible: () => Boolean(mainWindow) && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused(),
    remoteOpen: () => REMOTE_CONTROL_OPEN,
});
let pythonProcess = null;
let tray = null;

// Coding Engine Dashboard managers
let dockerManager = null;
let portAllocator = null;
let dashboardManager = null;

// Rowboat (Roarboot Space) manager
let rowboatManager = null;
let rowboatEmbedClient = null;
// VIBEMIND_ROWBOAT_MODUS (rowboat-modus.js): Stapel des gewaehlten Modus und, nur direkt, die Startpruefungen
let rowboatStapel = null;
let rowboatPruefungen = null;

// SWE Design (Factory Space) manager
let sweDesignManager = null;

// ClawPort Dashboard manager
let clawportManager = null;

// Brain Dashboard manager
let brainManager = null;
let openfangManager = null;
let realtimeChannels = null;

// Agent Farm manager
let agentfarmManager = null;

// MiroFish manager
let mirofishManager = null;
// Spaces that are simply another web UI (Sales, Marketing, Lernen, Events)
let externalSpaces = null;
// Watch on the custom spaces file: a promoted, replaced or removed custom space shows without a restart
let customSpacesWatch = null;
// The sign-in (anmeldung-start.js); switched off by default, then nothing below changes anything
let anmeldung = null;
// the spaces the signed-in person may use, or null while the sign-in is off
const erlaubteBereiche = () => (anmeldung ? anmeldung.erlaubt() : null);
// the short name of the active brand, '' while there is none (and while the sign-in is off): custom spaces show only on theirs
const aktiveMarke = () => (anmeldung ? anmeldung.marke().slug : '');
const vomHauptfenster = (event) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);

// Flowzen Diary (Blue Rose Journal) manager
let flowzenManager = null;

// Video Space manager
let videoManager = null;
let lauraEmbedHost = null;

// eyeTerm camera preview manager
let eyetermManager = null;

// Pending Python response handlers (for request-response IPC pattern)
const pendingPythonResponses = new Map();

// =============================================================================
// COLORED CONSOLE.LOG — colorize [Tag] prefixed messages globally
// =============================================================================
const _origLog = console.log.bind(console);
const _origWarn = console.warn.bind(console);
const _RST = '\x1b[0m';
const _GLOBAL_TAG_COLORS = {
    // Rowboat (Blue)
    '[GraphBuilder]':  '\x1b[94m',
    '[Rowboat]':       '\x1b[94m',
    '[Fireflies]':     '\x1b[94m',
    '[Granola]':       '\x1b[94m',
    // SWE Design (Bright Cyan)
    '[SWE-Server]':       '\x1b[96m',
    '[SweDesignManager]': '\x1b[96m',
    '[DASHBOARD]':        '\x1b[96m',
    '[SERVER]':           '\x1b[96m',
    '[WS]':               '\x1b[96m',
    // AgentFarm (Bright Yellow — same family as Coding)
    '[AgentFarmManager]': '\x1b[93m',
    '[AgentFarm]':        '\x1b[93m',
    // Coding (Yellow)
    '[EpicGen]':          '\x1b[93m',
    '[Coding Engine]':    '\x1b[93m',
    // Brain (Green)
    '[BrainManager]':  '\x1b[32m',
    '[Brain-Server]':  '\x1b[32m',
    // Desktop (Magenta)
    '[eyeTerm]':          '\x1b[95m',
    '[Automation_ui]':    '\x1b[95m',
    '[EyeTermManager]':   '\x1b[95m',
    // Minibook (White Bold)
    '[ClawPortManager]':  '\x1b[97m',
    '[DashboardManager]': '\x1b[97m',
    // Rowboat managers
    '[RowboatManager]':   '\x1b[94m',
    // MiroFish (Bright Magenta — similar to Desktop)
    '[MiroFishManager]':  '\x1b[95m',
    // Flowzen (Bright Green — Ideas family)
    '[FlowzenManager]':   '\x1b[92m',
    // Video (Cyan)
    '[VideoManager]':     '\x1b[36m',
    // System (Dim)
    '[Main]':             '\x1b[2m',
    '[DEBUG]':            '\x1b[2m',
    '[DockerManager]':    '\x1b[2m',
    '[PortAllocator]':    '\x1b[2m',
};
// Services that log without [Tag] prefix — match by content keywords
const _CONTENT_PATTERN_COLORS = [
    { pattern: 'Google OAuth',    color: '\x1b[94m' },  // Rowboat
    { pattern: 'Sleeping for',    color: '\x1b[94m' },  // Rowboat
];

function _colorizedLog(origFn, ...args) {
    if (args.length > 0 && typeof args[0] === 'string') {
        // Check [Tag] prefixed messages
        for (const [tag, color] of Object.entries(_GLOBAL_TAG_COLORS)) {
            if (args[0].startsWith(tag) || args[0].includes(tag)) {
                args[0] = `${color}${args[0]}`;
                const lastIdx = args.length - 1;
                if (typeof args[lastIdx] === 'string') {
                    args[lastIdx] = `${args[lastIdx]}${_RST}`;
                } else {
                    args.push(_RST);
                }
                return origFn(...args);
            }
        }
        // Check content patterns (no [Tag] prefix)
        for (const { pattern, color } of _CONTENT_PATTERN_COLORS) {
            if (args[0].includes(pattern)) {
                args[0] = `${color}${args[0]}`;
                const lastIdx = args.length - 1;
                if (typeof args[lastIdx] === 'string') {
                    args[lastIdx] = `${args[lastIdx]}${_RST}`;
                } else {
                    args.push(_RST);
                }
                return origFn(...args);
            }
        }
    }
    return origFn(...args);
}

console.log = (...args) => _colorizedLog(_origLog, ...args);
console.warn = (...args) => _colorizedLog(_origWarn, ...args);

// Current space tracking
let currentSpace = 'ideas';  // 'ideas', 'desktop', or 'projects'
let currentAgent = 'rachel';  // Active agent slug

// Debug flag - set to true for verbose logging
const DEBUG = true;

function debugLog(...args) {
    if (DEBUG) {
        console.log('[DEBUG]', new Date().toISOString(), ...args);
    }
}

// ============================================================================

function createWindow() {
    debugLog('Creating main window...');
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 800,
        minHeight: 600,
        frame: false,           // Frameless for custom titlebar
        transparent: false,     // Disable for reliable WebGL rendering
        backgroundColor: '#050510',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            // Agents work while this window is covered by something else. Chromium slows the
            // timers of a page in the background (to one a second, later one a minute); the app
            // would then follow a task late or not at all. The page is not slowed down here.
            backgroundThrottling: false,
        },
        icon: path.join(__dirname, 'build', 'icon.png'),
    });
    // a click on the desktop picture is signed only after a real press there (desktop-klicks.js)
    if (desktopKlicks) desktopKlicks.watch(mainWindow.webContents);
    codingConfirm.watch(mainWindow.webContents);
    // test mode: a strip says that the window can be remote-controlled (fernsteuerung.js)
    if (REMOTE_CONTROL_OPEN) showBanner(mainWindow.webContents);


    // Grant microphone permission for Vapi voice dashboard (iframe at localhost:8007)
    mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
        const allowedPermissions = ['media', 'microphone', 'audioCapture'];
        if (allowedPermissions.includes(permission)) {
            callback(true);
        } else {
            callback(false);
        }
    });

    mainWindow.loadFile('renderer/index.html');

    // Open DevTools in detached window so BrowserView overlays (Coding Engine,
    // Rowboat, SWE Design) don't cover it — BrowserView renders above docked DevTools
    mainWindow.webContents.openDevTools({ mode: 'detach' });

    // Phase 11.U.G — tail all renderer console output to a file so we can
    // debug without DevTools (which sometimes fails to open).
    // File: %TEMP%\vibemind-renderer-console.log (always overwritten on start)
    try {
        const fs = require('fs');
        const path = require('path');
        const logPath = path.join(require('os').tmpdir(), 'vibemind-renderer-console.log');
        fs.writeFileSync(logPath, `=== renderer console tail started ${new Date().toISOString()} ===\n`);
        console.log('[main] tailing renderer console to', logPath);
        mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
            const levelStr = ['VERBOSE', 'INFO', 'WARN', 'ERROR'][level] || `L${level}`;
            const stamp = new Date().toISOString().split('T')[1].replace('Z', '');
            const src = sourceId ? sourceId.split('/').pop() + ':' + line : '?';
            try {
                fs.appendFileSync(logPath, `${stamp} ${levelStr} [${src}] ${message}\n`);
            } catch (_) { /* ignore */ }
        });
    } catch (e) {
        console.warn('[main] console-tail setup failed:', e.message);
    }

    mainWindow.on('closed', () => {
        mainWindow = null;
    });

    // Supabase config for the sandboxed preload (cannot require local files)
    require('./supabase-config-ipc').registerSupabaseConfigHandler(ipcMain, require('./supabase-config'));

    // Handle window controls from renderer
    ipcMain.on('window-minimize', () => mainWindow && mainWindow.minimize());
    ipcMain.on('window-maximize', () => {
        if (mainWindow) {
            if (mainWindow.isMaximized()) {
                mainWindow.unmaximize();
            } else {
                mainWindow.maximize();
            }
        }
    });
    ipcMain.on('window-close', () => mainWindow && mainWindow.close());
}

// ============================================================================

function startPythonBackend() {
    // Reste frueherer Sitzungen auf :8099/:8009 – beendet nur mit Startprofil "zombie-kill"
    killZombiePythonProcesses({
        policy: startupPolicy,
        execFileSync: require('child_process').execFileSync,
    });

    // Use venv Python 3.12 to ensure MediaPipe and all dependencies are available
    const pythonPath = process.platform === 'win32'
        ? path.join(__dirname, '..', '.venv312', 'Scripts', 'python.exe')
        : path.join(__dirname, '..', '.venv312', 'bin', 'python');
    const backendPath = path.join(__dirname, '..', 'python', 'electron_backend.py');

    console.log('[Main] ================================================');
    console.log('[Main] Starting Python backend');
    console.log('[Main] Python path:', pythonPath);
    console.log('[Main] Backend path:', backendPath);
    console.log('[Main] CWD:', path.join(__dirname, '..', 'python'));
    console.log('[Main] ================================================');
    
    // Check if Python exists
    const fs = require('fs');
    if (!fs.existsSync(pythonPath)) {
        console.error('[Main] ERROR: Python not found at:', pythonPath);
        console.error('[Main] Make sure .venv312 is created: py -3.12 -m venv .venv312');
        return;
    }
    
    if (!fs.existsSync(backendPath)) {
        console.error('[Main] ERROR: Backend not found at:', backendPath);
        return;
    }

    // PYTHONPATH: vibemind-os root, damit 'brain' und 'spaces' importierbar sind;
    // Python-Schalter (Autoclean, Bubble-Sync, Reformat) kommen aus dem Startprofil.
    const vibemindRoot = path.join(__dirname, '..', '..');
    const pythonEnv = buildPythonBackendEnv({
        baseEnv: process.env,
        policy: startupPolicy,
        vibemindRoot,
        delimiter: path.delimiter,
    });
    console.log('[Main] Python-Schalter aus Startprofil:',
        `VIBEMIND_ROWBOAT_AUTOCLEAN=${pythonEnv.VIBEMIND_ROWBOAT_AUTOCLEAN}`,
        `VIBEMIND_BUBBLE_SYNC_ENABLED=${pythonEnv.VIBEMIND_BUBBLE_SYNC_ENABLED}`,
        `VIBEMIND_CANVAS_REFORMAT_ENABLED=${pythonEnv.VIBEMIND_CANVAS_REFORMAT_ENABLED}`);

    // the session of this start, so spoken sentences carry the same one as typed ones (chat-input.js)
    Object.assign(pythonEnv, withSession({}));

    pythonProcess = spawn(pythonPath, [backendPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: path.join(__dirname, '..', 'python'),
        // the proof for typed sentences of this start (chat-input.js); not logged
        env: withProof(pythonEnv),
    });

    console.log('[Main] Python process started with PID:', pythonProcess.pid);
    sentry.setContext('python_backend', { status: 'running', pid: pythonProcess.pid });

    // Handle stdout from Python (JSON messages)
    pythonProcess.stdout.on('data', (data) => {
        const lines = data.toString().split('\n').filter(l => l.trim());
        for (const line of lines) {
            try {
                const message = JSON.parse(line);
                // Types only the main process sends (external spaces) are never taken from Python
                if (!pythonMayForward(message)) {
                    console.warn('[Main] Python-Nachricht verworfen:', message.type);
                    continue;
                }
                sentry.addBreadcrumb({ category: 'ipc.python', message: `<- ${message.type}`, level: 'info' });

                // Log IPC as structured JSON so CDP Debug Agent can color it
                // Skip high-frequency eyeterm messages to avoid log spam
                const _skipIpcLog = new Set([
                    'eyeterm_gaze_cursor', 'eyeterm_click_dots',
                    'eyeterm_fatigue', 'eyeterm_status', 'eyeterm_blick',
                    'desktop_screenshot', 'video_frame', 'frame_update',
                ]);
                if (mainWindow?.webContents && !_skipIpcLog.has(message.type)) {
                    const j = JSON.stringify({__ipc_log: true, dir: '\u2192', type: message.type, preview: incomingPreview(message, line.length)});
                    mainWindow.webContents.executeJavaScript(`console.log(${JSON.stringify(j)})`).catch(() => {});
                }
                
                // Log errors specifically
                if (message.type === 'voice_error' || message.error) {
                    console.error('[Python ERROR]:', message.error || JSON.stringify(message));
                }
                
                // Handle agent transfer messages
                if (message.type === 'agent_transfer_complete') {
                    handleAgentTransfer(message);
                }
                
                // Handle space navigation
                if (message.type === 'navigate_to_space') {
                    handleSpaceNavigation(message);
                }

                // Handle structured content updates
                if (message.type === 'node_structured_update') {
                    debugLog('Structured content update:', message.node_id);
                }
                
                // Check for pending ClawPort response handlers
                // An answer that names its request goes to that request only (two sentences at once
                // got each other's answers: one waiter per type, the later replaced the earlier).
                const waiterKey = message.type && message.request_id != null
                    ? responseKey(message.type, message.request_id) : message.type;
                if (waiterKey && pendingPythonResponses.has(waiterKey)) {
                    const handler = pendingPythonResponses.get(waiterKey);
                    handler(message);
                }

                // Forward ClawPort-relevant messages to dashboard BrowserView
                if (clawportManager && clawportManager.getIsVisible()) {
                    const clawportTypes = ['chat_response', 'agent_status_list', 'scheduled_tasks_list', 'memory_overview', 'memory_search_results'];
                    if (clawportTypes.includes(message.type)) {
                        clawportManager.relayEvent('clawport-message', message);
                    }
                }

                // Forward Flowzen-relevant messages to diary BrowserView
                if (flowzenManager) {
                    if (message.type === 'flowzen_diary_entries_result') {
                        flowzenManager.send('flowzen-diary-data', { entries: message.entries });
                    }
                    if (message.type === 'flowzen_status_result') {
                        flowzenManager.send('flowzen-status', message);
                    }
                    if (message.type === 'flowzen_recommend_result') {
                        flowzenManager.send('flowzen-recommend-result', message);
                    }
                    if (message.type === 'flowzen_rose_state' && message.state === 'diary_new' && message.diary_entry) {
                        flowzenManager.send('flowzen-diary-entry', message.diary_entry);
                    }
                }

                // Auto-open AgentFarm VibeCoder when n8n workflow needs checklist
                if (message.type === 'n8n_vibecoder_checklist_needed' && agentfarmManager) {
                    console.log('[Main] VibeCoder checklist needed → opening AgentFarm Workflow Builder');
                    if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
                    if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
                    agentfarmManager.show().then(() => {
                        const view = agentfarmManager.agentfarmView;
                        if (view && view.webContents) {
                            view.webContents.send('agentfarm-switch-tab', { tab: 'n8n' });
                            // Forward the checklist message so WorkflowBuilder picks up the session
                            view.webContents.send('agentfarm-message', message);
                        }
                    }).catch(err => {
                        console.error('[Main] Failed to open AgentFarm:', err.message);
                    });
                }

                // Auto-open SWE Design wizard when bubble is promoted
                if (message.type === 'bubble_promoted' && message.open_wizard) {
                    console.log('[Main] Bubble promoted → opening SWE Design wizard');
                    // Mutual exclusion: hide other BrowserViews
                    if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
                    if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
                    if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
                    if (sweDesignManager) {
                        sweDesignManager.show().catch(err => {
                            console.error('[Main] Failed to open SWE Design:', err.message);
                        });
                    }
                }

                // Forward to renderer
                if (mainWindow && mainWindow.webContents) {
                    mainWindow.webContents.send('python-message', message);
                } else {
                    console.warn('[Main] Cannot forward - mainWindow not ready');
                }
                void prototypStand.onMessage(message);
            } catch (e) {
                // Non-JSON output (debug logs from Python)
                console.log('[Python stdout]:', line);
            }
        }
    });

    // Handle stderr from Python (space-colored JSON logs)
    // Python's SpaceJsonFormatter emits one JSON object per line when piped.
    // We parse and render with ANSI colors for terminal + forward to renderer.

    const RST = '\x1b[0m';
    const SPACE_ANSI = {
        bubbles:      '\x1b[96m',  // Bright Cyan
        ideas:        '\x1b[92m',  // Bright Green
        coding:       '\x1b[93m',  // Bright Yellow
        desktop:      '\x1b[95m',  // Bright Magenta
        rowboat:      '\x1b[94m',  // Blue
        research:     '\x1b[91m',  // Red
        minibook:     '\x1b[97m',  // White Bold
        schedule:     '\x1b[36m',  // Cyan
        voice:        '\x1b[33m',  // Dark Yellow
        orchestrator: '\x1b[35m',  // Dark Magenta
        brain:        '\x1b[32m',  // Dark Green
        agentfarm:    '\x1b[38;5;208m',  // Orange
        n8n:          '\x1b[38;5;99m',   // Purple
        system:       '\x1b[2m',   // Dim
    };
    const LEVEL_ANSI = {
        DEBUG:    '\x1b[2m',       // Dim
        INFO:     '',              // Default
        WARNING:  '\x1b[93m',     // Yellow
        ERROR:    '\x1b[91m',     // Red
        CRITICAL: '\x1b[91;1m',   // Bold Red
    };
    const SPACE_TAGS = {
        bubbles: '[BUBBLES]', ideas: '[IDEAS]', coding: '[CODING]',
        desktop: '[DESKTOP]', rowboat: '[ROWBOAT]', research: '[RESEARCH]',
        minibook: '[MINIBOOK]', schedule: '[SCHEDULE]', voice: '[VOICE]',
        orchestrator: '[ORCH]', brain: '[BRAIN]', system: '[SYSTEM]',
    };

    // Map [Tag] prefixes in plain-text logs to space colors
    const TAG_TO_COLOR = {
        '[Automation_ui]': SPACE_ANSI.desktop,
        '[eyeTerm]':       SPACE_ANSI.desktop,
        '[Coding Engine]': SPACE_ANSI.coding,
        '[GraphBuilder]':  SPACE_ANSI.rowboat,
        '[Rowboat]':       SPACE_ANSI.rowboat,
        '[Brain-Server]':  SPACE_ANSI.brain,
        '[BrainManager]':  SPACE_ANSI.brain,
        '[Sensory]':       SPACE_ANSI.brain,
        '[AgentLoop]':     SPACE_ANSI.brain,
        '[Minibook]':      SPACE_ANSI.minibook,
        '[Schedule]':      SPACE_ANSI.schedule,
        '[Research]':      SPACE_ANSI.research,
        '[AgentFarm]':     SPACE_ANSI.coding,
        '[N8n]':           SPACE_ANSI.schedule,
        '[EpicGen]':       SPACE_ANSI.coding,
        '[Main]':          SPACE_ANSI.system,
        '[DockerManager]': SPACE_ANSI.system,
        '[Python]':        SPACE_ANSI.system,
    };

    function detectTagColor(text) {
        for (const [tag, color] of Object.entries(TAG_TO_COLOR)) {
            if (text.startsWith(tag) || text.includes(tag)) return color;
        }
        return null;
    }

    let stderrBuffer = '';
    pythonProcess.stderr.on('data', (data) => {
        stderrBuffer += data.toString();
        const lines = stderrBuffer.split('\n');
        stderrBuffer = lines.pop(); // keep incomplete last line in buffer

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            try {
                const log = JSON.parse(trimmed);
                if (log.log) {
                    const tag = (SPACE_TAGS[log.s] || '[SYSTEM]').padEnd(10);
                    const spaceColor = SPACE_ANSI[log.s] || SPACE_ANSI.system;
                    const levelColor = LEVEL_ANSI[log.l] || '';
                    const levelPad = (log.l || '').padEnd(5);
                    const dimTs = '\x1b[2m';

                    const colored = `${spaceColor}${tag} ${levelColor}${levelPad}${RST} ${dimTs}[${log.t}]${RST} ${spaceColor}${log.m}${RST}`;

                    if (log.l === 'ERROR' || log.l === 'CRITICAL') {
                        process.stderr.write(colored + '\n');
                    } else {
                        process.stdout.write(colored + '\n');
                    }

                    // Forward to renderer for optional in-app log panel
                    if (mainWindow?.webContents) {
                        mainWindow.webContents.send('python-log', log);
                    }
                    // Emit in renderer context so CDP Debug Agent sees it
                    if (mainWindow?.webContents) {
                        const j = JSON.stringify({__space_log: true, ...log});
                        mainWindow.webContents.executeJavaScript(
                            `console.log(${JSON.stringify(j)})`
                        ).catch(() => {});
                    }
                    continue;
                }
            } catch (e) {
                // Not JSON — fall through
            }
            // Plain text fallback — detect [Tag] prefix and colorize
            const tagColor = detectTagColor(trimmed);
            if (tagColor) {
                process.stdout.write(`${tagColor}[Python] ${trimmed}${RST}\n`);
            } else {
                process.stdout.write(`${SPACE_ANSI.system}[Python] ${trimmed}${RST}\n`);
            }
            if (mainWindow?.webContents) {
                mainWindow.webContents.executeJavaScript(
                    `console.log('[Python stderr]: ' + ${JSON.stringify(trimmed)})`
                ).catch(() => {});
            }
        }
    });

    pythonProcess.on('close', (code) => {
        // Flush remaining stderr buffer
        if (stderrBuffer.trim()) {
            console.error('[Python stderr]:', stderrBuffer.trim());
        }
        stderrBuffer = '';
        console.log('[Main] Python process exited with code:', code);
        sentry.setContext('python_backend', { status: 'exited', exitCode: code });
        if (code !== 0) { sentry.captureMessage(`Python backend crashed (exit ${code})`, 'error'); }
        if (code !== 0) {
            console.error('[Main] Python crashed! Check the errors above.');
        }
        pythonProcess = null;
    });

    pythonProcess.on('error', (err) => {
        console.error('[Main] Failed to start Python:', err);
    });
}

function sendToPython(message) {
    // Every sentence of a chat field names the session of this start and how it came in, for the
    // Brain's event of the sentence. Here, at the one way to Python, so no chat field is left out.
    message = withChatOrigin(message);
    if (pythonProcess && pythonProcess.stdin) {
        const json = JSON.stringify(message);
        sentry.addBreadcrumb({ category: 'ipc.python', message: `-> ${message.type}`, level: 'info' });
        // Emit in renderer context so CDP Debug Agent sees it
        if (mainWindow?.webContents) {
            // The proof of a typed sentence (chat-input.js) never goes into a log or a renderer.
            const shown = message && message.eingabe_beleg ? JSON.stringify({ ...message, eingabe_beleg: '***' }) : json;
            // Nor does the place of the person (ort_stand): logPreview shows only kind and length.
            const j = JSON.stringify({__ipc_log: true, dir: '\u2190', type: message.type, preview: logPreview(message, shown)});
            mainWindow.webContents.executeJavaScript(`console.log(${JSON.stringify(j)})`).catch(() => {});
        }
        pythonProcess.stdin.write(json + '\n');
    } else {
        console.error('[Main] Cannot send to Python - process not running');
    }
}

/**
 * Send message to Python and wait for a response with matching type.
 * Used by ClawPort dashboard IPC handlers that need return values.
 */
/** The waiter of one request: its answer type and the id Python echoes (request_id). */
function responseKey(responseType, requestId) {
    return `${responseType}#${requestId}`;
}

let nextRequestId = 0;

function sendToPythonAndWait(message, responseType, timeoutMs = 10000, { perRequest = false } = {}) {
    return new Promise((resolve, reject) => {
        // perRequest: every call waits for its own answer, also when several run at once.
        let key = responseType;
        if (perRequest) {
            nextRequestId += 1;
            message = { ...message, request_id: `r${Date.now().toString(36)}-${nextRequestId}` };
            key = responseKey(responseType, message.request_id);
        }
        const timeout = setTimeout(() => {
            pendingPythonResponses.delete(key);
            reject(new Error(`Timeout waiting for ${responseType}`));
        }, timeoutMs);

        pendingPythonResponses.set(key, (response) => {
            clearTimeout(timeout);
            pendingPythonResponses.delete(key);
            resolve(response);
        });

        sentry.addBreadcrumb({ category: 'ipc.python.rpc', message: `-> ${message.type} (await ${responseType})`, level: 'info' });
        sendToPython(message);
    });
}

// ============================================================================
// MULTIVERSE HANDLERS
// ============================================================================

// Agent to Space mapping for automatic navigation
const AGENT_SPACE_MAP = {
    'rachel': 'ideas',
    'rowboat': 'roarboot',
    'director': 'video',
};

function handleAgentTransfer(message) {
    /**
     * Handle agent transfer completion.
     * Updates current agent and AUTOMATICALLY navigates to the matching space.
     */
    const { from_agent, to_agent, target_agent_id } = message;
    
    console.log(`[Main] Agent Transfer: ${from_agent} → ${to_agent}`);
    currentAgent = to_agent;
    sentry.setTag('agent', to_agent);

    // Determine target space for the new agent
    const targetSpace = AGENT_SPACE_MAP[to_agent.toLowerCase()] || 'ideas';
    const shouldNavigate = targetSpace !== currentSpace;
    
    console.log(`[Main] Agent ${to_agent} belongs to space: ${targetSpace}, current: ${currentSpace}`);
    
    // Send visual feedback to renderer with navigation info
    if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('python-message', {
            type: 'agent_switched',
            from_agent: from_agent,
            to_agent: to_agent,
            current_agent: currentAgent,
            target_space: targetSpace,
            auto_navigate: shouldNavigate,  // Flag for automatic navigation
        });
    }
    
    // AUTOMATIC NAVIGATION - if agent is in a different space, navigate there
    if (shouldNavigate) {
        console.log(`[Main] Auto-navigating to ${targetSpace} for agent ${to_agent}`);
        currentSpace = targetSpace;
        sentry.setTag('space', targetSpace);

        // Send space_changed to trigger animated navigation
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'space_changed',
                space: targetSpace,
                reason: `Agent ${to_agent} works in ${targetSpace} space`,
            });
        }
        
        // Also notify Python backend
        sendToPython({ type: 'navigate_to_space', space: targetSpace });
    }
}

function showRowboatExclusive() {
    if (!rowboatManager) return;
    // Mutual exclusion: hide all other BrowserViews when showing rowboat
    if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
    if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
    if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
    if (brainManager && brainManager.getIsVisible()) brainManager.hide();
    if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
    if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
    if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
    rowboatManager.show();
    console.log('[Main] Rowboat shown');
}

/**
 * Rowboat-Navigation (app:openUrl): Roarboot-Space nach vorn. Wechselt der Space, loest space_changed im
 * Renderer navigateToSpace aus, dessen Ankunft show-rowboat sendet. Ist voice schon im Roarboot-Space
 * (kein space_changed), zeigen wir die Ansicht direkt. Danach das Fenster selbst nach vorn
 * (minimiert -> restore, show, focus).
 */
function bringRowboatToFront() {
    if (currentSpace === 'roarboot') {
        if (rowboatManager && !rowboatManager.getIsVisible()) showRowboatExclusive();
    } else {
        handleSpaceNavigation({ target_space: 'roarboot' });
    }
    focusRowboatWindow(mainWindow);
}

function handleSpaceNavigation(message) {
    /**
     * Handle space navigation from Python (voice command).
     */
    const { target_space } = message;
    
    if (target_space && target_space !== currentSpace) {
        console.log(`[Main] Navigating to space: ${target_space}`);
        currentSpace = target_space;
        sentry.setTag('space', currentSpace);

        // Send space change to renderer
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'space_changed',
                space: currentSpace,
            });
        }
    }
}

/**
 * Zeigt einen externen Space exklusiv: alle anderen Ansichten (Rowboat eingeschlossen) aus, dann seinen
 * Reiter. Derselbe Weg fuer die Szene (show-external-space bei der Ankunft) und fuer Links aus Rowboat.
 */
function showExternalSpaceExclusive(id) {
    if (!externalSpaces || !externalSpaces.has(id)) return false;
    // Mutual exclusion: hide all other BrowserViews
    if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
    if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
    if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
    if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
    if (brainManager && brainManager.getIsVisible()) brainManager.hide();
    if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
    if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
    if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
    return externalSpaces.show(id);
}

/**
 * Link aus der Rowboat-Ansicht auf eine erlaubte Seite eines Space-Reiters (rowboat-manager.js
 * _zumSpaceReiter). Erst die Seite: goTo laedt sie in der Sitzung des Reiters (Anmeldung bleibt) oder merkt
 * sie, bis der Reiter aufgeht. Dann sofort der Wechsel – der Klick ist die Entscheidung des Nutzers. Wie
 * bringRowboatToFront: wechselt der Space, ziehen Szene und Leiste ueber space_changed mit, der Renderer
 * blendet beim Abflug Rowboat aus und zeigt bei der Ankunft den Reiter (show-external-space). Ist main schon
 * in diesem Space (kein space_changed), wird der Reiter direkt gezeigt. false: der Link geht in den Browser.
 * `kalender`: ein Sprung aus dem Kalenderblatt, den goTo nach dessen eigener Regel prueft; false: verworfen.
 */
function bringExternalSpaceToFront(id, pfad, { kalender = false } = {}) {
    if (!externalSpaces || !externalSpaces.has(id)) return false;
    const da = kalender ? externalSpaces.goTo(id, pfad, { kalender: true }) : externalSpaces.goTo(id, pfad, { query: true });
    if (!da) return false;
    if (currentSpace === id) showExternalSpaceExclusive(id);
    else handleSpaceNavigation({ target_space: id });
    return true;
}

/**
 * „Öffnen“ auf der Karte eines Ergebnisses (ergebnis-oeffnen.js hat das Ziel geprueft und gebildet). handleSpaceNavigation
 * und bringRowboatToFront fragen nicht, ob es den Space gibt und ob die Person ihn nutzen darf; das steht darum hier davor.
 */
const ERGEBNIS_WEGE = {
    adresse: async (url) => (await require('./external-link').openExternal(shell, url)).success,
    wissen: async (pfad) => {
        const verborgen = verborgeneBereiche(process.env, erlaubteBereiche(), ['roarboot'], aktiveMarke());
        if (!rowboatManager || verborgen.includes('roarboot')) throw new Error('Rowboat nicht verfuegbar');
        bringRowboatToFront();
        return rowboatManager.wissenOeffnen(pfad);
    },
    space: async (id) => {
        if (!externalSpaces || !externalSpaces.eingerichtet(id)) return false;
        if (currentSpace === id) showExternalSpaceExclusive(id);
        else handleSpaceNavigation({ target_space: id });
        return true;
    },
};

// ============================================================================

// RE Project Helpers (ported from Coding_engine/dashboard-app/out/main/main.js)
function readREProjectSummary(projectDir, folderName) {
    let projectName = folderName;
    const techStackTags = [];
    let architecturePattern = '';
    let requirementsCount = 0;
    let userStoriesCount = 0;
    let tasksCount = 0;
    let diagramCount = 0;
    let qualityIssues = { critical: 0, high: 0, medium: 0 };
    let hasApiSpec = false;
    let hasMasterDocument = false;

    const techStackPath = path.join(projectDir, 'tech_stack', 'tech_stack.json');
    if (fs.existsSync(techStackPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(techStackPath, 'utf-8'));
            const rawName = data.project_name || '';
            projectName = rawName && rawName !== 'unnamed_project' ? rawName : folderName;
            architecturePattern = data.architecture_pattern || '';
            if (data.frontend_framework) techStackTags.push(data.frontend_framework);
            if (data.backend_framework) techStackTags.push(data.backend_framework);
            if (data.primary_database) techStackTags.push(data.primary_database);
            if (data.cache_layer && data.cache_layer !== 'none') techStackTags.push(data.cache_layer);
        } catch { /* ignore */ }
    }

    const userStoriesPaths = [
        path.join(projectDir, 'user_stories', 'user_stories.json'),
        path.join(projectDir, 'user_stories.json'),
    ];
    const userStoriesJsonPath = userStoriesPaths.find((p) => fs.existsSync(p)) || '';
    if (userStoriesJsonPath) {
        try {
            const data = JSON.parse(fs.readFileSync(userStoriesJsonPath, 'utf-8'));
            if (Array.isArray(data)) {
                userStoriesCount = data.length;
                const reqIds = new Set();
                for (const story of data) {
                    if (story.linked_requirement) reqIds.add(story.linked_requirement);
                }
                requirementsCount = reqIds.size || userStoriesCount;
            }
        } catch { /* ignore */ }
    }

    // Fallback 1: Read epics.json if user_stories.json was missing or empty
    if (!userStoriesCount) {
        const epicsPath = path.join(projectDir, 'user_stories', 'epics', 'epics.json');
        if (fs.existsSync(epicsPath)) {
            try {
                const epics = JSON.parse(fs.readFileSync(epicsPath, 'utf-8'));
                if (Array.isArray(epics)) {
                    const allStoryIds = new Set();
                    const allReqIds = new Set();
                    for (const epic of epics) {
                        if (Array.isArray(epic.user_stories)) {
                            for (const sid of epic.user_stories) allStoryIds.add(sid);
                        }
                        if (Array.isArray(epic.parent_requirements)) {
                            for (const rid of epic.parent_requirements) allReqIds.add(rid);
                        }
                    }
                    userStoriesCount = allStoryIds.size;
                    requirementsCount = allReqIds.size || userStoriesCount;
                }
            } catch { /* ignore */ }
        }
    }

    // Fallback 2: Read content_analysis.json if both user_stories.json and epics.json missing
    if (!userStoriesCount) {
        const contentAnalysisPath = path.join(projectDir, 'content_analysis.json');
        if (fs.existsSync(contentAnalysisPath)) {
            try {
                const data = JSON.parse(fs.readFileSync(contentAnalysisPath, 'utf-8'));
                const usSummary = data.artifact_summaries?.user_stories || {};
                userStoriesCount = usSummary.count || 0;
                // Extract unique requirement IDs from items
                const items = usSummary.items || [];
                const reqIds = new Set();
                for (const item of items) {
                    if (item.parent_requirement_id) reqIds.add(item.parent_requirement_id);
                }
                requirementsCount = reqIds.size || userStoriesCount;
            } catch { /* ignore */ }
        }
    }

    const taskListPath = path.join(projectDir, 'tasks', 'task_list.json');
    if (fs.existsSync(taskListPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(taskListPath, 'utf-8'));
            tasksCount = data.total_tasks || 0;
            if (!tasksCount && data.features) {
                for (const tasks of Object.values(data.features)) {
                    if (Array.isArray(tasks)) tasksCount += tasks.length;
                }
            }
        } catch { /* ignore */ }
    }

    const diagramsDir = path.join(projectDir, 'diagrams');
    if (fs.existsSync(diagramsDir)) {
        try {
            const files = fs.readdirSync(diagramsDir);
            diagramCount = files.filter((f) => f.endsWith('.mmd') || f.endsWith('.md')).length;
        } catch { /* ignore */ }
    }

    const qualityPath = path.join(projectDir, 'quality', 'self_critique_report.json');
    if (fs.existsSync(qualityPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(qualityPath, 'utf-8'));
            const bySeverity = data.summary?.by_severity || {};
            qualityIssues = {
                critical: bySeverity.critical || 0,
                high: bySeverity.high || 0,
                medium: bySeverity.medium || 0,
            };
        } catch { /* ignore */ }
    }

    hasApiSpec = fs.existsSync(path.join(projectDir, 'api', 'openapi_spec.yaml'))
        || fs.existsSync(path.join(projectDir, 'api', 'api_documentation.md'));
    hasMasterDocument = fs.existsSync(path.join(projectDir, 'MASTER_DOCUMENT.md'));

    return {
        project_id: folderName,
        project_name: projectName,
        project_path: projectDir,
        source: 'local_re',
        tech_stack_tags: techStackTags,
        architecture_pattern: architecturePattern,
        requirements_count: requirementsCount,
        user_stories_count: userStoriesCount,
        tasks_count: tasksCount,
        diagram_count: diagramCount,
        quality_issues: qualityIssues,
        has_api_spec: hasApiSpec,
        has_master_document: hasMasterDocument,
    };
}

function readREProjectDetail(projectDir) {
    const folderName = path.basename(projectDir);
    const summary = readREProjectSummary(projectDir, folderName);

    const tasksByFeature = {};
    const taskListPath = path.join(projectDir, 'tasks', 'task_list.json');
    if (fs.existsSync(taskListPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(taskListPath, 'utf-8'));
            for (const [featureId, tasks] of Object.entries(data.features || {})) {
                if (Array.isArray(tasks)) {
                    tasksByFeature[featureId] = tasks.map((t) => ({
                        id: t.id || '',
                        title: t.title || '',
                        task_type: t.task_type || '',
                        complexity: t.complexity || 'medium',
                        estimated_hours: t.estimated_hours || 0,
                    }));
                }
            }
        } catch { /* ignore */ }
    }

    let qualityIssuesList = [];
    const qualityPath = path.join(projectDir, 'quality', 'self_critique_report.json');
    if (fs.existsSync(qualityPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(qualityPath, 'utf-8'));
            qualityIssuesList = (data.issues || []).map((i) => ({
                id: i.id || '',
                category: i.category || '',
                severity: i.severity || 'medium',
                title: i.title || '',
            }));
        } catch { /* ignore */ }
    }

    let masterDocExcerpt = '';
    const masterDocPath = path.join(projectDir, 'MASTER_DOCUMENT.md');
    if (fs.existsSync(masterDocPath)) {
        try {
            const content = fs.readFileSync(masterDocPath, 'utf-8');
            masterDocExcerpt = content.slice(0, 2000);
        } catch { /* ignore */ }
    }

    let featureBreakdown = [];
    const fbPath = path.join(projectDir, 'work_breakdown', 'feature_breakdown.json');
    if (fs.existsSync(fbPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(fbPath, 'utf-8'));
            for (const [featId, feat] of Object.entries(data.features || {})) {
                featureBreakdown.push({
                    feature_id: feat.feature_id || featId,
                    feature_name: feat.feature_name || '',
                    requirements: feat.requirements || [],
                });
            }
        } catch { /* ignore */ }
    }

    let techStackFull = {};
    const techStackPath = path.join(projectDir, 'tech_stack', 'tech_stack.json');
    if (fs.existsSync(techStackPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(techStackPath, 'utf-8'));
            for (const [key, val] of Object.entries(data)) {
                if (typeof val === 'string') techStackFull[key] = val;
            }
        } catch { /* ignore */ }
    }

    // Read epics data
    let epicsList = [];
    const epicsPath = path.join(projectDir, 'user_stories', 'epics', 'epics.json');
    if (fs.existsSync(epicsPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(epicsPath, 'utf-8'));
            if (Array.isArray(data)) {
                epicsList = data.map((e) => ({
                    id: e.id || '',
                    title: e.title || '',
                    description: e.description || '',
                    status: e.status || 'draft',
                    priority: e.priority || '',
                    story_points: e.story_points || 0,
                    user_stories: e.user_stories || [],
                    parent_requirements: e.parent_requirements || [],
                    acceptance_criteria: e.acceptance_criteria || [],
                }));
            }
        } catch { /* ignore */ }
    }

    // Read pipeline manifest for progress
    let pipelineStages = [];
    let pipelineSummary = {};
    const pipelinePath = path.join(projectDir, 'pipeline_manifest.json');
    if (fs.existsSync(pipelinePath)) {
        try {
            const data = JSON.parse(fs.readFileSync(pipelinePath, 'utf-8'));
            pipelineSummary = {
                total_stages: (data.stages || []).length,
                completed_stages: (data.stages || []).filter((s) => s.status === 'completed').length,
                total_cost_usd: data.total_cost_usd || 0,
                total_duration_ms: data.total_duration_ms || 0,
                started_at: data.started_at || '',
                completed_at: data.completed_at || '',
            };
            pipelineStages = (data.stages || []).map((s) => ({
                name: s.name || '',
                status: s.status || '',
                duration_ms: s.duration_ms || 0,
                cost_usd: s.cost_usd || 0,
                llm_calls: s.llm_calls || 0,
            }));
        } catch { /* ignore */ }
    }

    return {
        ...summary,
        tech_stack_full: techStackFull,
        tasks_by_feature: tasksByFeature,
        quality_issues_list: qualityIssuesList,
        master_document_excerpt: masterDocExcerpt,
        feature_breakdown: featureBreakdown,
        epics_list: epicsList,
        pipeline_stages: pipelineStages,
        pipeline_summary: pipelineSummary,
    };
}

/**
 * The desktop picture can be clicked only while the Desktop space is in front: the space this
 * process holds, the window shown and not minimized, no other view (BrowserView) over the scene.
 * A hand click is signed only then (desktop-klicks.js).
 */
function desktopPictureInFront() {
    if (currentSpace !== 'desktop') return false;
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized()) return false;
    const views = [dashboardManager, rowboatManager, sweDesignManager, clawportManager, brainManager, openfangManager,
        agentfarmManager, mirofishManager, externalSpaces, flowzenManager, videoManager];
    return !views.some((view) => view && typeof view.getIsVisible === 'function' && view.getIsVisible());
}

function setupIpcHandlers() {
    // Forward messages from renderer to Python
    const desktopService = require('./desktop-service').createDesktopService();
    ipcMain.on('to-python', (event, message) => {
        // The Desktop space asks for its service when it is opened; the backend has no
        // receiver for this, so the main process starts the service itself.
        if (message && message.type === 'start_automation_ui') {
            desktopService.ensureRunning().then((answer) => {
                if (!event.sender.isDestroyed()) event.sender.send('python-message', { type: 'automation_ui_status', ...answer });
            });
            return;
        }
        // Nothing from this channel may claim a typed sentence (chat-input.js).
        sendToPython(withoutTypedMark(message));
    });

    // Renderer log → file (for autonomous debugging)
    const fs = require('fs');
    const rendererLogPath = require('path').join(__dirname, '..', 'logs', 'renderer.log');
    // Ensure logs dir exists
    try { fs.mkdirSync(require('path').dirname(rendererLogPath), { recursive: true }); } catch(e) {}
    ipcMain.on('renderer-log', (event, { level, args }) => {
        const ts = new Date().toISOString();
        const line = `[${ts}] [${level}] ${args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')}\n`;
        fs.appendFileSync(rendererLogPath, line);
    });

    // Handle specific actions
    ipcMain.on('bubble-selected', (event, bubbleId) => {
        sendToPython({ type: 'bubble_selected', bubble_id: bubbleId });
    });

    ipcMain.on('enter-bubble', (event, bubbleId) => {
        sendToPython({ type: 'enter_bubble', bubble_id: bubbleId });
    });

    ipcMain.on('exit-bubble', (event) => {
        sendToPython({ type: 'exit_bubble' });
    });

    ipcMain.on('start-voice', (event) => {
        sendToPython({ type: 'start_voice' });
    });

    ipcMain.on('stop-voice', (event) => {
        sendToPython({ type: 'stop_voice' });
    });

    // Canvas operations (inside bubble view)
    ipcMain.on('add_canvas_node', (event, data) => {
        sendToPython({
            type: 'add_canvas_node',
            bubble_id: data.bubble_id,
            node: data.node
        });
    });

    ipcMain.on('update_canvas_node', (event, data) => {
        sendToPython({
            type: 'update_canvas_node',
            bubble_id: data.bubble_id,
            node_id: data.node_id,
            updates: data.updates
        });
    });

    ipcMain.on('delete_canvas_node', (event, data) => {
        sendToPython({
            type: 'delete_canvas_node',
            bubble_id: data.bubble_id,
            node_id: data.node_id
        });
    });
    
    // Desktop space: the clicks of the task book and a click on the picture, through the Brain
    // (desktop-klicks.js; the key of the sign stays in this process). Only the app window asks.
    desktopKlicks = registerDesktopKlicks(ipcMain, (event) => Boolean(mainWindow) && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents,
        { isShown: desktopPictureInFront, blocked: () => REMOTE_CONTROL_OPEN });

    // ========================================
    // MULTIVERSE NAVIGATION
    // ========================================
    
    ipcMain.handle('navigate-to-space', (event, spaceName) => {
        console.log('[Main] IPC: navigate-to-space:', spaceName);
        currentSpace = spaceName;
        sendToPython({ type: 'navigate_to_space', space: spaceName });
        
        // Send space_changed notification to renderer
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'space_changed',
                space: currentSpace,
            });
        }
        return { success: true, space: currentSpace };
    });
    
    ipcMain.handle('get-current-space', (event) => {
        return { space: currentSpace };
    });
    
    ipcMain.handle('get-current-agent', (event) => {
        return { agent: currentAgent };
    });
    
    // ========================================
    // HAND MOTION DATA (from Python)
    // ========================================
    
    ipcMain.handle('hand-gesture', (event, gestureData) => {
        // Forward hand gesture to renderer for visualization
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'hand_gesture',
                ...gestureData,
            });
        }
        return { success: true };
    });
    
    // ========================================
    // SPACE-SPECIFIC ACTIONS
    // ========================================
    
    ipcMain.on('desktop-action', (event, action) => {
        // Forward desktop automation actions to Python
        sendToPython({
            type: 'desktop_action',
            action: action,
        });
    });
    
    // ========================================
    // PROJECT LIVE PREVIEW (Coding Engine Integration)
    // ========================================
    
    // Track active project previews
    const activeProjectPreviews = new Map();
    
    ipcMain.handle('start-project-preview', async (event, data) => {
        /**
         * Start a live preview sandbox for a project.
         * Sends request to Python backend which manages Docker containers.
         */
        const { projectId, projectPath } = data;
        
        console.log(`[Main] Starting project preview: ${projectId}`);
        console.log(`[Main] Project path: ${projectPath}`);
        
        // Check if preview is already running
        if (activeProjectPreviews.has(projectId)) {
            const existing = activeProjectPreviews.get(projectId);
            if (existing.status === 'running') {
                console.log(`[Main] Preview already running for ${projectId}`);
                return {
                    success: true,
                    status: 'already_running',
                    vncUrl: existing.vncUrl,
                };
            }
        }
        
        // Mark as starting
        activeProjectPreviews.set(projectId, {
            status: 'starting',
            startTime: Date.now(),
        });
        
        // Send to Python backend for Docker/VNC setup
        sendToPython({
            type: 'start_project_preview',
            project_id: projectId,
            project_path: projectPath,
            enable_vnc: true,
            vnc_resolution: '1280x720',
        });
        
        // Notify renderer that preview is starting
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'project_preview_starting',
                project_id: projectId,
            });
        }
        
        return {
            success: true,
            status: 'starting',
            projectId: projectId,
        };
    });
    
    ipcMain.handle('stop-project-preview', async (event, projectId) => {
        /**
         * Stop a running project preview.
         */
        console.log(`[Main] Stopping project preview: ${projectId}`);
        
        if (!activeProjectPreviews.has(projectId)) {
            return { success: false, error: 'Preview not found' };
        }
        
        // Send stop request to Python
        sendToPython({
            type: 'stop_project_preview',
            project_id: projectId,
        });
        
        // Update tracking
        activeProjectPreviews.delete(projectId);
        
        // Notify renderer
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'project_preview_stopped',
                project_id: projectId,
            });
        }
        
        return { success: true };
    });
    
    ipcMain.handle('get-preview-status', async (event, projectId) => {
        /**
         * Get the status of a project preview.
         */
        if (!activeProjectPreviews.has(projectId)) {
            return { status: 'not_running' };
        }
        return activeProjectPreviews.get(projectId);
    });
    
    // Handle preview ready events from Python
    ipcMain.on('project-preview-update', (event, data) => {
        /**
         * Update from Python about preview status.
         * Called when Docker container is ready with VNC.
         */
        const { projectId, status, vncUrl, error } = data;

        if (status === 'ready') {
            activeProjectPreviews.set(projectId, {
                status: 'running',
                vncUrl: vncUrl,
                startTime: Date.now(),
            });

            // Forward to renderer
            if (mainWindow && mainWindow.webContents) {
                mainWindow.webContents.send('python-message', {
                    type: 'project_preview_ready',
                    project_id: projectId,
                    vnc_url: vncUrl,
                });
            }
        } else if (status === 'error') {
            activeProjectPreviews.set(projectId, {
                status: 'error',
                error: error,
            });

            if (mainWindow && mainWindow.webContents) {
                mainWindow.webContents.send('python-message', {
                    type: 'project_preview_error',
                    project_id: projectId,
                    error: error,
                });
            }
        }
    });

    // ========================================
    // CODING ENGINE DASHBOARD INTEGRATION
    // ========================================

    // Docker Management
    ipcMain.handle('docker:start-engine', async () => {
        if (!dockerManager) return { success: false, error: 'Docker manager not initialized' };
        return await dockerManager.startEngine();
    });

    ipcMain.handle('docker:stop-engine', async () => {
        if (!dockerManager) return { success: false, error: 'Docker manager not initialized' };
        return await dockerManager.stopEngine();
    });

    ipcMain.handle('docker:get-engine-status', async () => {
        if (!dockerManager) return { running: false, services: [] };
        return await dockerManager.getEngineStatus();
    });

    ipcMain.handle('docker:start-project', async (event, data) => {
        if (!dockerManager || !portAllocator) {
            return { success: false, error: 'Managers not initialized' };
        }
        const { projectId, outputDir } = data;
        const vncPort = await portAllocator.allocate(projectId);
        const appPort = await portAllocator.allocateAppPort(projectId);
        return await dockerManager.startProjectContainer(projectId, outputDir, vncPort, appPort);
    });

    ipcMain.handle('docker:stop-project', async (event, projectId) => {
        if (!dockerManager || !portAllocator) {
            return { success: false, error: 'Managers not initialized' };
        }
        portAllocator.release(projectId);
        return await dockerManager.stopProjectContainer(projectId);
    });

    ipcMain.handle('docker:get-project-status', async (event, projectId) => {
        if (!dockerManager) return { running: false };
        return await dockerManager.getProjectStatus(projectId);
    });

    ipcMain.handle('docker:get-project-logs', async (event, data) => {
        if (!dockerManager) return '';
        const { projectId, tail } = data;
        return await dockerManager.getProjectLogs(projectId, tail || 100);
    });

    // Port Allocation
    ipcMain.handle('ports:get-vnc-port', async (event, projectId) => {
        if (!portAllocator) return null;
        return portAllocator.getVncPort(projectId);
    });

    ipcMain.handle('ports:get-app-port', async (event, projectId) => {
        if (!portAllocator) return null;
        return portAllocator.getAppPort(projectId);
    });

    ipcMain.handle('ports:get-all', async () => {
        if (!portAllocator) return {};
        return portAllocator.getAllAllocations();
    });

    // Engine Control
    ipcMain.handle('engine:start-generation', async (event, data) => {
        if (!dockerManager) return { success: false, error: 'Docker manager not initialized' };
        const { requirementsPath, outputDir } = data;
        return await dockerManager.startGeneration(requirementsPath, outputDir);
    });

    ipcMain.handle('engine:get-api-url', async () => {
        if (!dockerManager) return 'http://localhost:8321';
        return dockerManager.getApiUrl();
    });

    ipcMain.handle('engine:start-generation-with-preview', async (event, projectId, requirementsPath, outputDir, forceGenerate = false) => {
        if (!dockerManager || !portAllocator) return { success: false, error: 'Managers not initialized' };
        try {
            const engineRoot = process.env.CODING_ENGINE_PATH || path.join(__dirname, '..', 'python', 'spaces', 'coding', 'Coding_engine');
            const projectRoot = path.join(__dirname, '..');
            let localPath = requirementsPath;
            if (requirementsPath.startsWith('/app/projects/')) {
                const relative = requirementsPath.replace('/app/projects/', '');
                localPath = path.join(engineRoot, 'Data', 'all_services', relative);
            }
            // Docker requires absolute paths for volume mounts on Windows
            if (!path.isAbsolute(localPath)) {
                localPath = path.resolve(projectRoot, localPath);
            }
            const vncPort = await portAllocator.allocate(projectId);
            const appPort = await portAllocator.allocateAppPort(projectId);
            let absOutputDir = outputDir.startsWith('.') ? path.join(engineRoot, outputDir.replace(/^\.\//, '')) : outputDir;
            if (!path.isAbsolute(absOutputDir)) {
                absOutputDir = path.resolve(projectRoot, absOutputDir);
            }
            return await dockerManager.startGenerationWithPreview(projectId, localPath, absOutputDir, vncPort, appPort, forceGenerate);
        } catch (error) {
            console.error('[Generation] Error:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:start-orchestrator-generation-with-preview', async (event, projectId, projectPath, outputDir) => {
        if (!dockerManager || !portAllocator) return { success: false, error: 'Managers not initialized' };
        try {
            const engineRoot = process.env.CODING_ENGINE_PATH || path.join(__dirname, '..', 'python', 'spaces', 'coding', 'Coding_engine');
            const projectRoot = path.join(__dirname, '..');
            let absProjectPath = path.isAbsolute(projectPath) ? projectPath : path.resolve(projectRoot, projectPath);
            let absOutputDir = outputDir.startsWith('.') ? path.join(engineRoot, outputDir.replace(/^\.\//, '')) : outputDir;
            if (!path.isAbsolute(absOutputDir)) {
                absOutputDir = path.resolve(projectRoot, absOutputDir);
            }
            const vncPort = await portAllocator.allocate(projectId);
            const appPort = await portAllocator.allocateAppPort(projectId);
            return await dockerManager.startGenerationWithPreview(projectId, absProjectPath, absOutputDir, vncPort, appPort, true);
        } catch (error) {
            console.error('[Orchestrator Generation] Error:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:stop-generation', async (event, projectId) => {
        if (!dockerManager || !portAllocator) return { success: false, error: 'Managers not initialized' };
        portAllocator.release(projectId);
        return await dockerManager.stopGeneration(projectId);
    });

    // ========================================
    // CLAUDE CODE RUNNER
    // ========================================

    ipcMain.handle('engine:start-claude-runner', async (event, repoPath, options = {}) => {
        if (!dockerManager || !portAllocator) return { success: false, error: 'Managers not initialized' };
        try {
            const projectRoot = path.join(__dirname, '..');
            const absRepoPath = path.isAbsolute(repoPath) ? repoPath : path.resolve(projectRoot, repoPath);
            const vncPort = await portAllocator.allocate('claude-runner');
            const result = await dockerManager.startClaudeRunner(absRepoPath, vncPort, options);
            if (!result.success) {
                portAllocator.release('claude-runner');
            }
            return result;
        } catch (error) {
            console.error('[ClaudeRunner] Error:', error);
            portAllocator.release('claude-runner');
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:stop-claude-runner', async () => {
        if (!dockerManager) return { success: false, error: 'Docker manager not initialized' };
        portAllocator?.release('claude-runner');
        return await dockerManager.stopClaudeRunner();
    });

    ipcMain.handle('engine:get-claude-runner-status', async () => {
        if (!dockerManager) return { running: false };
        return dockerManager.getClaudeRunnerStatus();
    });

    ipcMain.handle('engine:start-epic-generation', async (event, projectId, projectPath, outputDir) => {
        if (!dockerManager || !portAllocator) return { success: false, error: 'Managers not initialized' };
        try {
            const engineRoot = process.env.CODING_ENGINE_PATH || path.join(__dirname, '..', 'python', 'spaces', 'coding', 'Coding_engine');
            const absOutputDir = outputDir && outputDir.startsWith('.')
                ? path.join(engineRoot, outputDir.replace(/^\.\//, ''))
                : (outputDir || path.join(engineRoot, 'output'));
            const vncPort = await portAllocator.allocate(projectId);
            const appPort = await portAllocator.allocateAppPort(projectId);
            console.log(`[EpicGen] Starting for ${projectId}, VNC:${vncPort}, App:${appPort}`);

            // Start VNC preview container
            const containerResult = await dockerManager.startProjectContainer(projectId, absOutputDir, vncPort, appPort);
            if (!containerResult.success) {
                portAllocator.release(projectId);
                return { success: false, error: containerResult.error };
            }

            // Kick off epic orchestration via API
            const containerPath = toContainerProjectPath(projectPath);
            try {
                const response = await fetch(`${ENGINE_API}/api/v1/dashboard/start-epic-generation`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ project_path: containerPath, output_dir: absOutputDir, vnc_port: vncPort, app_port: appPort })
                });
                if (!response.ok) {
                    console.warn(`[EpicGen] API returned ${response.status}`);
                } else {
                    console.log(`[EpicGen] Orchestrator started via API`);
                }
            } catch (apiError) {
                console.warn(`[EpicGen] Could not reach API:`, apiError.message);
            }

            return { success: true, vncPort, appPort };
        } catch (error) {
            console.error('[EpicGen] Error:', error);
            return { success: false, error: error.message };
        }
    });

    // Helper: convert host project path to container-internal path for the Coding Engine API
    function toContainerProjectPath(hostPath) {
        const engineRoot = process.env.CODING_ENGINE_PATH || path.join(__dirname, '..', 'python', 'spaces', 'coding', 'Coding_engine');
        const dataDir = path.join(engineRoot, 'Data', 'all_services').replace(/\\/g, '/');
        const normalized = hostPath.replace(/\\/g, '/');
        if (normalized.startsWith(dataDir)) {
            return '/data/projects' + normalized.slice(dataDir.length);
        }
        // Already a container path or /data/projects path
        if (normalized.startsWith('/data/projects')) return normalized;
        return hostPath;
    }

    const ENGINE_API = process.env.CODING_ENGINE_API_URL || 'http://localhost:8321';

    ipcMain.handle('engine:get-epics', async (event, projectPath) => {
        console.log(`[Epic:IPC] get-epics for: ${projectPath}`);
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const url = `${ENGINE_API}/api/v1/dashboard/epics?project_path=${encodeURIComponent(containerPath)}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
            return await response.json();
        } catch (error) {
            console.error('[Epic:IPC] get-epics failed:', error.message);
            return { project_path: projectPath, total_epics: 0, epics: [] };
        }
    });

    ipcMain.handle('engine:get-epic-tasks', async (event, epicId, projectPath) => {
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const response = await fetch(
                `${ENGINE_API}/api/v1/dashboard/epic/${epicId}/tasks?project_path=${encodeURIComponent(containerPath)}`
            );
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`[Epic:IPC] get-epic-tasks failed for ${epicId}:`, error.message);
            return { epic_id: epicId, tasks: [], total_tasks: 0 };
        }
    });

    ipcMain.handle('engine:run-epic', async (event, epicId, projectPath) => {
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const response = await fetch(`${ENGINE_API}/api/v1/dashboard/epic/${epicId}/run`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_path: containerPath })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`[Epic:IPC] run-epic failed for ${epicId}:`, error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:rerun-epic', async (event, epicId, projectPath) => {
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const response = await fetch(`${ENGINE_API}/api/v1/dashboard/epic/${epicId}/rerun`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_path: containerPath })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`[Epic:IPC] rerun-epic failed for ${epicId}:`, error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:rerun-task', async (event, epicId, taskId, projectPath, fixInstructions) => {
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const response = await fetch(`${ENGINE_API}/api/v1/dashboard/epic/${epicId}/task/${taskId}/rerun`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_path: containerPath, fix_instructions: fixInstructions || null })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`[Epic:IPC] rerun-task failed for ${epicId}/${taskId}:`, error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('engine:generate-task-lists', async (event, projectPath) => {
        try {
            const containerPath = toContainerProjectPath(projectPath);
            const response = await fetch(`${ENGINE_API}/api/v1/dashboard/generate-task-lists`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_path: containerPath })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('[Epic:IPC] generate-task-lists failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    // Links in cards: system browser, never inside the app, only http/https (external-link.js)
    ipcMain.handle('app:open-external', (_event, url) => require('./external-link').openExternal(shell, url));

    // „Öffnen“ on the card of a result: the page names service and identifier, the target is formed here
    ipcMain.handle('app:ergebnis-oeffnen', (event, dienst, kennung) => ergebnisOeffnen(
        vomHauptfenster(event) ? { dienst, kennung } : null, ERGEBNIS_WEGE));

    // File System
    ipcMain.handle('fs:open-folder', async (event, folderPath) => {
        try {
            await shell.openPath(folderPath);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('fs:show-in-explorer', async (event, filePath) => {
        try {
            shell.showItemInFolder(filePath);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // Projects (from req-orchestrator API - matches Coding Engine standalone endpoints)
    const ORCHESTRATOR_API = process.env.ORCHESTRATOR_API_URL || 'http://localhost:8087';
    const TECHSTACK_API = `${ORCHESTRATOR_API}/api/v1/techstack`;
    // Electron has global fetch built-in (Node 18+)

    ipcMain.handle('projects:get-all', async () => {
        try {
            const response = await fetch(`${TECHSTACK_API}/projects`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            console.log(`[Projects] Loaded ${data.total || data.projects?.length || 0} projects from orchestrator`);
            return data.projects || [];
        } catch (error) {
            console.error('[Projects] Failed to fetch:', error.message);
            return [];
        }
    });

    ipcMain.handle('projects:get', async (event, id) => {
        try {
            const response = await fetch(`${TECHSTACK_API}/projects/${id}`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('[Projects] Failed to fetch:', error.message);
            return null;
        }
    });

    ipcMain.handle('projects:create', async (event, data) => {
        try {
            const response = await fetch(`${TECHSTACK_API}/projects`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('[Projects] Failed to create:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('projects:delete', async (event, id) => {
        try {
            const response = await fetch(`${TECHSTACK_API}/projects/${id}`, {
                method: 'DELETE',
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return { success: true };
        } catch (error) {
            console.error('[Projects] Failed to delete:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('projects:get-status', async (event, id) => {
        try {
            const response = await fetch(`${TECHSTACK_API}/projects/${id}/status`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error('[Projects] Failed to get status:', error.message);
            return { status: 'unknown' };
        }
    });

    ipcMain.handle('projects:send-to-engine', async (event, projectIds) => {
        try {
            const response = await fetch(`${TECHSTACK_API}/send-to-engine`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_ids: projectIds }),
            });
            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.detail || `HTTP ${response.status}`);
            }
            return await response.json();
        } catch (error) {
            console.error('[Projects] Failed to send to engine:', error.message);
            return { success: false, error: error.message };
        }
    });

    // Local RE Project Scanning (filesystem-based, no orchestrator needed)
    ipcMain.handle('projects:scan-local-dirs', async (event, scanPaths) => {
        const engineRoot = process.env.CODING_ENGINE_PATH || path.join(__dirname, '..', 'python', 'spaces', 'coding', 'Coding_engine');
        const defaultScanDir = path.join(engineRoot, 'Data', 'all_services');
        const dirsToScan = (scanPaths && scanPaths.length > 0) ? scanPaths : [defaultScanDir];
        const results = [];
        for (const scanDir of dirsToScan) {
            if (!fs.existsSync(scanDir)) {
                console.log(`[RE] Scan directory not found: ${scanDir}`);
                continue;
            }
            let entries;
            try {
                entries = fs.readdirSync(scanDir, { withFileTypes: true });
            } catch (err) {
                console.error(`[RE] Failed to read directory ${scanDir}:`, err.message);
                continue;
            }
            for (const entry of entries) {
                if (!entry.isDirectory()) continue;
                const projectDir = path.join(scanDir, entry.name);
                const indicators = [
                    path.join(projectDir, 'MASTER_DOCUMENT.md'),
                    path.join(projectDir, 'tech_stack', 'tech_stack.json'),
                    path.join(projectDir, 'user_stories', 'user_stories.md'),
                    path.join(projectDir, 'content_analysis.json'),
                ];
                const isREProject = indicators.some((p) => fs.existsSync(p));
                if (!isREProject) continue;
                try {
                    const summary = readREProjectSummary(projectDir, entry.name);
                    results.push(summary);
                    console.log(`[RE] Found project: ${summary.project_name} (${summary.requirements_count} reqs, ${summary.tasks_count} tasks)`);
                } catch (err) {
                    console.warn(`[RE] Failed to read project ${entry.name}:`, err.message);
                }
            }
        }
        console.log(`[RE] Scan complete: ${results.length} RE projects found`);
        return results;
    });

    ipcMain.handle('projects:get-re-detail', async (event, projectPath) => {
        try {
            return readREProjectDetail(projectPath);
        } catch (err) {
            console.error('[RE] Failed to read project detail:', err.message);
            return null;
        }
    });

    // Dashboard View Control
    ipcMain.on('show-dashboard', () => {
        if (dashboardManager) {
            // Mutual exclusion: hide all other BrowserViews when showing dashboard
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            dashboardManager.show();
            console.log('[Main] Dashboard shown');
        }
    });

    ipcMain.on('hide-dashboard', () => {
        if (dashboardManager) {
            dashboardManager.hide();
            console.log('[Main] Dashboard hidden');
        }
    });

    ipcMain.handle('is-dashboard-visible', () => {
        return dashboardManager ? dashboardManager.getIsVisible() : false;
    });

    // ========================================
    // ROWBOAT (ROARBOOT SPACE) VIEW CONTROL
    // ========================================

    // Optionale Space-Id (rowboat, ideas, research; P6): anderer Space -> Ansicht mit neuem Haken. Ohne Id wie bisher.
    ipcMain.on('show-rowboat', (_event, spaceId) => {
        if (spaceId !== undefined && spaceId !== null) {
            rowboatSpaceWaehlen({ stapel: rowboatStapel, manager: rowboatManager, spaceId, logger: console });
        }
        showRowboatExclusive();
    });

    // „Ueber“ mit Rowboats Lizenzhinweis (Push menu:command open-about, nur Direkt-Modus)
    ipcMain.on('rowboat-ueber', () => {
        if (!rowboatManager || !rowboatManager.ueberZeigen()) {
            console.log('[Main] Rowboat-Ueber: nur im Direkt-Modus mit geladener Oberflaeche');
        }
    });

    ipcMain.on('hide-rowboat', () => {
        if (rowboatManager) {
            rowboatManager.hide();
            console.log('[Main] Rowboat hidden');
        }
    });

    ipcMain.handle('is-rowboat-visible', () => {
        return rowboatManager ? rowboatManager.getIsVisible() : false;
    });

    // ========================================
    // CLAUDE CODE TOKEN (for Settings UI badge)
    // ========================================

    ipcMain.handle('get-claude-code-token', async () => {
        const token = getClaudeCodeToken();
        if (!token) return { available: false };
        return {
            available: true,
            token,
            subscriptionType: 'max',
        };
    });

    // ========================================
    // SWE DESIGN (FACTORY SPACE) VIEW CONTROL
    // ========================================

    ipcMain.on('show-swedesign', async () => {
        if (sweDesignManager) {
            // Mutual exclusion: hide all other BrowserViews when showing swedesign
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            await sweDesignManager.show();
            console.log('[Main] SWE Design shown');
        }
    });

    ipcMain.on('hide-swedesign', () => {
        if (sweDesignManager) {
            sweDesignManager.hide();
            console.log('[Main] SWE Design hidden');
        }
    });

    ipcMain.handle('is-swedesign-visible', () => {
        return sweDesignManager ? sweDesignManager.getIsVisible() : false;
    });

    // ========================================
    // CLAWPORT DASHBOARD VIEW CONTROL
    // ========================================

    ipcMain.on('show-clawport', () => {
        if (clawportManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            clawportManager.show();
            console.log('[Main] ClawPort shown');
        }
    });

    ipcMain.on('hide-clawport', () => {
        if (clawportManager) {
            clawportManager.hide();
            console.log('[Main] ClawPort hidden');
        }
    });

    ipcMain.handle('is-clawport-visible', () => {
        return clawportManager ? clawportManager.getIsVisible() : false;
    });

    // ========================================
    // BRAIN DASHBOARD VIEW CONTROL
    // ========================================

    ipcMain.on('show-brain', async () => {
        if (brainManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            await brainManager.show();
            console.log('[Main] Brain Dashboard shown');
        }
    });

    ipcMain.on('hide-brain', () => {
        if (brainManager) {
            brainManager.hide();
            console.log('[Main] Brain Dashboard hidden');
        }
    });

    ipcMain.handle('is-brain-visible', () => {
        return brainManager ? brainManager.getIsVisible() : false;
    });

    // ========================================
    // AGENT FARM VIEW CONTROL
    // ========================================

    ipcMain.on('show-agentfarm', () => {
        if (agentfarmManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (videoManager && videoManager.getIsVisible()) videoManager.hide();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            agentfarmManager.show();
            console.log('[Main] Agent Farm shown');
        }
    });

    ipcMain.on('hide-agentfarm', () => {
        if (agentfarmManager) {
            agentfarmManager.hide();
            console.log('[Main] Agent Farm hidden');
        }
    });

    // ========================================
    // VIDEO SPACE VIEW CONTROL
    // ========================================

    ipcMain.on('show-video', () => {
        if (videoManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            videoManager.show();
            console.log('[Main] Video shown');
        }
    });

    // The bar of the Video space: Laura or "Aus dem Marketing" (video-quellen.js checks the sender).
    ipcMain.on('video-quelle', (event, quelle) => {
        if (videoManager) videoManager.chooseSource(event.sender, quelle);
    });

    ipcMain.on('hide-video', () => {
        if (videoManager) {
            videoManager.hide();
            console.log('[Main] Video hidden');
        }
    });

    // ── MiroFish BrowserView ──────────────────────────────

    ipcMain.on('show-mirofish', () => {
        if (mirofishManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            mirofishManager.show();
            console.log('[Main] MiroFish shown');
        }
    });

    ipcMain.on('hide-mirofish', () => {
        if (mirofishManager) {
            mirofishManager.hide();
            console.log('[Main] MiroFish hidden');
        }
    });

    ipcMain.handle('is-mirofish-visible', () => {
        return mirofishManager ? mirofishManager.getIsVisible() : false;
    });

    // ── External spaces (one manager for all of them, see external-spaces.js) ──

    ipcMain.handle('get-external-spaces', () => describeForRenderer(process.env, erlaubteBereiche(), aktiveMarke()));

    // Spaces switched off (space-switches.js) or not granted to the signed-in person (zugang-bereiche.js): their ids only.
    ipcMain.handle('get-space-switches', () => verborgeneBereiche(process.env, erlaubteBereiche(), allSpaceIds(process.env), aktiveMarke()));
    // Where the app opens when the usual start space is hidden.
    ipcMain.handle('get-start-space', () => {
        const alle = allSpaceIds(process.env);
        return startBereich(alle, verborgeneBereiche(process.env, erlaubteBereiche(), alle, aktiveMarke()));
    });

    // The account button of the title bar (renderer/konto.js): names for the tooltip, and the menu.
    ipcMain.handle('konto:zustand', (event) => (vomHauptfenster(event) && anmeldung ? anmeldung.konto() : KEIN_KONTO));
    ipcMain.on('konto:menue', (event) => {
        if (vomHauptfenster(event) && anmeldung) anmeldung.kontoMenue(mainWindow);
    });
    // The brand button of the title bar (renderer/marke.js): names and slugs, and the brand menu.
    ipcMain.handle('marke:zustand', (event) => markeFuerSeite(vomHauptfenster(event) && anmeldung ? anmeldung.marke() : null));
    ipcMain.on('marke:menue', (event) => {
        if (vomHauptfenster(event) && anmeldung) anmeldung.markeMenue(mainWindow);
    });

    // The local page "Auftraege" reads the project manager (pm-data.js) and Schedule, Research and
    // Minibook through the brain; it chats with the project manager. Only that page may ask; the
    // keys of the project manager stay here and never reach the page.
    const fromOrdersPage = (event) => Boolean(externalSpaces) && externalSpaces.ownsPage('orders', event.sender);
    ipcMain.handle('orders:read', (event, teil) => (fromOrdersPage(event)
        ? require('./orders-data').readOrders({ teil: teil === 'pm' ? 'pm' : undefined })
        : { sections: [] }));
    let pmProject = null;
    ipcMain.handle('orders:pm-project', (event, slug) => (fromOrdersPage(event)
        ? (pmProject || (pmProject = require('./pm-data').createPmProject()))(slug)
        : { ok: false, text: 'Nicht erlaubt.' }));
    let pmChat = null;
    const pmChatOf = () => pmChat || (pmChat = require('./pm-data').createPmChat({ log: (line) => console.warn(line) }));
    ipcMain.handle('orders:pm-chat-state', (event) => (fromOrdersPage(event) ? pmChatOf().state() : { aktiv: false, text: '' }));
    ipcMain.handle('orders:pm-chat-send', (event, text) => (fromOrdersPage(event)
        ? pmChatOf().send(text)
        : { ok: false, text: 'Nicht erlaubt.' }));

    // The chat column of the tab "Abrechnung" talks with the OpenFang agent "abrechnung" (abrechnung-chat.js).
    // Only that column may ask, and only while the person may use the tab; the page of the service has no
    // bridge. The key of OpenFang stays here. The log names the agent, the status and the duration only.
    const fromAbrechnungChat = (event) => Boolean(externalSpaces)
        && externalSpaces.has('abrechnung') && externalSpaces.ownsChat('abrechnung', event.sender);
    let abrechnungChat = null;
    const abrechnungChatLog = (line) => require('./protokoll-datei').protokollZeile('info', line);
    const abrechnungChatOf = () => abrechnungChat
        || (abrechnungChat = require('./abrechnung-chat').createAbrechnungChat({ env: process.env, log: abrechnungChatLog }));
    ipcMain.handle('abrechnung:chat-state', (event) => (fromAbrechnungChat(event)
        ? abrechnungChatOf().state()
        : { ok: false, error: 'Nicht erlaubt.' }));
    ipcMain.handle('abrechnung:chat-send', (event, text) => (fromAbrechnungChat(event)
        ? (require('./abrechnung-chat').nachrichtFehler(text) || abrechnungChatOf().send(text))
        : { ok: false, error: 'Nicht erlaubt.' }));

    ipcMain.on('show-external-space', (_event, id) => {
        showExternalSpaceExclusive(id);
    });

    // A finished task names a path inside its space (task-navigate.js); the manager checks it.
    ipcMain.on('external-space-path', (_event, id, pathText) => {
        if (externalSpaces && externalSpaces.has(id)) externalSpaces.goTo(id, pathText);
    });

    ipcMain.on('hide-external-spaces', () => {
        if (externalSpaces) externalSpaces.hideAll();
    });

    // The bar above an embedded page (renderer/space-bar.js): one step back, or its start address.
    ipcMain.on('external-space-back', (_event, id) => {
        if (externalSpaces && externalSpaces.has(id)) externalSpaces.back(id);
    });
    ipcMain.on('external-space-home', (_event, id) => {
        if (externalSpaces && externalSpaces.has(id)) externalSpaces.home(id);
    });

    // ========================================
    // FLOWZEN DIARY (BLUE ROSE JOURNAL) VIEW CONTROL
    // ========================================

    ipcMain.on('show-flowzen', () => {
        if (flowzenManager) {
            // Mutual exclusion: hide all other BrowserViews
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (agentfarmManager && agentfarmManager.getIsVisible()) agentfarmManager.hide();
            if (mirofishManager && mirofishManager.getIsVisible()) mirofishManager.hide();
            if (externalSpaces) externalSpaces.hideAll();
            if (videoManager && videoManager.getIsVisible()) videoManager.hide();
            flowzenManager.show();
            console.log('[Main] Flowzen Diary shown');
        }
    });

    ipcMain.on('hide-flowzen', () => {
        if (flowzenManager) {
            flowzenManager.hide();
            console.log('[Main] Flowzen Diary hidden');
        }
    });

    ipcMain.handle('is-flowzen-visible', () => {
        return flowzenManager ? flowzenManager.getIsVisible() : false;
    });

    // Blue Rose as the personal space (blue-rose.html): only its own page may ask. The main process
    // asks the brain (blue-rose-data.js); mood entries never pass through another page or Python.
    const fromBlueRose = (event) => Boolean(flowzenManager) && flowzenManager.ownsPage(event.sender);
    const NOT_ALLOWED = { ok: false, text: 'Nicht erlaubt.' };
    let blueRose = null;
    const blueRoseOf = () => blueRose || (blueRose = require('./blue-rose-data').createBlueRose({ log: (line) => console.warn(line) }));
    ipcMain.handle('blue-rose:read', (event, place) => (fromBlueRose(event)
        ? blueRoseOf().read(place && typeof place === 'object' ? place : {})
        : { state: 'aus', hinweis: NOT_ALLOWED.text }));
    ipcMain.handle('blue-rose:mood', (event, entry) => (fromBlueRose(event)
        ? blueRoseOf().saveMood(entry && typeof entry === 'object' ? entry : {}) : NOT_ALLOWED));
    ipcMain.handle('blue-rose:analysis', (event, on) => (fromBlueRose(event) ? blueRoseOf().setAnalysis(on) : NOT_ALLOWED));
    ipcMain.handle('blue-rose:remove', (event, art, id) => (fromBlueRose(event) ? blueRoseOf().remove(art, id) : NOT_ALLOWED));
    ipcMain.on('blue-rose:page', (event, name) => { if (fromBlueRose(event)) flowzenManager.showPage(name); });
    // "Was soll ich als Nächstes tun?" (journal page and the Blue Rose panel of the main window): one
    // sentence from the brain's fixed table. It used to call Python, whose part is gone (Lauf 43).
    const fromApp = (event) => fromBlueRose(event)
        || Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
    ipcMain.handle('blue-rose:recommend', (event, place) => (fromApp(event)
        ? blueRoseOf().recommend(place && typeof place === 'object' ? place : {}) : NOT_ALLOWED));

    ipcMain.on('show-agentfarm-tab', (_event, tab) => {
        if (agentfarmManager) {
            // Mutual exclusion
            if (dashboardManager && dashboardManager.getIsVisible()) dashboardManager.hide();
            if (rowboatManager && rowboatManager.getIsVisible()) rowboatManager.hide();
            if (sweDesignManager && sweDesignManager.getIsVisible()) sweDesignManager.hide();
            if (clawportManager && clawportManager.getIsVisible()) clawportManager.hide();
            if (brainManager && brainManager.getIsVisible()) brainManager.hide();
            if (flowzenManager && flowzenManager.getIsVisible()) flowzenManager.hide();
            agentfarmManager.show();
            // Send tab switch to the AgentFarm BrowserView
            const view = agentfarmManager.agentfarmView;
            if (view && view.webContents) {
                view.webContents.send('agentfarm-switch-tab', { tab });
            }
            console.log(`[Main] Agent Farm shown (tab: ${tab})`);
        }
    });

    ipcMain.handle('is-agentfarm-visible', () => {
        return agentfarmManager ? agentfarmManager.getIsVisible() : false;
    });

    // ── Agent Farm IPC → Python handlers ──

    ipcMain.handle('agentfarm:get-projects', async (_event, { statusFilter, limit }) => {
        try {
            return await sendToPythonAndWait({ type: 'get_projects', status_filter: statusFilter, limit }, 'generated_projects_list');
        } catch (e) {
            return { type: 'generated_projects_list', projects: [], error: e.message };
        }
    });

    ipcMain.handle('agentfarm:get-project-status', async (_event, { projectId, jobId }) => {
        try {
            return await sendToPythonAndWait({ type: 'get_generation_status', project_id: projectId, job_id: jobId }, 'generation_status');
        } catch (e) {
            return { type: 'generation_status', error: e.message };
        }
    });

    ipcMain.handle('agentfarm:n8n-url', () => require('./n8n-access').n8nBaseUrl(process.env));

    // n8n online/offline straight from the main process (n8n-access.js n8nHealth): the Python
    // handler needs spaces.n8n, which this installation does not have.
    ipcMain.handle('agentfarm:n8n-status', () => require('./n8n-access').n8nHealth(process.env));

    // Lauf 39: the list, activating and deactivating go to n8n itself (REST with N8N_API_KEY); the Python
    // handlers need spaces.n8n, which this installation does not have ("Keine Workflows" beside ten in the editor).
    ipcMain.handle('agentfarm:n8n-list', () => require('./n8n-access').n8nListRest(process.env));

    ipcMain.handle('agentfarm:n8n-generate', async (_event, { description }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_generate', description }, 'n8n_generate_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:n8n-activate', (_event, { workflowId } = {}) => require('./n8n-access').n8nActivateRest(process.env, workflowId));

    ipcMain.handle('agentfarm:n8n-deactivate', (_event, { workflowId } = {}) => require('./n8n-access').n8nDeactivateRest(process.env, workflowId));

    ipcMain.handle('agentfarm:n8n-delete', async (_event, { workflowId }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_delete', workflow_id: workflowId }, 'n8n_delete_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    // ── VibeCoder: the field is a chat with the OpenFang agent brain-n8n (vibecoder-chat.js) ──
    // The checklist and its Python channels (n8n_chat_*) are gone: their module spaces.n8n is not
    // installed, the field stayed empty (2026-11-26). Keys stay here; activating needs the person's "Ja".
    let vibecoderChat = null;
    // Its log lines (status and duration, never content) also go to logs/renderer.log (Lauf 43: they were nowhere).
    const vibecoderLog = (line) => { console.log(line); require('./protokoll-datei').protokollZeile('info', line); };
    const vibecoder = () => vibecoderChat || (vibecoderChat = require('./vibecoder-chat').createVibeCoderChat({ env: process.env, log: vibecoderLog }));
    ipcMain.handle('agentfarm:vibecoder-state', () => vibecoder().state());
    ipcMain.handle('agentfarm:vibecoder-send', (_event, { text }) => vibecoder().send(text));
    ipcMain.handle('agentfarm:vibecoder-decide', (_event, { proposalId, yes }) => vibecoder().decide(proposalId, yes === true));

    // ── AgentFarm Autogen Handlers ──────────────────────────────
    ipcMain.handle('agentfarm:create-team', async (_, templateId, config) => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_create_team', template_id: templateId, ...config },
            'agentfarm_create_team_result'
        );
    });

    ipcMain.handle('agentfarm:run-team', async (_, teamId, task) => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_run', team_id: teamId, task },
            'agentfarm_run_result'
        );
    });

    ipcMain.handle('agentfarm:farm-status', async () => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_status' },
            'agentfarm_status_result'
        );
    });

    // Pipeline Runs from Minibook (direct HTTP, no Python round-trip needed)
    ipcMain.handle('agentfarm:pipeline-runs', async () => {
        try {
            const minibook = process.env.MINIBOOK_URL || 'http://localhost:3480';
            const resp = await fetch(`${minibook}/api/v1/projects`);
            const projects = await resp.json();
            const pipelineProjects = projects.filter(p => p.name?.startsWith('pipeline-'));

            const runs = [];
            for (const p of pipelineProjects.slice(-10)) {
                try {
                    const postsResp = await fetch(`${minibook}/api/v1/projects/${p.id}/posts`);
                    const postsData = await postsResp.json();
                    const posts = Array.isArray(postsData) ? postsData : (postsData.posts || []);
                    runs.push({
                        id: p.id,
                        name: p.name,
                        post_count: posts.length,
                        last_agent: posts[posts.length - 1]?.author_name || null,
                        last_title: (posts[posts.length - 1]?.title || '').slice(0, 60),
                    });
                } catch {
                    runs.push({ id: p.id, name: p.name, post_count: 0 });
                }
            }
            return { success: true, runs: runs.reverse(), total: pipelineProjects.length };
        } catch (e) {
            return { success: false, runs: [], error: String(e) };
        }
    });

    ipcMain.handle('agentfarm:list-teams', async () => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_list_teams' },
            'agentfarm_list_teams_result'
        );
    });

    ipcMain.handle('agentfarm:stop-run', async (_, runId) => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_stop_run', run_id: runId },
            'agentfarm_stop_run_result'
        );
    });

    ipcMain.handle('agentfarm:run-results', async (_, runId) => {
        return await sendToPythonAndWait(
            { type: 'agentfarm_run_results', run_id: runId },
            'agentfarm_run_results_result'
        );
    });

    // ========================================
    // VIDEO PRODUCTION (Agent Farm Video tab)
    // ========================================

    ipcMain.handle('agentfarm:video-status', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_status' }, 'video_status_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-team-run', async (_event, { step }) => {
        try {
            return await sendToPythonAndWait({ type: 'video_team_run', step }, 'video_team_run_result', 600000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-vision', async (_event, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_vision', ...params }, 'video_vision_result', 600000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-demo-analyze', async (_event, { input_file, target_duration }) => {
        try {
            return await sendToPythonAndWait({ type: 'video_demo_analyze', input_file, target_duration }, 'video_demo_analyze_result', 120000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-demo-build', async (_event, { config_path }) => {
        try {
            return await sendToPythonAndWait({ type: 'video_demo_build', config_path }, 'video_demo_build_result', 600000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-lipsync', async (_event, { person }) => {
        try {
            return await sendToPythonAndWait({ type: 'video_lipsync', person }, 'video_lipsync_result', 600000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-lipsync-analyze', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_lipsync_analyze' }, 'video_lipsync_analyze_result', 120000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-voice-clone', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_voice_clone' }, 'video_voice_clone_result', 120000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-voice-tts', async (_event, { person }) => {
        try {
            return await sendToPythonAndWait({ type: 'video_voice_tts', person }, 'video_voice_tts_result', 120000);
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('agentfarm:video-list', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_list' }, 'video_list_result', 15000);
        } catch (e) {
            return { success: false, message: e.message, videos: [] };
        }
    });

    // ── Video Project IPC ──
    ipcMain.handle('video:project-create', async (_e, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_project_create', ...params }, 'video_project_create_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:project-add-person', async (_e, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_project_add_person', ...params }, 'video_project_add_person_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:project-list', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_project_list' }, 'video_project_list_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:project-pipeline', async (_e, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_project_pipeline', ...params }, 'video_project_pipeline_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:project-run-step', async (_e, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_project_run_step', ...params }, 'video_project_run_step_result', 600000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:reference-pipeline', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_reference_pipeline' }, 'video_reference_pipeline_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:publish-rowboat', async () => {
        try {
            return await sendToPythonAndWait({ type: 'video_publish_rowboat' }, 'video_publish_rowboat_result', 30000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:upload', async (_event, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_upload', ...params }, 'video_upload_result', 30000);
        } catch (e) { return { success: false, message: e.message }; }
    });
    ipcMain.handle('video:delete', async (_event, params) => {
        try {
            return await sendToPythonAndWait({ type: 'video_delete', ...params }, 'video_delete_result', 15000);
        } catch (e) { return { success: false, message: e.message }; }
    });

    // ========================================
    // EYETERM CAMERA PREVIEW CONTROL
    // ========================================

    ipcMain.on('eyeterm:toggle', () => {
        if (eyetermManager) {
            const visible = eyetermManager.toggle();
            console.log('[Main] eyeTerm camera preview:', visible ? 'shown' : 'hidden');
        }
    });

    ipcMain.handle('eyeterm:get-status', () => {
        return eyetermManager ? eyetermManager.getStatus() : { visible: false };
    });

    // Kein Autostart: die Kamera oeffnet nur ueber "Start" in der Karte (EYETERM_ENABLED=1 noetig).
    const eyetermRpc = (type, antwort, timeoutMs = 10000) => async () => {
        try {
            return await sendToPythonAndWait({ type }, antwort, timeoutMs);
        } catch (e) {
            return { success: false, status: 'error', message: e.message };
        }
    };
    ipcMain.handle('eyeterm:start', eyetermRpc('eyeterm_start', 'eyeterm_status', 15000));
    ipcMain.handle('eyeterm:stop', eyetermRpc('eyeterm_stop', 'eyeterm_status', 15000));
    ipcMain.handle('eyeterm:status', eyetermRpc('eyeterm_status', 'eyeterm_status', 5000));
    // Referenzpunkt ein/aus (frueher Mausfuehrung; die gibt es nicht mehr)
    ipcMain.handle('eyeterm:toggle-punkt', eyetermRpc('eyeterm_toggle_punkt', 'eyeterm_punkt_status'));
    ipcMain.handle('eyeterm:toggle-cursor', eyetermRpc('eyeterm_toggle_punkt', 'eyeterm_punkt_status'));

    ipcMain.handle('eyeterm:calibrate', async () => {
        try {
            return await sendToPythonAndWait({ type: 'eyeterm_calibrate' }, 'eyeterm_calibrate_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });
    ipcMain.handle('eyeterm:calibrate-cancel',
        eyetermRpc('eyeterm_calibrate_cancel', 'eyeterm_calibrate_cancel_result', 5000));

    // ── ClawPort IPC → Python handlers ──

    ipcMain.handle('clawport:get-memory-overview', async () => {
        try {
            return await sendToPythonAndWait({ type: 'get_memory_overview' }, 'memory_overview');
        } catch (e) {
            return { type: 'memory_overview', data: { task_memory: { available: false }, conversation_memory: { available: false }, user_profiles: { available: false } } };
        }
    });

    ipcMain.handle('clawport:search-memory', async (_event, { query, category, limit }) => {
        try {
            return await sendToPythonAndWait({ type: 'search_memory', query, category, limit }, 'memory_search_results');
        } catch (e) {
            return { type: 'memory_search_results', category, results: [] };
        }
    });

    ipcMain.handle('clawport:get-recent-memory', async (_event, { category, limit }) => {
        try {
            return await sendToPythonAndWait({ type: 'get_recent_memory', category, limit }, 'recent_memory');
        } catch (e) {
            return { type: 'recent_memory', category, results: [] };
        }
    });

    ipcMain.handle('clawport:get-scheduled-tasks', async (_event, { status, limit }) => {
        try {
            return await sendToPythonAndWait({ type: 'get_scheduled_tasks', status, limit }, 'scheduled_tasks_list');
        } catch (e) {
            return { type: 'scheduled_tasks_list', tasks: [], total: 0 };
        }
    });

    ipcMain.handle('clawport:update-task-status', async (_event, { taskId, status }) => {
        try {
            return await sendToPythonAndWait({ type: 'update_task_status', task_id: taskId, status }, 'task_status_updated');
        } catch (e) {
            return { type: 'task_status_updated', success: false, task_id: taskId };
        }
    });

    ipcMain.handle('clawport:get-agent-status', async () => {
        try {
            return await sendToPythonAndWait({ type: 'get_agent_status' }, 'agent_status_list');
        } catch (e) {
            return { type: 'agent_status_list', agents: [] };
        }
    });

    ipcMain.handle('clawport:get-projects', async (_event, { statusFilter, limit }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'get_generated_projects', status_filter: statusFilter, limit: limit || 20 },
                'generated_projects_list'
            );
        } catch (e) {
            return { type: 'generated_projects_list', projects: [] };
        }
    });

    ipcMain.handle('clawport:get-generation-status', async (_event, { projectId, jobId }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'get_generation_status', project_id: projectId, job_id: jobId },
                'generation_status'
            );
        } catch (e) {
            return { type: 'generation_status', error: e.message };
        }
    });

    ipcMain.handle('clawport:chat-text-input', async (_event, { text }) => {
        try {
            // The chat of the Dashboard tab: its sentences name that space, like every chat field of the app.
            // Only the space, never the mark of the person: this page has no proof of a send by them.
            // Its own trace per sentence, as the chat fields of the window send one (routing 24.11.).
            const trace = require('crypto').randomUUID();
            return await sendToPythonAndWait({ type: 'chat_text_input', text, context: { space: 'clawport', trace_id: trace } }, 'chat_response', CHAT_ANSWER_MS, { perRequest: true });
        } catch (e) {
            console.warn(`[Chat] clawport: no answer – ${e.message}`);
            return { type: 'chat_response', success: false, message: NO_ANSWER_IN_TIME };
        }
    });

    // Game console chat overlay (renderer 3D view → same pipeline as voice)
    ipcMain.handle('renderer:chat-text-input', async (_event, { text, context, typed }) => {
        try {
            // What is on screen (open bubble, visible cards): passed on as given, see renderer/ideas-chat.js.
            // Only here is the mark "typed by the person" set, with the proof of this main process
            // (chat-input.js); the Brain runs Desktop tasks only with it.
            // K8: "Ja, bauen" to an open coding question goes from here to the Brain, signed (coding-bauen.js)
            if (codingConfirm.handles(text, typed)) return await codingConfirm.confirm(text);
            const message = chatMessage(text, context, typed, undefined, { remoteOpen: REMOTE_CONTROL_OPEN });
            const answer = codingConfirm.remember(await sendToPythonAndWait(message, 'chat_response', CHAT_ANSWER_MS, { perRequest: true }));
            // K9: a Sales approval is answered in a dialog of this process, never by a sentence of the page
            const question = nativeQuestion(answer);
            if (!question) return answer;
            const said = await askNatively(question, { dialog, window: mainWindow, remoteOpen: REMOTE_CONTROL_OPEN });
            if (said.gesperrt) return { ...answer, bestaetigung: undefined, message: REMOTE_TEXT.gesperrt };
            const confirmation = nativeConfirmation(question, said.ja, context);
            return await sendToPythonAndWait(confirmation, 'chat_response', CHAT_ANSWER_MS, { perRequest: true });
        } catch (e) {
            console.warn(`[Chat] renderer: no answer – ${e.message}`);
            return { type: 'chat_response', success: false, message: NO_ANSWER_IN_TIME };
        }
    });

    ipcMain.handle('clawport:get-conversation-history', async (_event, { limit }) => {
        try {
            return await sendToPythonAndWait({ type: 'get_conversation_history', limit }, 'conversation_history');
        } catch (e) {
            return { type: 'conversation_history', messages: [] };
        }
    });

    // ── Plugin Management ──

    ipcMain.handle('clawport:get-plugins', async () => {
        try {
            return await sendToPythonAndWait({ type: 'get_plugins' }, 'plugin_list');
        } catch (e) {
            return { type: 'plugin_list', plugins: [], total_enabled: 0, total_available: 0 };
        }
    });

    ipcMain.handle('clawport:accept-plugin', async (_event, { pluginId }) => {
        try {
            return await sendToPythonAndWait({ type: 'accept_plugin', plugin_id: pluginId }, 'plugin_action_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('clawport:reject-plugin', async (_event, { pluginId }) => {
        try {
            return await sendToPythonAndWait({ type: 'reject_plugin', plugin_id: pluginId }, 'plugin_action_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('clawport:toggle-plugin', async (_event, { pluginId, enabled }) => {
        try {
            return await sendToPythonAndWait({ type: 'toggle_plugin', plugin_id: pluginId, enabled }, 'plugin_action_result');
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    // ── Models Config ──

    ipcMain.handle('clawport:get-models-config', async () => {
        try {
            return await sendToPythonAndWait({ type: 'get_models_config' }, 'models_config');
        } catch (e) {
            return { type: 'models_config', providers: [], models: [], error: e.message };
        }
    });

    ipcMain.handle('clawport:update-model-role', async (_event, { role, provider, model, maxTokens }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'update_model_role', role, provider, model, max_tokens: maxTokens },
                'model_update_result'
            );
        } catch (e) {
            return { type: 'model_update_result', success: false, role, error: e.message };
        }
    });

    ipcMain.handle('clawport:test-model-connection', async (_event, { role }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'test_model_connection', role },
                'model_test_result',
                15000
            );
        } catch (e) {
            return { type: 'model_test_result', success: false, role, error: e.message };
        }
    });

    // ── n8n Editor (auto-login BrowserWindow) ──

    let n8nWindow = null;
    ipcMain.handle('clawport:open-n8n-editor', async (_event, opts) => {
        // Lauf 41: the same address as the embedded editor (the local forward when n8n runs elsewhere over
        // plain http); the VM address made n8n refuse its secure cookie ("insecure URL").
        const n8nUrl = require('./n8n-access').n8nBaseUrl(process.env);
        const editor = require('./n8n-editor');
        const workflowId = opts?.workflowId;
        if (n8nWindow && !n8nWindow.isDestroyed()) {
            if (workflowId) {
                n8nWindow.loadURL(`${n8nUrl}${editor.targetPath(workflowId)}`);
            }
            n8nWindow.focus();
            return { success: true };
        }
        n8nWindow = new BrowserWindow({
            width: 1400, height: 900,
            title: 'n8n Workflow Editor',
            autoHideMenuBar: true,
            webPreferences: { nodeIntegration: false, contextIsolation: true },
        });
        n8nWindow.on('closed', () => { n8nWindow = null; });
        // Lauf 39: the only window besides the main window; the remote-control port reaches it too (signed in to
        // n8n), so it carries the strip as well. Overlay views sit below the strip of the main window.
        // Lauf 42: n8n does not know the strip, so its page is pushed below it (pushDown).
        if (REMOTE_CONTROL_OPEN) showBanner(n8nWindow.webContents, console, { pushDown: true });
        // Sign-in in the main process with the account from the environment only; the window
        // stays on n8n (see n8n-editor.js). The account never enters the page.
        return editor.openEditor({
            win: n8nWindow, base: n8nUrl, workflowId, env: process.env, net, shell,
            log: (line) => console.log(line),
        });
    });

    // ── n8n Workflow Builder ──

    // Same answer as the Agent Farm: n8n is asked itself, not the missing Python module spaces.n8n.
    ipcMain.handle('clawport:n8n-status', () => require('./n8n-access').n8nHealth(process.env));

    ipcMain.handle('clawport:n8n-list', async () => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_list' }, 'n8n_list_result', 10000);
        } catch (e) {
            return { workflows: [] };
        }
    });

    ipcMain.handle('clawport:n8n-generate', async (_event, { description }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_generate', description }, 'n8n_generate_result', 60000);
        } catch (e) {
            return { success: false, message: `Timeout: ${e.message}` };
        }
    });

    ipcMain.handle('clawport:n8n-activate', async (_event, { workflowId }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_activate', workflow_id: workflowId }, 'n8n_activate_result', 10000);
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:n8n-deactivate', async (_event, { workflowId }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_deactivate', workflow_id: workflowId }, 'n8n_deactivate_result', 10000);
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:n8n-delete', async (_event, { workflowId }) => {
        try {
            return await sendToPythonAndWait({ type: 'n8n_delete', workflow_id: workflowId }, 'n8n_delete_result', 10000);
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    // ── AgentFarm / Autogen ──

    ipcMain.handle('clawport:agentfarm-create-team', async (_event, { templateId, config }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_create_team', template_id: templateId, ...config },
                'agentfarm_create_team_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:agentfarm-run-team', async (_event, { teamId, task }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_run', team_id: teamId, task },
                'agentfarm_run_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:agentfarm-status', async () => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_status' },
                'agentfarm_status_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:agentfarm-list-teams', async () => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_list_teams' },
                'agentfarm_list_teams_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:agentfarm-stop-run', async (_event, { runId }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_stop_run', run_id: runId },
                'agentfarm_stop_run_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.handle('clawport:agentfarm-run-results', async (_event, { runId }) => {
        try {
            return await sendToPythonAndWait(
                { type: 'agentfarm_run_results', run_id: runId },
                'agentfarm_run_results_result'
            );
        } catch (e) {
            return { success: false, message: e.message };
        }
    });

    ipcMain.on('app:restart', () => {
        console.log('[Main] App restart requested');
        app.relaunch();
        app.exit(0);
    });
}

// ============================================================================

function createTray() {
    const iconPath = path.join(__dirname, 'build', 'icon.png');
    tray = new Tray(iconPath);

    const contextMenu = Menu.buildFromTemplate([
        { label: 'Show VibeMind', click: () => mainWindow && mainWindow.show() },
        { label: 'Start Voice', click: () => sendToPython({ type: 'start_voice' }) },
        { type: 'separator' },
        { label: 'Ideas Space', click: () => {
            currentSpace = 'ideas';
            sendToPython({ type: 'navigate_to_space', space: 'ideas' });
        }},
        { label: 'Desktop Space', click: () => {
            currentSpace = 'desktop';
            sendToPython({ type: 'navigate_to_space', space: 'desktop' });
        }},
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() }
    ]);

    tray.setToolTip('VibeMind');
    tray.setContextMenu(contextMenu);

    tray.on('click', () => {
        if (mainWindow) {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.show();
            }
        }
    });
}

// ============================================================================

function registerShortcuts() {
    // Ctrl+Shift+V: Show/hide VibeMind
    globalShortcut.register('CommandOrControl+Shift+V', () => {
        if (mainWindow) {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.show();
                mainWindow.focus();
            }
        }
    });

    // Ctrl+Shift+Space: Toggle voice
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
        sendToPython({ type: 'toggle_voice' });
    });
    
    // Ctrl+1: Switch to Ideas Space
    globalShortcut.register('CommandOrControl+1', () => {
        console.log('[Main] Shortcut: Ideas Space');
        currentSpace = 'ideas';
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'space_changed',
                space: 'ideas',
            });
        }
        sendToPython({ type: 'navigate_to_space', space: 'ideas' });
    });
    
    // Ctrl+2: Switch to Desktop Space
    globalShortcut.register('CommandOrControl+2', () => {
        console.log('[Main] Shortcut: Desktop Space');
        currentSpace = 'desktop';
        if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('python-message', {
                type: 'space_changed',
                space: 'desktop',
            });
        }
        sendToPython({ type: 'navigate_to_space', space: 'desktop' });
    });

    // Ctrl+Shift+C: Trigger eyeTerm calibration
    globalShortcut.register('CommandOrControl+Shift+C', () => {
        console.log('[Main] Shortcut: eyeTerm Calibration');
        sendToPython({ type: 'eyeterm_calibrate' });
    });

    // Ctrl+Shift+E: eyeTerm-Karte zeigen/verstecken. Oeffnet keine Kamera (das tut nur "Start").
    globalShortcut.register('CommandOrControl+Shift+E', () => {
        if (eyetermManager) {
            const visible = eyetermManager.toggle();
            console.log('[Main] Shortcut: eyeTerm card', visible ? 'shown' : 'hidden');
        }
    });
}

// ============================================================================

// Ctrl+R / F5 reload the space view in front of the scene (space-reload.js). A manager that can
// check its target again reloads its own view; any other view is reloaded plainly.
installReloadKeys({
    app,
    getMainWindow: () => mainWindow,
    logger: console,
    owners: () => [
        externalSpaces && { name: 'Externe Spaces', owns: (v) => externalSpaces.ownsView(v), ownsColumn: (v) => externalSpaces.ownsColumn(v), reload: () => externalSpaces.reloadVisible() },
        dashboardManager && { name: 'Coding', owns: (v) => v === dashboardManager.dashboardView, reload: () => dashboardManager.reload() },
        clawportManager && { name: 'ClawPort', owns: (v) => v === clawportManager.clawportView, reload: () => clawportManager.reload() },
        agentfarmManager && { name: 'Agent Farm', owns: (v) => v === agentfarmManager.agentfarmView, reload: () => agentfarmManager.reload() },
        flowzenManager && { name: 'Flowzen', owns: (v) => v === flowzenManager.flowzenView, reload: () => flowzenManager.reload() },
        mirofishManager && { name: 'MiroFish', owns: (v) => v === mirofishManager.mirofishView, reload: () => mirofishManager.reload() },
        rowboatManager && { name: 'Rowboat', owns: (v) => v === rowboatManager.rowboatView, reload: () => rowboatManager.reload() },
    ].filter(Boolean),
});

app.whenReady().then(async () => {
    startupPolicy.logStartupProfile();
    // Initialize Sentry error tracking (requires app to be ready)
    await startupPolicy.runExternalStartup('Sentry', async () => sentry.initSentry());

    // The sign-in comes first: while nobody is signed in, nothing else of the app starts.
    // Switched off (VIBEMIND_ANMELDUNG, the default) this returns at once and changes nothing.
    anmeldung = anmeldungEinrichten({ env: process.env, app, BrowserWindow, ipcMain, safeStorage, Menu, logger: console });
    const anmeldungsStart = await anmeldung.vorDemStart();
    if (anmeldungsStart.beenden) {
        app.quit();
        return;
    }
    anmeldung.folgen({ hauptfenster: () => mainWindow, externe: () => externalSpaces, coding: () => dashboardManager, video: () => (videoManager ? videoManager.quellen : null), rowboat: () => rowboatManager, alle: () => allSpaceIds(process.env) });

    // Register vibemind-video:// protocol handler for video playback
    protocol.handle('vibemind-video', (request) => {
        const url = new URL(request.url);
        let filePath = decodeURIComponent(url.pathname);
        // Strip the host-like segment from URL (e.g., //video/C:/... -> /C:/...)
        // URL parses vibemind-video://video/C:/... as host="video", pathname="/C:/..."
        // but some builds give pathname="//video/C:/..." — handle both.
        filePath = filePath.replace(/^\/+video\//, '/');
        // Remove leading slash on Windows (e.g., /C:/... -> C:/...)
        if (process.platform === 'win32' && filePath.startsWith('/')) {
            filePath = filePath.slice(1);
        }
        // Security: only allow video files from known directories
        const normalized = path.resolve(filePath);
        const videoExts = ['.mp4', '.mov', '.avi', '.mkv', '.webm'];
        const hasVideoExt = videoExts.some(ext => normalized.toLowerCase().endsWith(ext));
        const allowedBases = [
            path.resolve(__dirname, '..', 'python', 'spaces', 'video'),
            path.resolve(require('os').homedir(), '.rowboat', 'Videos'),
        ];
        const isAllowed = allowedBases.some(base => normalized.startsWith(base));
        if (!isAllowed || !hasVideoExt) {
            console.warn(`[vibemind-video] Blocked: ${normalized}`);
            return new Response('Forbidden', { status: 403 });
        }
        return net.fetch(`file:///${normalized.replace(/\\/g, '/')}`);
    });

    await startupPolicy.runExternalStartup('Docker bootstrap', async () => {
        startupAudit.markDockerBootstrapStarted();
        // Coding-Engine-Manager; Aufraeumen nur mit Startprofil "docker-cleanup"
        dockerManager = new DockerManager({ policy: startupPolicy });
        portAllocator = new PortAllocator({ policy: startupPolicy });
        try {
            await portAllocator.cleanupStaleContainers();
        } catch (e) {
            console.warn('[Main] Container cleanup failed (Docker may not be running):', e.message);
        }
    });
    await startupPolicy.runExternalStartup('media-compose', async () => {
        startMediaCompose({
            policy: startupPolicy,
            composePath: path.join(__dirname, '..', 'python', 'spaces', 'video', 'docker-compose.media.yml'),
            existsSync: fs.existsSync,
            execSync: require('child_process').execSync,
        });
    });

    setupIpcHandlers();
    createWindow();
    // only now: closed earlier, the app would be without a window and quit
    anmeldung.nachDemFenster();

    await startupPolicy.runExternalStartup('Dashboard manager', async () => {
        dashboardManager = new DashboardManager(mainWindow, { bearer: anmeldung.an ? () => anmeldung.bearer() : null, marke: anmeldung.an ? () => anmeldung.marke().slug : null });
        // Forward engine log lines and structured progress to the dashboard renderer
        if (dockerManager && dashboardManager) {
            dockerManager.setLogCallback((logLine) => {
                dashboardManager.sendMessage('engine:log', logLine);
            });
            dockerManager.setProgressCallback((progressData) => {
                dashboardManager.sendMessage('engine:progress', progressData);
            });
        }
    });
    await startupPolicy.runExternalStartup('Rowboat manager', async () => {
        // Rowboat (Teil 2): VIBEMIND_ROWBOAT_MODUS=embed (Vorgabe): Verbindung zum laufenden Rowboat
        // (start_desktop.py --embed); voice startet es nicht. direkt: Rowboats Oberflaeche gegen den Rowboat-Kern,
        // ohne Embed-App (rowboat-modus.js). Fehlt im Direkt-Modus etwas, bleibt es beim Direkt-Modus mit Hinweis.
        const rowboatWahl = waehleRowboatModus(process.env, rowboatStandardPruefungen());
        for (const hinweis of rowboatWahl.hinweise) console.warn(`[Main] Rowboat: ${hinweis}`);
        console.log(`[Main] Rowboat-Modus: ${rowboatWahl.modus}`);
        const { BrowserView, Notification } = require('electron');
        rowboatStapel = baueRowboatStapel(rowboatWahl, {
            session: session.fromPartition(ROWBOAT_PARTITION),
            logger: console,
            RowboatEmbedClient,
            registerAppProtocol: registerRowboatAppProtocol,
            electron: { app, dialog, shell, BrowserWindow, Notification },
            fenster: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
            // Rueckruf focus-client des Kerns: VibeMind-Fenster und Rowboat-Ansicht nach vorn
            fokus: () => bringRowboatToFront(),
            istFokussiert: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()
                && rowboatManager && rowboatManager.getIsVisible()),
            // nur Direkt-Modus: die aktive Marke geht je Anfrage als Kopf x-vibemind-organisation an den Rowboat-Kern
            organisation: aktiveMarke,
        });
        if (rowboatStapel.modus === 'embed') rowboatEmbedClient = rowboatStapel.client;
        const freigabenDabei = freigabenAn(process.env, { anmeldung: anmeldung.an });
        const meetingsDabei = meetingsAn(process.env, { anmeldung: anmeldung.an });
        const kalenderDabei = kalenderAn(process.env, { anmeldung: anmeldung.an });
        rowboatManager = new RowboatManager(mainWindow, {
            client: rowboatStapel.client,
            onNavigate: () => bringRowboatToFront(),
            // Links auf eine erlaubte Seite eines Space-Reiters (z. B. die Werkbank von Sales) oeffnen diesen
            // Reiter statt des System-Browsers. externalSpaces entsteht spaeter: erst beim Klick nachsehen.
            spaceLink: {
                finden: (url) => (externalSpaces ? externalSpaces.reiterFuerLink(url) : null),
                oeffnen: (id, pfad) => bringExternalSpaceToFront(id, pfad),
            },
            konzeptAnsicht: new KonzeptAnsicht({ BrowserView, session, logger: console }),
            // Kalender aus Sales in Rowboats Bereich. externalSpaces entsteht spaeter: erst beim Oeffnen nachsehen.
            ...(kalenderDabei ? {
                kalender: {
                    ansicht: new KalenderAnsicht({ BrowserView, logger: console }),
                    zugang: () => (externalSpaces ? externalSpaces.zweiteAnsicht('sales') : { stand: 'nicht-erreichbar' }),
                    // steht /kalender nicht in SALES_UI_PATHS, oeffnet wenigstens der Reiter selbst
                    reiter: async () => bringExternalSpaceToFront('sales', '/kalender') || ERGEBNIS_WEGE.space('sales'),
                    // Links des Kalenderblatts: kodierte Zeichen im Pfad sind erlaubt (Termin-Seite), sonst wie spaceLink
                    link: {
                        finden: (url) => (externalSpaces ? externalSpaces.reiterFuerKalender(url) : null),
                        oeffnen: (id, pfad) => bringExternalSpaceToFront(id, pfad, { kalender: true }),
                    },
                },
            } : {}),
            ...(rowboatStapel.modus === 'direkt'
                ? { direkt: { wissensHtml: rowboatStapel.wissensHtml, neuVerbinden: () => rowboatStapel.neuVerbinden() } }
                : {}),
            // Freigaben aus Sales auf Rowboats Seite „Todos“: die Liste und das Blatt dazu (freigaben.js)
            ...(freigabenDabei ? {
                freigaben: {
                    ansicht: freigabeAnsicht({ BrowserView, logger: console }),
                    liste: new FreigabenListe({
                        lesen: async (pfad) => (externalSpaces ? externalSpaces.jsonLesen('sales', pfad) : { stand: 'nicht-erreichbar' }),
                        logger: console,
                    }),
                    zugang: () => (externalSpaces ? externalSpaces.zweiteAnsicht('sales') : { stand: 'nicht-erreichbar' }),
                    // steht /freigaben nicht in SALES_UI_PATHS, oeffnet wenigstens der Reiter selbst
                    reiter: async () => bringExternalSpaceToFront('sales', '/freigaben') || ERGEBNIS_WEGE.space('sales'),
                    // ein Link nach aussen, den die Regel des Blatts erlaubt (nachAussen in freigaben.js)
                    aussen: ERGEBNIS_WEGE.adresse,
                    // Links des Blatts: mit Suchteil (PDF einer Fassung) oder mit kodierten Zeichen im Pfad, nie mit beidem
                    link: {
                        finden: (url) => (externalSpaces ? externalSpaces.reiterFuerLink(url) || externalSpaces.reiterFuerKalender(url) : null),
                        oeffnen: (id, pfad) => bringExternalSpaceToFront(id, pfad) || bringExternalSpaceToFront(id, pfad, { kalender: true }),
                    },
                },
            } : {}),
            // Meetings aus Sales: das Blatt fuer Mitschriften und Termine (meetings-blatt.js), dazu die Liste der Termine
            ...(meetingsDabei ? {
                meetings: {
                    ansicht: meetingsAnsicht({ BrowserView, logger: console }),
                    zugang: () => (externalSpaces ? externalSpaces.zweiteAnsicht('sales') : { stand: 'nicht-erreichbar' }),
                    termine: new TermineListe({
                        lesen: async (pfad) => (externalSpaces ? externalSpaces.jsonLesen('sales', pfad) : { stand: 'nicht-erreichbar' }),
                        logger: console,
                    }),
                    // ein Termin zeigt dort seine Seite, eine Mitschrift /mitschriften; gilt der Weg nicht mehr oder
                    // steht der Pfad nicht in SALES_UI_PATHS, oeffnet wenigstens der Reiter selbst
                    reiter: async (ziel, seite) => (seite === 'termin'
                        ? Boolean(ziel) && bringExternalSpaceToFront('sales', ziel, { kalender: true })
                        : bringExternalSpaceToFront('sales', '/mitschriften')) || ERGEBNIS_WEGE.space('sales'),
                    // „Beitreten“ auf der Seite eines Termins (nachAussen in meetings-blatt.js)
                    aussen: ERGEBNIS_WEGE.adresse,
                    // Links des Blatts wie bei den Freigaben: mit Suchteil oder mit kodierten Zeichen im Pfad
                    link: {
                        finden: (url) => (externalSpaces ? externalSpaces.reiterFuerLink(url) || externalSpaces.reiterFuerKalender(url) : null),
                        oeffnen: (id, pfad) => bringExternalSpaceToFront(id, pfad) || bringExternalSpaceToFront(id, pfad, { kalender: true }),
                    },
                },
            } : {}),
        });
        if (rowboatStapel.modus === 'direkt') {
            // Stufe 3: laufende Embed-App melden (nichts beenden), Gesundheit beim Start und alle 30 s, Versionen
            rowboatPruefungen = starteRowboatPruefungen({
                client: rowboatStapel.client,
                rendererVersion: rowboatStapel.rendererVersion,
                logger: console,
                aktiv: () => Boolean(rowboatManager && rowboatManager.rowboatView),
                melde: (art, text) => { if (rowboatManager) rowboatManager.setzeHinweis(art, text); },
            });
        }
    });
    await startupPolicy.runExternalStartup('SWE Design manager', async () => {
        sweDesignManager = new SweDesignManager(mainWindow);
    });
    await startupPolicy.runExternalStartup('ClawPort manager', async () => {
        clawportManager = new ClawPortManager(mainWindow);
    });
    await startupPolicy.runExternalStartup('Brain manager', async () => {
        // Nur uebernehmen auf BRAIN_PORT; eigener Start nur mit "brain-spawn" und ohne SKIP_BRAIN_SPAWN.
        brainManager = new BrainManager(mainWindow, { policy: startupPolicy });
        brainManager.startHeadless().catch(err =>
            console.warn('[Main] Brain headless start failed:', err.message)
        );
    });
    await startupPolicy.runExternalStartup('OpenFang', async () => {
        // Nur uebernehmen; Start/taskkill nur mit Startprofil "openfang-spawn".
        openfangManager = new OpenFangManager({ policy: startupPolicy });
        openfangManager.start()
            .then(() => {
                if (openfangManager.status.state === 'fehlt' && mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('python-message', {
                        type: 'openfang_status',
                        status: 'unavailable',
                        message: `OpenFang nicht verfuegbar – ${openfangManager.status.reason}`,
                    });
                }
            })
            .catch(err => console.warn('[Main] OpenFang start failed:', err.message));
    });
    await startupPolicy.runExternalStartup('Supabase realtime', async () => {
        // Subscribes to ideas, projects, canvas_nodes etc. (live DB -> UI)
        realtimeChannels = initRealtimeSubscriptions(mainWindow);
    });
    await startupPolicy.runExternalStartup('Brain bridge', async () => {
        // Phase 11.G — Brain Space-Event Bridge (SSE -> renderer IPC)
        initBrainEventBridge(mainWindow);
    });
    await startupPolicy.runExternalStartup('Task navigation', async () => {
        // Follows the Brain's plan steps and tells the renderer which space a task belongs to
        initTaskNavigation(mainWindow, { ipcMain });
    });
    await startupPolicy.runExternalStartup('AgentFarm manager', async () => {
        // n8n on another machine over plain http is reached through a local forward, so the
        // editor frame sees http://localhost (n8n and the browser both insist on a secure context).
        try {
            const n8nTarget = require('./n8n-access').forwardTarget(process.env);
            if (n8nTarget) {
                const n8nForward = await require('./laura-local-forward').startForward(n8nTarget, { preferredPort: 15678 });
                process.env.N8N_UI_URL = `http://localhost:${n8nForward.port}`;
                console.log('[Main] n8n forwarded to', process.env.N8N_UI_URL);
            }
        } catch (err) {
            console.error('[Main] n8n-Weiterleitung nicht moeglich:', err.message);
        }
        agentfarmManager = new AgentFarmManager(mainWindow);
    });
    await startupPolicy.runExternalStartup('MiroFish manager', async () => {
        mirofishManager = new MiroFishManager(mainWindow);
    });
    await startupPolicy.runExternalStartup('External spaces', async () => {
        externalSpaces = new ExternalSpaceManager(mainWindow, { erlaubt: erlaubteBereiche, bearer: anmeldung.an ? () => anmeldung.bearer() : null, marke: anmeldung.an ? () => anmeldung.marke().slug : null });
        // The custom spaces file may change while the app runs (custom-spaces-watch.js)
        const followCustom = followCustomSpaces({ env: process.env, logger: console, manager: externalSpaces, mainWindow, erlaubt: erlaubteBereiche, marke: aktiveMarke });
        const customWatch = watchCustomSpaces(customSpacesFile(process.env), followCustom.onChange);
        customSpacesWatch = { close() { customWatch.close(); followCustom.close(); } };
        // one look now: a change between the first read and the start of the watch is not missed
        followCustom.onChange();
    });
    await startupPolicy.runExternalStartup('Anliegen', async () => {
        // Open items for the user (bell and tour); the list is read from the Brain, checked against the pages of the external spaces
        initAnliegen(mainWindow, { ipcMain, externalSpaces: () => externalSpaces });
    });
    await startupPolicy.runExternalStartup('Flowzen manager', async () => {
        flowzenManager = new FlowzenManager(mainWindow, sendToPython);
    });

    // Fehlt der Laura-Renderer (z. B. Laufzeit-Checkout ohne spaces/video/laura),
    // darf das NICHT den Rest des Starts (Python, Shortcuts) abbrechen.
    let lauraRendererUrl = null;
    try {
        lauraRendererUrl = pathToFileURL(resolveLauraRendererPath({
            dirname: __dirname,
            resourcesPath: process.resourcesPath,
            existsSync: fs.existsSync,
        })).href;
    } catch (err) {
        console.warn('[Main] Laura-Renderer fehlt – Video-Overlay zeigt Statuskarte:', err.message);
    }
    try {
        // A Laura service on another machine is forwarded to a local port first: the Laura page
        // only talks to this machine (its CSP), and everything below reads LAURA_URL.
        const lauraForward = await require('./laura-local-forward').forwardRemoteLaura(process.env);
        if (lauraForward) console.log('[Main] Laura service forwarded to', lauraForward.url);
    } catch (err) {
        console.error('[Main] Laura-Weiterleitung nicht moeglich:', err.message);
    }
    try {
        lauraEmbedHost = createLauraEmbedHost({
            app,
            dialog,
            env: process.env,
            ipcMain,
            isAllowedSender: (event) => isAllowedLauraIpcEvent(
                event,
                videoManager?.videoView?.webContents,
                lauraRendererUrl,
            ),
            logger: console,
            net,
            protocol: session.fromPartition(LAURA_SESSION_PARTITION).protocol,
            shell,
        });
        lauraEmbedHost.install();
    } catch (err) {
        console.error('[Main] Laura-Host nicht installiert:', err.message);
    }
    try {
        videoManager = new VideoManager(mainWindow, { bearer: anmeldung.an ? () => anmeldung.bearer() : null, marke: anmeldung.an ? () => anmeldung.marke().slug : null });
        console.log('[Main] Laura host and VideoManager initialized');
    } catch (err) {
        console.error('[Main] VideoManager nicht verfuegbar:', err.message);
    }
    if (startupPolicy.isIsolatedStartup) {
        console.log('[Main] VIBEMIND_E2E_ISOLATED_STARTUP active — external startup side effects disabled');
    }
    for (const marker of startupAudit.publicMarkers()) {
        console.log(marker);
    }

    await startupPolicy.runExternalStartup('eyeTerm manager', async () => {
        // Karte zu beendet eine laufende Kalibrierung (Lauf 44: die Ansicht blieb sonst stehen).
        eyetermManager = new EyeTermManager(mainWindow, {
            onHide: () => sendToPython({ type: 'eyeterm_calibrate_cancel' }),
        });
    });
    await startupPolicy.runExternalStartup('n8n-local', async () => {
        startN8nLocal({
            policy: startupPolicy,
            env: process.env,
            composePath: path.join(__dirname, '..', 'docker-compose.n8n.yml'),
            cwd: path.join(__dirname, '..'),
            existsSync: fs.existsSync,
            exec: require('child_process').exec,
            provisionOwner: (n8nUrl) => provisionN8nOwner(n8nUrl),
        });
    });
    await startupPolicy.runExternalStartup('mirofish-local', async () => {
        startMiroFishLocal({
            policy: startupPolicy,
            env: process.env,
            composePath: path.join(__dirname, '..', 'docker-compose.mirofish.yml'),
            cwd: path.join(__dirname, '..'),
            existsSync: fs.existsSync,
            exec: require('child_process').exec,
        });
    });
    await startupPolicy.runExternalStartup('Python backend', async () => {
        startPythonBackend();
    });
    // createTray();  // Uncomment when icon is available
    registerShortcuts();

    if (!startupPolicy.isIsolatedStartup) {
        console.log('[Main] Coding Engine Dashboard + Rowboat integration initialized');
    }

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    // Signal Python to shut down gracefully by closing stdin (triggers EOF → cleanup)
    if (pythonProcess && pythonProcess.stdin && !pythonProcess.stdin.destroyed) {
        try {
            pythonProcess.stdin.end();
            console.log('[Main] Closed Python stdin (graceful shutdown signal)');
        } catch (e) {
            console.warn('[Main] stdin.end() error:', e.message);
        }
    }

    // Unregister shortcuts
    globalShortcut.unregisterAll();

    if (process.platform !== 'darwin') {
        app.quit();
    }
});

let dockerCleanupDone = false;
app.on('before-quit', (event) => {
    startupPolicy.beginShutdown();
    if (anmeldung) anmeldung.stoppen();
    const cleanedVideoBeforeQuit = startupPolicy.runIsolatedPreQuitCleanup(() => {
        if (videoManager) videoManager.destroy();
    });
    if (cleanedVideoBeforeQuit) {
        console.log(ISOLATED_PRE_QUIT_VIDEO_CLEANUP_MARKER);
    }

    if (dockerManager && !dockerCleanupDone) {
        event.preventDefault();
        // Docker cleanup with 5s timeout to prevent hanging
        const dockerTimeout = setTimeout(() => {
            console.warn('[Main] Docker cleanup timed out (5s), forcing quit');
            dockerCleanupDone = true;
            app.quit();
        }, 5000);
        dockerManager.stopAllContainers()
            .catch(e => console.warn('[Main] Docker cleanup error:', e.message))
            .finally(() => {
                clearTimeout(dockerTimeout);
                dockerCleanupDone = true;
                app.quit();
            });
        return;
    }
});

app.on('will-quit', () => {
    // Kill Python process tree (main + all child threads/subprocesses)
    if (pythonProcess) {
        const pid = pythonProcess.pid;
        console.log(`[Main] Killing Python process tree (PID ${pid})`);

        // If stdin wasn't closed yet, close it first (graceful signal)
        if (pythonProcess.stdin && !pythonProcess.stdin.destroyed) {
            try { pythonProcess.stdin.end(); } catch (e) { /* ignore */ }
        }

        // taskkill /T kills the entire process tree on Windows
        const { execFileSync } = require('child_process');
        try {
            if (process.platform === 'win32') {
                execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 5000 });
            } else {
                // POSIX: kill process group
                process.kill(-pid, 'SIGKILL');
            }
            console.log('[Main] Python process tree killed');
        } catch (e) {
            console.warn('[Main] Process tree kill failed:', e.message);
            // Fallback: kill just the main process
            try { pythonProcess.kill('SIGKILL'); } catch (_) { /* ignore */ }
        }
        pythonProcess = null;
    }

    // Destroy BrowserView managers
    if (rowboatPruefungen) rowboatPruefungen.stop();
    if (rowboatManager) rowboatManager.destroy();
    if (rowboatEmbedClient) rowboatEmbedClient.stop();
    if (rowboatStapel && rowboatStapel.modus === 'direkt') rowboatStapel.stop();
    if (sweDesignManager) sweDesignManager.destroy();
    if (clawportManager) clawportManager.destroy();
    if (brainManager) brainManager.destroy();
    if (openfangManager) openfangManager.destroy();
    if (videoManager) videoManager.destroy();
    if (lauraEmbedHost) lauraEmbedHost.dispose();
    destroyRealtimeSubscriptions(realtimeChannels);
    closeTaskNavigation();
    if (customSpacesWatch) customSpacesWatch.close();
    closeAnliegen();

    globalShortcut.unregisterAll();
});
