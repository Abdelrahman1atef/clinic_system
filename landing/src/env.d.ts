/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_BRAND_NAME?: string;
  readonly PUBLIC_BRAND_NAME_AR?: string;
  readonly PUBLIC_SITE_URL?: string;
  readonly PUBLIC_APP_URL?: string;
  readonly PUBLIC_API_URL?: string;
  readonly PUBLIC_API_SAME_ORIGIN?: string;
  readonly PUBLIC_SUPPORT_PHONE?: string;
  readonly PUBLIC_SUPPORT_WHATSAPP?: string;
  readonly PUBLIC_SUPPORT_EMAIL?: string;
  readonly PUBLIC_SIGNUP_ENABLED?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
