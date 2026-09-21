import { ApiError } from '../../api/client';

/** Builds the error the API client rejects with for a validation failure. */
export const makeApiError = (status: number, message: string, fieldErrors: Record<string, string> = {}) =>
  new ApiError(status, message, fieldErrors);

export const adminUser = {
  id: 'u1',
  email: 'admin@clinic.com',
  first_name: 'Admin',
  last_name: 'User',
  organization_id: 'org1',
  branch_id: 'br1',
  is_provider: false,
};
