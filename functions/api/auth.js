import {
    constantTimeEquals,
    hashPassword,
    verifyPassword,
    hashIdentifier,
    encryptText,
    decryptText,
    validatePasswordStrength,
    signToken,
    verifyToken,
    nowIST,
    getClientIP,
    logAudit,
    secureJson,
    ensureRbacSchema
} from '../_lib/security.js';

// Rate limiter: Map<ip:username, { count, resetTime }>
// Tracks ONLY failed login attempts per (IP + username) so users on the same
// office/home Wi-Fi do not block each other, and valid logins never count.
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX = 10; // max failed attempts per (IP + username) per window

function getRateKey(ip, username) {
    return `${ip}:${String(username || '').trim().toLowerCase()}`;
}

function isRateLimited(key) {
    const now = Date.now();
    const entry = rateLimitMap.get(key);
    if (!entry || now > entry.resetTime) {
        return false;
    }
    return entry.count >= RATE_LIMIT_MAX;
}

function recordFailedAttempt(key) {
    const now = Date.now();
    const entry = rateLimitMap.get(key);
    if (!entry || now > entry.resetTime) {
        rateLimitMap.set(key, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
    } else {
        entry.count++;
    }
}

function clearRateLimit(key) {
    rateLimitMap.delete(key);
}

function isValidUsernameFormat(username) {
    return typeof username === 'string' && username.length >= 3 && username.length <= 50 && /^[a-zA-Z0-9._-]+$/.test(username);
}

export async function onRequest(context) {
    const { request, env } = context;

    // Public config endpoint for Turnstile site key
    if (request.method === 'GET') {
        const enabled = Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
        return secureJson({
            turnstileEnabled: enabled,
            siteKey: enabled ? env.TURNSTILE_SITE_KEY : ''
        });
    }

    if (request.method !== 'POST') {
        return secureJson({ error: 'Method Not Allowed' }, 405);
    }

    const clientIP = getClientIP(request);

    try {
        const body = await request.json();

        // ================================
        // Check Username Availability (Authenticated)
        // ================================
        if (body.action === 'check_username') {
            const authHeader = request.headers.get('Authorization');
            const tokenPayload = await verifyToken(authHeader, env);
            if (!tokenPayload || !tokenPayload.user) {
                return secureJson({ error: 'Unauthorized. Please log in.' }, 401);
            }

            const candidate = typeof body.username === 'string' ? body.username.trim() : '';
            if (!isValidUsernameFormat(candidate)) {
                return secureJson({
                    available: false,
                    message: 'Username must be 3-50 characters (letters, numbers, ., _, - only).'
                });
            }

            // Same as current username -> available for this user
            if (candidate.toLowerCase() === String(tokenPayload.user).toLowerCase()) {
                return secureJson({ available: true, message: 'This is your current username.' });
            }

            // Conflict with env superadmin username
            if (env.ADMIN_USER && candidate.toLowerCase() === String(env.ADMIN_USER).trim().toLowerCase()) {
                return secureJson({ available: false, message: 'Username is already taken.' });
            }

            if (env.DB) {
                await ensureRbacSchema(env.DB);
                const unameHash = await hashIdentifier(candidate, env.AUTH_SECRET);
                const existing = await env.DB.prepare(
                    'SELECT id FROM users WHERE (username_hash = ? OR LOWER(username) = LOWER(?)) AND id != ? LIMIT 1'
                ).bind(unameHash, candidate, tokenPayload.userId || 0).first();

                if (existing) {
                    return secureJson({ available: false, message: 'Username is already taken.' });
                }
            }

            return secureJson({ available: true, message: 'Username is available.' });
        }

        // ================================
        // Self-service Profile / Username / Password / Avatar Update
        // ================================
        if (body.action === 'update_profile' || body.action === 'change_password') {
            const authHeader = request.headers.get('Authorization');
            const tokenPayload = await verifyToken(authHeader, env);
            if (!tokenPayload || !tokenPayload.user) {
                return secureJson({ error: 'Unauthorized. Please log in.' }, 401);
            }

            const newUsername = typeof body.newUsername === 'string' ? body.newUsername.trim() : '';
            const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
            const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
            const hasAvatarField = Object.prototype.hasOwnProperty.call(body, 'avatar');
            const avatarValue = hasAvatarField && typeof body.avatar === 'string' ? body.avatar : undefined;

            if (avatarValue !== undefined && avatarValue !== '') {
                if (!avatarValue.startsWith('data:image/') || avatarValue.length > 950000) {
                    return secureJson({ error: 'Invalid or too-large profile image (max ~700KB).' }, 400);
                }
            }

            if (!tokenPayload.userId || tokenPayload.userId === 0) {
                if (newUsername || newPassword) {
                    return secureJson(
                        { error: 'Environment superadmin username/password must be changed in Cloudflare Environment Variables.' },
                        400
                    );
                }
                if (avatarValue !== undefined) {
                    return secureJson({
                        success: true,
                        message: 'Profile picture updated for this session.',
                        username: tokenPayload.user,
                        avatar: avatarValue
                    });
                }
                return secureJson({ error: 'No changes requested.' }, 400);
            }

            await ensureRbacSchema(env.DB);
            const dbUser = await env.DB.prepare(
                'SELECT id, username, password, display_name, role, avatar, token_version FROM users WHERE id = ?'
            ).bind(tokenPayload.userId).first();

            if (!dbUser) {
                return secureJson({ error: 'User not found.' }, 404);
            }

            const currentPlainUsername = await decryptText(dbUser.username, env.AUTH_SECRET) || tokenPayload.user;
            const currentPlainDisplay = await decryptText(dbUser.display_name, env.AUTH_SECRET) || tokenPayload.displayName;
            const wantsUsernameChange = Boolean(newUsername && newUsername.toLowerCase() !== currentPlainUsername.toLowerCase());
            const wantsPasswordChange = Boolean(newPassword);
            const wantsAvatarChange = avatarValue !== undefined;

            if (!wantsUsernameChange && !wantsPasswordChange && !wantsAvatarChange) {
                return secureJson({ error: 'No changes detected.' }, 400);
            }

            // Require current password for username or password changes
            if (wantsUsernameChange || wantsPasswordChange) {
                if (!currentPassword) {
                    return secureJson({ error: 'Current password is required to change username or password.' }, 400);
                }
                const validCurrent = await verifyPassword(currentPassword, dbUser.password, env.AUTH_SECRET);
                if (!validCurrent) {
                    return secureJson({ error: 'Current password is incorrect.' }, 401);
                }
            }

            let finalUsername = currentPlainUsername;
            let finalUsernameHash = await hashIdentifier(currentPlainUsername, env.AUTH_SECRET);
            let finalEncryptedUsername = dbUser.username;

            if (wantsUsernameChange) {
                if (!isValidUsernameFormat(newUsername)) {
                    return secureJson(
                        { error: 'Username must be 3-50 characters (letters, numbers, ., _, - only).' },
                        400
                    );
                }
                if (env.ADMIN_USER && newUsername.toLowerCase() === String(env.ADMIN_USER).trim().toLowerCase()) {
                    return secureJson({ error: 'Username already exists.' }, 409);
                }

                const newHash = await hashIdentifier(newUsername, env.AUTH_SECRET);
                const conflict = await env.DB.prepare(
                    'SELECT id FROM users WHERE (username_hash = ? OR LOWER(username) = LOWER(?)) AND id != ? LIMIT 1'
                ).bind(newHash, newUsername, dbUser.id).first();

                if (conflict) {
                    return secureJson({ error: 'Username already exists.' }, 409);
                }

                finalUsername = newUsername;
                finalUsernameHash = newHash;
                finalEncryptedUsername = await encryptText(newUsername, env.AUTH_SECRET);
            }

            let finalPasswordHash = dbUser.password;
            if (wantsPasswordChange) {
                const strengthErr = validatePasswordStrength(newPassword);
                if (strengthErr) {
                    return secureJson({ error: strengthErr }, 400);
                }
                finalPasswordHash = await hashPassword(newPassword, env.AUTH_SECRET);
            }

            const finalAvatar = wantsAvatarChange ? avatarValue : (dbUser.avatar || '');

            const nextTv = (wantsUsernameChange || wantsPasswordChange)
                ? Number(dbUser.token_version || 0) + 1
                : Number(dbUser.token_version || 0);

            await env.DB.prepare(
                'UPDATE users SET username_hash = ?, username = ?, password = ?, avatar = ?, token_version = ?, updated_at = ? WHERE id = ?'
            ).bind(finalUsernameHash, finalEncryptedUsername, finalPasswordHash, finalAvatar, nextTv, nowIST(), dbUser.id).run();

            const newToken = await signToken({
                userId: dbUser.id,
                user: finalUsername,
                role: dbUser.role,
                displayName: currentPlainDisplay,
                tv: nextTv,
                iat: Date.now()
            }, env.AUTH_SECRET);

            await logAudit(env, {
                userId: dbUser.id,
                username: finalUsername,
                action: 'update_profile',
                targetType: 'user',
                targetId: String(dbUser.id),
                details: {
                    username_changed: wantsUsernameChange,
                    password_changed: wantsPasswordChange,
                    avatar_changed: wantsAvatarChange
                },
                ipAddress: clientIP
            });

            return secureJson({
                success: true,
                message: 'Account settings updated successfully.',
                username: finalUsername,
                avatar: finalAvatar,
                token: newToken
            });
        }

        // ================================
        // Login
        // ================================
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';

        if (!username || !password) {
            return secureJson({ success: false, error: 'Username and password are required.' }, 400);
        }

        if (!env.AUTH_SECRET) {
            return secureJson({ error: 'Server auth configuration error.' }, 500);
        }

        // Verify Cloudflare Turnstile token when configured
        if (env.TURNSTILE_SECRET_KEY) {
            const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken.trim() : '';
            if (!turnstileToken) {
                return secureJson({ success: false, error: 'Please complete the security verification.' }, 400);
            }
            const tsRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    secret: env.TURNSTILE_SECRET_KEY,
                    response: turnstileToken,
                    remoteip: clientIP
                })
            });
            const tsData = await tsRes.json();
            if (!tsData || !tsData.success) {
                return secureJson({ success: false, error: 'Security verification failed. Please try again.' }, 403);
            }
        }

        const rateKey = getRateKey(clientIP, username);
        if (isRateLimited(rateKey)) {
            return secureJson(
                { error: 'Too many failed login attempts for this user. Please try again in 15 minutes.' },
                429
            );
        }

        // 1. Check D1 users table first
        let dbUser = null;
        try {
            if (env.DB) {
                await ensureRbacSchema(env.DB);
                const unameHash = await hashIdentifier(username, env.AUTH_SECRET);
                dbUser = await env.DB.prepare(
                    'SELECT id, username_hash, username, password, display_name, role, status, avatar, token_version FROM users WHERE username_hash = ? OR LOWER(username) = LOWER(?) LIMIT 1'
                ).bind(unameHash, username).first();

                // Auto-backfill username_hash for legacy rows
                if (dbUser && !dbUser.username_hash) {
                    await env.DB.prepare('UPDATE users SET username_hash = ? WHERE id = ?')
                        .bind(unameHash, dbUser.id).run().catch(() => {});
                }
            }
        } catch (dbErr) {
            console.warn('D1 users lookup skipped:', dbErr.message);
        }

        if (dbUser) {
            const plainUsername = await decryptText(dbUser.username, env.AUTH_SECRET) || username;
            const plainDisplayName = await decryptText(dbUser.display_name, env.AUTH_SECRET);

            if (dbUser.status !== 'active') {
                recordFailedAttempt(rateKey);
                await logAudit(env, {
                    userId: dbUser.id,
                    username: plainUsername,
                    action: 'login_failed',
                    targetType: 'user',
                    targetId: dbUser.id,
                    details: { reason: 'inactive_account' },
                    ipAddress: clientIP
                });
                return secureJson(
                    { success: false, error: 'Account is inactive. Please contact the administrator.' },
                    403
                );
            }

            const passValid = await verifyPassword(password, dbUser.password, env.AUTH_SECRET);
            if (!passValid) {
                recordFailedAttempt(rateKey);
                await logAudit(env, {
                    userId: dbUser.id,
                    username: plainUsername,
                    action: 'login_failed',
                    targetType: 'user',
                    targetId: dbUser.id,
                    details: { reason: 'invalid_password' },
                    ipAddress: clientIP
                });
                return secureJson({ success: false, error: 'Invalid credentials' }, 401);
            }

            clearRateLimit(rateKey);
            const payload = {
                userId: dbUser.id,
                user: plainUsername,
                role: dbUser.role,
                displayName: plainDisplayName,
                tv: Number(dbUser.token_version || 0),
                iat: Date.now()
            };
            const token = await signToken(payload, env.AUTH_SECRET);

            await logAudit(env, {
                userId: dbUser.id,
                username: plainUsername,
                action: 'login',
                targetType: 'user',
                targetId: dbUser.id,
                details: { role: dbUser.role },
                ipAddress: clientIP
            });

            return secureJson({
                success: true,
                username: plainUsername,
                displayName: plainDisplayName,
                role: dbUser.role,
                avatar: dbUser.avatar || '',
                token
            });
        }

        // 2. Fallback superadmin via Cloudflare environment variables
        const validUsername = env.ADMIN_USER;
        const validPassword = env.ADMIN_PASS;

        if (validUsername && validPassword) {
            const userMatch = constantTimeEquals(username, validUsername);
            const passMatch = validPassword.startsWith('pbkdf2:')
                ? await verifyPassword(password, validPassword, env.AUTH_SECRET)
                : constantTimeEquals(password, validPassword);

            if (userMatch && passMatch) {
                clearRateLimit(rateKey);
                const payload = {
                    userId: 0,
                    user: username,
                    role: 'admin',
                    displayName: 'Administrator',
                    iat: Date.now()
                };
                const token = await signToken(payload, env.AUTH_SECRET);

                await logAudit(env, {
                    userId: 0,
                    username,
                    action: 'login',
                    targetType: 'user',
                    targetId: '0',
                    details: { role: 'admin', method: 'env_fallback' },
                    ipAddress: clientIP
                });

                return secureJson({
                    success: true,
                    username,
                    displayName: 'Administrator',
                    role: 'admin',
                    avatar: '',
                    token
                });
            }
        }

        // 3. Invalid credentials
        recordFailedAttempt(rateKey);
        await logAudit(env, {
            userId: 0,
            username,
            action: 'login_failed',
            targetType: 'user',
            details: { reason: 'unknown_user_or_bad_credentials' },
            ipAddress: clientIP
        });

        return secureJson({ success: false, error: 'Invalid credentials' }, 401);
    } catch (error) {
        return secureJson({ error: 'Internal Server Error' }, 500);
    }
}
