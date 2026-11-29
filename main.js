const { app, BrowserWindow, Tray, Menu, screen, nativeImage, nativeTheme, ipcMain, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ---------------------------------------------------------------------------
// Linux: run through XWayland/X11 so the popup can be placed next to the tray.
// (Pure Wayland does not let apps choose where their window appears.)
// Set MAINSAIL_TRAY_WAYLAND=1 to opt out.
// ---------------------------------------------------------------------------
if (process.platform === 'linux' && !process.env.MAINSAIL_TRAY_WAYLAND) {
    app.commandLine.appendSwitch('ozone-platform', 'x11');
}

app.setName('mainsail-tray');

const APP_TITLE = 'Mainsail Tray';
const ICON_FILE = path.join(__dirname, 'vorondesign-dark.png');

// Default configuration (empty = not configured yet -> setup page)
const DEFAULT_URL = '';

// Default popup size (Mainsail's mobile layout fits nicely here)
const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 720;
const MIN_WIDTH = 280;
const MIN_HEIGHT = 400;
const SETTINGS_WIDTH = 600;

// Animation settings
const FADE_DURATION = 25; // ms
const FADE_STEPS = 10;

// Settings file path (~/.config/mainsail-tray/settings.json on Linux)
const SETTINGS_PATH = path.join(app.getPath('userData'), 'settings.json');

// Linux autostart entry
const AUTOSTART_DIR = path.join(os.homedir(), '.config', 'autostart');
const AUTOSTART_FILE = path.join(AUTOSTART_DIR, 'mainsail-tray.desktop');

let tray = null;
let mainWindow = null;
let settingsWindow = null;
let isVisible = false;
let isAnimating = false;
let lastShownAt = 0;
let lastBlurHideAt = 0;

let currentTheme = 'dark';
let startAtLogin = false;
let dashboardUrl = DEFAULT_URL;
let allowResize = false;
let autoHide = true;
let windowWidth = DEFAULT_WIDTH;
let windowHeight = DEFAULT_HEIGHT;
let hotkey = ''; // e.g., 'CommandOrControl+Shift+M'
let position = 'auto'; // auto | top-right | bottom-right | top-left | bottom-left | center | cursor
let zoom = 1.0;

const THEME_BACKGROUNDS = {
    light: '#fafafa',
    medium: '#37474f',
    dark: '#121212'
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function clampSize(w, h) {
    w = Math.round(Number(w)) || DEFAULT_WIDTH;
    h = Math.round(Number(h)) || DEFAULT_HEIGHT;
    return [Math.max(MIN_WIDTH, Math.min(w, 3840)), Math.max(MIN_HEIGHT, Math.min(h, 2160))];
}

function loadSettings() {
    try {
        if (fs.existsSync(SETTINGS_PATH)) {
            const data = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
            currentTheme = data.theme || 'dark';
            startAtLogin = data.startAtLogin !== undefined ? data.startAtLogin : false;
            dashboardUrl = data.dashboardUrl || DEFAULT_URL;
            allowResize = data.allowResize || false;
            [windowWidth, windowHeight] = clampSize(data.windowWidth, data.windowHeight);
            hotkey = data.hotkey || '';
            autoHide = data.autoHide !== undefined ? data.autoHide : true;
            position = data.position || 'auto';
            zoom = Number(data.zoom) || 1.0;
        }
    } catch (e) {
        console.error('Failed to load settings:', e);
    }
}

function saveSettings() {
    try {
        fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify({
            theme: currentTheme,
            startAtLogin,
            dashboardUrl,
            allowResize,
            windowWidth,
            windowHeight,
            hotkey,
            autoHide,
            position,
            zoom
        }, null, 2), 'utf8');
    } catch (e) {
        console.error('Failed to save settings:', e);
    }
}

function normalizeUrl(url) {
    url = (url || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
    return url;
}

function isConfigured() {
    return !!dashboardUrl;
}

// ---------------------------------------------------------------------------
// Hotkey
// ---------------------------------------------------------------------------
function registerHotkey(newHotkey) {
    globalShortcut.unregisterAll();

    if (newHotkey && newHotkey.trim()) {
        try {
            const success = globalShortcut.register(newHotkey, () => toggleWindow());
            if (!success) {
                console.error('[Hotkey] Registration failed for:', newHotkey);
                return false;
            }
            return true;
        } catch (e) {
            console.error('[Hotkey] Invalid hotkey error:', e);
            return false;
        }
    }
    return true;
}

// ---------------------------------------------------------------------------
// Start at login
// ---------------------------------------------------------------------------
function quoteExec(arg) {
    return '"' + String(arg).replace(/(["`$\\])/g, '\\$1') + '"';
}

function applyStartupSetting() {
    if (process.platform !== 'linux') {
        const settings = { openAtLogin: startAtLogin, path: process.execPath };
        if (!app.isPackaged) settings.args = [path.resolve(__dirname)];
        app.setLoginItemSettings(settings);
        return;
    }

    try {
        if (!startAtLogin) {
            if (fs.existsSync(AUTOSTART_FILE)) fs.unlinkSync(AUTOSTART_FILE);
            return;
        }
        let exec;
        if (process.env.APPIMAGE) {
            exec = quoteExec(process.env.APPIMAGE);
        } else if (app.isPackaged) {
            exec = quoteExec(process.execPath);
        } else {
            exec = quoteExec(process.execPath) + ' ' + quoteExec(path.resolve(__dirname));
        }
        const entry = [
            '[Desktop Entry]',
            'Type=Application',
            `Name=${APP_TITLE}`,
            'Comment=Mainsail (Klipper) en la bandeja del sistema',
            `Exec=${exec}`,
            `Icon=${ICON_FILE}`,
            'Terminal=false',
            'X-GNOME-Autostart-enabled=true',
            ''
        ].join('\n');
        fs.mkdirSync(AUTOSTART_DIR, { recursive: true });
        fs.writeFileSync(AUTOSTART_FILE, entry, 'utf8');
    } catch (e) {
        console.error('[Autostart] Failed:', e);
    }
}

// ---------------------------------------------------------------------------
// Theme (local pages + window background; Mainsail keeps its own theme)
// ---------------------------------------------------------------------------
function getEffectiveTheme() {
    if (currentTheme === 'system') {
        return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    }
    return currentTheme;
}

function applyTheme() {
    const effectiveTheme = getEffectiveTheme();
    const bgColor = THEME_BACKGROUNDS[effectiveTheme] || THEME_BACKGROUNDS.dark;

    if (mainWindow) {
        mainWindow.setBackgroundColor(bgColor);
        mainWindow.webContents.send('theme-updated', effectiveTheme);
    }
    if (settingsWindow) {
        settingsWindow.webContents.send('theme-updated', effectiveTheme);
    }
}

// ---------------------------------------------------------------------------
// Single instance: launching the app again toggles the popup.
// (Handy on Wayland: bind a KDE/GNOME shortcut to the launch command.)
// ---------------------------------------------------------------------------
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', (event, argv) => {
        if (argv.includes('--settings')) {
            openSettings();
        } else if (mainWindow) {
            toggleWindow();
        }
    });
}

// ---------------------------------------------------------------------------
// Main popup window
// ---------------------------------------------------------------------------
function loadDashboard() {
    if (!mainWindow) return;
    if (isConfigured()) {
        mainWindow.loadURL(dashboardUrl);
    } else {
        mainWindow.loadFile('setup.html');
    }
}

function createWindow() {
    const bgColor = THEME_BACKGROUNDS[getEffectiveTheme()] || THEME_BACKGROUNDS.dark;

    mainWindow = new BrowserWindow({
        width: windowWidth,
        height: windowHeight,
        useContentSize: true,
        show: false,
        frame: false,
        resizable: allowResize,
        skipTaskbar: true,
        alwaysOnTop: true,
        transparent: false,
        backgroundColor: bgColor,
        minWidth: MIN_WIDTH,
        minHeight: MIN_HEIGHT,
        title: APP_TITLE,
        icon: ICON_FILE,
        webPreferences: {
            // Mainsail is a remote page: no Node access for it.
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    // Save window size when resized with debounce and jitter guard
    let resizeTimeout;
    mainWindow.on('resize', () => {
        if (allowResize && !mainWindow.isMinimized()) {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                const [w, h] = mainWindow.getContentSize();
                if (Math.abs(w - windowWidth) > 2 || Math.abs(h - windowHeight) > 2) {
                    windowWidth = w;
                    windowHeight = h;
                    saveSettings();
                    if (settingsWindow) {
                        settingsWindow.webContents.send('window-resized', { width: w, height: h });
                    }
                }
            }, 500);
        }
    });

    loadDashboard();

    mainWindow.webContents.on('did-finish-load', () => {
        mainWindow.webContents.setZoomFactor(zoom);
        // Hide scrollbar but keep scroll functionality
        mainWindow.webContents.insertCSS('*::-webkit-scrollbar { display: none; }').catch(() => { });
    });

    // Printer unreachable -> friendly page with retry/settings
    mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return; // -3 = aborted (normal on redirects)
        mainWindow.loadFile('setup.html', {
            query: { error: errorDescription || String(errorCode), url: validatedURL || dashboardUrl }
        });
    });

    // Links that open new windows (docs, GitHub, webcam in new tab...) go to the browser
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });

    // Escape hides, Ctrl+R / F5 reloads
    mainWindow.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        if (input.key === 'Escape') {
            hideWindow();
        } else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
            event.preventDefault();
            loadDashboard();
        }
    });

    mainWindow.on('blur', () => {
        if (!autoHide) return;
        // Some Linux window managers send a blur right after showing; ignore it.
        if (Date.now() - lastShownAt < 300) return;
        // Don't hide while the settings window is being used
        if (settingsWindow && settingsWindow.isFocused()) return;
        if (isVisible) lastBlurHideAt = Date.now();
        hideWindow();
    });

    mainWindow.on('close', (event) => {
        if (!app.isQuitting) {
            event.preventDefault();
            hideWindow();
        }
    });
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------
function updateTrayMenu() {
    if (!tray) return;
    const contextMenu = Menu.buildFromTemplate([
        {
            label: 'Mostrar / ocultar Mainsail',
            click: () => toggleWindow()
        },
        {
            label: 'Recargar',
            click: () => loadDashboard()
        },
        {
            label: 'Abrir en el navegador',
            enabled: isConfigured(),
            click: () => shell.openExternal(dashboardUrl)
        },
        { type: 'separator' },
        {
            label: 'Ajustes',
            click: () => openSettings()
        },
        { type: 'separator' },
        {
            label: 'Salir',
            click: () => { app.isQuitting = true; app.quit(); }
        }
    ]);
    tray.setContextMenu(contextMenu);
}

