import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as branchRepository from './branch.repository';
import { BRANCH_CREATE_FIELDS, BRANCH_UPDATABLE_FIELDS } from './branch.constants';

export const createBranch = async (body: Record<string, unknown>) => {
  const data = pick(body, BRANCH_CREATE_FIELDS) as Prisma.BranchUncheckedCreateInput;
  const duplicate = await branchRepository.findByOrgAndCode(data.organization_id, data.code);
  if (duplicate) throw conflict('errors.branch_code_taken');
  return branchRepository.create(data);
};

export const listBranches = (organization_id?: string) => branchRepository.findMany(organization_id);

export const getBranch = async (id: string) => {
  const branch = await branchRepository.findById(id);
  if (!branch) throw notFound('errors.branch_not_found');
  return branch;
};

export const updateBranch = async (id: string, body: Record<string, unknown>) => {
  const existing = await getBranch(id);
  const data = pick(body, BRANCH_UPDATABLE_FIELDS) as Prisma.BranchUncheckedUpdateInput;
  if (typeof data.code === 'string' && data.code !== existing.code) {
    const duplicate = await branchRepository.findByOrgAndCode(existing.organization_id, data.code);
    if (duplicate) throw conflict('errors.branch_code_taken');
  }
  return branchRepository.update(id, data);
};

export const deleteBranch = async (id: string) => {
  await getBranch(id);
  return branchRepository.softDelete(id);
};
