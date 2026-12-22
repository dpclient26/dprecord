import {
    resolveSession,
    isSameOrigin,
    decryptText,
    ensureRbacSchema,
    toIST,
    nowIST,
    getClientIP,
    logAudit,
    secureJson
} from '../_lib/security.js';

let remarksColumnReady = false;

async function ensureRequestsRemarksColumn(db) {
    if (remarksColumnReady) return;
    try {
        const info = await db.prepare('PRAGMA table_info(requests)').all();
        const hasRemarks = (info.results || []).some((col) => col.name === 'remarks');
        if (!hasRemarks) {
            await db.prepare('ALTER TABLE requests ADD COLUMN remarks TEXT').run();
        }
        remarksColumnReady = true;
    } catch (err) {
        console.warn('Could not auto-migrate remarks column:', err.message);
    }
}

function mapRecord(r) {
    return {
        'Reference Number/Ticket Number': r.ref_id,
        'Requested Department': r.requested_dept,
        'Request Date': r.request_date,
        'Letter / Email Reference': r.letter_ref,
        'Action Taken By': r.action_by,
        'Problem Statement / Objective': r.problem,
        'Datasets Used': r.datasets,
        'Date for Data Dump': r.data_dump_date,
        'Received Count': r.received_count,
        'Result Shared Mode': r.shared_mode,
        'Analysis Outcome': r.analysis,
        'Status': r.status,
        'Savings': r.savings,
        'Notes/Remarks': r.remarks || '',
        'Timestamp': toIST(r.timestamp)
    };
}

