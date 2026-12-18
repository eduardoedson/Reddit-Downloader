export function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 200);
}

/** Splits a user-provided folder into safe path segments. */
export function sanitizeFolder(folder: string): string {
  return folder
    .split(/[\\/]+/)
    .map((part) =>
      part
        .trim()
        .replace(/[:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/^\.+$/, '')
        .replace(/[. ]+$/, ''),
    )
    .filter(Boolean)
    .join('/');
}

export function extensionFromUrl(url: string, fallback: string): string {
  try {
    const u = new URL(url);
    const fmt = u.searchParams.get('format');
    if (fmt && /^[a-z0-9]{2,5}$/i.test(fmt)) return fmt.toLowerCase();
    const m = u.pathname.match(/\.([a-z0-9]{2,5})$/i);
    if (m) return m[1].toLowerCase();
  } catch {
    // Ignore invalid URLs and use the fallback extension.
  }
  return fallback;
}

export type TemplateValues = Record<string, string | number | undefined>;

/** Value safe to use inside one path segment. */
function cleanValue(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Replaces {token} placeholders. Unknown tokens are kept as typed so a typo
 * is visible in the preview instead of silently disappearing.
 */
export function applyTemplate(template: string, values: TemplateValues): string {
  return template
    .replace(/\{([a-zA-Z]+)\}/g, (match, token: string) => {
      const value = values[token];
      return value === undefined ? match : cleanValue(String(value));
    })
    .trim();
}

/** YYYY-MM-DD in local time. */
export function formatDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
