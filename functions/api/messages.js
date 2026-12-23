import {
    resolveSession,
    isSameOrigin,
    encryptText,
    decryptText,
    ensureRbacSchema,
    toIST,
    nowIST,
    secureJson
} from '../_lib/security.js';

let messagesSchemaReady = false;

async function ensureMessagesSchema(db) {
    if (messagesSchemaReady) return;
    await db.prepare(`
        CREATE TABLE IF NOT EXISTS messages (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            sender_key     TEXT NOT NULL,
            sender_name    TEXT NOT NULL,
            recipient_key  TEXT NOT NULL,
            recipient_name TEXT NOT NULL,
            body           TEXT NOT NULL,
            is_read        INTEGER NOT NULL DEFAULT 0,
            is_edited      INTEGER NOT NULL DEFAULT 0,
            created_at     TEXT NOT NULL
        )
    `).run();
    const info = await db.prepare('PRAGMA table_info(messages)').all();
    const hasEdited = (info.results || []).some((col) => col.name === 'is_edited');
    if (!hasEdited) {
        await db.prepare('ALTER TABLE messages ADD COLUMN is_edited INTEGER NOT NULL DEFAULT 0').run();
    }
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_key, recipient_key, id)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_messages_recipient_read ON messages(recipient_key, is_read)').run();
    messagesSchemaReady = true;
}

function normalizeKey(name) {
    return String(name || '').trim().toLowerCase();
}

function formatMessageTime(isoStr) {
    if (!isoStr) return '';
    try {
        const d = new Date(isoStr);
        if (isNaN(d.getTime())) return toIST(isoStr);
        return d.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });
    } catch {
        return toIST(isoStr);
    }
}

