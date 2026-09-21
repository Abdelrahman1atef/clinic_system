import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { conflict, notFound } from '../../shared/errors';
import { pick } from '../../shared/validation';
import * as userRepository from './user.repository';
import { USER_CREATE_FIELDS, USER_UPDATABLE_FIELDS } from './user.constants';

const HASH_ROUNDS = 10;

export const createUser = async (body: Record<string, unknown>) => {
  const data = pick(body, USER_CREATE_FIELDS) as Prisma.UserUncheckedCreateInput;
  if (await userRepository.findByEmail(data.email)) throw conflict('errors.email_taken');
  const password_hash = await bcrypt.hash(String(body.password), HASH_ROUNDS);
  return userRepository.create({ ...data, password_hash });
};

export const listUsers = (organization_id?: string) => userRepository.findMany(organization_id);

export const getUser = async (id: string) => {
  const user = await userRepository.findById(id);
  if (!user) throw notFound('errors.user_not_found');
  return user;
};

export const updateUser = async (id: string, body: Record<string, unknown>) => {
  const existing = await getUser(id);
  const data = pick(body, USER_UPDATABLE_FIELDS) as Prisma.UserUncheckedUpdateInput;
  if (typeof data.email === 'string' && data.email !== existing.email) {
    if (await userRepository.findByEmail(data.email)) throw conflict('errors.email_taken');
  }
  if (typeof body.password === 'string' && body.password.length > 0) {
    data.password_hash = await bcrypt.hash(body.password, HASH_ROUNDS);
  }
  return userRepository.update(id, data);
};

export const deleteUser = async (id: string) => {
  await getUser(id);
  return userRepository.softDelete(id);
};
