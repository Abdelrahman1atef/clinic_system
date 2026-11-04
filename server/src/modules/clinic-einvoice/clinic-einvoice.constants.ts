/** 063 (MVP v1.63 §12 rule 43): shared names of the clinic e-invoicing module. */
export const ENTITY_TYPE = 'einvoice';

export const ENVIRONMENTS = ['sandbox', 'simulation', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const INSURER_SHARE_MODES = ['patient_only', 'split'] as const;

/** The onboarding steps in order (the screen shows each one's state). */
export const ONBOARDING_STEPS = ['tax_details', 'unit', 'compliance_csid', 'compliance_checks', 'production_csid'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** A certificate with this many days or fewer left raises the Owner's notice (30 then 7 days). */
export const EXPIRY_NOTICE_DAYS = [30, 7] as const;

/** The VAT exemption reason for private healthcare to a Saudi citizen (ZATCA code list, XML Implementation Standard section 11.2.4). */
export const CITIZEN_EXEMPTION = { code: 'VATEX-SA-HEA', text: 'Private healthcare to citizen' } as const;
