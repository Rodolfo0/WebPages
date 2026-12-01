/** Lowercase letters, numbers and single hyphens between words. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Also the longest DNS label, so a slug can become a subdomain later. */
export const SLUG_MAX_LENGTH = 63;

/** Format only. Reserved words are a rule for choosing a slug, not for resolving an existing one. */
export function isSlug(value: string) {
  return value.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(value);
}
