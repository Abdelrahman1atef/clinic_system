import { Avatar, type AvatarProps } from './ui';
import { useImageUrl } from './imageStore';

export interface ImageAvatarProps extends Omit<AvatarProps, 'src'> {
  /** Where the API serves the photo (`photo_url` / `avatar_url`), or `null` when the person has none. */
  src: string | null | undefined;
}

/**
 * 021 US18 (FR-114, FR-116; MVP v1.16 §7 rule 12): a person's photo on a card — fetched through the API client and kept
 * for the session (`imageStore`); the initials while it loads, when there is none or when it cannot be read. 048 (MVP
 * v1.46 §7 rule 12): a patient's `gender` shows the man or woman figure in those cases instead (initials for `other`, no
 * gender, and staff, whose call sites pass none).
 */
export function ImageAvatar({ src, name, alt, ...rest }: ImageAvatarProps) {
  const url = useImageUrl(src);
  return <Avatar name={name} src={url ?? undefined} alt={url ? alt ?? name : undefined} {...rest} />;
}

export default ImageAvatar;
