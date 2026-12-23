// ==========================================
// DeG - Data Purity Operations Portal
// Core Application Logic
// ==========================================

const scriptURL = '/api/cfdb';

// Global Application State
let allRecords = [];
let filteredRecords = [];
let currentPage = 1;
const recordsPerPage = 10;
let currentFilter = 'all';
let selectedPerson = 'all';
let searchQuery = '';
let memberAvatars = {};

const DEFAULT_MEMBERS = [
    'Akash Karmegam',
    'Ganesh Velu',
    'Kalaivanan',
    'Mohan',
    'Praveenraj',
    'Swathi'
];

const EXCLUDED_MEMBERS = [
    'Martina Maria Pushpam',
    'Nivas Saravana'
];

// Cache Configuration
const CACHE_KEY = 'ops_portal_records_cache';
const CACHE_TTL = 60 * 1000; // 60 seconds

// Auth Context Helpers
function getCurrentUserRole() {
    return sessionStorage.getItem('ops_portal_role') || 'user';
}

function getCurrentUserDisplayName() {
    return (sessionStorage.getItem('ops_portal_display_name') || sessionStorage.getItem('ops_portal_user') || '').trim();
}

function isCurrentUserAdmin() {
    return getCurrentUserRole() === 'admin';
}

function isCurrentUserRestricted() {
    return getCurrentUserRole() === 'restricted';
}

function canEditRecord(record) {
    if (isCurrentUserAdmin()) return true;
    const owner = ((record && record['Action Taken By']) || '').trim().toLowerCase();
    const displayName = getCurrentUserDisplayName().toLowerCase();
    const username = (sessionStorage.getItem('ops_portal_user') || '').trim().toLowerCase();
    return Boolean(owner && ((displayName && owner === displayName) || (username && owner === username)));
}

// ==========================================
// Live IST Clock & Greeting (Day, Date, 24h Time)
// ==========================================
function getISTGreeting(hour) {
    if (hour >= 5 && hour < 12) return 'Good Morning';
    if (hour >= 12 && hour < 16) return 'Good Afternoon';
    if (hour >= 16 && hour < 21) return 'Good Evening';
    return 'Good Night';
}

function startISTClock() {
    const clockEl = document.getElementById('istClock');
    const greetingEl = document.getElementById('userGreeting');
    if (!clockEl && !greetingEl) return;

    const displayName = getCurrentUserDisplayName() || 'User';
    const adminBadge = isCurrentUserAdmin()
        ? ' <span class="badge bg-primary-subtle text-primary border border-primary-subtle ms-1">Admin</span>'
        : '';

    const update = () => {
        const now = new Date();
        const istHour = parseInt(now.toLocaleString('en-US', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            hour12: false
        }), 10) % 24;

        if (greetingEl) {
            const greeting = getISTGreeting(istHour);
            greetingEl.innerHTML = `<i class="bi bi-sun-fill text-warning me-1"></i> ${greeting}, <span class="text-body-emphasis fw-bold ms-1">${escapeHtml(displayName)}</span>${adminBadge}`;
        }

        if (clockEl) {
            const dayDate = now.toLocaleDateString('en-IN', {
                timeZone: 'Asia/Kolkata',
                weekday: 'short',
                day: '2-digit',
                month: 'short',
                year: 'numeric'
            });
            const timeStr = now.toLocaleTimeString('en-IN', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });
            clockEl.innerHTML = `<i class="bi bi-clock-fill text-primary"></i> <span>${dayDate}</span> <span class="text-body-tertiary">|</span> <span>${timeStr} IST</span>`;
        }
    };
    update();
    setInterval(update, 1000);
}

// ==========================================
// Navbar Profile Avatar & Account Settings
// (Editable Username w/ Availability Check, Password & Photo)
// ==========================================
function isSafeAvatarDataUrl(value) {
    return typeof value === 'string'
        && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value);
}

function renderNavbarAvatar() {
    const avatarEl = document.getElementById('navProfileAvatar');
    if (!avatarEl) return;
    const avatarData = sessionStorage.getItem('ops_portal_avatar') || '';
    if (isSafeAvatarDataUrl(avatarData)) {
        avatarEl.innerHTML = `<img src="${avatarData}" alt="Profile" class="w-100 h-100 rounded-circle object-fit-cover">`;
    } else {
        avatarEl.innerHTML = '<i class="bi bi-person"></i>';
    }
}

function closeAvatarActionMenu() {
    const existing = document.getElementById('dpAvatarActionMenu');
    if (existing) existing.remove();
}

function showAvatarActionMenu(anchorEl, dataUrl, title = 'Profile Picture', options = {}) {
    if (!anchorEl) return;
    const opts = typeof options === 'function' ? { onAccountSettings: options } : (options || {});
    const hasImage = isSafeAvatarDataUrl(dataUrl);
    if (!hasImage && typeof opts.onMessagePerson !== 'function' && typeof opts.onAccountSettings !== 'function') return;

    closeAvatarActionMenu();

    const menu = document.createElement('div');
    menu.id = 'dpAvatarActionMenu';
    menu.className = 'dp-avatar-action-menu shadow-lg';

    if (hasImage) {
        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'dp-avatar-menu-item';
        viewBtn.innerHTML = '<i class="bi bi-arrows-fullscreen me-2"></i>View Image';
        viewBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeAvatarActionMenu();
            openAvatarViewer(dataUrl, title);
        });
        menu.appendChild(viewBtn);
    }

    if (typeof opts.onMessagePerson === 'function') {
        const msgBtn = document.createElement('button');
        msgBtn.type = 'button';
        msgBtn.className = 'dp-avatar-menu-item';
        msgBtn.innerHTML = '<i class="bi bi-chat-dots me-2"></i>Message';
        msgBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeAvatarActionMenu();
            opts.onMessagePerson();
        });
        menu.appendChild(msgBtn);
    }

    if (typeof opts.onAccountSettings === 'function') {
        const settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = 'dp-avatar-menu-item';
        settingsBtn.innerHTML = '<i class="bi bi-person-gear me-2"></i>Account Settings';
        settingsBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeAvatarActionMenu();
            opts.onAccountSettings();
        });
        menu.appendChild(settingsBtn);
    }

    document.body.appendChild(menu);

    const rect = anchorEl.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    let left = rect.left;
    if (left + menuRect.width > window.innerWidth - 12) {
        left = Math.max(12, window.innerWidth - menuRect.width - 12);
    }
    if (top + menuRect.height > window.innerHeight - 12) {
        top = Math.max(12, rect.top - menuRect.height - 6);
    }
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
}

