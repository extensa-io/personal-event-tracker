/** Restrict detail return links to the directory, not arbitrary redirect targets. */
export function attendeeReturnHref(value?: string): string {
  if (!value || value.length > 20000 || /[\x00-\x1f\\]/.test(value)) return '/attendees';
  try {
    const url = new URL(value, 'https://directory.invalid');
    if (!value.startsWith('/attendees') || url.origin !== 'https://directory.invalid' || url.pathname !== '/attendees') return '/attendees';
    const params = new URLSearchParams();
    for (const key of ['q', 'spec', 'mode', 'page']) {
      const entry = url.searchParams.get(key);
      if (entry !== null) params.set(key, entry);
    }
    return params.size ? `/attendees?${params}` : '/attendees';
  } catch { return '/attendees'; }
}