function loadTrayIcon() {
    let img = nativeImage.createFromPath(ICON_FILE);
    if (img.isEmpty()) return createIconImage();
    // Linux trays prefer small square icons
    if (process.platform === 'linux') img = img.resize({ width: 64, height: 64, quality: 'best' });
    else img = img.resize({ width: 32, height: 32, quality: 'best' });
    return img;
}

function createTray() {
    tray = new Tray(loadTrayIcon());
    tray.setToolTip(APP_TITLE);
    tray.on('click', (event, bounds) => {
        // Clicking the tray icon blurs the popup first; don't re-open it straight away.
        if (!isVisible && Date.now() - lastBlurHideAt < 400) return;
        toggleWindow(bounds);
    });
    updateTrayMenu();
}

// Fallback icon: small hexagon if the PNG is missing
function createIconImage() {
    const size = 16;
    const buffer = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const idx = (y * size + x) * 4;
            const dy = Math.abs(y - 7.5);
            const dx = Math.abs(x - 7.5);
            const inside = dy <= 7 && dx <= 6.5 && dx * 0.5 + dy * 0.866 <= 7;
            const stripe = inside && ((x + y) % 6 === 0);
            const v = stripe ? 255 : 30;
            buffer[idx] = v; buffer[idx + 1] = v; buffer[idx + 2] = stripe ? 255 : 220;
            buffer[idx + 3] = inside ? 255 : 0;
        }
    }
    return nativeImage.createFromBuffer(buffer, { width: size, height: size });
}