function openAvatarViewer(dataUrl, title = 'Profile Picture') {
    if (!isSafeAvatarDataUrl(dataUrl)) return;
    closeAvatarActionMenu();
    let modalEl = document.getElementById('avatarViewerModal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.id = 'avatarViewerModal';
        modalEl.className = 'modal fade';
        modalEl.tabIndex = -1;
        modalEl.setAttribute('aria-hidden', 'true');
        modalEl.innerHTML = `
            <div class="modal-dialog modal-fullscreen">
                <div class="modal-content dp-fullscreen-viewer">
                    <div class="modal-header border-0 px-4 py-3">
                        <h5 class="modal-title fw-bold text-white" id="avatarViewerTitle"></h5>
                        <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
                    </div>
                    <div class="modal-body d-flex align-items-center justify-content-center p-2 p-md-4 overflow-auto">
                        <img id="avatarViewerImg" src="" alt="Full Profile Picture" class="dp-avatar-viewer-img">
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modalEl);
    }
    const titleEl = document.getElementById('avatarViewerTitle');
    const imgEl = document.getElementById('avatarViewerImg');
    if (titleEl) titleEl.textContent = title;
    if (imgEl) imgEl.src = dataUrl;
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

function resizeImageToAvatarDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const rawDataUrl = reader.result;
            // Preserve original file & quality when within D1 storage budget
            if (typeof rawDataUrl === 'string' && rawDataUrl.length <= 900000 && isSafeAvatarDataUrl(rawDataUrl)) {
                resolve(rawDataUrl);
                return;
            }
            const img = new Image();
            img.onload = () => {
                const maxDim = 1200;
                let w = img.width;
                let h = img.height;
                if (w > maxDim || h > maxDim) {
                    const ratio = Math.min(maxDim / w, maxDim / h);
                    w = Math.round(w * ratio);
                    h = Math.round(h * ratio);
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.92));
            };
            img.onerror = () => reject(new Error('Invalid image file.'));
            img.src = rawDataUrl;
        };
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
    });
}

function setupChangePasswordModal() {
    const openBtn = document.getElementById('changePasswordBtn');
    const navAvatarBtn = document.getElementById('navProfileAvatar');
    const modalEl = document.getElementById('changePasswordModal');
    const form = document.getElementById('changePasswordForm');
    if (!modalEl || !form) return;

    let pendingAvatar = undefined;
    let usernameAvailable = true;
    let checkTimer = null;

    const usernameInput = document.getElementById('cpUsername');
    const feedbackEl = document.getElementById('cpUsernameFeedback');
    const previewEl = document.getElementById('cpAvatarPreview');
    const fileInput = document.getElementById('cpAvatarFile');
    const viewAvatarBtn = document.getElementById('cpViewAvatarBtn');
    const removeAvatarBtn = document.getElementById('cpRemoveAvatarBtn');
    let currentPreviewDataUrl = '';

    const updateAvatarPreview = (dataUrl) => {
        if (!previewEl) return;
        if (isSafeAvatarDataUrl(dataUrl)) {
            currentPreviewDataUrl = dataUrl;
            previewEl.innerHTML = `<img src="${dataUrl}" alt="Preview" class="w-100 h-100 rounded-circle object-fit-cover">`;
            previewEl.style.cursor = 'pointer';
            previewEl.title = 'Click to view original image';
            if (viewAvatarBtn) viewAvatarBtn.classList.remove('d-none');
            if (removeAvatarBtn) removeAvatarBtn.classList.remove('d-none');
        } else {
            currentPreviewDataUrl = '';
            previewEl.innerHTML = '<i class="bi bi-person fs-3"></i>';
            previewEl.style.cursor = 'default';
            previewEl.title = '';
            if (viewAvatarBtn) viewAvatarBtn.classList.add('d-none');
            if (removeAvatarBtn) removeAvatarBtn.classList.add('d-none');
        }
    };

    if (viewAvatarBtn) {
        viewAvatarBtn.addEventListener('click', () => {
            if (currentPreviewDataUrl) {
                openAvatarViewer(currentPreviewDataUrl, getCurrentUserDisplayName() || 'Profile Picture');
            }
        });
    }

    if (previewEl) {
        previewEl.addEventListener('click', (e) => {
            if (currentPreviewDataUrl) {
                e.stopPropagation();
                showAvatarActionMenu(previewEl, currentPreviewDataUrl, getCurrentUserDisplayName() || 'Profile Picture');
            }
        });
    }

    const openModal = () => {
        form.reset();
        pendingAvatar = undefined;
        usernameAvailable = true;
        const currentUsername = sessionStorage.getItem('ops_portal_user') || '';
        const displayInput = document.getElementById('cpDisplayName');
        if (usernameInput) usernameInput.value = currentUsername;
        if (displayInput) displayInput.value = getCurrentUserDisplayName();
        if (feedbackEl) {
            feedbackEl.textContent = '';
            feedbackEl.className = 'form-text small';
        }
        updateAvatarPreview(sessionStorage.getItem('ops_portal_avatar') || '');
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    };

    if (openBtn) openBtn.addEventListener('click', openModal);
    if (navAvatarBtn) {
        navAvatarBtn.style.cursor = 'pointer';
        navAvatarBtn.addEventListener('click', (e) => {
            const avatarData = sessionStorage.getItem('ops_portal_avatar') || '';
            if (isSafeAvatarDataUrl(avatarData) && e.target.closest('img')) {
                e.stopPropagation();
                showAvatarActionMenu(navAvatarBtn, avatarData, getCurrentUserDisplayName() || 'Profile Picture', openModal);
                return;
            }
            openModal();
        });
    }

    const checkUsername = async () => {
        if (!usernameInput || !feedbackEl) return true;
        const candidate = usernameInput.value.trim();
        const currentUsername = sessionStorage.getItem('ops_portal_user') || '';
        if (!candidate || candidate.toLowerCase() === currentUsername.toLowerCase()) {
            feedbackEl.textContent = '';
            feedbackEl.className = 'form-text small';
            usernameAvailable = true;
            return true;
        }
        feedbackEl.textContent = 'Checking availability...';
        feedbackEl.className = 'form-text small text-muted';
        try {
            const res = await fetch('/api/auth', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + (sessionStorage.getItem('ops_portal_token') || '')
                },
                body: JSON.stringify({ action: 'check_username', username: candidate })
            });
            const data = await res.json();
            usernameAvailable = Boolean(data.available);
            feedbackEl.textContent = data.message || '';
            feedbackEl.className = `form-text small ${usernameAvailable ? 'text-success' : 'text-danger'}`;
            return usernameAvailable;
        } catch {
            return true;
        }
    };

    if (usernameInput) {
        usernameInput.addEventListener('input', () => {
            clearTimeout(checkTimer);
            checkTimer = setTimeout(checkUsername, 400);
        });
        usernameInput.addEventListener('blur', checkUsername);
    }

    if (fileInput) {
        fileInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                pendingAvatar = await resizeImageToAvatarDataUrl(file);
                updateAvatarPreview(pendingAvatar);
            } catch (err) {
                showToast(err.message, 'error');
            }
        });
    }

    if (removeAvatarBtn) {
        removeAvatarBtn.addEventListener('click', () => {
            pendingAvatar = '';
            if (fileInput) fileInput.value = '';
            updateAvatarPreview('');
        });
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = document.getElementById('cpSaveBtn');
        const origHtml = saveBtn ? saveBtn.innerHTML : 'Save Changes';
        const newUsername = usernameInput ? usernameInput.value.trim() : '';
        const currentPassword = document.getElementById('cpCurrentPassword')?.value || '';
        const newPassword = document.getElementById('cpNewPassword')?.value || '';
        const confirmPassword = document.getElementById('cpConfirmPassword')?.value || '';

        if (newPassword && newPassword !== confirmPassword) {
            showToast('New password and confirmation do not match.', 'warning');
            return;
        }

        if (!usernameAvailable) {
            showToast('Please choose an available username.', 'warning');
            return;
        }

        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Saving...';
        }

        try {
            const payload = {
                action: 'update_profile',
                newUsername,
                currentPassword,
                newPassword
            };
            if (pendingAvatar !== undefined) {
                payload.avatar = pendingAvatar;
            }

            const response = await fetch('/api/auth', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + (sessionStorage.getItem('ops_portal_token') || '')
                },
                body: JSON.stringify(payload)
            });
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error || 'Failed to update account settings.');
            }
            if (data.token) sessionStorage.setItem('ops_portal_token', data.token);
            if (data.username) sessionStorage.setItem('ops_portal_user', data.username);
            if (Object.prototype.hasOwnProperty.call(data, 'avatar')) {
                sessionStorage.setItem('ops_portal_avatar', data.avatar || '');
                renderNavbarAvatar();
                const ownerKey = getCurrentUserDisplayName().toLowerCase();
                if (ownerKey) {
                    if (data.avatar) {
                        memberAvatars[ownerKey] = data.avatar;
                    } else {
                        delete memberAvatars[ownerKey];
                    }
                    if (document.getElementById('personBadgesContainer')) renderPersonBadges();
                    if (document.getElementById('tableBody')) renderTable();
                }
            }
            showToast(data.message || 'Account settings updated!', 'success');
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
            form.reset();
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = origHtml;
            }
        }
    });
}

// ==========================================
// Toast Notification Utility (Non-blocking)
// ==========================================
function showToast(message, type = 'info', duration = 3500) {
    let container = document.getElementById('toastContainer');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toastContainer';
        container.className = 'toast-container';
        container.setAttribute('aria-live', 'polite');
        container.setAttribute('aria-atomic', 'true');
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast-notification toast-${type}`;

    let iconClass = 'bi-info-circle-fill';
    if (type === 'success') iconClass = 'bi-check-circle-fill';
    else if (type === 'error') iconClass = 'bi-exclamation-triangle-fill';
    else if (type === 'warning') iconClass = 'bi-exclamation-circle-fill';

    toast.innerHTML = `<i class="bi ${iconClass} me-2"></i><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-10px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// ==========================================
// Theme (Dark / Light Mode) Management
// ==========================================
function initTheme() {
    const currentTheme = localStorage.getItem('dp_theme') || 'light';
    applyTheme(currentTheme);

    const themeToggleBtn = document.getElementById('themeToggle');
    if (themeToggleBtn) {
        themeToggleBtn.addEventListener('click', () => {
            const activeTheme = document.documentElement.getAttribute('data-bs-theme') || 'light';
            const newTheme = activeTheme === 'dark' ? 'light' : 'dark';
            applyTheme(newTheme);
        });
    }
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-bs-theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('dp_theme', theme);

    const icon = document.getElementById('themeIcon');
    if (icon) {
        if (theme === 'dark') {
            icon.className = 'bi bi-sun-fill text-warning';
        } else {
            icon.className = 'bi bi-moon-fill';
        }
    }

    // Redraw pie chart if present on page to adapt colors/contrast
    if (document.getElementById('statusPieChart')) {
        const isFiltered = currentFilter !== 'all' || searchQuery || selectedPerson !== 'all';
        const sourceData = isFiltered ? filteredRecords : allRecords;
        drawStatusPieChart(sourceData);
    }
}

// ==========================================
// Lifecycle Entry Point
// ==========================================
document.addEventListener('click', (e) => {
    if (!e.target.closest('#dpAvatarActionMenu')) {
        closeAvatarActionMenu();
    }
    if (!e.target.closest('#dpMsgContextMenu')) {
        closeMsgContextMenu();
    }
});

document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    startISTClock();
    renderNavbarAvatar();
    setupChangePasswordModal();
    fetchMemberAvatars();
    initChatMessaging();

    // Attach global logout button listeners (replaces inline onclick for CSP)
    document.querySelectorAll('.logout-btn, #logoutBtn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            logout();
        });
    });

    const tableBody = document.getElementById('tableBody');
    if (tableBody) {
        loadFromCacheOrFetch();
        setupFilters();
        setupBadgeFilters();
        setupSearch();
        setupDownloadButton();
        setupTableDelegation();
        setupPersonFilterListeners();
    }

    const form = document.getElementById('requestForm');
    if (form) {
        setupFormLogic(form);
    }

    // Display logged-in user name & role badge
    const displayName = getCurrentUserDisplayName();
    const userDisplay = document.getElementById('currentUserDisplay');
    if (displayName && userDisplay) {
        if (isCurrentUserAdmin()) {
            userDisplay.innerHTML = `${escapeHtml(displayName)} <span class="badge bg-primary-subtle text-primary border border-primary-subtle ms-1">Admin</span>`;
        } else {
            userDisplay.innerText = displayName;
        }
    }

    // Show admin-only navigation links
    if (isCurrentUserAdmin()) {
        document.querySelectorAll('.admin-only-nav').forEach(el => {
            el.classList.remove('d-none');
        });
    }
});

// ==========================================
// Cache Helpers (Stale-While-Revalidate)
// ==========================================
function saveToCache(data) {
    try {
        const payload = { data: data, timestamp: Date.now() };
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    } catch (e) {
        console.warn('SessionStorage cache quota exceeded:', e);
    }
}

function getFromCache() {
    try {
        const raw = sessionStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const payload = JSON.parse(raw);
        if (Date.now() - payload.timestamp > CACHE_TTL) return null;
        return payload.data;
    } catch (e) {
        return null;
    }
}

function clearCache() {
    sessionStorage.removeItem(CACHE_KEY);
}

// ==========================================
// Smart Fetch with Token & Retry
// ==========================================
async function fetchWithRetry(url, options = {}, retries = 3, delay = 500) {
    const token = sessionStorage.getItem('ops_portal_token') || '';
    const headers = {
        ...(options.headers || {}),
        'Authorization': 'Bearer ' + token
    };

    const mergedOptions = { ...options, headers };

    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const response = await fetch(url, mergedOptions);

            if (response.status === 401) {
                sessionStorage.removeItem('ops_portal_token');
                sessionStorage.removeItem('ops_portal_user');
                sessionStorage.removeItem('ops_portal_role');
                sessionStorage.removeItem('ops_portal_display_name');
                sessionStorage.removeItem(CACHE_KEY);
                window.location.replace('/login?timeout=true');
                return null;
            }

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            return await response.json();
        } catch (error) {
            if (attempt === retries) throw error;
            await new Promise(r => setTimeout(r, delay * attempt));
        }
    }
}

// ==========================================
// Data Fetching & Caching
// ==========================================
async function loadFromCacheOrFetch() {
    const tableBody = document.getElementById('tableBody');
    const cached = getFromCache();

    if (cached && Array.isArray(cached) && cached.length >= 0) {
        allRecords = [...cached];
        renderPersonBadges();
        updateStats();
        applyFiltersAndRender();
        // Background silent refresh
        fetchAndRenderRecords(true);
    } else {
        if (tableBody) {
            tableBody.innerHTML = `<tr><td colspan="10" class="text-center py-4"><div class="spinner-border text-primary" role="status"></div><br><span class="text-muted small mt-2 d-inline-block">Loading records...</span></td></tr>`;
        }
        fetchAndRenderRecords(false);
    }
}

async function fetchAndRenderRecords(isBackgroundRefresh = false) {
    try {
        const data = await fetchWithRetry(scriptURL + '?action=get', {}, 3, 500);
        if (!data) return;

        saveToCache(data);

        // Avoid re-rendering if background refresh data hasn't changed
        // Lightweight comparison: check length and sample a few records instead of full JSON.stringify
        if (isBackgroundRefresh && data.length === allRecords.length) {
            let same = true;
            const sampleIndices = [0, Math.floor(data.length / 2), data.length - 1];
            for (const idx of sampleIndices) {
                if (idx >= 0 && idx < data.length) {
                    if (JSON.stringify(data[idx]) !== JSON.stringify(allRecords[idx])) {
                        same = false;
                        break;
                    }
                }
            }
            if (same) return;
        }

        allRecords = [...data];
        renderPersonBadges();
        updateStats();
        applyFiltersAndRender();
    } catch (error) {
        console.error('Error fetching records:', error);
        if (!isBackgroundRefresh || allRecords.length === 0) {
            const tableBody = document.getElementById('tableBody');
            if (tableBody) {
                tableBody.innerHTML = `
                    <tr><td colspan="10" class="text-center py-4 text-danger">
                        <i class="bi bi-exclamation-triangle me-2"></i>Unable to load records. Please check your connection.
                        <br><button type="button" class="btn btn-sm btn-outline-primary mt-2 retry-fetch-btn">
                            <i class="bi bi-arrow-clockwise me-1"></i> Retry
                        </button>
                    </td></tr>
                `;
            }
        }
    }
}

// ==========================================
// Member Avatars (Team Summary & Table)
// ==========================================
async function fetchMemberAvatars() {
    try {
        const data = await fetchWithRetry(scriptURL + '?action=avatars', {}, 2, 400);
        if (data && data.avatars && typeof data.avatars === 'object') {
            memberAvatars = data.avatars;
            if (document.getElementById('personBadgesContainer')) renderPersonBadges();
            if (document.getElementById('tableBody') && allRecords.length > 0) renderTable();
            if (document.getElementById('chatContactsList')) renderChatContacts();
        }
    } catch (err) {
        console.warn('Could not load member avatars:', err);
    }
}

function renderAvatarContent(name, initials) {
    const key = (name || '').trim().toLowerCase();
    const avatarUrl = memberAvatars[key];
    if (isSafeAvatarDataUrl(avatarUrl)) {
        return `<img src="${avatarUrl}" alt="${escapeHtml(name)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;">`;
    }
    return initials;
}

// ==========================================
// Dynamic Stats & Canvas Pie Chart
// ==========================================
// When useFiltered is true, stats and pie chart reflect filteredRecords (search/filter active)
function updateStats(useFiltered = false) {
    const isFiltered = currentFilter !== 'all' || searchQuery || selectedPerson !== 'all';
    const sourceData = (useFiltered || isFiltered) ? filteredRecords : allRecords;
    const counts = { Completed: 0, 'In Progress': 0, Pending: 0 };
    sourceData.forEach(r => {
        if (r['Status'] in counts) counts[r['Status']]++;
    });

    const totalEl = document.getElementById('totalCount');
    const compEl = document.getElementById('completedCount');
    const progEl = document.getElementById('inProgressCount');
    const pendEl = document.getElementById('pendingCount');

    if (totalEl) totalEl.innerText = sourceData.length;
    if (compEl) compEl.innerText = counts.Completed;
    if (progEl) progEl.innerText = counts['In Progress'];
    if (pendEl) pendEl.innerText = counts.Pending;

    const scopeBadge = document.getElementById('statusScopeBadge');
    if (scopeBadge) {
        if (selectedPerson !== 'all') {
            scopeBadge.innerText = `${selectedPerson}'s Requests`;
        } else if (currentFilter !== 'all' || searchQuery) {
            scopeBadge.innerText = 'Filtered';
        } else {
            scopeBadge.innerText = 'All Requests';
        }
    }

    drawStatusPieChart(sourceData);
}

