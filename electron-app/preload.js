/**
 * VibeMind Electron Preload Script
 *
 * Exposes safe IPC methods to the renderer process.
 * This bridges the renderer (Three.js) with the main process (Python backend).
 */

// Sentry renderer initialization (must be before contextBridge)
try {
    const SentryRenderer = require('@sentry/electron/renderer');
    if (process.env.SENTRY_DSN) { SentryRenderer.init(); }
} catch (e) { /* Sentry is optional */ }

const { contextBridge, ipcRenderer } = require('electron');
// Sandboxed preloads cannot require() local files: the Supabase config comes
// from the main process (supabase-config-ipc.js) via synchronous IPC.
const supabaseConfig = ipcRenderer.sendSync('vibemind:supabase-config') || {};
const SUPABASE_URL = supabaseConfig.url;
const SUPABASE_ANON_KEY = supabaseConfig.anonKey;

/**
 * A sentence counts as typed by the person only when, in the isolated world of this preload, a
 * trusted Enter or click on one of the two chat fields was seen just before, and the sentence is
 * the text that stood in that field then. A script of the page can neither raise a trusted event
 * nor reach this record. See chat-input.js for what the main process does with it.
 */
const CHAT_FIELDS = { 'gc-input': 'gc-input', 'ideas-chat-input': 'ideas-chat-input' };
const SEND_BUTTONS = { 'gc-send-btn': 'gc-input' };
const SEND_WINDOW_MS = 2000;
let lastSend = null; // { at, text }

/**
 * Buttons of the fixed bar of a bubble (renderer/bubble-bar.js) that send one fixed sentence to
 * the Brain, as if typed. The sentence is fixed here, in the isolated world: a script of the page
 * could change a button's text or data, but not what a trusted click on it counts as.
 * The exact wording is agreed with the Ideas side of the Brain.
 */
const SENTENCE_BUTTONS = Object.freeze({
    'bubble-summary-btn': 'Fasse diese Bubble zusammen',
    'bubble-whitepaper-btn': 'Erstelle ein White Paper aus dieser Bubble',
    // Neu bewerten (evaluation panel) and its confirmation: one run of the Brain (1 call of the subscription).
    // The button Bewerten of the bubble bar only opens the panel and sends nothing.
    'eval-rerun-btn': 'Bewerte diese Bubble',
    'eval-rerun-confirm-btn': 'Bewerte diese Bubble',
    // The menu Einordnung (ideas.category). The button bubble-cat-btn only opens it and sends nothing.
    'bubble-cat-marketing': 'Ordne diese Bubble als Marketing ein',
    'bubble-cat-crowdfunding': 'Ordne diese Bubble als Crowdfunding ein',
    'bubble-cat-code_project': 'Ordne diese Bubble als Code-Projekt ein',
    'bubble-cat-research': 'Ordne diese Bubble als Recherche ein',
    'bubble-cat-general': 'Ordne diese Bubble als Allgemein ein',
    'bubble-cat-none': 'Nimm die Einordnung dieser Bubble weg',
});

/**
 * The to-do buttons of the evaluation panel (renderer/bewertung-panel.js): the sentence is built
 * here from the number on the button, never taken from the page; only these two forms exist.
 */
function todoSentence(button) {
    if (!button.classList || !button.classList.contains('bewertung-todo-btn') || button.disabled) return '';
    const nr = Number(button.dataset && button.dataset.todoNr);
    if (!Number.isInteger(nr) || nr < 1 || nr > 25) return '';   // the Brain numbers 1 to 25
    const how = button.dataset.todoWie;
    if (how === 'agent') return `Erledige To-do ${nr}`;
    if (how === 'hand') return `To-do ${nr} erledigt`;
    return '';
}

function noteSend(field) {
    const input = field && typeof document !== 'undefined' ? document.getElementById(field) : null;
    lastSend = input ? { at: Date.now(), text: String(input.value || '').trim() } : null;
}

