import { useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import { formatAmount, minorDigits, moneyStep, zeroAmount } from '../utils/currencyUnits';

export interface ClinicCurrency {
  /** The clinic's currency code ("SAR", "KWD"). */
  currency: string;
  /** Its minor digits (2, or 3 for KWD / BHD / OMR / JOD). */
  digits: number;
  /** The `step` of a money input ("0.01", "0.001"). */
  step: string;
  /** Zero written in the currency's digits ("0.00", "0.000"). */
  zero: string;
  /** An amount rounded half-up to the currency's digits and written with them — for a value sent back or shown plain. */
  fixed: (value: number | string) => string;
}

/**
 * 045 (MVP v1.43 §12 rule 36; audit 2026-10-25 FIN-04): the signed-in clinic's currency and its digits for money inputs and
 * plain amounts (`formatMoney` already follows the currency it is given). SAR outside a session.
 */
export const useCurrency = (): ClinicCurrency => {
  const currency = useContext(AuthContext)?.user?.organization?.currency || 'SAR';
  const digits = minorDigits(currency);
  return { currency, digits, step: moneyStep(currency), zero: zeroAmount(digits), fixed: (value) => formatAmount(value, digits) };
};
