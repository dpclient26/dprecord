// ==========================================
// Login Page Logic (CSP-compliant, external script)
// ==========================================

// Initialize theme early (prevents flash of wrong theme)
(function () {
    const saved = localStorage.getItem('dp_theme') || 'light';
    document.documentElement.setAttribute('data-bs-theme', saved);
    document.documentElement.setAttribute('data-theme', saved);
})();

// ==========================================
// Session Check
// ==========================================
function checkExistingSession() {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('timeout') === 'true') {
        sessionStorage.removeItem('ops_portal_token');
        sessionStorage.removeItem('ops_portal_user');
        sessionStorage.removeItem('ops_portal_role');
        sessionStorage.removeItem('ops_portal_display_name');
        sessionStorage.removeItem('ops_portal_avatar');
        sessionStorage.removeItem('ops_portal_records_cache');
        const errorAlert = document.getElementById('errorAlert');
        if (errorAlert) {
            errorAlert.innerText = "Your session has expired. Please sign in again.";
            errorAlert.classList.remove('d-none');
        }
        return;
    }

    // If already logged in, redirect to app
    if (sessionStorage.getItem('ops_portal_token')) {
        window.location.replace('/index');
    }
}

checkExistingSession();
window.addEventListener('pageshow', checkExistingSession);

// ==========================================
// Cloudflare Turnstile State & Renderer
// ==========================================
let turnstileEnabled = false;
let turnstileSiteKey = '';
let turnstileToken = '';
let turnstileWidgetId = null;

function renderTurnstileWidget() {
    if (!turnstileEnabled || !turnstileSiteKey) return;
    const container = document.getElementById('turnstileContainer');
    const widgetEl = document.getElementById('turnstileWidget');
    if (!container || !widgetEl) return;

    container.classList.remove('d-none');

    const tryRender = () => {
        if (!window.turnstile) {
            setTimeout(tryRender, 150);
            return;
        }
        if (turnstileWidgetId !== null) {
            try {
                window.turnstile.remove(turnstileWidgetId);
            } catch { /* ignore */ }
            turnstileWidgetId = null;
        }
        turnstileToken = '';
        const theme = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light';
        turnstileWidgetId = window.turnstile.render('#turnstileWidget', {
            sitekey: turnstileSiteKey,
            theme,
            callback: (token) => {
                turnstileToken = token || '';
            },
            'expired-callback': () => {
                turnstileToken = '';
            },
            'error-callback': () => {
                turnstileToken = '';
            }
        });
    };

    tryRender();
}

function resetTurnstileWidget() {
    turnstileToken = '';
    if (turnstileEnabled && window.turnstile && turnstileWidgetId !== null) {
        try {
            window.turnstile.reset(turnstileWidgetId);
        } catch { /* ignore */ }
    }
}

async function initTurnstile() {
    try {
        const res = await fetch('/api/auth', { method: 'GET' });
        if (!res.ok) return;
        const cfg = await res.json();
        if (cfg && cfg.turnstileEnabled && cfg.siteKey) {
            turnstileEnabled = true;
            turnstileSiteKey = cfg.siteKey;
            renderTurnstileWidget();
        }
    } catch (err) {
        console.warn('Turnstile config fetch skipped:', err);
    }
}

// ==========================================
// Theme Toggle on Login Page
// ==========================================
function initLoginTheme() {
    const saved = localStorage.getItem('dp_theme') || 'light';
    const icon = document.getElementById('themeIcon');
    if (icon) {
        icon.className = saved === 'dark' ? 'bi bi-sun-fill text-warning' : 'bi bi-moon-fill';
    }
    const toggleBtn = document.getElementById('themeToggle');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            const current = document.documentElement.getAttribute('data-bs-theme') || 'light';
            const next = current === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-bs-theme', next);
            document.documentElement.setAttribute('data-theme', next);
            localStorage.setItem('dp_theme', next);
            if (icon) {
                icon.className = next === 'dark' ? 'bi bi-sun-fill text-warning' : 'bi bi-moon-fill';
            }
            if (turnstileEnabled) {
                renderTurnstileWidget();
            }
        });
    }
}

// ==========================================
// Initialization & Form Handler
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    initLoginTheme();
    initTurnstile();

    const form = document.getElementById('loginForm');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const usernameInput = document.getElementById('username');
        const passwordInput = document.getElementById('password');
        const errorAlert = document.getElementById('errorAlert');
        const loginBtn = document.getElementById('loginBtn');

        const username = usernameInput ? usernameInput.value.trim() : '';
        const password = passwordInput ? passwordInput.value : '';

        if (turnstileEnabled && !turnstileToken) {
            errorAlert.innerText = 'Please complete the security verification.';
            errorAlert.classList.remove('d-none');
            return;
        }

        // Show loading state
        loginBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Signing in...';
        loginBtn.disabled = true;
        errorAlert.classList.add('d-none');

        try {
            const payload = { username, password };
            if (turnstileEnabled) {
                payload.turnstileToken = turnstileToken;
            }

            const response = await fetch('/api/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (data.success) {
                sessionStorage.setItem('ops_portal_token', data.token);
                sessionStorage.setItem('ops_portal_user', data.username);
                sessionStorage.setItem('ops_portal_role', data.role || 'user');
                sessionStorage.setItem('ops_portal_display_name', data.displayName || data.username);
                sessionStorage.setItem('ops_portal_avatar', data.avatar || '');
                window.location.replace('/index');
            } else {
                throw new Error(data.error || 'Login failed. Please check your credentials.');
            }
        } catch (error) {
            errorAlert.innerText = error.message;
            errorAlert.classList.remove('d-none');
            resetTurnstileWidget();
        } finally {
            loginBtn.innerHTML = 'Sign In <i class="bi bi-box-arrow-in-right ms-2"></i>';
            loginBtn.disabled = false;
        }
    });
});