// ---------------------------------------------------------------------------
// Show / hide
// ---------------------------------------------------------------------------
function toggleWindow(trayBounds) {
    if (isAnimating) return;
    if (isVisible) {
        hideWindow();
    } else {
        showWindow(trayBounds);
    }
}

function computePosition(trayBounds) {
    const [w, h] = mainWindow.getSize();
    const margin = 8;
    const validTray = trayBounds && trayBounds.width > 0 && trayBounds.height > 0;
    const cursor = screen.getCursorScreenPoint();

    const anchor = validTray ? { x: trayBounds.x, y: trayBounds.y } : cursor;
    const display = screen.getDisplayNearestPoint(anchor);
    const wa = display.workArea;
    const b = display.bounds;

    let mode = position;
    let x, y;

    if (mode === 'auto') {
        if (validTray) {
            x = Math.round(trayBounds.x + trayBounds.width / 2 - w / 2);
            y = Math.round(trayBounds.y - h);
            if (y < wa.y) y = trayBounds.y + trayBounds.height;
        } else {
            // Guess the panel side from where the work area is shrunk
            const panelTop = wa.y > b.y;
            const panelLeft = wa.x > b.x && wa.width < b.width && wa.height === b.height;
            mode = (panelTop ? 'top' : 'bottom') + '-' + (panelLeft ? 'left' : 'right');
        }
    }

    switch (mode) {
        case 'top-right': x = wa.x + wa.width - w - margin; y = wa.y + margin; break;
        case 'bottom-right': x = wa.x + wa.width - w - margin; y = wa.y + wa.height - h - margin; break;
        case 'top-left': x = wa.x + margin; y = wa.y + margin; break;
        case 'bottom-left': x = wa.x + margin; y = wa.y + wa.height - h - margin; break;
        case 'center': x = Math.round(wa.x + (wa.width - w) / 2); y = Math.round(wa.y + (wa.height - h) / 2); break;
        case 'cursor': x = Math.round(cursor.x - w / 2); y = Math.round(cursor.y - h / 2); break;
    }

    // Keep inside the work area
    x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w));
    y = Math.max(wa.y, Math.min(y, wa.y + wa.height - h));
    return { x, y };
}

