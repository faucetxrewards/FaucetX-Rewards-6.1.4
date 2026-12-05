import { z } from 'zod';
import { supabase } from './supabase';
import type { BonusCode, BonusCodeRedemptionResult, BonusCodeStatus } from './types';

export const bonusCodeFormSchema = z.object({
  code: z.string().trim().min(3, 'Code must be at least 3 characters').max(40, 'Code is too long'),
  reward_amount: z.coerce.number().positive('Reward must be greater than 0'),
  max_claims: z.coerce.number().int().positive('Max claims must be at least 1'),
  max_claims_per_user: z.coerce.number().int().positive('Per-user limit must be at least 1'),
  starts_at: z.string().min(1, 'Start date is required'),
  expires_at: z.string().min(1, 'Expiration date is required'),
  status: z.enum(['active', 'inactive', 'expired']),
  description: z.string().trim().max(240, 'Description is too long'),
  minimum_account_age_days: z.coerce.number().int().min(0, 'Account age cannot be negative'),
  minimum_user_level: z.coerce.number().int().min(1, 'Minimum level must be at least 1'),
}).superRefine((value, ctx) => {
  if (new Date(value.expires_at).getTime() <= new Date(value.starts_at).getTime()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['expires_at'], message: 'Expiration must be after the start date' });
  }
  if (value.max_claims_per_user > value.max_claims) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['max_claims_per_user'], message: 'Per-user limit cannot exceed total claims' });
  }
});

export type BonusCodeFormValues = z.infer<typeof bonusCodeFormSchema>;

export function normalizeBonusCode(value: string) {
  return value.trim().replace(/\s+/g, '').toUpperCase();
}

export function getBonusCodeStatus(code: Pick<BonusCode, 'status' | 'expires_at' | 'starts_at'>, now = new Date()): BonusCodeStatus {
  if (code.status === 'inactive') return 'inactive';
  if (code.status === 'expired' || new Date(code.expires_at) <= now) return 'expired';
  return 'active';
}

export function toDateTimeLocal(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export function toIsoDateTime(value: string) {
  return new Date(value).toISOString();
}

export async function redeemBonusCode(code: string) {
  const { data, error } = await supabase.rpc('redeem_bonus_code', {
    p_code: normalizeBonusCode(code),
  });
  if (error) throw error;
  return (data ?? {
    success: false,
    error_code: 'unknown',
    error: 'The bonus code could not be redeemed',
  }) as BonusCodeRedemptionResult;
}