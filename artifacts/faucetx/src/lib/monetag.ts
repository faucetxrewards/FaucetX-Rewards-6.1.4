import { openExternalLink } from './telegram';

const monetagDirectLink = import.meta.env.VITE_MONETAG_DIRECT_LINK?.trim();

export function openMonetagDirectLink() {
  if (!monetagDirectLink) return;

  try {
    const url = new URL(monetagDirectLink);
    if (url.protocol !== 'https:') return;
    openExternalLink(url.toString());
  } catch {
    // Keep the reward claim usable when deployment configuration is invalid.
  }
}