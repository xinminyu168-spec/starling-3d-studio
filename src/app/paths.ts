/**
 * Resolves a public-root asset path (such as `/assets/...`, `/previews/...`, or `/draco/`)
 * against Vite's configured `import.meta.env.BASE_URL`, allowing the app to run seamlessly
 * at both `/` (local dev) and subpath deployments like `https://felixpy.com/vitrine/`.
 */
export function withBaseUrl(path: string): string {
  if (!path || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) {
    return path;
  }
  const base = import.meta.env.BASE_URL || '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  if (
    normalizedBase !== '/' &&
    (path === normalizedBase.slice(0, -1) || path.startsWith(normalizedBase))
  ) {
    return path;
  }
  const stripped = path.replace(/^\/+/, '');
  return `${normalizedBase}${stripped}`;
}