// ==========================================
// Team Workload: "Action Taken By" Analytics
// ==========================================
function getMembersList() {
    if (isCurrentUserRestricted()) {
        const selfName = getCurrentUserDisplayName();
        return selfName ? [selfName] : [];
    }
    const excluded = new Set(EXCLUDED_MEMBERS.map(m => m.toLowerCase()));
    const set = new Set(DEFAULT_MEMBERS);
    allRecords.forEach(r => {
        const name = (r['Action Taken By'] || '').trim();
        if (name && name !== 'Unknown' && name !== '-' && name !== 'N/A' && !excluded.has(name.toLowerCase())) {
            set.add(name);
        }
    });
    return Array.from(set).filter(name => !excluded.has(name.toLowerCase())).sort((a, b) => a.localeCompare(b));
}

function getThemeIndex(name, index) {
    if (typeof index === 'number' && index >= 0) {
        return index % 12;
    }
    const members = getMembersList();
    const idx = members.findIndex(m => m.toLowerCase() === (name || '').toLowerCase());
    if (idx >= 0) {
        return idx % 12;
    }
    let hash = 0;
    for (let i = 0; i < (name || '').length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return Math.abs(hash) % 12;
}

function renderPersonBadges() {
    const container = document.getElementById('personBadgesContainer');
    if (!container) return;

    const members = getMembersList();
    const isRestricted = isCurrentUserRestricted();
    const teamMemberCountBadge = document.getElementById('teamMemberCountBadge');
    if (teamMemberCountBadge) {
        teamMemberCountBadge.innerText = isRestricted ? 'My Summary' : `${members.length} Members`;
    }

    // Tally total requests per member across loaded records
    const counts = {};
    members.forEach(name => {
        counts[name] = 0;
    });

    allRecords.forEach(r => {
        const name = (r['Action Taken By'] || '').trim();
        if (name in counts) {
            counts[name]++;
        } else if (!isRestricted && name && name !== 'Unknown' && name !== '-' && name !== 'N/A') {
            counts[name] = (counts[name] || 0) + 1;
        }
    });

    const totalDatabaseRecords = allRecords.length || 1;
    const fragment = document.createDocumentFragment();

    // 1. "All Members" Executive Master Card (hidden for restricted users)
    if (!isRestricted) {
        const allChip = document.createElement('div');
        const isAllActive = selectedPerson === 'all';
        allChip.className = `team-member-card team-card-all ${isAllActive ? 'active' : ''}`;
        allChip.setAttribute('data-person', 'all');
        allChip.setAttribute('role', 'button');
        allChip.setAttribute('tabindex', '0');
        allChip.setAttribute('title', `Click to view all requests across all members (${allRecords.length} total requests)`);
        allChip.innerHTML = `
            <div class="team-card-top">
                <div class="team-avatar team-avatar-all">
                    <i class="bi bi-people-fill"></i>
                </div>
                <div class="team-info">
                    <span class="team-name">All Team Members</span>
                    <span class="team-role">${members.length} Active Members</span>
                </div>
                <div class="team-stat-badge">
                    <span class="team-count" id="allPersonsCount">${allRecords.length}</span>
                    <span class="team-count-unit">Total</span>
                </div>
            </div>
            <div class="team-card-active-indicator">
                <i class="bi bi-check-circle-fill"></i> Showing All Records
            </div>
        `;
        fragment.appendChild(allChip);
    }

    // 2. Individual Executive Member Cards (each person gets a distinct dynamic color theme)
    members.forEach((member, index) => {
        const count = counts[member] || 0;
        const initials = escapeHtml(member.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase());
        const isSelected = selectedPerson.toLowerCase() === member.toLowerCase();
        const isCurrentUser = !isCurrentUserAdmin() && getCurrentUserDisplayName().toLowerCase() === member.toLowerCase();
        const themeIndex = getThemeIndex(member, index);

        const card = document.createElement('div');
        card.className = `team-member-card avatar-theme-${themeIndex} ${isSelected ? 'active' : ''}`;
        card.setAttribute('data-person', member);
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.setAttribute('title', isSelected ? `${escapeHtml(member)} (${count} total requests - click to show all)` : `Click to view count & requests for ${escapeHtml(member)}`);

        const youBadge = isCurrentUser
            ? `<span class="badge bg-success-subtle text-success border border-success-subtle rounded-pill ms-1" style="font-size: 0.65rem;">You</span>`
            : '';

        card.innerHTML = `
            <div class="team-card-top">
                <div class="team-avatar">${renderAvatarContent(member, initials)}</div>
                <div class="team-info">
                    <span class="team-name" title="${escapeHtml(member)}">${escapeHtml(member)}${youBadge}</span>
                </div>
                <div class="team-stat-badge team-stat-individual">
                    <span class="team-count">${count}</span>
                    <span class="team-count-unit">${count === 1 ? 'req' : 'reqs'}</span>
                </div>
                <div class="team-click-prompt">
                    <span class="badge bg-body-secondary text-secondary border border-secondary-subtle rounded-pill px-2 py-1 small fw-normal">
                        <i class="bi bi-eye me-1"></i>View
                    </span>
                </div>
            </div>
            <div class="team-card-active-indicator">
                <i class="bi bi-check-circle-fill"></i> Showing ${count} ${count === 1 ? 'Request' : 'Requests'}
            </div>
        `;
        fragment.appendChild(card);
    });

    container.innerHTML = '';
    container.appendChild(fragment);

    updatePersonChipsActiveState();
}

function updatePersonChipsActiveState() {
    const container = document.getElementById('personBadgesContainer');
    if (container) {
        container.querySelectorAll('.team-member-card, .person-chip').forEach(chip => {
            const person = chip.getAttribute('data-person');
            if (person === 'all') {
                chip.classList.toggle('active', selectedPerson === 'all');
            } else {
                const isSelected = selectedPerson.toLowerCase() === person.toLowerCase();
                chip.classList.toggle('active', isSelected);
                const countBadge = chip.querySelector('.team-count');
                const count = countBadge ? countBadge.innerText : '';
                chip.setAttribute('title', isSelected ? `${person} (${count} requests - click to show all)` : `Click to view count & requests for ${person}`);
            }
        });
    }

    // Toggle active filter indicators & banner
    const clearBtn = document.getElementById('clearPersonFilterBtn');
    const banner = document.getElementById('activePersonFilterBanner');
    const bannerName = document.getElementById('activePersonFilterName');
    const bannerCount = document.getElementById('activePersonFilterCount');

    if (selectedPerson !== 'all') {
        if (clearBtn) clearBtn.classList.remove('d-none');
        if (banner) banner.classList.remove('d-none');
        if (bannerName) bannerName.innerText = selectedPerson;
        if (bannerCount) bannerCount.innerText = `${filteredRecords.length} requests`;
    } else {
        if (clearBtn) clearBtn.classList.add('d-none');
        if (banner) banner.classList.add('d-none');
    }
}

function selectPersonFilter(personName) {
    if (!personName || personName === 'all' || selectedPerson.toLowerCase() === personName.toLowerCase()) {
        selectedPerson = 'all';
    } else {
        selectedPerson = personName;
    }
    currentPage = 1;
    applyFiltersAndRender();
}

function setupPersonFilterListeners() {
    const container = document.getElementById('personBadgesContainer');
    if (container) {
        container.addEventListener('click', (e) => {
            const avatarImg = e.target.closest('.team-avatar img');
            if (avatarImg) {
                e.preventDefault();
                e.stopPropagation();
                const chip = avatarImg.closest('.team-member-card, .person-chip');
                const person = chip ? chip.getAttribute('data-person') : 'Profile Picture';
                const isSelf = person && person.toLowerCase() === getCurrentUserDisplayName().toLowerCase();
                showAvatarActionMenu(avatarImg, avatarImg.src, person || 'Profile Picture', {
                    onMessagePerson: (!isSelf && person && person !== 'all') ? () => openChatInbox(person) : null
                });
                return;
            }

            const chip = e.target.closest('.team-member-card, .person-chip');
            if (chip) {
                const person = chip.getAttribute('data-person');
                selectPersonFilter(person);
            }
        });

        container.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                const chip = e.target.closest('.team-member-card, .person-chip');
                if (chip) {
                    e.preventDefault();
                    const person = chip.getAttribute('data-person');
                    selectPersonFilter(person);
                }
            }
        });
    }

    const clearBtn = document.getElementById('clearPersonFilterBtn');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            selectPersonFilter('all');
        });
    }

    const dismissBtn = document.getElementById('dismissPersonFilterBtn');
    if (dismissBtn) {
        dismissBtn.addEventListener('click', () => {
            selectPersonFilter('all');
        });
    }

    const refreshBtn = document.getElementById('refreshDataBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            clearCache();
            const icon = refreshBtn.querySelector('i');
            if (icon) icon.classList.add('spin-animation');
            Promise.all([fetchMemberAvatars(), fetchAndRenderRecords(false)]).finally(() => {
                if (icon) icon.classList.remove('spin-animation');
                showToast('Records refreshed from database!', 'success');
            });
        });
    }
}

