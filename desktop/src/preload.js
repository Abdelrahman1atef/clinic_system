/**
 * T021 (079 WP-27): the only bridge between the certificate page and the app.
 *
 * Four named commands, and nothing else: no `invoke` that takes a channel name from the page, no `require`, no filesystem. The page is one file
 * with no framework and no build step, and it decides nothing - it renders what these return.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clinic', {
  report: () => ipcRenderer.invoke('ca:report'),
  install: () => ipcRenderer.invoke('ca:install'),
  remove: () => ipcRenderer.invoke('ca:remove'),
  open: () => ipcRenderer.invoke('ca:open'),
});

/**
 * Owner 2026-12-22: the window's print path.
 *
 * The page's own route to a printer - a hidden iframe with the PDF in it, and `contentWindow.print()` - is a browser's, and Electron does not implement
 * it for a PDF: the call returns, throws nothing and prints nothing. So the document goes to the window, as bytes: a `blob:` URL belongs to this
 * renderer and the window cannot read it. A browser has no `shellMenu` and keeps its own route.
 */
contextBridge.exposeInMainWorld('shellMenu', {
  print: (bytes, filename) => ipcRenderer.invoke('shell:print', { bytes, filename }),
});
