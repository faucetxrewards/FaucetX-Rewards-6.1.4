const configuredApiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();

export function apiUrl(path: string): string {
  if (!configuredApiBase) return path;

  const base = configuredApiBase.replace(/\/+$/, '');
  return `${base}/${path.replace(/^\/+/, '')}`;
}