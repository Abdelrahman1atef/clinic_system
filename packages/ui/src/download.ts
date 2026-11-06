/**
 * 062 (FR-050): the one place a generated file leaves the app. The object URL is released only after the download has had
 * time to begin (a same-tick or next-task revoke can cancel a large download in some browsers).
 */
export const REVOKE_DELAY_MS = 10_000;

const releaseLater = (url: string): void => {
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
};

/**
 * Saves a blob under the given name. The link is put in the document for the click (some browsers ignore a click on a
 * detached link) and removed at once; the object URL is revoked after `REVOKE_DELAY_MS`.
 */
export const saveBlob = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    releaseLater(url);
  }
};

/** Opens a blob in a new tab (a PDF or image the user reads rather than saves); the URL is revoked after the same delay. */
export const openBlobInTab = (blob: Blob): void => {
  const url = URL.createObjectURL(blob);
  try {
    window.open(url, '_blank', 'noopener');
  } finally {
    releaseLater(url);
  }
};