function drawStatusPieChart(sourceData) {
    const canvas = document.getElementById('statusPieChart');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Use provided data or fall back to allRecords
    const data = sourceData || allRecords;

    const dpr = window.devicePixelRatio || 1;
    const displaySize = 130;

    if (canvas.width !== displaySize * dpr || canvas.height !== displaySize * dpr) {
        canvas.width = displaySize * dpr;
        canvas.height = displaySize * dpr;
        canvas.style.width = displaySize + 'px';
        canvas.style.height = displaySize + 'px';
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, displaySize, displaySize);

    const counts = { Completed: 0, 'In Progress': 0, Pending: 0 };
    data.forEach(r => {
        if (r['Status'] in counts) counts[r['Status']]++;
    });

    const total = data.length;
    const isDark = document.documentElement.getAttribute('data-bs-theme') === 'dark';

    const centerX = displaySize / 2;
    const centerY = displaySize / 2;
    const radius = 54;
    const innerRadius = 38;

    if (total === 0) {
        // Draw subtle ring for empty state
        ctx.beginPath();
        ctx.arc(centerX, centerY, (radius + innerRadius) / 2, 0, 2 * Math.PI);
        ctx.strokeStyle = isDark ? '#30363d' : '#e9ecef';
        ctx.lineWidth = radius - innerRadius;
        ctx.stroke();

        ctx.fillStyle = isDark ? '#8b949e' : '#adb5bd';
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No Data', centerX, centerY);
        ctx.restore();
        return;
    }

    const segments = [
        { label: 'Completed', count: counts.Completed, color: isDark ? '#20c997' : '#198754' },
        { label: 'In Progress', count: counts['In Progress'], color: isDark ? '#38bdf8' : '#0d6efd' },
        { label: 'Pending', count: counts.Pending, color: isDark ? '#f87171' : '#dc3545' }
    ];

    let startAngle = -Math.PI / 2;

    segments.forEach(segment => {
        if (segment.count <= 0) return;
        const sliceAngle = (segment.count / total) * 2 * Math.PI;
        const endAngle = startAngle + sliceAngle;

        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, startAngle, endAngle);
        ctx.arc(centerX, centerY, innerRadius, endAngle, startAngle, true);
        ctx.closePath();

        ctx.fillStyle = segment.color;
        ctx.fill();

        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isDark ? '#212529' : '#ffffff';
        ctx.stroke();

        startAngle = endAngle;
    });

    // Donut Center Text
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = isDark ? '#f0f6fc' : '#212529';
    ctx.font = 'bold 18px Inter, system-ui, sans-serif';
    ctx.fillText(total.toString(), centerX, centerY - 6);

    ctx.fillStyle = isDark ? '#8b949e' : '#6c757d';
    ctx.font = '600 9px Inter, system-ui, sans-serif';
    ctx.fillText('TOTAL', centerX, centerY + 11);

    ctx.restore();
}

// ==========================================
// Filtering, Searching, & Rendering
// ==========================================
function applyFiltersAndRender() {
    let result = [...allRecords];

    // 1. Status Filter
    if (currentFilter !== 'all') {
        result = result.filter(r => r['Status'] === currentFilter);
    }

    // 2. Person Filter (Action Taken By)
    if (selectedPerson !== 'all') {
        const target = selectedPerson.trim().toLowerCase();
        result = result.filter(r => {
            const actionBy = (r['Action Taken By'] || '').trim().toLowerCase();
            return actionBy === target;
        });
    }

    // 3. Search Query Filter
    if (searchQuery) {
        const query = searchQuery.toLowerCase();
        result = result.filter(r => {
            const rowString = Object.values(r).join(' ').toLowerCase();
            return rowString.includes(query);
        });
    }

    filteredRecords = result;

    const maxPage = Math.ceil(filteredRecords.length / recordsPerPage) || 1;
    if (currentPage > maxPage) {
        currentPage = 1;
    }

    // Update stats, pie chart, person chips state
    const isFiltered = currentFilter !== 'all' || searchQuery || selectedPerson !== 'all';
    updateStats(!!isFiltered);
    updatePersonChipsActiveState();

    renderTable();
    renderPagination();
}