function showWindow(trayBounds) {
    if (!mainWindow || isVisible || isAnimating) return;

    // Re-enforce correct content size before measuring
    mainWindow.setContentSize(windowWidth, windowHeight);
    const { x, y } = computePosition(trayBounds);

    mainWindow.setPosition(x, y, false);
    mainWindow.setOpacity(0);
    mainWindow.show();
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setPosition(x, y, false); // some WMs move it on show
    mainWindow.focus();

    lastShownAt = Date.now();
    isVisible = true;
    isAnimating = true;

    let step = 0;
    const interval = setInterval(() => {
        step++;
        mainWindow.setOpacity(step / FADE_STEPS);
        if (step >= FADE_STEPS) {
            clearInterval(interval);
            mainWindow.setOpacity(1);
            isAnimating = false;
        }
    }, FADE_DURATION / FADE_STEPS);
}

function hideWindow() {
    if (!mainWindow || !isVisible || isAnimating) return;

    isAnimating = true;
    isVisible = false;

    let step = FADE_STEPS;
    const interval = setInterval(() => {
        step--;
        mainWindow.setOpacity(step / FADE_STEPS);
        if (step <= 0) {
            clearInterval(interval);
            mainWindow.setOpacity(0);
            mainWindow.hide();
            isAnimating = false;
        }
    }, FADE_DURATION / FADE_STEPS);
}

nativeTheme.on('updated', () => {
    if (currentTheme === 'system') applyTheme();
});

// ---------------------------------------------------------------------------
// Settings window
// ---------------------------------------------------------------------------
function openSettings() {
    if (settingsWindow) {
        settingsWindow.show();
        settingsWindow.focus();
        return;
    }

    settingsWindow = new BrowserWindow({
        width: SETTINGS_WIDTH,
        height: 560,
        resizable: false,
        minimizable: false,
        maximizable: false,
        alwaysOnTop: true,
        frame: false,
        show: false,
        useContentSize: true,
        title: 'Ajustes - ' + APP_TITLE,
        icon: ICON_FILE,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
        }
    });

    settingsWindow.loadFile('settings.html');
    settingsWindow.center();

    settingsWindow.on('blur', () => {
        if (autoHide) {
            setTimeout(() => {
                if (mainWindow && !mainWindow.isFocused() && (!settingsWindow || !settingsWindow.isFocused())) {
                    hideWindow();
                }
            }, 100);
        }
    });

    settingsWindow.on('closed', () => {
        settingsWindow = null;
    });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('get-settings', () => ({
    dashboardUrl,
    theme: currentTheme,
    effectiveTheme: getEffectiveTheme(),
    startAtLogin,
    allowResize,
    windowWidth,
    windowHeight,
    defaultWidth: DEFAULT_WIDTH,
    defaultHeight: DEFAULT_HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    hotkey,
    autoHide,
    position,
    zoom,
    version: app.getVersion(),
    platform: process.platform
}));