try {
    window.addEventListener('keydown', (event) => {
        const target = event.target;
        if (!event.isTrusted || event.key !== 'Enter' || event.shiftKey || !target || !CHAT_FIELDS[target.id]) return;
        noteSend(CHAT_FIELDS[target.id]);
    }, true);
    window.addEventListener('click', (event) => {
        if (!event.isTrusted || !event.target || !event.target.closest) return;
        const button = event.target.closest('button');
        if (!button) return;
        if (SEND_BUTTONS[button.id]) { noteSend(SEND_BUTTONS[button.id]); return; }
        if (SENTENCE_BUTTONS[button.id] && !button.disabled) { lastSend = { at: Date.now(), text: SENTENCE_BUTTONS[button.id] }; return; }
        const todo = todoSentence(button);
        if (todo) { lastSend = { at: Date.now(), text: todo }; return; }
        const form = button.closest('form.ideas-chat-row');
        if (form && button.type === 'submit') noteSend('ideas-chat-input');
    }, true);
} catch (e) { /* no window: nothing counts as typed */ }

/** Whether the person sent exactly this sentence from a chat field just now; a record is used once. */
function sentByPerson(text) {
    const seen = lastSend;
    lastSend = null;
    let active = false;
    try { active = Boolean(navigator.userActivation && navigator.userActivation.isActive); } catch (e) { active = false; }
    return Boolean(seen) && active && Date.now() - seen.at <= SEND_WINDOW_MS
        && seen.text !== '' && seen.text === String(text || '').trim();
}

