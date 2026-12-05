export interface Profile {
  id: string;
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  photo_url: string | null;
  language_code: string;
  referral_code: string;
  referred_by: string | null;
  wallet_balance: number;
  total_earned: number;
  mining_level: number;
  mining_power: number;
  total_mines: number;
  total_ads_watched: number;
  total_tasks_done: number;
  referral_count: number;
  streak_days: number;
  last_bonus_date: string | null;
  is_banned: boolean;
  created_at: string;
  updated_at: string;
}

export interface MiningSession {
  id: string;
  user_id: string;
  started_at: string;
  ends_at: string;
  claimed_at: string | null;
  base_reward: number;
  boost_multiplier: number;
  total_reward: number;
  ads_watched: number;
  status: 'active' | 'completed' | 'claimed' | 'expired';
  created_at: string;
}

export interface AdView {
  id: string;
  user_id: string;
  mining_session_id: string | null;
  adsgram_verified: boolean;
  monetag_verified: boolean;
  adsgram_token: string | null;
  monetag_token: string | null;
  reward_amount: number;
  rewarded: boolean;
  provider_order: string;
  created_at: string;
  verified_at: string | null;
}

export interface SponsoredTask {
  id: string;
  advertiser_id: string | null;
  campaign_id: string | null;
  title: string;
  description: string | null;
  category: TaskCategory;
  url: string | null;
  banner_image: string | null;
  reward_amount: number;
  task_type: 'visit' | 'join' | 'follow' | 'subscribe' | 'custom';
  target_count: number;
  max_participants: number;
  completed_count: number;
  budget: number;
  spent: number;
  status: TaskStatus;
  verification_method: VerificationMethod;
  secret_code: string | null;
  instructions: string | null;
  starts_at: string;
  expires_at: string | null;
  country_targeting: string[] | null;
  device_targeting: string[] | null;
  created_at: string;
  updated_at: string;
}

export type TaskCategory =
  | 'telegram_join'
  | 'website_visit'
  | 'app_install'
  | 'social_follow'
  | 'survey'
  | 'custom';

export type VerificationMethod =
  | 'automatic'
  | 'manual'
  | 'proof_upload'
  | 'secret_code';

export type TaskStatus =
  | 'draft'
  | 'pending_approval'
  | 'active'
  | 'paused'
  | 'completed'
  | 'rejected';

export interface TaskCompletion {
  id: string;
  user_id: string;
  task_id: string;
  reward_amount: number;
  verified: boolean;
  verification_data: Record<string, unknown> | null;
  created_at: string;
}

export interface DailyBonus {
  id: string;
  user_id: string;
  claim_date: string;
  day_number: number;
  reward_amount: number;
  created_at: string;
}

export interface Referral {
  id: string;
  referrer_id: string;
  referred_id: string;
  reward_amount: number;
  referrer_reward: number;
  referred_reward: number;
  status: 'pending' | 'completed';
  created_at: string;
}

export interface Transaction {
  id: string;
  user_id: string;
  type: 'mining' | 'ad' | 'task' | 'bonus' | 'referral' | 'withdrawal' | 'adjustment' | 'deposit' | 'penalty';
  amount: number;
  balance_after: number;
  description: string | null;
  reference_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface WithdrawalRequest {
  id: string;
  user_id: string;
  amount_fcx: number;
  amount_usd: number;
  currency: 'USDT' | 'USDC';
  wallet_address: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid' | 'cancelled';
  tx_hash: string | null;
  admin_note: string | null;
  processed_by: string | null;
  processed_at: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  title: string;
  body: string | null;
  type: 'info' | 'success' | 'warning' | 'error' | 'reward' | 'system';
  is_read: boolean;
  action_url: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface Advertiser {
  id: string;
  user_id: string;
  company_name: string | null;
  contact_email: string | null;
  wallet_balance: number;
  total_spent: number;
  status: 'active' | 'suspended' | 'pending';
  created_at: string;
  updated_at: string;
}

export interface AdvertiserDeposit {
  id: string;
  advertiser_id: string;
  amount_usd: number;
  payment_method: 'crypto' | 'card';
  nowpayments_id: string | null;
  pay_currency: string | null;
  pay_address: string | null;
  payment_url: string | null;
  status: 'pending' | 'confirmed' | 'failed' | 'expired' | 'refunded';
  metadata: Record<string, unknown> | null;
  created_at: string;
  confirmed_at: string | null;
}

export interface Campaign {
  id: string;
  advertiser_id: string;
  name: string;
  description: string | null;
  budget: number;
  spent: number;
  reward_per_action: number;
  action_type: 'view' | 'click' | 'complete' | 'install';
  target_url: string | null;
  impressions: number;
  clicks: number;
  completions: number;
  status: 'draft' | 'active' | 'paused' | 'completed' | 'rejected';
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CampaignEvent {
  id: string;
  campaign_id: string;
  user_id: string | null;
  event_type: 'impression' | 'click' | 'complete';
  reward_amount: number;
  created_at: string;
}

export interface PlatformSettings {
  exchange_rate_fcx_usd: number;
  mining_duration_hours: number;
  base_mining_reward: number;
  ad_boost_multiplier: number;
  daily_bonus_base: number;
  daily_bonus_max: number;
  referral_reward_referrer: number;
  referral_reward_referred: number;
  min_withdrawal_fcx: number;
  withdrawal_fee_percent: number;
  max_mining_level: number;
  adsgram_enabled: boolean;
  monetag_enabled: boolean;
  adsgram_block_id: string;
  monetag_zone_id: string;
  monetag_sdk_url: string;
  max_ads_per_session: number;
  nowpayments_enabled: boolean;
  min_deposit_usd: number;
  platform_fee_percent: number;
  maintenance_mode: boolean;
  signup_bonus: number;
}

export interface AdminUser {
  id: string;
  user_id: string;
  role: 'admin' | 'super_admin' | 'moderator' | 'finance' | 'advertiser_reviewer';
  permissions: string[];
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface FraudFlag {
  id: string;
  user_id: string;
  reason: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  auto_detected: boolean;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface LeaderboardEntry {
  id: string;
  username: string | null;
  first_name: string | null;
  photo_url: string | null;
  wallet_balance: number;
  total_earned: number;
  referral_count: number;
  mining_level: number;
  total_mines: number;
  total_ads_watched: number;
  streak_days: number;
  rank: number;
}

export type AppView =
  | 'home'
  | 'mining'
  | 'tasks'
  | 'wallet'
  | 'referrals'
  | 'leaderboard'
  | 'bonus'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'advertiser'
  | 'admin';

export type AdminTab =
  | 'overview'
  | 'users'
  | 'economy'
  | 'tasks'
  | 'withdrawals'
  | 'advertisers'
  | 'campaigns'
  | 'settings'
  | 'audit'
  | 'fraud'
  | 'notifications';

export type AdvertiserTab =
  | 'overview'
  | 'deposit'
  | 'campaigns'
  | 'wallet'
  | 'analytics';