ipcMain.handle('save-settings', (event, settings) => {
    const oldUrl = dashboardUrl;
    let themeChanged = false;

    if (settings.dashboardUrl !== undefined) {
        dashboardUrl = normalizeUrl(settings.dashboardUrl);
    }
    if (settings.theme && settings.theme !== currentTheme) {
        currentTheme = settings.theme;
        themeChanged = true;
    }
    if (settings.startAtLogin !== undefined) {
        startAtLogin = !!settings.startAtLogin;
        applyStartupSetting();
    }
    if (settings.autoHide !== undefined) autoHide = !!settings.autoHide;
    if (settings.position) position = settings.position;
    if (settings.zoom !== undefined) {
        zoom = Math.max(0.5, Math.min(Number(settings.zoom) || 1, 2));
        if (mainWindow) mainWindow.webContents.setZoomFactor(zoom);
    }

    saveSettings();
    updateTrayMenu();
    if (themeChanged) applyTheme();

    if (mainWindow && settings.dashboardUrl !== undefined) {
        const currentPage = mainWindow.webContents.getURL();
        const isOnLocalPage = currentPage.startsWith('file://');
        if (dashboardUrl !== oldUrl || isOnLocalPage) loadDashboard();
    }

    return { dashboardUrl };
});

// Set popup size from the settings window
ipcMain.handle('set-window-size', (event, w, h) => {
    [windowWidth, windowHeight] = clampSize(w, h);
    saveSettings();
    if (mainWindow) {
        mainWindow.setContentSize(windowWidth, windowHeight);
        if (isVisible) {
            const { x, y } = computePosition();
            mainWindow.setPosition(x, y, false);
        }
    }
    return { width: windowWidth, height: windowHeight };
});

ipcMain.handle('restore-window-defaults', () => {
    windowWidth = DEFAULT_WIDTH;
    windowHeight = DEFAULT_HEIGHT;
    saveSettings();
    if (mainWindow) mainWindow.setContentSize(DEFAULT_WIDTH, DEFAULT_HEIGHT);
    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
});

// Show the popup so the person can see the size/zoom they're choosing
ipcMain.handle('preview-window', () => {
    if (!isVisible) showWindow();
    if (settingsWindow) settingsWindow.focus();
});

// Resize settings window to fit content and show it
ipcMain.handle('resize-settings-window', async (event, andShow = false) => {
    if (!settingsWindow) return;
    try {
        const height = await settingsWindow.webContents.executeJavaScript(`
            new Promise(resolve => requestAnimationFrame(() => resolve(document.body.scrollHeight)));
        `);
        const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const maxH = Math.min(900, display.workArea.height - 40);
        settingsWindow.setContentSize(SETTINGS_WIDTH, Math.min(height + 20, maxH));
        if (andShow && !settingsWindow.isVisible()) {
            settingsWindow.center();
            settingsWindow.show();
            settingsWindow.focus();
        }
    } catch (e) { }
});

ipcMain.handle('set-allow-resize', (event, enabled) => {
    allowResize = !!enabled;
    saveSettings();
    if (mainWindow) {
        mainWindow.setResizable(allowResize);
        mainWindow.setContentSize(windowWidth, windowHeight);
    }
    return true;
});

ipcMain.handle('set-hotkey', (event, newHotkey) => {
    const success = registerHotkey(newHotkey);
    if (success) {
        hotkey = newHotkey;
        saveSettings();
    } else {
        registerHotkey(hotkey); // keep the previous one working
    }
    return success;
});

// Check whether a Mainsail/Moonraker server answers at the given address
ipcMain.handle('test-server', async (event, url) => {
    url = normalizeUrl(url);
    if (!url) return { ok: false, message: 'Escribe una dirección' };
    const base = url.replace(/[#?].*$/, '').replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        // Moonraker answers /server/info on the same host Mainsail is served from
        const res = await fetch(base + '/server/info', { signal: controller.signal });
        if (res.ok) {
            const json = await res.json().catch(() => null);
            const state = json && json.result && json.result.klippy_state;
            return { ok: true, message: state ? `Conectado · Klipper: ${state}` : 'Conectado a Moonraker' };
        }
        const page = await fetch(base, { signal: controller.signal });
        return page.ok
            ? { ok: true, message: 'La página responde (Moonraker no detectado)' }
            : { ok: false, message: `El servidor respondió ${page.status}` };
    } catch (e) {
        return { ok: false, message: e.name === 'AbortError' ? 'Sin respuesta (tiempo agotado)' : 'No se pudo conectar' };
    } finally {
        clearTimeout(timer);
    }
});

ipcMain.on('open-settings', () => openSettings());
ipcMain.on('reload-dashboard', () => loadDashboard());

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
app.whenReady().then(() => {
    loadSettings();
    applyStartupSetting();
    createWindow();
    createTray();
    registerHotkey(hotkey);

    if (!isConfigured() || process.argv.includes('--settings')) {
        openSettings();
    }

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => { });
app.on('before-quit', () => {
    globalShortcut.unregisterAll();
    app.isQuitting = true;
});