export async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || '';
    const secret = env.AUTH_SECRET || '';

    if (request.method === 'POST' && !isSameOrigin(request)) {
        return secureJson({ error: 'Forbidden.' }, 403);
    }

    const session = await resolveSession(request, env);
    if (!session || !session.user) {
        return secureJson({ error: 'Unauthorized. Please log in.' }, 401);
    }

    const myName = (session.displayName || session.user || '').trim();
    const myKey = normalizeKey(myName);
    const isRestricted = session.role === 'restricted';

    try {
        await ensureRbacSchema(env.DB);
        await ensureMessagesSchema(env.DB);

        // ================================
        // GET: Unread message count + latest unread preview
        // ================================
        if (request.method === 'GET' && action === 'unread') {
            const row = await env.DB.prepare(
                'SELECT COUNT(*) AS cnt FROM messages WHERE recipient_key = ? AND is_read = 0'
            ).bind(myKey).first();
            const unreadCount = Number(row?.cnt || 0);
            let latest = null;
            if (unreadCount > 0) {
                const lastRow = await env.DB.prepare(
                    'SELECT id, sender_name, body, created_at FROM messages WHERE recipient_key = ? AND is_read = 0 ORDER BY id DESC LIMIT 1'
                ).bind(myKey).first();
                if (lastRow) {
                    const plain = await decryptText(lastRow.body, secret);
                    latest = {
                        id: lastRow.id,
                        senderName: lastRow.sender_name,
                        preview: plain.length > 60 ? plain.substring(0, 60) + '…' : plain,
                        createdAt: formatMessageTime(lastRow.created_at)
                    };
                }
            }
            return secureJson({ unreadCount, latest });
        }

        // ================================
        // GET: Contacts list with unread counts & last message preview
        // ================================
        if (request.method === 'GET' && action === 'contacts') {
            const { results: userRows } = await env.DB.prepare(
                "SELECT display_name, role FROM users WHERE status = 'active'"
            ).all();

            const contactMap = new Map();
            for (const u of (userRows || [])) {
                const name = (await decryptText(u.display_name, secret)).trim();
                const key = normalizeKey(name);
                if (!key || key === myKey) continue;
                if (isRestricted && u.role !== 'admin') continue;
                if (!contactMap.has(key)) {
                    contactMap.set(key, {
                        key,
                        displayName: name,
                        role: u.role || 'user',
                        unreadCount: 0,
                        lastMessage: '',
                        lastTime: '',
                        lastId: 0
                    });
                }
            }

            // Include Administrator fallback if not already in D1 and current user is not Administrator
            if (myKey !== 'administrator' && !contactMap.has('administrator')) {
                contactMap.set('administrator', {
                    key: 'administrator',
                    displayName: 'Administrator',
                    role: 'admin',
                    unreadCount: 0,
                    lastMessage: '',
                    lastTime: '',
                    lastId: 0
                });
            }

            // Fetch unread counts per sender
            const { results: unreadRows } = await env.DB.prepare(
                'SELECT sender_key, COUNT(*) AS cnt FROM messages WHERE recipient_key = ? AND is_read = 0 GROUP BY sender_key'
            ).bind(myKey).all();

            for (const r of (unreadRows || [])) {
                const c = contactMap.get(r.sender_key);
                if (c) c.unreadCount = Number(r.cnt || 0);
            }

            // Fetch recent messages involving current user to build snippets
            const { results: recentRows } = await env.DB.prepare(
                `SELECT id, sender_key, sender_name, recipient_key, recipient_name, body, created_at
                 FROM messages
                 WHERE sender_key = ? OR recipient_key = ?
                 ORDER BY id DESC LIMIT 200`
            ).bind(myKey, myKey).all();

            for (const m of (recentRows || [])) {
                const peerKey = m.sender_key === myKey ? m.recipient_key : m.sender_key;
                const peerName = m.sender_key === myKey ? m.recipient_name : m.sender_name;
                if (!contactMap.has(peerKey) && !isRestricted) {
                    contactMap.set(peerKey, {
                        key: peerKey,
                        displayName: peerName,
                        role: 'user',
                        unreadCount: 0,
                        lastMessage: '',
                        lastTime: '',
                        lastId: 0
                    });
                }
                const c = contactMap.get(peerKey);
                if (c && c.lastId === 0) {
                    const plain = await decryptText(m.body, secret);
                    c.lastId = m.id;
                    c.lastMessage = (m.sender_key === myKey ? 'You: ' : '') + plain;
                    c.lastTime = formatMessageTime(m.created_at);
                }
            }

            const contacts = Array.from(contactMap.values()).sort((a, b) => {
                if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
                if (b.lastId !== a.lastId) return b.lastId - a.lastId;
                return a.displayName.localeCompare(b.displayName);
            });

            return secureJson({ contacts });
        }

        // ================================
        // GET: Direct thread with a specific person
        // ================================
        if (request.method === 'GET' && action === 'thread') {
            const peerName = (url.searchParams.get('with') || '').trim();
            const peerKey = normalizeKey(peerName);
            if (!peerKey || peerKey === myKey) {
                return secureJson({ error: 'Invalid recipient.' }, 400);
            }

            // Mark incoming messages from this peer as read
            await env.DB.prepare(
                'UPDATE messages SET is_read = 1 WHERE sender_key = ? AND recipient_key = ? AND is_read = 0'
            ).bind(peerKey, myKey).run();

            const { results } = await env.DB.prepare(
                `SELECT id, sender_key, sender_name, body, is_read, is_edited, created_at
                 FROM messages
                 WHERE (sender_key = ? AND recipient_key = ?)
                    OR (sender_key = ? AND recipient_key = ?)
                 ORDER BY id DESC LIMIT 100`
            ).bind(myKey, peerKey, peerKey, myKey).all();

            const ordered = (results || []).reverse();
            const messages = [];
            for (const row of ordered) {
                messages.push({
                    id: row.id,
                    senderName: row.sender_name,
                    isMine: row.sender_key === myKey,
                    body: await decryptText(row.body, secret),
                    isRead: Boolean(row.is_read),
                    isEdited: Boolean(row.is_edited),
                    createdAt: formatMessageTime(row.created_at)
                });
            }

            return secureJson({ with: peerName, messages });
        }

        // ================================
        // POST: Send, Edit, or Delete a direct message
        // ================================
        if (request.method === 'POST') {
            let payload;
            try {
                payload = await request.json();
            } catch {
                return secureJson({ error: 'Invalid JSON body.' }, 400);
            }

            if (payload?.action === 'edit') {
                const messageId = Number(payload.messageId || 0);
                const plainBody = String(payload.body || '').trim();
                if (!Number.isInteger(messageId) || messageId <= 0) {
                    return secureJson({ error: 'Invalid message ID.' }, 400);
                }
                if (!plainBody || plainBody.length > 2000) {
                    return secureJson({ error: 'Message must be between 1 and 2000 characters.' }, 400);
                }
                const existing = await env.DB.prepare(
                    'SELECT id, sender_key FROM messages WHERE id = ?'
                ).bind(messageId).first();
                if (!existing) {
                    return secureJson({ error: 'Message not found.' }, 404);
                }
                if (existing.sender_key !== myKey) {
                    return secureJson({ error: 'Forbidden. You can only edit your own messages.' }, 403);
                }
                const encryptedBody = await encryptText(plainBody, secret);
                await env.DB.prepare(
                    'UPDATE messages SET body = ?, is_edited = 1 WHERE id = ?'
                ).bind(encryptedBody, messageId).run();

                return secureJson({ success: true, messageId, body: plainBody, isEdited: true });
            }

            if (payload?.action === 'delete') {
                const messageId = Number(payload.messageId || 0);
                if (!Number.isInteger(messageId) || messageId <= 0) {
                    return secureJson({ error: 'Invalid message ID.' }, 400);
                }
                const existing = await env.DB.prepare(
                    'SELECT id, sender_key FROM messages WHERE id = ?'
                ).bind(messageId).first();
                if (!existing) {
                    return secureJson({ error: 'Message not found.' }, 404);
                }
                if (existing.sender_key !== myKey && session.role !== 'admin') {
                    return secureJson({ error: 'Forbidden. You can only delete your own messages.' }, 403);
                }
                await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(messageId).run();
                return secureJson({ success: true, messageId });
            }

            if (payload?.action !== 'send') {
                return secureJson({ error: 'Invalid action.' }, 400);
            }

            const recipientName = String(payload.recipient || '').trim();
            const recipientKey = normalizeKey(recipientName);
            const plainBody = String(payload.body || '').trim();

            if (!recipientKey || recipientKey === myKey) {
                return secureJson({ error: 'Please select a valid team member.' }, 400);
            }
            if (!plainBody || plainBody.length > 2000) {
                return secureJson({ error: 'Message must be between 1 and 2000 characters.' }, 400);
            }

            if (isRestricted && recipientKey !== 'administrator') {
                const { results: adminRows } = await env.DB.prepare(
                    "SELECT display_name FROM users WHERE status = 'active' AND role = 'admin'"
                ).all();
                let isRecipientAdmin = false;
                for (const u of (adminRows || [])) {
                    const name = (await decryptText(u.display_name, secret)).trim();
                    if (normalizeKey(name) === recipientKey) {
                        isRecipientAdmin = true;
                        break;
                    }
                }
                if (!isRecipientAdmin) {
                    return secureJson({ error: 'Restricted accounts can only message administrators.' }, 403);
                }
            }

            const encryptedBody = await encryptText(plainBody, secret);
            const createdAt = nowIST();

            const insertRes = await env.DB.prepare(
                `INSERT INTO messages (sender_key, sender_name, recipient_key, recipient_name, body, is_read, created_at)
                 VALUES (?, ?, ?, ?, ?, 0, ?)`
            ).bind(myKey, myName, recipientKey, recipientName, encryptedBody, createdAt).run();

            return secureJson({
                success: true,
                message: {
                    id: insertRes?.meta?.last_row_id || Date.now(),
                    senderName: myName,
                    isMine: true,
                    body: plainBody,
                    isRead: false,
                    createdAt: formatMessageTime(createdAt)
                }
            });
        }

        return secureJson({ error: 'Invalid request.' }, 400);
    } catch (err) {
        console.error('Messages API error:', err);
        return secureJson({ error: 'Failed to process message request.' }, 500);
    }
}
