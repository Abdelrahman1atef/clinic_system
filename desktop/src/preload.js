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
