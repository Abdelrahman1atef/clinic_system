import type { Prisma } from '@prisma/client';
import { notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as organizationRepository from './organization.repository';
import { ORGANIZATION_UPDATABLE_FIELDS } from './organization.constants';

export const getOrganization = async (id: string) => {
  const organization = await organizationRepository.findById(id);
  if (!organization) throw notFound('errors.organization_not_found');
  return organization;
};

export const updateOrganization = async (id: string, body: Record<string, unknown>) => {
  await getOrganization(id);
  const data = pick(body, ORGANIZATION_UPDATABLE_FIELDS) as Prisma.OrganizationUpdateInput;
  return organizationRepository.update(id, data);
};
