import { API_BASE } from '../config';

/**
 * Returns the self-hosted (or CDN-hosted via VITE_PHOTO_BASE_URL) 180x225 (4:5 portrait)
 * WebP headshot URL for a player's MLBAM ID.
 */
export function getPlayerPhotoUrl(mlbamId: number): string {
  const base = (import.meta.env.VITE_PHOTO_BASE_URL || `${API_BASE}/headshots`).replace(/\/+$/, '');
  return `${base}/${mlbamId}.webp?v=3`;
}
