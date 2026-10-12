import type { EmbeddedSignupConfig } from '../../api/communication';

/**
 * 027 (research R6): Meta's JavaScript SDK, loaded on demand — only when a clinic presses *Connect WhatsApp*, never
 * with the app. The Content-Security-Policy of the clinic app host allows exactly this script and Meta's frame.
 */
interface FacebookSdk {
  init: (options: { appId: string; version: string; cookie: boolean; xfbml: boolean }) => void;
  login: (callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>) => void;
}
declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js';
const META_ORIGINS = new Set(['https://www.facebook.com', 'https://web.facebook.com']);

let loading: Promise<FacebookSdk> | null = null;

export const loadFacebookSdk = (config: EmbeddedSignupConfig): Promise<FacebookSdk> => {
  if (window.FB) return Promise.resolve(window.FB);
  loading ??= new Promise<FacebookSdk>((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId: config.app_id, version: config.graph_version, cookie: true, xfbml: false });
      resolve(window.FB!);
    };
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.onerror = () => {
      loading = null;
      reject(new Error('sdk_blocked'));
    };
    document.head.appendChild(script);
  });
  return loading;
};

export interface SignupSession {
  phone_number_id: string;
  waba_id: string;
}

/** Listens for the `WA_EMBEDDED_SIGNUP` message Meta posts when the customer finishes; returns a function that stops listening. */
export const listenForSignup = (onFinish: (session: SignupSession) => void, onCancel: () => void): (() => void) => {
  const handler = (event: MessageEvent) => {
    if (!META_ORIGINS.has(event.origin)) return;
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (data.event === 'FINISH' && data.data?.phone_number_id && data.data?.waba_id) {
        onFinish({ phone_number_id: String(data.data.phone_number_id), waba_id: String(data.data.waba_id) });
      } else if (data.event === 'CANCEL') {
        onCancel();
      }
    } catch {
      /* a message that is not ours */
    }
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
};

/** Opens Meta's signup dialog; resolves with the one-time code, or null when the customer closed it. */
export const requestSignupCode = (sdk: FacebookSdk, config: EmbeddedSignupConfig): Promise<string | null> =>
  new Promise((resolve) => {
    sdk.login((response) => resolve(response.authResponse?.code ?? null), {
      config_id: config.config_id,
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, sessionInfoVersion: '3' },
    });
  });