export async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    let action = url.searchParams.get('action');

    // CSRF & Content-Type check for state-changing requests
    if (request.method === 'POST') {
        if (!isSameOrigin(request)) {
            return secureJson({ error: 'Forbidden.' }, 403);
        }

        const contentType = request.headers.get('Content-Type') || '';
        if (!contentType.includes('application/x-www-form-urlencoded')) {
            return secureJson({ error: 'Invalid content type.' }, 415);
        }
    }

    // Verify encrypted session & live user status/role from D1
    const tokenPayload = await resolveSession(request, env);

    if (!tokenPayload || !tokenPayload.user) {
        return secureJson({ error: 'Unauthorized. Please log in.' }, 401);
    }

    const isAdmin = tokenPayload.role === 'admin';
    const isRestricted = tokenPayload.role === 'restricted';
    const userDisplayName = (tokenPayload.displayName || tokenPayload.user || '').trim();
    const userLower = (tokenPayload.user || '').trim().toLowerCase();
    const clientIP = getClientIP(request);

    const isOwnRecord = (actionByVal) => {
        const owner = (actionByVal || '').trim().toLowerCase();
        return Boolean(owner && (owner === userDisplayName.toLowerCase() || owner === userLower));
    };

    try {
        // ================================
        // GET: Fetch active member avatars map (keyed by lowercase display_name)
        // ================================
        if (request.method === 'GET' && action === 'avatars') {
            const avatars = {};
            try {
                await ensureRbacSchema(env.DB);
                const { results } = await env.DB.prepare(
                    "SELECT display_name, avatar FROM users WHERE status = 'active' AND avatar IS NOT NULL AND avatar != ''"
                ).all();
                const secret = env.AUTH_SECRET || '';
                for (const row of (results || [])) {
                    const name = (await decryptText(row.display_name, secret)).trim().toLowerCase();
                    if (isRestricted && name !== userDisplayName.toLowerCase() && name !== userLower) {
                        continue;
                    }
                    if (name && row.avatar && String(row.avatar).startsWith('data:image/')) {
                        avatars[name] = row.avatar;
                    }
                }
            } catch (err) {
                console.warn('Avatars fetch skipped:', err.message);
            }
            return secureJson({ avatars });
        }

        // ================================
        // GET: Fetch all records (scoped to own records for 'restricted' role)
        // ================================
        if (request.method === 'GET' && action === 'get') {
            await ensureRequestsRemarksColumn(env.DB);
            const { results } = isRestricted
                ? await env.DB.prepare(
                    'SELECT * FROM requests WHERE LOWER(TRIM(action_by)) IN (?, ?) ORDER BY id DESC'
                ).bind(userDisplayName.toLowerCase(), userLower).all()
                : await env.DB.prepare(
                    'SELECT * FROM requests ORDER BY id DESC'
                ).all();

            return secureJson(results.map(mapRecord));
        }

        // ================================
        // GET: Fetch single record by ID
        // ================================
        if (request.method === 'GET' && action === 'get_one') {
            await ensureRequestsRemarksColumn(env.DB);
            const id = url.searchParams.get('id');
            if (!id) {
                return Response.json({ error: 'Missing id parameter.' }, { status: 400 });
            }

            const r = await env.DB.prepare(
                'SELECT * FROM requests WHERE ref_id = ?'
            ).bind(id).first();

            if (!r) {
                return Response.json({ error: 'Record not found.' }, { status: 404 });
            }

            if (isRestricted && !isOwnRecord(r.action_by)) {
                return secureJson({ error: 'Forbidden. You can only view your own records.' }, 403);
            }

            return secureJson(mapRecord(r));
        }

        // ================================
        // POST: Add or Update
        // ================================
        if (request.method === 'POST') {
            const bodyText = await request.text();
            const data = new URLSearchParams(bodyText);
            const get = (key) => data.get(key) || '';

            if (!action) {
                action = data.get('action');
            }

            const VALID_STATUSES = ['Pending', 'In Progress', 'Completed'];
            const MAX_FIELD_LENGTH = 2000;

            const status = get('Status') || 'Pending';
            if (!VALID_STATUSES.includes(status)) {
                return Response.json({ error: 'Invalid status value.' }, { status: 400 });
            }

            const fieldsToCheck = [
                'Requested Department', 'Letter / Email Reference', 'Action Taken By',
                'Problem Statement / Objective', 'Datasets Used', 'Received Count',
                'Result Shared Mode', 'Analysis Outcome', 'Savings', 'Notes/Remarks'
            ];
            for (const field of fieldsToCheck) {
                if (get(field).length > MAX_FIELD_LENGTH) {
                    return Response.json({ error: `Field "${field}" exceeds maximum length.` }, { status: 400 });
                }
            }

            // ----- ADD NEW RECORD -----
            if (action === 'add') {
                // Non-admin users can only create records under their own displayName
                const actionBy = isAdmin ? get('Action Taken By') : userDisplayName;

                const year = new Date().getFullYear().toString();
                const STARTING_NUMBER = 48;

                const maxResult = await env.DB.prepare(
                    'SELECT ref_id FROM requests WHERE ref_id LIKE ? ORDER BY LENGTH(ref_id) DESC, ref_id DESC LIMIT 1'
                ).bind(year + '%').first();

                let nextCount = STARTING_NUMBER + 1;
                if (maxResult && maxResult.ref_id) {
                    const lastNum = parseInt(maxResult.ref_id.substring(4), 10);
                    if (!isNaN(lastNum)) nextCount = lastNum + 1;
                }

                const newRefId = year + String(nextCount).padStart(4, '0');

                await ensureRequestsRemarksColumn(env.DB);

                await env.DB.prepare(
                    `INSERT INTO requests
                    (ref_id, requested_dept, request_date, letter_ref, action_by, problem,
                     datasets, data_dump_date, received_count, shared_mode,
                     analysis, status, savings, remarks, timestamp)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                ).bind(
                    newRefId,
                    get('Requested Department'),
                    get('Request Date'),
                    get('Letter / Email Reference'),
                    actionBy,
                    get('Problem Statement / Objective'),
                    get('Datasets Used'),
                    get('Date for Data Dump'),
                    get('Received Count'),
                    get('Result Shared Mode'),
                    get('Analysis Outcome'),
                    status,
                    get('Savings'),
                    get('Notes/Remarks'),
                    nowIST()
                ).run();

                await logAudit(env, {
                    userId: tokenPayload.userId || 0,
                    username: tokenPayload.user,
                    action: 'add_record',
                    targetType: 'record',
                    targetId: newRefId,
                    details: {
                        department: get('Requested Department'),
                        action_by: actionBy,
                        status
                    },
                    ipAddress: clientIP
                });

                return secureJson({ result: 'success', action: 'added', id: newRefId });
            }

            // ----- UPDATE EXISTING RECORD -----
            if (action === 'update') {
                const originalId = get('originalId');
                if (!originalId) {
                    return secureJson({ error: 'Missing originalId for update.' }, 400);
                }

                const existing = await env.DB.prepare(
                    'SELECT action_by FROM requests WHERE ref_id = ?'
                ).bind(originalId).first();

                if (!existing) {
                    return secureJson({ error: 'Record not found.' }, 404);
                }

                // Server-side ownership check for non-admin users
                if (!isAdmin) {
                    const recordOwner = (existing.action_by || '').trim().toLowerCase();
                    const userLower = (tokenPayload.user || '').trim().toLowerCase();
                    if (recordOwner !== userDisplayName.toLowerCase() && recordOwner !== userLower) {
                        return secureJson(
                            { error: 'Forbidden. You can only edit your own records.' },
                            403
                        );
                    }
                }

                // Non-admins cannot reassign Action Taken By to another user
                const actionBy = isAdmin ? get('Action Taken By') : existing.action_by;

                await ensureRequestsRemarksColumn(env.DB);

                await env.DB.prepare(
                    `UPDATE requests SET
                    requested_dept = ?, request_date = ?, letter_ref = ?, action_by = ?,
                    problem = ?, datasets = ?, data_dump_date = ?, received_count = ?,
                    shared_mode = ?, analysis = ?, status = ?, savings = ?, remarks = ?
                    WHERE ref_id = ?`
                ).bind(
                    get('Requested Department'),
                    get('Request Date'),
                    get('Letter / Email Reference'),
                    actionBy,
                    get('Problem Statement / Objective'),
                    get('Datasets Used'),
                    get('Date for Data Dump'),
                    get('Received Count'),
                    get('Result Shared Mode'),
                    get('Analysis Outcome'),
                    status,
                    get('Savings'),
                    get('Notes/Remarks'),
                    originalId
                ).run();

                await logAudit(env, {
                    userId: tokenPayload.userId || 0,
                    username: tokenPayload.user,
                    action: 'update_record',
                    targetType: 'record',
                    targetId: originalId,
                    details: {
                        department: get('Requested Department'),
                        action_by: actionBy,
                        status
                    },
                    ipAddress: clientIP
                });

                return secureJson({ result: 'success', action: 'updated' });
            }
        }

        return secureJson({ error: 'Invalid action or method.' }, 400);
    } catch (error) {
        console.error('D1 proxy error:', error);
        return secureJson({ error: 'An unexpected error occurred.' }, 500);
    }
}
