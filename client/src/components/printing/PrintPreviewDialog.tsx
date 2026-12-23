import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from '../ui';
import { previewUrlOf, printBlob } from '../billing/reportHeaders';
import { closePreview, currentPreview, subscribePreview } from './previewStore';

/**
 * #448: the document on the screen before it goes to a printer.
 *
 * Owner 2026-12-22, testing the installed app: "printing works on a retry, but there is no preview." Nothing had been removed - every print in the
 * product went straight to a printer, in the browser through a hidden 0x0 iframe and in the shell silently through the operating system - so the
 * feature never existed.
 *
 * The document is the one that would be printed: `printPdf` builds the blob once and hands it here, so the preview cannot disagree with the print.
 * The frame is Chromium's own PDF viewer, which carries its own toolbar and its own print button; that button prints the bytes a person is looking
 * at, which is a person asking. The dialog's *Print* is the other route to the same bytes, through `printBlob`, and it is the one the product's own
 * buttons use.
 */
export const PrintPreviewDialog = () => {
  const { t } = useTranslation();
  const preview = useSyncExternalStore(subscribePreview, currentPreview, currentPreview);
  // The object URL lives exactly as long as the preview. The print path revokes its own after sixty seconds, which is right for a frame that only
  // exists to be printed and wrong here: a document someone leaves open while they check a line is a normal thing to do, and revoking the URL under
  // them empties the frame they are reading. Made during render from the preview itself, so there is no state to keep in step with it; released in the
  // cleanup, which runs when the preview changes, when it closes, and when the app unmounts.
  const shown = useMemo(() => (preview === null ? null : previewUrlOf(preview.blob)), [preview]);
  useEffect(
    () => () => {
      if (shown !== null) shown.release();
    },
    [shown],
  );
  const url = shown === null ? null : shown.url;

  const onPrint = (): void => {
    if (preview === null) return;
    const { blob, fileName } = preview;
    // Closed first, so the print dialog is not stacked behind a modal. The blob is already in hand, so closing cannot take the document with it.
    closePreview();
    void printBlob(blob, fileName);
  };

  return (
    <Modal
      open={preview !== null}
      onClose={closePreview}
      title={t('print.preview_title')}
      size="xl"
      // Nothing here can be edited, so there is nothing to warn about losing: Escape and the close button just close.
      confirmClose={false}
      footer={
        <>
          <Button variant="secondary" onClick={closePreview}>
            {t('print.preview_close')}
          </Button>
          <Button onClick={onPrint}>{t('print.preview_print')}</Button>
        </>
      }
    >
      {url !== null && (
        <iframe
          title={t('print.preview_title')}
          data-testid="print-preview-frame"
          src={url}
          // A viewport-relative height, so a 1366x768 front desk still sees the footer rather than a dialog taller than the screen.
          style={{ height: 'min(70vh, calc(100vh - 12rem))' }}
          className="w-full border-0"
        />
      )}
    </Modal>
  );
};

/** Default, so the app can load this dialog as its own chunk: a preview is not part of the first download (#448). */
export default PrintPreviewDialog;
