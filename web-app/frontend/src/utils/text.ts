/**
 * Strip Unicode combining diacritics (e.g. ú -> u, á -> a, ñ -> n) and
 * lowercase for accent-insensitive client-side search matching.
 */
export function foldText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
