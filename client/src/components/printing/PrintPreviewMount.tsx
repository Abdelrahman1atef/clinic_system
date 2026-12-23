import { Suspense, lazy, useSyncExternalStore } from 'react';
import { currentPreview, subscribePreview } from './previewStore';

/**
 * #448: the preview dialog, loaded when it is first needed.
 *
 * The dialog is not part of the first download: `lazy` puts it in its own chunk, and this returns nothing until a document is shown, so a person who
 * never prints anything never fetches it. The store stays in the main bundle because `printPdf` writes to it, which is the whole point - a call site
 * does not have to know whether the dialog has been loaded.
 */
const PrintPreviewDialog = lazy(() => import('./PrintPreviewDialog'));

export const PrintPreviewMount = () => {
  const preview = useSyncExternalStore(subscribePreview, currentPreview, currentPreview);
  if (preview === null) return null;
  return (
    <Suspense fallback={null}>
      <PrintPreviewDialog />
    </Suspense>
  );
};