// Expose protected methods to the renderer
contextBridge.exposeInMainWorld('vibemind', {
    // Window controls
    minimize: () => ipcRenderer.send('window-minimize'),
    maximize: () => ipcRenderer.send('window-maximize'),
    close: () => ipcRenderer.send('window-close'),

    // ===== SUPABASE CONFIG =====
    // Single source of truth is supabase-config.js (also used by the main
    // process's supabase-client.js). The renderer runs with
    // contextIsolation: true / nodeIntegration: false and cannot read
    // process.env itself, so this is the only sanctioned way for renderer
    // code to learn which Supabase instance to talk to — do not hardcode
    // a URL or key in renderer/ again.
    supabase: {
        url: SUPABASE_URL,
        anonKey: SUPABASE_ANON_KEY,
    },

    // Bubble interactions
    selectBubble: (bubbleId) => ipcRenderer.send('bubble-selected', bubbleId),
    enterBubble: (bubbleId) => ipcRenderer.send('enter-bubble', bubbleId),
    exitBubble: () => ipcRenderer.send('exit-bubble'),

    // Voice control
    startVoice: () => ipcRenderer.send('start-voice'),
    stopVoice: () => ipcRenderer.send('stop-voice'),

    // Send generic message to Python
    sendToPython: (message) => ipcRenderer.send('to-python', message),
    // Desktop space: marks of the clicks and a click on the picture (desktop-klicks.js in main)
    desktopKlicks: (seit) => ipcRenderer.invoke('desktop:klicks', seit),
    handKlick: (x, y, clientX, clientY) => ipcRenderer.invoke('desktop:hand-klick', { x, y, clientX, clientY }),

    // Write renderer log to file (for autonomous debugging)
    writeLog: (level, ...args) => ipcRenderer.send('renderer-log', { level, args }),

    // Inline game console chat (renderer → main → Python → process_intent)
    // context (optional): what is on screen, so names in the sentence can be resolved (renderer/ideas-chat.js)
    // typed: true only when the person sent the sentence from a chat field (trusted key or click);
    // the main process then marks it, see chat-input.js. A script of the page could pass true as
    // well, so the preload (isolated world, contextIsolation) checks it against the trusted Enter
    // or click it saw on the chat field and the text that stood there (sentByPerson).
    sendChatMessage: (text, context, typed) =>
        ipcRenderer.invoke('renderer:chat-text-input', { text, context, typed: typed === true && sentByPerson(text) }),
    // The sentences of the buttons Zusammenfassung, White Paper, Bewerten and Einordnung of a bubble (see SENTENCE_BUTTONS).
    bubbleSentences: { summary: SENTENCE_BUTTONS['bubble-summary-btn'], whitepaper: SENTENCE_BUTTONS['bubble-whitepaper-btn'],
        evaluate: SENTENCE_BUTTONS['eval-rerun-btn'],
        category: { marketing: SENTENCE_BUTTONS['bubble-cat-marketing'], crowdfunding: SENTENCE_BUTTONS['bubble-cat-crowdfunding'],
            code_project: SENTENCE_BUTTONS['bubble-cat-code_project'], research: SENTENCE_BUTTONS['bubble-cat-research'],
            general: SENTENCE_BUTTONS['bubble-cat-general'], none: SENTENCE_BUTTONS['bubble-cat-none'] } },

    // Send tool action from UI toolbar (triggers intent orchestrator directly)
    sendToolAction: (eventType, payload = {}) => ipcRenderer.send('to-python', {
        type: 'tool_action',
        event_type: eventType,
        payload: payload
    }),

    // ===== SPACE NAVIGATION =====
    
    // Navigate to a specific space
    navigateToSpace: (spaceId) => ipcRenderer.invoke('navigate-to-space', spaceId),
    
    // Get current space info
    getCurrentSpace: () => ipcRenderer.invoke('get-current-space'),
    // The stand of an accepted order from the Brain (only reading; main validates the id).
    orderStand: (id) => ipcRenderer.invoke('task:order-stand', String(id)),
    // The example sentences of the Brain for a space (only reading; [] when it has none or is away).
    examples: (space) => ipcRenderer.invoke('task:examples', String(space)),
    
    // Listen for space changes
    onSpaceChanged: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'space_changed') {
                callback(message);
            }
        });
    },
    
    // Listen for space suggestions (agent-triggered)
    onSpaceSuggestion: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'space_suggestion') {
                callback(message);
            }
        });
    },

    // ===== AGENT TRANSFER =====
    
    // Listen for agent switches
    onAgentSwitched: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'agent_switched') {
                callback(message);
            }
        });
    },
    
    // Get current agent info
    getCurrentAgent: () => ipcRenderer.invoke('get-current-agent'),

    // ===== HAND GESTURES =====
    
    // Send hand gesture data
    sendHandGesture: (gestureData) => ipcRenderer.invoke('hand-gesture', gestureData),
    
    // Listen for hand gesture updates (from MediaPipe)
    onHandGesture: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'hand_gesture') {
                callback(message);
            }
        });
    },
    
    // Start/stop hand tracking
    startHandTracking: () => ipcRenderer.send('to-python', { type: 'start_hand_tracking' }),
    stopHandTracking: () => ipcRenderer.send('to-python', { type: 'stop_hand_tracking' }),

    // Listen for messages from Python backend
    onPythonMessage: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            callback(message);
        });
    },

    // ===== IDEA EXPLORATION (AI-Scientist Tree Search) =====

    // Start exploration with mode (auto/interactive/guided)
    startExploration: (options = {}) => ipcRenderer.send('to-python', {
        type: 'exploration_start',
        ...options
    }),

    // Stop current exploration
    stopExploration: () => ipcRenderer.send('to-python', { type: 'exploration_stop' }),

    // Respond to exploration question
    respondToExplorationQuestion: (questionId, responseType, selectedOption, customText) => {
        ipcRenderer.send('to-python', {
            type: 'exploration_respond',
            question_id: questionId,
            response_type: responseType,
            selected_option: selectedOption,
            custom_text: customText
        });
    },

    // Set exploration direction (guided mode)
    setExplorationDirection: (direction, bubbleId) => ipcRenderer.send('to-python', {
        type: 'exploration_direction',
        direction: direction,
        bubble_id: bubbleId
    }),

    // Listen for exploration events
    onExplorationEvent: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type && message.type.startsWith('exploration')) {
                callback(message);
            }
        });
    },

    // Listen for connection found (interactive mode question)
    onExplorationQuestion: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'exploration.connection_found' ||
                message.type === 'exploration.direction_request' ||
                message.type === 'exploration.stage_complete' ||
                message.type === 'exploration.validation_request') {
                callback(message);
            }
        });
    },

    // Listen for node discoveries
    onExplorationNodeDiscovered: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'exploration_node_discovered') {
                callback(message);
            }
        });
    },

    // Listen for exploration completion
    onExplorationComplete: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'exploration_complete') {
                callback(message);
            }
        });
    },

    // Listen for exploration voice (when TTS unavailable, shows text)
    onExplorationVoice: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'exploration_voice') {
                callback(message);
            }
        });
    },

    // Listen for specific events
    onBubbleUpdate: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'bubble_update' || message.type === 'bubbles_sync') {
                callback(message);
            }
        });
    },

    onVoiceTranscript: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'user_transcript' || message.type === 'agent_response') {
                callback(message);
            }
        });
    },

    onNavigationCommand: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'navigate_to_bubble' || message.type === 'enter_bubble' || message.type === 'exit_bubble') {
                callback(message);
            }
        });
    },

    // Request initial state
    requestBubbles: () => ipcRenderer.send('to-python', { type: 'get_bubbles' }),
    requestShuttles: () => ipcRenderer.send('to-python', { type: 'get_shuttles' }),

    // Canvas operations (inside bubble view)
    addCanvasNode: (bubbleId, node) => ipcRenderer.send('to-python', {
        type: 'add_canvas_node',
        bubble_id: bubbleId,
        node: node
    }),

    updateCanvasNode: (bubbleId, nodeId, updates) => ipcRenderer.send('to-python', {
        type: 'update_canvas_node',
        bubble_id: bubbleId,
        node_id: nodeId,
        updates: updates
    }),

    deleteCanvasNode: (bubbleId, nodeId) => ipcRenderer.send('to-python', {
        type: 'delete_canvas_node',
        bubble_id: bubbleId,
        node_id: nodeId
    }),

    // ===== PROJECT LIVE PREVIEW =====
    
    // Start live preview for a project (triggers Coding Engine Sandbox)
    startProjectPreview: (projectId, projectPath) => ipcRenderer.invoke('start-project-preview', { 
        project_id: projectId, 
        project_path: projectPath 
    }),
    
    // Stop running preview
    stopProjectPreview: (projectId) => ipcRenderer.send('to-python', { 
        type: 'stop_project_preview', 
        project_id: projectId 
    }),
    
    // Listen for preview ready events
    onProjectPreviewReady: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'project_preview_ready') {
                callback(message);
            }
        });
    },
    
    // Listen for preview errors
    onProjectPreviewError: (callback) => {
        ipcRenderer.on('python-message', (event, message) => {
            if (message.type === 'project_preview_error') {
                callback(message);
            }
        });
    },
    
    // Get preview status
    getPreviewStatus: (projectId) => ipcRenderer.invoke('get-preview-status', projectId),

    // ===== CODING ENGINE DASHBOARD =====

    // Dashboard View Control
    showDashboard: () => ipcRenderer.send('show-dashboard'),
    hideDashboard: () => ipcRenderer.send('hide-dashboard'),
    isDashboardVisible: () => ipcRenderer.invoke('is-dashboard-visible'),

    // ===== ROWBOAT (ROARBOOT SPACE) =====

    // Rowboat BrowserView Control
    // spaceId optional (rowboat, ideas, research): nur im Direkt-Modus wirksam; ohne Id wie bisher
    showRowboat: (spaceId) => (spaceId === undefined ? ipcRenderer.send('show-rowboat') : ipcRenderer.send('show-rowboat', spaceId)),
    // „Ueber“ der Rowboat-Oberflaeche (Lizenzhinweis), nur im Direkt-Modus
    showRowboatAbout: () => ipcRenderer.send('rowboat-ueber'),
    hideRowboat: () => ipcRenderer.send('hide-rowboat'),
    isRowboatVisible: () => ipcRenderer.invoke('is-rowboat-visible'),

    // ===== CLAUDE CODE TOKEN =====

    // Get Claude Code OAuth token (for Settings UI auto-detect)
    getClaudeCodeToken: () => ipcRenderer.invoke('get-claude-code-token'),

    // ===== SWE DESIGN (FACTORY SPACE) =====

    // SWE Design BrowserView Control
    showSweDesign: () => ipcRenderer.send('show-swedesign'),
    hideSweDesign: () => ipcRenderer.send('hide-swedesign'),
    isSweDesignVisible: () => ipcRenderer.invoke('is-swedesign-visible'),

    // ===== CLAWPORT DASHBOARD =====

    // ClawPort BrowserView Control
    showClawPort: () => ipcRenderer.send('show-clawport'),
    hideClawPort: () => ipcRenderer.send('hide-clawport'),
    isClawPortVisible: () => ipcRenderer.invoke('is-clawport-visible'),

    // ===== BRAIN DASHBOARD =====

    // Brain BrowserView Control
    showBrain: () => ipcRenderer.send('show-brain'),
    hideBrain: () => ipcRenderer.send('hide-brain'),
    isBrainVisible: () => ipcRenderer.invoke('is-brain-visible'),

    // ===== AGENT FARM =====

    // Agent Farm BrowserView Control
    showAgentFarm: () => ipcRenderer.send('show-agentfarm'),
    showAgentFarmTab: (tab) => ipcRenderer.send('show-agentfarm-tab', tab),
    hideAgentFarm: () => ipcRenderer.send('hide-agentfarm'),
    isAgentFarmVisible: () => ipcRenderer.invoke('is-agentfarm-visible'),

    // MiroFish BrowserView Control
    showMiroFish: () => ipcRenderer.send('show-mirofish'),
    hideMiroFish: () => ipcRenderer.send('hide-mirofish'),
    isMiroFishVisible: () => ipcRenderer.invoke('is-mirofish-visible'),

    // External spaces (Sales, Marketing, Lernen, Events): one overlay manager for all
    getExternalSpaces: () => ipcRenderer.invoke('get-external-spaces'),
    getSpaceSwitches: () => ipcRenderer.invoke('get-space-switches'),
    // where the app opens when the usual start space is hidden (zugang-bereiche.js)
    getStartSpace: () => ipcRenderer.invoke('get-start-space'),
    // the account button of the title bar, with the sign-in on (anmeldung-start.js): { an, mail, organisation }
    getKonto: () => ipcRenderer.invoke('konto:zustand'),
    kontoMenue: () => ipcRenderer.send('konto:menue'),
    // the brand button of the title bar (renderer/marke.js): { an, slug, name, liste, anlegen, markenfaehig }, and its menu
    getMarke: () => ipcRenderer.invoke('marke:zustand'),
    markeMenue: () => ipcRenderer.send('marke:menue'),
    // another brand is active (main process only, anmeldung-start.js beiAenderung): { marke: { slug, name } }
    onMarkeGeaendert: (callback) => {
        ipcRenderer.on('python-message', (_event, message) => {
            if (message && message.type === 'marke_geaendert') callback(message);
        });
    },
    // a switch from the brand menu runs ({ wechselt: true }) or is over ({ wechselt: false, meldung })
    onMarkeStand: (callback) => {
        ipcRenderer.on('python-message', (_event, message) => {
            if (message && message.type === 'marke_stand') callback(message);
        });
    },
    // Blue Rose panel: "Was soll ich als Nächstes tun?" -> { ok, text } (blue-rose-data.js)
    blueRoseRecommend: (place) => ipcRenderer.invoke('blue-rose:recommend', place),
    showExternalSpace: (id) => ipcRenderer.send('show-external-space', id),
    hideExternalSpaces: () => ipcRenderer.send('hide-external-spaces'),
    externalSpacePath: (id, path) => ipcRenderer.send('external-space-path', id, path),
    // Open items for the user: the current list (later changes come as `anliegen_stand` via onPythonMessage)
    anliegenStand: () => ipcRenderer.invoke('anliegen:stand'),
    anliegenGesehen: (id) => ipcRenderer.send('anliegen:gesehen', String(id)),
    externalSpaceBack: (id) => ipcRenderer.send('external-space-back', id),
    externalSpaceHome: (id) => ipcRenderer.send('external-space-home', id),
    // { space, verlassen, zurueck } of the embedded page on screen (space null: none on screen)
    onExternalSpaceNav: (callback) => {
        ipcRenderer.on('python-message', (_event, message) => {
            if (message && message.type === 'external_space_nav') callback(message);
        });
    },

    // Flowzen Diary (Blue Rose Journal) BrowserView Control
    showFlowzen: () => ipcRenderer.send('show-flowzen'),
    hideFlowzen: () => ipcRenderer.send('hide-flowzen'),
    isFlowzenVisible: () => ipcRenderer.invoke('is-flowzen-visible'),

    // Video Space BrowserView Control
    showVideo: () => ipcRenderer.send('show-video'),
    hideVideo: () => ipcRenderer.send('hide-video'),

    // Docker Management (for Coding Engine containers)
    docker: {
        startEngine: () => ipcRenderer.invoke('docker:start-engine'),
        stopEngine: () => ipcRenderer.invoke('docker:stop-engine'),
        getEngineStatus: () => ipcRenderer.invoke('docker:get-engine-status'),
        startProject: (projectId, outputDir) =>
            ipcRenderer.invoke('docker:start-project', { projectId, outputDir }),
        stopProject: (projectId) =>
            ipcRenderer.invoke('docker:stop-project', projectId),
        getProjectStatus: (projectId) =>
            ipcRenderer.invoke('docker:get-project-status', projectId),
        getProjectLogs: (projectId, tail) =>
            ipcRenderer.invoke('docker:get-project-logs', { projectId, tail }),
    },

    // Port Allocation (VNC and App preview ports)
    ports: {
        getVncPort: (projectId) => ipcRenderer.invoke('ports:get-vnc-port', projectId),
        getAppPort: (projectId) => ipcRenderer.invoke('ports:get-app-port', projectId),
        getAll: () => ipcRenderer.invoke('ports:get-all'),
    },

    // Engine Control (Code Generation)
    engine: {
        startGeneration: (requirementsPath, outputDir) =>
            ipcRenderer.invoke('engine:start-generation', { requirementsPath, outputDir }),
        getApiUrl: () => ipcRenderer.invoke('engine:get-api-url'),
        // Claude Code Runner (persistent Docker container with VNC)
        claudeRunner: {
            start: (repoPath, options) =>
                ipcRenderer.invoke('engine:start-claude-runner', repoPath, options),
            stop: () =>
                ipcRenderer.invoke('engine:stop-claude-runner'),
            getStatus: () =>
                ipcRenderer.invoke('engine:get-claude-runner-status'),
        },
    },

    // A link from a card in the system's browser (only http/https, checked in main.js)
    openExternal: (url) => ipcRenderer.invoke('app:open-external', url),

    // „Öffnen“ on the card of a result: only the service and the identifier; main.js checks both and forms the target
    ergebnisOeffnen: (dienst, kennung) => ipcRenderer.invoke('app:ergebnis-oeffnen', dienst, kennung),

    // File System Operations
    fs: {
        openFolder: (path) => ipcRenderer.invoke('fs:open-folder', path),
        showInExplorer: (path) => ipcRenderer.invoke('fs:show-in-explorer', path),
    },

    // Projects (Orchestrator API)
    projects: {
        getAll: () => ipcRenderer.invoke('projects:get-all'),
        get: (id) => ipcRenderer.invoke('projects:get', id),
        create: (data) => ipcRenderer.invoke('projects:create', data),
        delete: (id) => ipcRenderer.invoke('projects:delete', id),
        getStatus: (id) => ipcRenderer.invoke('projects:get-status', id),
    },
});

console.log('[Preload] VibeMind API exposed to renderer (with Space Navigation + Hand Gestures + Project Preview + Shuttles + Dashboard + Exploration)');
