/** Follow an authenticated one-use download URL in the current tab. */
export const navigateExternal = (url: string): void => window.location.assign(url);
