/** MVP v1.16 §6 rule 13 / §7 rule 12: people's photos are JPEG or PNG of at most 2 MB (the server checks the bytes again). */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;

/** The same rule, checked before sending: why a file is refused, or `null`. */
export const checkPhotoFile = (file: File): 'invalid_type' | 'too_large' | null => {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'invalid_type';
  if (file.size > IMAGE_MAX_BYTES) return 'too_large';
  return null;
};
