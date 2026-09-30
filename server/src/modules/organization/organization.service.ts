import type { Prisma } from '@prisma/client';
import { notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as organizationRepository from './organization.repository';
import { ORGANIZATION_CREATE_FIELDS, ORGANIZATION_UPDATABLE_FIELDS } from './organization.constants';
import * as permissionService from '../permission/permission.service';
import * as clinicalCatalogService from '../clinical-catalog/clinical-catalog.service';

/** Spec §6 rule 1: a new organisation is born with the six system roles and their §20 grants. */
export const createOrganization = async (body: Record<string, unknown>) => {
  const data = pick(body, ORGANIZATION_CREATE_FIELDS) as Prisma.OrganizationCreateInput;
  const organization = await organizationRepository.create(data);
  await permissionService.provisionDefaultRoles(organization.id);
  await clinicalCatalogService.seedOrganization(organization.id);
  return organization;
};

/** Tenant isolation: callers only ever see their own organisation (foreign ids look like 404s). */
export const getOrganization = async (id: string, callerOrganizationId?: string) => {
  if (callerOrganizationId && id !== callerOrganizationId) throw notFound('errors.organization_not_found');
  const organization = await organizationRepository.findById(id);
  if (!organization) throw notFound('errors.organization_not_found');
  return organization;
};

export const updateOrganization = async (id: string, body: Record<string, unknown>, callerOrganizationId?: string) => {
  await getOrganization(id, callerOrganizationId);
  const data = pick(body, ORGANIZATION_UPDATABLE_FIELDS) as Prisma.OrganizationUpdateInput;
  return organizationRepository.update(id, data);
};
