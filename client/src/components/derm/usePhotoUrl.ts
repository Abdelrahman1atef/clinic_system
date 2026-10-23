import { useEffect, useState } from 'react';
import { fetchFile } from '../../api/documents';

/**
 * 038: an object URL for a clinical photograph (read through the documents download — a sensitive read the server
 * records), revoked when the component goes or the document changes. `null` while loading or when it failed.
 */
export function usePhotoUrl(documentId: string | null | undefined): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ id: string | null; url: string | null; failed: boolean }>({ id: null, url: null, failed: false });

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    let made: string | null = null;
    fetchFile(documentId, { inline: true })
      .then((blob) => {
        if (cancelled) return;
        made = URL.createObjectURL(blob);
        setState({ id: documentId, url: made, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ id: documentId, url: null, failed: true });
      });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [documentId]);

  return state.id === documentId ? { url: state.url, failed: state.failed } : { url: null, failed: false };
}