// XSS Sanitizer: Pure string-based HTML entity encoding (no DOM allocation)
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderTable() {
    const tableBody = document.getElementById('tableBody');
    if (!tableBody) return;
    tableBody.innerHTML = '';

    if (filteredRecords.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="10" class="text-center py-4 text-muted">No records found matching your criteria.</td></tr>`;
        return;
    }

    const startIndex = (currentPage - 1) * recordsPerPage;
    const endIndex = startIndex + recordsPerPage;
    const paginatedData = filteredRecords.slice(startIndex, endIndex);

    // High performance DOM batch insertion via DocumentFragment
    const fragment = document.createDocumentFragment();

    paginatedData.forEach((row, index) => {
        let reqDate = row['Request Date'] || 'N/A';
        if (reqDate && reqDate.includes('-')) {
            const dateObj = new Date(reqDate);
            if (!isNaN(dateObj.getTime())) {
                reqDate = dateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
            }
        }

        const rawActionBy = row['Action Taken By'] || 'Unknown';
        const actionBy = escapeHtml(rawActionBy);
        const initials = escapeHtml(rawActionBy.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase());

        const rawProblem = row['Problem Statement / Objective'] || 'N/A';
        const problem = escapeHtml(rawProblem);
        const shortProblem = escapeHtml(rawProblem.length > 30 ? rawProblem.substring(0, 30) + '...' : rawProblem);

        const rawId = row['Reference Number/Ticket Number'] || '';
        const displayId = escapeHtml(rawId ? rawId : 'N/A');

        const receivedCount = row['Received Count'] || '-';
        const formattedCount = escapeHtml(
            (receivedCount !== '-' && !isNaN(receivedCount) && String(receivedCount).trim() !== '')
                ? Number(receivedCount).toLocaleString()
                : String(receivedCount)
        );

        const status = row['Status'] || 'Pending';
        let statusBadge = '';
        if (status === 'Completed') {
            statusBadge = `<span class="badge bg-success-subtle text-success border border-success px-2 py-1">Completed</span>`;
        } else if (status === 'In Progress') {
            statusBadge = `<span class="badge bg-primary-subtle text-primary border border-primary px-2 py-1">In Progress</span>`;
        } else {
            statusBadge = `<span class="badge bg-danger-subtle text-danger border border-danger px-2 py-1">Pending</span>`;
        }

        const isOwner = canEditRecord(row);
        const editAction = rawId
            ? (isOwner
                ? `<a href="/index?edit=${encodeURIComponent(rawId)}" class="text-primary fw-semibold text-decoration-none action-btn"><i class="bi bi-pencil-square me-1"></i>Edit</a>`
                : `<a href="/index?edit=${encodeURIComponent(rawId)}&readonly=true" class="text-secondary fw-semibold text-decoration-none action-btn"><i class="bi bi-eye me-1"></i>View</a>`)
            : `<button type="button" class="btn btn-link p-0 text-muted fw-semibold text-decoration-none missing-id-btn">Edit</button>`;

        const department = escapeHtml(row['Requested Department'] || 'N/A');
        const letterRef = escapeHtml(row['Letter / Email Reference'] || '-');
        const sharedMode = escapeHtml(row['Result Shared Mode'] || '-');

        const tr = document.createElement('tr');
        tr.className = 'animate-row';
        tr.style.animationDelay = `${Math.min(index * 0.05, 0.4)}s`;

        tr.innerHTML = `
            <td class="px-4 ${rawId ? 'text-primary' : 'text-muted'} fw-semibold">${displayId}</td>
            <td class="fw-semibold">${department}</td>
            <td>${reqDate}</td>
            <td class="text-muted">${letterRef}</td>
            <td class="action-by-cell" data-person="${actionBy}" title="Click to filter by ${actionBy}">
                <span class="team-avatar-mini avatar-theme-${getThemeIndex(rawActionBy)} me-2">${renderAvatarContent(rawActionBy, initials)}</span>
                <span class="action-by-name fw-medium">${actionBy}</span>
            </td>
            <td class="text-truncate" style="max-width: 200px;" title="${problem}">${shortProblem}</td>
            <td class="text-muted">${formattedCount}</td>
            <td class="text-muted">${sharedMode}</td>
            <td>${statusBadge}</td>
            <td class="text-end px-4">${editAction}</td>
        `;
        fragment.appendChild(tr);
    });

    tableBody.appendChild(fragment);
}

// Table Event Delegation (CSP Safe: no inline onclick handlers)
function setupTableDelegation() {
    const tableBody = document.getElementById('tableBody');
    if (!tableBody) return;

    tableBody.addEventListener('click', (e) => {
        const retryBtn = e.target.closest('.retry-fetch-btn');
        if (retryBtn) {
            e.preventDefault();
            loadFromCacheOrFetch();
            return;
        }

        const missingIdBtn = e.target.closest('.missing-id-btn');
        if (missingIdBtn) {
            e.preventDefault();
            showToast('Cannot edit: Missing Reference Number.', 'warning');
            return;
        }

        const avatarImg = e.target.closest('.team-avatar-mini img');
        if (avatarImg) {
            e.preventDefault();
            e.stopPropagation();
            const cell = avatarImg.closest('.action-by-cell');
            const person = cell ? cell.getAttribute('data-person') : 'Profile Picture';
            const isSelf = person && person.toLowerCase() === getCurrentUserDisplayName().toLowerCase();
            showAvatarActionMenu(avatarImg, avatarImg.src, person || 'Profile Picture', {
                onMessagePerson: (!isSelf && person && person !== 'Unknown' && person !== 'N/A') ? () => openChatInbox(person) : null
            });
            return;
        }

        const actionByCell = e.target.closest('.action-by-cell');
        if (actionByCell) {
            e.preventDefault();
            const person = actionByCell.getAttribute('data-person');
            if (person && person !== 'Unknown' && person !== 'N/A') {
                selectPersonFilter(person);
            }
            return;
        }
    });
}

// ==========================================
// UI Controls (Filters, Badges, Search, Pagination)
// ==========================================
function setupFilters() {
    const filterGroup = document.getElementById('filterGroup');
    if (!filterGroup) return;

    filterGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (btn) {
            filterGroup.querySelectorAll('button').forEach(b => {
                b.classList.remove('active', 'fw-semibold');
            });
            btn.classList.add('active', 'fw-semibold');

            currentFilter = btn.getAttribute('data-filter') || 'all';
            currentPage = 1;
            applyFiltersAndRender();
        }
    });
}

// Interactive Dynamic Stats Badges: Clicking a badge filters table
function setupBadgeFilters() {
    document.querySelectorAll('.stat-badge[data-filter]').forEach(badge => {
        badge.style.cursor = 'pointer';
        badge.addEventListener('click', () => {
            const filterValue = badge.getAttribute('data-filter');
            if (!filterValue) return;

            // Sync with filterGroup buttons
            const filterGroup = document.getElementById('filterGroup');
            if (filterGroup) {
                const targetBtn = filterGroup.querySelector(`button[data-filter="${filterValue}"]`);
                if (targetBtn) {
                    targetBtn.click();
                    return;
                }
            }

            currentFilter = filterValue;
            currentPage = 1;
            applyFiltersAndRender();
        });
    });
}

function setupSearch() {
    const searchInput = document.getElementById('searchInput');
    if (!searchInput) return;

    let searchTimeout;
    searchInput.addEventListener('input', (e) => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            searchQuery = e.target.value.trim();
            currentPage = 1;
            applyFiltersAndRender();
        }, 300);
    });
}

function renderPagination() {
    const paginationText = document.getElementById('paginationText');
    const paginationControls = document.getElementById('paginationControls');
    if (!paginationText || !paginationControls) return;

    const totalFiltered = filteredRecords.length;
    const totalPages = Math.ceil(totalFiltered / recordsPerPage) || 1;

    const startIndex = (currentPage - 1) * recordsPerPage;
    const endIndex = Math.min(startIndex + recordsPerPage, totalFiltered);

    if (totalFiltered === 0) {
        paginationText.innerText = 'Showing 0 to 0 of 0 requests';
        paginationControls.innerHTML = '';
        return;
    }

    paginationText.innerText = `Showing ${startIndex + 1} to ${endIndex} of ${totalFiltered} requests`;

    let html = '';
    html += `<li class="page-item ${currentPage === 1 ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage - 1}">Previous</a></li>`;

    const getPageNumbers = (current, total) => {
        if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
        const pages = [1];
        let start = Math.max(2, current - 1);
        let end = Math.min(total - 1, current + 1);
        if (current <= 3) { start = 2; end = 4; }
        if (current >= total - 2) { start = total - 3; end = total - 1; }
        if (start > 2) pages.push('...');
        for (let i = start; i <= end; i++) pages.push(i);
        if (end < total - 1) pages.push('...');
        pages.push(total);
        return pages;
    };

    getPageNumbers(currentPage, totalPages).forEach(p => {
        if (p === '...') {
            html += `<li class="page-item disabled"><span class="page-link">&hellip;</span></li>`;
        } else {
            html += `<li class="page-item ${currentPage === p ? 'active' : ''}"><a class="page-link" href="#" data-page="${p}">${p}</a></li>`;
        }
    });

    html += `<li class="page-item ${currentPage === totalPages ? 'disabled' : ''}"><a class="page-link" href="#" data-page="${currentPage + 1}">Next</a></li>`;

    paginationControls.innerHTML = html;

    paginationControls.querySelectorAll('.page-link').forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const page = parseInt(e.currentTarget.getAttribute('data-page'), 10);
            if (page >= 1 && page <= totalPages && page !== currentPage) {
                currentPage = page;
                applyFiltersAndRender();
            }
        });
    });
}

// ==========================================
// Form Logic (Create & Edit Mode)
// ==========================================
function lockActionTakenByField(form, value) {
    const select = form.elements['Action Taken By'];
    if (!select) return;
    if (value) {
        const hasOption = Array.from(select.options).some(opt => opt.value.toLowerCase() === value.toLowerCase());
        if (!hasOption) {
            const opt = document.createElement('option');
            opt.value = value;
            opt.textContent = value;
            select.appendChild(opt);
        }
        select.value = Array.from(select.options).find(opt => opt.value.toLowerCase() === value.toLowerCase())?.value || value;
    }
    select.disabled = true;

    let hiddenOwner = form.querySelector('input[type="hidden"][name="Action Taken By"]');
    if (!hiddenOwner) {
        hiddenOwner = document.createElement('input');
        hiddenOwner.type = 'hidden';
        hiddenOwner.name = 'Action Taken By';
        form.appendChild(hiddenOwner);
    }
    hiddenOwner.value = select.value;
}

function applyReadOnlyMode(form, ownerName) {
    const titleEl = document.getElementById('formTitle');
    const subTitleEl = document.getElementById('formSubtitle');
    const submitBtn = document.getElementById('submitBtn');
    const clearBtn = document.getElementById('clearBtn');

    if (titleEl) titleEl.innerText = 'View Data Request (Read-Only)';
    if (subTitleEl) subTitleEl.innerText = 'You have view-only access to this request.';
    if (submitBtn) submitBtn.classList.add('d-none');
    if (clearBtn) clearBtn.classList.add('d-none');

    // Freeze all form controls
    Array.from(form.elements).forEach(el => {
        if (el.tagName !== 'A') {
            el.disabled = true;
        }
    });

    // Show read-only banner at top of form
    if (!document.getElementById('readOnlyBanner')) {
        const banner = document.createElement('div');
        banner.id = 'readOnlyBanner';
        banner.className = 'alert alert-warning d-flex align-items-center gap-2 mb-4';
        banner.setAttribute('role', 'alert');
        banner.innerHTML = `<i class="bi bi-lock-fill fs-5"></i><div><strong>View Only Mode:</strong> This record belongs to <strong>${escapeHtml(ownerName || 'another user')}</strong>. All fields are locked because only the record owner or an administrator can modify it.</div>`;
        form.prepend(banner);
    }
}

function setupFormLogic(form) {
    const urlParams = new URLSearchParams(window.location.search);
    const editId = urlParams.get('edit');
    const submitBtn = document.getElementById('submitBtn');
    const refNumberInput = document.getElementById('refNumberInput');
    const overlay = document.getElementById('formLoadingOverlay');
    const cancelBtn = document.getElementById('cancelLoadBtn');

    if (editId && editId !== 'undefined' && editId !== 'N/A') {
        const titleEl = document.getElementById('formTitle');
        const subTitleEl = document.getElementById('formSubtitle');
        if (titleEl) titleEl.innerText = 'Edit Data Request';
        if (subTitleEl) subTitleEl.innerText = 'Update the fields below to modify the request in the registry.';
        if (submitBtn) submitBtn.innerHTML = '<i class="bi bi-save me-2"></i> Update Request';
        if (refNumberInput) refNumberInput.value = editId;

        const hiddenInput = document.createElement('input');
        hiddenInput.type = 'hidden';
        hiddenInput.name = 'originalId';
        hiddenInput.value = editId;
        form.appendChild(hiddenInput);

        if (overlay) {
            overlay.classList.remove('d-none');
            overlay.style.display = 'flex';
        }

        const cancelTimer = setTimeout(() => {
            if (cancelBtn) cancelBtn.classList.remove('d-none');
        }, 6000);

        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                window.location.replace('/form');
            });
        }

        const finishLoading = (record) => {
            if (record) {
                populateForm(form, record);
                if (!canEditRecord(record)) {
                    applyReadOnlyMode(form, record['Action Taken By']);
                } else if (!isCurrentUserAdmin()) {
                    lockActionTakenByField(form, record['Action Taken By']);
                }
            }
            clearTimeout(cancelTimer);
            if (overlay) {
                overlay.style.transition = 'opacity 0.3s ease';
                overlay.style.opacity = '0';
                setTimeout(() => {
                    overlay.classList.add('d-none');
                    overlay.style.display = 'none';
                    overlay.style.opacity = '1';
                }, 300);
            }
        };

        // Cache first
        const cached = getFromCache();
        if (cached) {
            const record = cached.find(r => String(r['Reference Number/Ticket Number']) === String(editId));
            if (record) {
                setTimeout(() => finishLoading(record), 200);
            }
        }

        // Fetch single record
        fetchWithRetry(scriptURL + '?action=get_one&id=' + encodeURIComponent(editId), {}, 3, 500)
            .then(record => {
                if (record && !record.error) {
                    if (overlay && !overlay.classList.contains('d-none')) {
                        finishLoading(record);
                    }
                } else {
                    showToast('Record not found in database!', 'error');
                    setTimeout(() => window.location.replace('/form'), 1500);
                }
            })
            .catch(err => {
                console.error('Error fetching record for edit:', err);
                if (overlay && !overlay.classList.contains('d-none')) {
                    showToast('Failed to load record. Please try again.', 'error');
                    setTimeout(() => window.location.replace('/form'), 1500);
                }
            });
    } else {
        if (refNumberInput) {
            refNumberInput.value = '';
            refNumberInput.placeholder = 'Auto-generated on save';
        }
        if (!isCurrentUserAdmin()) {
            lockActionTakenByField(form, getCurrentUserDisplayName());
        }
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const originalBtnText = submitBtn ? submitBtn.innerHTML : 'Submit';
        if (submitBtn) {
            submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Saving...';
            submitBtn.disabled = true;
        }

        const formData = new FormData(form);
        const urlEncodedData = new URLSearchParams(formData);
        const actionType = urlEncodedData.has('originalId') ? 'update' : 'add';
        urlEncodedData.append('action', actionType);
        urlEncodedData.append('Logged In User', sessionStorage.getItem('ops_portal_user') || 'Unknown');

        try {
            const response = await fetch(scriptURL, {
                method: 'POST',
                headers: {
                    'Authorization': 'Bearer ' + (sessionStorage.getItem('ops_portal_token') || '')
                },
                body: urlEncodedData
            });

            if (response.status === 401) {
                sessionStorage.removeItem('ops_portal_token');
                sessionStorage.removeItem('ops_portal_user');
                sessionStorage.removeItem('ops_portal_role');
                sessionStorage.removeItem('ops_portal_display_name');
                sessionStorage.removeItem(CACHE_KEY);
                showToast('Session expired. Redirecting to login...', 'warning');
                setTimeout(() => window.location.replace('/login?timeout=true'), 1500);
                return;
            }

            const result = await response.json();

            if (result && result.result === 'success') {
                clearCache();
                const msg = actionType === 'add'
                    ? `Request submitted successfully! Generated ID: ${result.id}`
                    : 'Request updated successfully!';
                showToast(msg, 'success');
                setTimeout(() => window.location.replace('/form'), 1000);
            } else {
                showToast('Error: ' + (result?.error || 'Failed to save record.'), 'error');
            }
        } catch (error) {
            console.error('Submit error:', error);
            showToast('Network error. Please check your connection.', 'error');
        } finally {
            if (submitBtn) {
                submitBtn.innerHTML = originalBtnText;
                submitBtn.disabled = false;
            }
        }
    });

    const clearBtn = document.getElementById('clearBtn');
    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            form.reset();
            if (editId && editId !== 'undefined' && editId !== 'N/A' && refNumberInput) {
                refNumberInput.value = editId;
            }
            if (!isCurrentUserAdmin()) {
                lockActionTakenByField(form, getCurrentUserDisplayName());
            }
        });
    }
}

function populateForm(form, record) {
    const fieldsToFill = [
        'Requested Department', 'Request Date', 'Letter / Email Reference',
        'Action Taken By', 'Problem Statement / Objective', 'Datasets Used',
        'Date for Data Dump', 'Received Count', 'Result Shared Mode', 'Analysis Outcome',
        'Status', 'Savings', 'Notes/Remarks'
    ];

    fieldsToFill.forEach(field => {
        const input = form.elements[field];
        if (input && record[field] !== undefined && record[field] !== null) {
            if (input.type === 'date') {
                input.value = formatDateForInput(record[field]);
            } else {
                input.value = record[field];
            }
        }
    });
}

function formatDateForInput(dateStr) {
    if (!dateStr) return '';
    const str = String(dateStr).trim();

    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        return str;
    }

    const d = new Date(str);
    if (isNaN(d.getTime())) return '';

    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// ==========================================
// CSV Export with Formula Injection Guard
// ==========================================
function formatValueForCSV(key, value) {
    if (value === null || value === undefined) return '';
    let strValue = String(value);

    // Prevent CSV formula injection in spreadsheet applications
    if (/^[=+\-@\t\r]/.test(strValue)) {
        strValue = "'" + strValue;
    }

    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(strValue)) {
        const d = new Date(strValue);
        if (isNaN(d.getTime())) return strValue;

        // Use IST (Asia/Kolkata) for all date-time formatting in CSV
        const istOptions = { timeZone: 'Asia/Kolkata' };
        const day = String(d.toLocaleString('en-US', { ...istOptions, day: '2-digit' })).padStart(2, '0');
        const month = String(d.toLocaleString('en-US', { ...istOptions, month: '2-digit' })).padStart(2, '0');
        const year = d.toLocaleString('en-US', { ...istOptions, year: 'numeric' });

        if (key === 'Timestamp') {
            // Format timestamp in IST 12-hour format
            const istFormatted = d.toLocaleString('en-IN', {
                timeZone: 'Asia/Kolkata',
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
                hour12: true
            });
            return istFormatted;
        }
        return `${day}-${month}-${year}`;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(strValue)) {
        const parts = strValue.split('-');
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }

    return strValue;
}

function setupDownloadButton() {
    const downloadBtn = document.getElementById('downloadBtn');
    if (!downloadBtn) return;

    downloadBtn.addEventListener('click', () => {
        if (allRecords.length === 0) {
            showToast('No data available to download.', 'warning');
            return;
        }

        const allHeaders = Object.keys(allRecords[0]);
        const headers = allHeaders.filter(h => h !== 'Timestamp');

        const csvRows = [];
        csvRows.push(headers.map(header => `"${header}"`).join(','));

        allRecords.forEach(record => {
            const values = headers.map(header => {
                let val = record[header] || '';
                val = formatValueForCSV(header, val);
                val = String(val).replaceAll('"', '""');
                return `"${val}"`;
            });
            csvRows.push(values.join(','));
        });

        const csvString = '\uFEFF' + csvRows.join('\n');
        const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');

        const date = new Date();
        const dateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

        link.setAttribute('href', url);
        link.setAttribute('download', `Data_Purity_Records_${dateString}.csv`);
        link.style.visibility = 'hidden';

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        URL.revokeObjectURL(url);
        showToast('Download started successfully!', 'success');
    });
}

// ==========================================
// Chat-Style Direct Messaging & Inbox
// ==========================================
const chatState = {
    activeRecipient: '',
    contacts: [],
    currentMessages: [],
    editingMessageId: null,
    pollTimer: null,
    lastUnreadCount: 0,
    lastNotifiedMsgId: 0,
    initialCheckDone: false,
    baseTitle: document.title
};

function closeMsgContextMenu() {
    const existing = document.getElementById('dpMsgContextMenu');
    if (existing) existing.remove();
}

function showMsgContextMenu(clientX, clientY, msg) {
    if (!msg) return;
    const canEdit = Boolean(msg.isMine);
    const canDelete = Boolean(msg.isMine || isCurrentUserAdmin());
    if (!canEdit && !canDelete) return;

    closeMsgContextMenu();

    const menu = document.createElement('div');
    menu.id = 'dpMsgContextMenu';
    menu.className = 'dp-avatar-action-menu shadow-lg';

    if (canEdit) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'dp-avatar-menu-item';
        editBtn.innerHTML = '<i class="bi bi-pencil-square me-2"></i>Edit Message';
        editBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeMsgContextMenu();
            startEditMessage(msg);
        });
        menu.appendChild(editBtn);
    }

    if (canDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'dp-avatar-menu-item text-danger';
        delBtn.innerHTML = '<i class="bi bi-trash me-2"></i>Delete';
        delBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeMsgContextMenu();
            deleteChatMessage(msg.id);
        });
        menu.appendChild(delBtn);
    }

    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    let left = clientX;
    let top = clientY;
    if (left + rect.width > window.innerWidth - 10) left = Math.max(10, window.innerWidth - rect.width - 10);
    if (top + rect.height > window.innerHeight - 10) top = Math.max(10, window.innerHeight - rect.height - 10);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
}

function startEditMessage(msg) {
    const inputEl = document.getElementById('chatMessageInput');
    const banner = document.getElementById('chatEditingBanner');
    const sendBtn = document.getElementById('chatSendBtn');
    if (!inputEl || !msg) return;
    chatState.editingMessageId = msg.id;
    inputEl.value = msg.body || '';
    if (banner) banner.classList.remove('d-none');
    if (sendBtn) sendBtn.innerHTML = '<i class="bi bi-check-lg"></i>';
    inputEl.focus();
}

function cancelEditMessage() {
    const inputEl = document.getElementById('chatMessageInput');
    const banner = document.getElementById('chatEditingBanner');
    const sendBtn = document.getElementById('chatSendBtn');
    chatState.editingMessageId = null;
    if (inputEl) inputEl.value = '';
    if (banner) banner.classList.add('d-none');
    if (sendBtn) sendBtn.innerHTML = '<i class="bi bi-send-fill"></i>';
}

async function deleteChatMessage(messageId) {
    if (!messageId) return;
    try {
        const data = await fetchWithRetry('/api/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', messageId })
        }, 1, 200);
        if (data?.success) {
            if (chatState.editingMessageId === messageId) cancelEditMessage();
            showToast('Message deleted.', 'success');
            if (chatState.activeRecipient) {
                await loadChatThread(chatState.activeRecipient, false);
            }
            loadChatContacts();
            refreshUnreadBadge();
        } else {
            showToast(data?.error || 'Could not delete message.', 'error');
        }
    } catch (err) {
        showToast(err.message || 'Could not delete message.', 'error');
    }
}

function ensureChatInboxModal() {
    let modalEl = document.getElementById('chatInboxModal');
    if (modalEl) return modalEl;

    modalEl = document.createElement('div');
    modalEl.id = 'chatInboxModal';
    modalEl.className = 'modal fade';
    modalEl.tabIndex = -1;
    modalEl.setAttribute('aria-hidden', 'true');
    modalEl.innerHTML = `
        <div class="modal-dialog modal-dialog-centered dp-chat-modal-dialog">
            <div class="modal-content dp-modal-content overflow-hidden">
                <div class="modal-header">
                    <h5 class="modal-title fw-bold d-flex align-items-center gap-2">
                        <i class="bi bi-chat-dots-fill text-primary"></i>
                        <span>Direct Messages</span>
                    </h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                </div>
                <div class="modal-body p-0">
                    <div class="dp-chat-shell" id="chatShell">
                        <div class="dp-chat-contacts">
                            <div class="p-2 border-bottom">
                                <input type="text" class="form-control form-control-sm" id="chatContactSearch" placeholder="Search team members...">
                            </div>
                            <div class="dp-chat-contacts-list" id="chatContactsList"></div>
                        </div>
                        <div class="dp-chat-thread">
                            <div class="dp-chat-thread-header">
                                <div class="d-flex align-items-center gap-2 min-w-0">
                                    <button type="button" class="btn btn-sm dp-btn-ghost d-md-none" id="chatBackBtn" aria-label="Back to contacts">
                                        <i class="bi bi-arrow-left"></i>
                                    </button>
                                    <div class="team-avatar-mini" id="chatActiveAvatar"><i class="bi bi-person"></i></div>
                                    <div class="min-w-0">
                                        <div class="fw-bold small text-truncate" id="chatActiveName">Select a team member</div>
                                        <div class="text-secondary" style="font-size:0.7rem;" id="chatActiveRole">Direct thread</div>
                                    </div>
                                </div>
                                <button type="button" class="btn btn-sm dp-btn-ghost" id="chatRefreshBtn" title="Refresh thread">
                                    <i class="bi bi-arrow-clockwise"></i>
                                </button>
                            </div>
                            <div class="dp-chat-messages" id="chatMessagesList">
                                <div class="text-center text-secondary small my-auto px-3">
                                    Choose a person on the left to start or continue a direct conversation.
                                </div>
                            </div>
                            <div class="dp-chat-editing-banner d-none d-flex align-items-center justify-content-between px-3 py-1" id="chatEditingBanner">
                                <span class="small fw-semibold text-primary"><i class="bi bi-pencil-square me-1"></i>Editing message</span>
                                <button type="button" class="btn btn-sm btn-link text-secondary p-0 text-decoration-none" id="chatCancelEditBtn">Cancel</button>
                            </div>
                            <form class="dp-chat-compose d-flex align-items-end gap-2" id="chatComposeForm">
                                <textarea class="form-control form-control-sm" id="chatMessageInput" rows="2" maxlength="2000" placeholder="Write a message... (Enter to send)" disabled></textarea>
                                <button type="submit" class="btn btn-primary dp-btn-primary btn-sm px-3 py-2 flex-shrink-0" id="chatSendBtn" disabled>
                                    <i class="bi bi-send-fill"></i>
                                </button>
                            </form>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modalEl);

    const searchInput = document.getElementById('chatContactSearch');
    if (searchInput) {
        searchInput.addEventListener('input', () => renderChatContacts());
    }

    const backBtn = document.getElementById('chatBackBtn');
    if (backBtn) {
        backBtn.addEventListener('click', () => {
            const shell = document.getElementById('chatShell');
            if (shell) shell.classList.remove('dp-chat-has-active');
        });
    }

    const refreshBtn = document.getElementById('chatRefreshBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            if (chatState.activeRecipient) {
                loadChatThread(chatState.activeRecipient, false);
            } else {
                loadChatContacts();
            }
        });
    }

    const contactsList = document.getElementById('chatContactsList');
    if (contactsList) {
        contactsList.addEventListener('click', (e) => {
            const btn = e.target.closest('.dp-chat-contact-item');
            if (!btn) return;
            const name = btn.getAttribute('data-contact');
            if (name) selectChatRecipient(name);
        });
    }

    const msgInput = document.getElementById('chatMessageInput');
    const composeForm = document.getElementById('chatComposeForm');
    const cancelEditBtn = document.getElementById('chatCancelEditBtn');
    const messagesList = document.getElementById('chatMessagesList');

    if (cancelEditBtn) {
        cancelEditBtn.addEventListener('click', () => cancelEditMessage());
    }

    if (messagesList) {
        messagesList.addEventListener('contextmenu', (e) => {
            const wrap = e.target.closest('.dp-chat-bubble-wrap');
            if (!wrap) return;
            const msgId = Number(wrap.getAttribute('data-msg-id') || 0);
            const msg = chatState.currentMessages.find(m => m.id === msgId);
            if (!msg) return;
            if (!msg.isMine && !isCurrentUserAdmin()) return;
            e.preventDefault();
            showMsgContextMenu(e.clientX, e.clientY, msg);
        });
    }

    if (msgInput && composeForm) {
        msgInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && chatState.editingMessageId) {
                e.preventDefault();
                cancelEditMessage();
                return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                composeForm.requestSubmit();
            }
        });
    }

    if (composeForm) {
        composeForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await sendChatMessage();
        });
    }

    return modalEl;
}

