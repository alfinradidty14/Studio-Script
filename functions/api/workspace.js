import { jsonResponse } from '../_lib/auth.js';

const MAX_WORKSPACE_BYTES = 4_500_000; // ~4.5 MB safety cap per workspace JSON

export async function onRequestGet(context) {
  const { env } = context;
  const auth = context.data.auth;
  const targetUserId = auth.effectiveUser.id;

  const row = await env.DB.prepare(
    'SELECT data_json, project_count, updated_at FROM workspaces WHERE user_id = ?'
  ).bind(targetUserId).first();

  if (!row) {
    return jsonResponse({
      hasCloudData: false,
      data: null,
      updatedAt: null,
      owner: auth.effectiveUser
    });
  }

  let parsed = null;
  try {
    parsed = JSON.parse(row.data_json);
  } catch {
    parsed = null;
  }

  return jsonResponse({
    hasCloudData: !!parsed,
    data: parsed,
    projectCount: row.project_count || 0,
    updatedAt: row.updated_at,
    owner: auth.effectiveUser
  });
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = context.data.auth;
  const targetUserId = auth.effectiveUser.id;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Payload workspace JSON tidak valid.' }, 400);
  }

  const workspaceData = body?.data;
  if (!workspaceData || typeof workspaceData !== 'object') {
    return jsonResponse({ error: 'Field data workspace wajib berupa objek.' }, 400);
  }

  const forceSave = body?.force === true;
  const baseUpdatedAt = typeof body?.baseUpdatedAt === 'string' ? body.baseUpdatedAt : null;

  // Optimistic Concurrency Check: prevent stale background tabs/devices from overwriting newer work
  if (!forceSave && baseUpdatedAt) {
    const existing = await env.DB.prepare(
      'SELECT updated_at FROM workspaces WHERE user_id = ?'
    ).bind(targetUserId).first();
    if (existing?.updated_at && existing.updated_at !== baseUpdatedAt) {
      return jsonResponse(
        {
          error: 'CONFLICT',
          message: 'Workspace telah diperbarui dari tab atau perangkat lain.',
          serverUpdatedAt: existing.updated_at
        },
        409
      );
    }
  }

  const serialized = JSON.stringify(workspaceData);
  if (serialized.length > MAX_WORKSPACE_BYTES) {
    return jsonResponse(
      { error: 'Ukuran workspace melebihi batas 4.5 MB. Kompres gambar storyboard atau gunakan Export JSON.' },
      413
    );
  }

  const projectCount = Array.isArray(workspaceData.projects) ? workspaceData.projects.length : 0;
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO workspaces (user_id, data_json, project_count, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       data_json = excluded.data_json,
       project_count = excluded.project_count,
       updated_at = excluded.updated_at`
  ).bind(targetUserId, serialized, projectCount, now).run();

  return jsonResponse({
    ok: true,
    updatedAt: now,
    projectCount,
    ownerId: targetUserId
  });
}
