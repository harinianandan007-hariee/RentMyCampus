import { z } from 'zod';

export const REGISTER_NUMBER_REGEX = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

export const registerNumberBodySchema = z.object({
  registerNumber: z.string().min(1).max(60),
});

export const loginWithRegisterBodySchema = z.object({
  registerNumber: z.string().min(1).max(60),
  password: z.string().min(1).max(200),
});

export const forgotPasswordBodySchema = z.object({
  mode: z.enum(['register_number', 'email']),
  identifier: z.string().min(1).max(200),
});

export const verifyBootstrapBodySchema = z.object({
  setupSecret: z.string().min(4),
});
