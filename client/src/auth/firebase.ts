import type { FirebaseOptions } from 'firebase/app';

/**
 * #702: Google sign-in through Firebase Auth — the browser half.
 *
 * The server verifies a **Firebase ID token** (`server/src/modules/auth/auth.firebase.ts`); this module is what produces one. The Firebase web
 * config comes from the build's environment and never from code: with any of it missing, `googleSignInConfigured` is false and the sign-in
 * screen offers nothing, so a build with no Firebase project behaves exactly as it did before this feature existed.
 *
 * The SDK is imported **on demand**, inside the press: it is not part of the first download, it costs nothing on a screen nobody signs in on
 * with Google, and a clinic whose build carries no config never loads it at all. `signInWithPopup` is Firebase's own popup flow — the popup
 * itself is Firebase's page, so the clinic app's own origin runs none of this code from anywhere else.
 *
 * The values, and where they come from (Firebase console → Project settings → Your apps → Web app → SDK setup and configuration):
 *   VITE_FIREBASE_API_KEY      apiKey
 *   VITE_FIREBASE_AUTH_DOMAIN  authDomain        (<project>.firebaseapp.com)
 *   VITE_FIREBASE_PROJECT_ID   projectId         (the same value the server verifies against)
 *   VITE_FIREBASE_APP_ID       appId
 *   VITE_FIREBASE_MESSAGING_SENDER_ID  messagingSenderId  (optional; the SDK works without it)
 */
const config: FirebaseOptions = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
};

/** Whether this build carries enough of the Firebase web config to attempt a sign-in at all. */
export const googleSignInConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);

/** Why a Google sign-in did not produce a token. `cancelled` is the person closing the popup — not an error to show. */
export type GoogleSignInFailure = 'cancelled' | 'blocked' | 'failed';

export type GoogleSignInAnswer = { idToken: string } | { failure: GoogleSignInFailure };

/**
 * Signs in with Google and returns the Firebase ID token, or why not. Nothing is sent to the clinic's API from here: the caller posts the
 * token to `/auth/google`, which is the only place that decides whether it is good for a session.
 */
export const signInWithGoogle = async (): Promise<GoogleSignInAnswer> => {
  if (!googleSignInConfigured) return { failure: 'failed' };
  try {
    const [{ initializeApp, getApp, getApps }, auth] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    // One Firebase app per page: a second press reuses the first, and a hot reload does not register another.
    const app = getApps().length ? getApp() : initializeApp(config);
    const provider = new auth.GoogleAuthProvider();
    // Always the chooser: a clinic machine is often shared, and the browser's remembered account may not be the person at it.
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await auth.signInWithPopup(auth.getAuth(app), provider);
    return { idToken: await credential.user.getIdToken() };
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return { failure: 'cancelled' };
    // The domain is not on the Firebase project's authorised list, the provider is not enabled, or the browser refused the popup.
    if (code === 'auth/popup-blocked' || code === 'auth/unauthorized-domain' || code === 'auth/operation-not-allowed') return { failure: 'blocked' };
    return { failure: 'failed' };
  }
};
