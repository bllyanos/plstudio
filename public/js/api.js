/** Talks to the local SQLite-backed server. Everything else in the app works without it. */
async function request(method, path, body, options = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    ...options,
  });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

export const api = {
  list: () => request('GET', '/languages'),
  create: (design) => request('POST', '/languages', design),
  update: (id, design) => request('PUT', `/languages/${id}`, design),
  remove: (id) => request('DELETE', `/languages/${id}`),
  revisions: (id) => request('GET', `/languages/${id}/revisions`),
  loadWorkspace: () => request('GET', '/workspace'),
  saveWorkspace: (state, leaving = false) => request('PUT', '/workspace', state, { keepalive: leaving }),
};