async function refreshUnreadBadge() {
    const badge = document.getElementById('navInboxBadge');
    if (!badge) return;
    try {
        const data = await fetchWithRetry('/api/messages?action=unread', {}, 1, 300);
        const count = Number(data?.unreadCount || 0);
        const latest = data?.latest || null;

        if (count > 0) {
            badge.textContent = count > 99 ? '99+' : String(count);
            badge.classList.remove('d-none');
            document.title = `(${count}) ${chatState.baseTitle}`;
        } else {
            badge.classList.add('d-none');
            document.title = chatState.baseTitle;
        }

        // Real-time notification when a new message arrives while already logged in
        if (latest && latest.id && latest.id !== chatState.lastNotifiedMsgId) {
            const isNewArrival = chatState.initialCheckDone || count > chatState.lastUnreadCount;
            chatState.lastNotifiedMsgId = latest.id;
            if (isNewArrival) {
                badge.classList.remove('dp-inbox-badge-pulse');
                void badge.offsetWidth;
                badge.classList.add('dp-inbox-badge-pulse');

                const modalEl = document.getElementById('chatInboxModal');
                const isViewingSameSender = modalEl && modalEl.classList.contains('show')
                    && chatState.activeRecipient.toLowerCase() === String(latest.senderName || '').toLowerCase();

                if (!isViewingSameSender) {
                    showToast(`New message from ${latest.senderName}: ${latest.preview}`, 'info', 5000);
                }
            }
        }

        chatState.lastUnreadCount = count;
        chatState.initialCheckDone = true;
    } catch {
        // Ignore transient polling errors
    }
}

