const LOCAL_SUPABASE_HOSTS = new Set(['kong', '127.0.0.1', 'localhost', 'host.docker.internal']);

export function qaEnvironment(supabaseUrl) {
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol === 'http:' && LOCAL_SUPABASE_HOSTS.has(url.hostname)) return 'local';
    return null;
  } catch {
    return null;
  }
}

export function allowedQaOrigin(origin, environment) {
  if (!origin || environment !== 'local') return null;
  try {
    const url = new URL(origin);
    const host = url.hostname;
    if (url.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')) return origin;
    return null;
  } catch {
    return null;
  }
}
