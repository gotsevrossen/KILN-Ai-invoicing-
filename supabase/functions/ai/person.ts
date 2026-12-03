/**
 * The signed-in person's id from their sign-in token. Read only after use_ai_quota_for() accepted
 * that same token, so the database has already checked it.
 */
export function personId(auth: string): string | null {
  try {
    const part = auth.replace(/^Bearer\s+/i, '').split('.')[1] ?? '';
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof json.sub === 'string' && /^[0-9a-f-]{36}$/i.test(json.sub) ? json.sub : null;
  } catch {
    return null;
  }
}