async function loadChatContacts() {
    const listEl = document.getElementById('chatContactsList');
    if (!listEl) return;
    try {
        const data = await fetchWithRetry('/api/messages?action=contacts', {}, 2, 300);
        chatState.contacts = Array.isArray(data?.contacts) ? data.contacts : [];
        renderChatContacts();
    } catch {
        listEl.innerHTML = '<div class="text-center text-danger small p-3">Could not load contacts.</div>';
    }
}

function renderChatContacts() {
    const listEl = document.getElementById('chatContactsList');
    if (!listEl) return;
    const query = (document.getElementById('chatContactSearch')?.value || '').trim().toLowerCase();
    const filtered = chatState.contacts.filter(c =>
        !query || c.displayName.toLowerCase().includes(query)
    );

    if (filtered.length === 0) {
        listEl.innerHTML = '<div class="text-center text-secondary small p-3">No contacts found.</div>';
        return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach((c, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive = chatState.activeRecipient.toLowerCase() === c.displayName.toLowerCase();
        btn.className = `dp-chat-contact-item ${isActive ? 'active' : ''}`;
        btn.setAttribute('data-contact', c.displayName);

        const initials = escapeHtml(c.displayName.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase());
        const avatarHtml = renderAvatarContent(c.displayName, initials);
        const unreadHtml = c.unreadCount > 0
            ? `<span class="badge rounded-pill bg-danger ms-auto">${c.unreadCount}</span>`
            : '';
        const snippet = c.lastMessage
            ? escapeHtml(c.lastMessage.length > 34 ? c.lastMessage.substring(0, 34) + '…' : c.lastMessage)
            : '<span class="fst-italic">No messages yet</span>';

        btn.innerHTML = `
            <div class="team-avatar-mini avatar-theme-${getThemeIndex(c.displayName, idx)}">${avatarHtml}</div>
            <div class="min-w-0 flex-grow-1">
                <div class="d-flex align-items-center justify-content-between gap-1">
                    <span class="fw-semibold small text-truncate">${escapeHtml(c.displayName)}</span>
                    ${unreadHtml}
                </div>
                <div class="text-secondary text-truncate" style="font-size:0.72rem;">${snippet}</div>
            </div>
        `;
        fragment.appendChild(btn);
    });

    listEl.innerHTML = '';
    listEl.appendChild(fragment);
}

async function selectChatRecipient(recipientName) {
    chatState.activeRecipient = recipientName;
    const shell = document.getElementById('chatShell');
    if (shell) shell.classList.add('dp-chat-has-active');

    const nameEl = document.getElementById('chatActiveName');
    const roleEl = document.getElementById('chatActiveRole');
    const avatarEl = document.getElementById('chatActiveAvatar');
    const inputEl = document.getElementById('chatMessageInput');
    const sendBtn = document.getElementById('chatSendBtn');

    const contact = chatState.contacts.find(c => c.displayName.toLowerCase() === recipientName.toLowerCase());
    if (nameEl) nameEl.textContent = recipientName;
    if (roleEl) roleEl.textContent = contact?.role === 'admin' ? 'Administrator' : 'Team Member';
    if (avatarEl) {
        const initials = escapeHtml(recipientName.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase());
        avatarEl.className = `team-avatar-mini avatar-theme-${getThemeIndex(recipientName)}`;
        avatarEl.innerHTML = renderAvatarContent(recipientName, initials);
    }
    if (inputEl) inputEl.disabled = false;
    if (sendBtn) sendBtn.disabled = false;

    if (contact) contact.unreadCount = 0;
    renderChatContacts();
    await loadChatThread(recipientName, true);
    refreshUnreadBadge();
}

async function loadChatThread(recipientName, scrollToBottom = true) {
    const listEl = document.getElementById('chatMessagesList');
    if (!listEl) return;

    try {
        const data = await fetchWithRetry(`/api/messages?action=thread&with=${encodeURIComponent(recipientName)}`, {}, 2, 300);
        const msgs = Array.isArray(data?.messages) ? data.messages : [];
        chatState.currentMessages = msgs;
        if (msgs.length === 0) {
            listEl.innerHTML = `<div class="text-center text-secondary small my-auto px-3">No messages with ${escapeHtml(recipientName)} yet. Say hello!</div>`;
            return;
        }

        const fragment = document.createDocumentFragment();
        msgs.forEach(m => {
            const wrap = document.createElement('div');
            wrap.className = `dp-chat-bubble-wrap ${m.isMine ? 'mine' : 'theirs'}`;
            wrap.setAttribute('data-msg-id', String(m.id));
            if (m.isMine || isCurrentUserAdmin()) {
                wrap.title = 'Right-click for Edit / Delete';
            }
            const editedTag = m.isEdited ? ' <span class="fst-italic opacity-75">(edited)</span>' : '';
            wrap.innerHTML = `
                <div class="dp-chat-bubble">${escapeHtml(m.body)}</div>
                <span class="dp-chat-time">${escapeHtml(m.createdAt || '')}${editedTag}</span>
            `;
            fragment.appendChild(wrap);
        });
        listEl.innerHTML = '';
        listEl.appendChild(fragment);
        if (scrollToBottom) {
            listEl.scrollTop = listEl.scrollHeight;
        }
    } catch {
        listEl.innerHTML = '<div class="text-center text-danger small my-auto">Failed to load messages.</div>';
    }
}

async function sendChatMessage() {
    const inputEl = document.getElementById('chatMessageInput');
    const sendBtn = document.getElementById('chatSendBtn');
    const recipient = chatState.activeRecipient;
    if (!inputEl || !recipient) return;

    const body = inputEl.value.trim();
    if (!body) return;

    if (sendBtn) sendBtn.disabled = true;
    try {
        const isEditing = Boolean(chatState.editingMessageId);
        const payload = isEditing
            ? { action: 'edit', messageId: chatState.editingMessageId, body }
            : { action: 'send', recipient, body };

        const data = await fetchWithRetry('/api/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }, 1, 200);

        if (data?.success) {
            if (isEditing) {
                cancelEditMessage();
                showToast('Message updated.', 'success');
            } else {
                inputEl.value = '';
            }
            await loadChatThread(recipient, !isEditing);
            loadChatContacts();
        } else {
            showToast(data?.error || 'Could not send message.', 'error');
        }
    } catch (err) {
        showToast(err.message || 'Could not send message.', 'error');
    } finally {
        if (sendBtn) sendBtn.disabled = false;
        inputEl.focus();
    }
}

async function openChatInbox(initialRecipient = '') {
    const modalEl = ensureChatInboxModal();
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
    if (Object.keys(memberAvatars).length === 0) {
        await fetchMemberAvatars();
    }
    await loadChatContacts();

    if (initialRecipient) {
        await selectChatRecipient(initialRecipient);
        const inputEl = document.getElementById('chatMessageInput');
        if (inputEl) inputEl.focus();
    } else if (chatState.activeRecipient) {
        await selectChatRecipient(chatState.activeRecipient);
    } else {
        const shell = document.getElementById('chatShell');
        if (shell) shell.classList.remove('dp-chat-has-active');
    }
}

function initChatMessaging() {
    const inboxBtn = document.getElementById('navInboxBtn');
    if (inboxBtn) {
        inboxBtn.addEventListener('click', () => openChatInbox());
    }

    const syncLiveMessages = () => {
        if (document.visibilityState !== 'visible') return;
        refreshUnreadBadge();
        const modalEl = document.getElementById('chatInboxModal');
        if (modalEl && modalEl.classList.contains('show')) {
            loadChatContacts();
            if (chatState.activeRecipient) {
                loadChatThread(chatState.activeRecipient, false);
            }
        }
    };

    refreshUnreadBadge();
    document.addEventListener('visibilitychange', syncLiveMessages);
    window.addEventListener('focus', syncLiveMessages);

    if (chatState.pollTimer) clearInterval(chatState.pollTimer);
    chatState.pollTimer = setInterval(syncLiveMessages, 4000);
}