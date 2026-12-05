# Telegram Automatic Membership Verification - Security & Implementation Guide

## Overview
This upgrade adds secure, automatic Telegram membership verification to FaucetX tasks with comprehensive protection against fraud, duplicate rewards, and replay attacks.

## Security Architecture

### 1. Server-Side Verification Only
✅ **Implementation**: `supabase/functions/verify-task/index.ts`
- Telegram Bot API calls made server-side, never exposed to frontend
- `getChatMember()` endpoint verifies actual Telegram membership
- Telegram bot token kept strictly in environment variables
- User's Telegram user ID (numeric) used, not username

### 2. Bot Access Verification
✅ **Implementation**: `supabase/functions/test-telegram-bot/index.ts`
- Advertisers must test bot access before publishing Telegram tasks
- `getChat()` endpoint confirms bot has required permissions
- Test result displayed in TaskEditorScreen with clear status message
- Database table `telegram_chat_access` tracks bot access status

### 3. Protection Against Duplicate Rewards

**Database Level**:
- `task_completions` table has `UNIQUE (user_id, task_id, repeat_number)` constraint
- Idempotent reward transactions via `grant_task_reward_atomic()` RPC function
- `SERIALIZABLE` isolation level for concurrent transaction safety
- Reward locked at session level to prevent double-crediting

**Application Level**:
- `verify_external_task_session()` checks existing completion before rewarding
- `check_task_already_completed()` RPC detects duplicate attempts
- `lock_task_reward()` RPC prevents concurrent reward processing

### 4. Replay Attack Prevention

**Implementation**: `task_verification_attempts` table
- Every verification attempt recorded with timestamp and method
- `record_verification_attempt()` RPC with 5-second duplicate check window
- Prevents submitting same verification multiple times rapidly
- Audit trail for all verification attempts per session

### 5. Immutable Task Configuration

**Frontend Protection**:
- Task reward and Telegram user ID cannot be changed by frontend
- Configuration read from `task_config` JSONB (server-source-of-truth)
- Secrets stored in separate `private.task_verification_secrets` table

**Backend Verification**:
- Reward amount fetched from database, not trusted from client
- Telegram user ID from authenticated session (`auth.uid()`), not form input
- Task configuration validated before reward RPC execution

### 6. Membership Status Validation

**Three-Tier Status Check**:
```
Status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked'

any_member requirement:
  ✅ creator, administrator, member, restricted (if is_member=true)
  ❌ left, kicked

member_only requirement:
  ✅ creator, administrator, member
  ❌ restricted, left, kicked
```

**Error Messages**:
- User: `"We couldn't verify that you've joined the Telegram channel/group yet. Please join and try again."`
- Fallback to screenshot proof submission if automatic verification fails
- No reward credited on verification failure

### 7. Verification State Machine

```
User Flow:
not_started → in_progress → Opened task → verification → Verifying

Success Path:
verification → verified → rewarded [Reward credited, completion locked]

Failure Path:
verification → verification_failed → pending_review [Can submit proof]
                                  → expired [Session timeout]
                                  → Already Completed [Repeat limit reached]
```

Database Columns Added:
- `verification_started_at` - When verification check initiated
- `verified_at` - When membership confirmed
- `rewarded_at` - When reward actually credited
- `reward_locked_at` - Prevents concurrent processing
- `reward_amount` - Immutable record of reward for this session

### 8. Comprehensive Audit Trail

**Recorded Information**:
- `task_verification_attempts`: Every verification attempt with result
- `task_sessions`: Complete lifecycle of task completion with status changes
- `task_completions`: Permanent record of all crediting events

**Queryable Data**:
- `task_verification_status` view: Summary of attempt counts and errors
- Timestamp for every state transition
- Error codes and messages for debugging

### 9. Administrative Controls

**Advertiser/Admin UI**:
- Test Connection button in TaskEditorScreen
- Real-time bot access verification before publishing
- Display: ✅ "Bot has access" or ❌ "Bot cannot access this chat"
- Cannot publish task with unreachable chat

**Admin Endpoints**:
- `getTelegramChatAccessStatus()` - Check bot access for specific task
- `telegram_chat_access` table queryable by admins
- Tracking of last access check and any errors

## Implementation Details

### New Database Tables
1. **telegram_chat_access** (migration 20260906100000)
   - Tracks which chats the bot can access
   - Indexed by task_id and chat_id for fast lookups
   - Row-level security: advertisers see own tasks, admins see all

2. **task_verification_attempts** (existing, enhanced usage)
   - Records every verification attempt
   - Used for replay attack detection and audit trail
   - Contains success/failure status and error codes

### New RPC Functions (migration 20260906110000)
1. **check_task_already_completed()** - Duplicate detection
2. **lock_task_reward()** - Prevent concurrent processing
3. **record_verification_attempt()** - Audit trail with dedup
4. **grant_task_reward_atomic()** - Atomic, idempotent reward
5. **verify_external_task_session()** - Existing, enhanced

### New Edge Functions
1. **test-telegram-bot** - Bot access verification
   - Input: Chat ID
   - Output: { ok: boolean, available: boolean, chat_type: string }

### Modified Edge Functions
1. **verify-task** - Telegram membership verification
   - Enhanced error handling
   - Membership status validation
   - Attempt recording for audit
   - Better user error messages

## Deployment Checklist

### Pre-Deployment
- [ ] Database migrations applied in order
  - 20260906100000_telegram_automatic_verification.sql
  - 20260906110000_task_reward_protection_atomic.sql
- [ ] Environment variables set (TELEGRAM_BOT_TOKEN)
- [ ] Deno functions deployed:
  - supabase/functions/test-telegram-bot/index.ts
  - Updated: supabase/functions/verify-task/index.ts

### Testing Required
- [ ] Test connection button works in TaskEditorScreen
- [ ] Telegram task creation with auto-verification disabled until bot access confirmed
- [ ] Verify task submission with Telegram membership check
- [ ] Duplicate reward protection - attempt same verification twice
- [ ] Replay attack prevention - rapid verification attempts
- [ ] Session expiration - old sessions cannot be verified
- [ ] Membership status validation for all types (member, admin, creator, restricted)
- [ ] Fallback to screenshot proof when auto-verification unavailable
- [ ] Admin can view task verification status and attempts
- [ ] Audit trail shows all verification attempts with timestamps

### Post-Deployment
- [ ] Monitor verify-task function logs for errors
- [ ] Check telegram_chat_access table for bot access records
- [ ] Verify task_verification_attempts table has entries for all verification attempts
- [ ] Test dispute functionality for tasks that failed verification

## User Experience

### Advertiser Flow
1. Create Telegram join task
2. Select "Automatic verification"
3. Enter Chat ID and Join URL
4. Click "Test Connection"
5. See: ✅ "Bot has access" or ❌ "Bot cannot access"
6. If ✅: Publish task (auto-verify enabled)
7. If ❌: Add bot to channel/group and retry test

### User Flow  
1. Start Telegram join task
2. See: "Open Task" button → Opens Telegram link
3. Join the channel/group
4. Return to FaucetX, click "Verify Membership"
5. System checks: `getChatMember(chat_id, telegram_user_id)`
6. Success: ✅ Reward credited
7. Failure: "Please join and try again" OR "Submit proof instead"

## Security Assertions

| Threat | Mitigation | Status |
|--------|-----------|--------|
| Duplicate rewards | Unique constraint + atomic transactions | ✅ |
| Replay attacks | task_verification_attempts with time window | ✅ |
| Frontend reward changes | Immutable from DB, client data ignored | ✅ |
| Frontend user ID spoofing | Only use auth.uid() or Telegram numeric ID | ✅ |
| Bot without access | Test endpoint + approval before publish | ✅ |
| Concurrent processing | Row-level locks + SERIALIZABLE isolation | ✅ |
| Invalid membership | Validate status against requirements | ✅ |
| Session replay | Session tied to user + status checks | ✅ |
| Timing attacks | Constant-time hashing for secrets | ✅ |

## Monitoring & Alerts

### Key Metrics to Monitor
- `task_verification_attempts` growing without `task_completions` growth (stuck verifications)
- High failure rate for specific chats (bot access issues)
- Repeated verification attempts from same session (stuck users)
- `grant_task_reward_atomic` errors (concurrency issues)

### Error Codes to Track
- `not_joined` - Membership verification failed
- `already_completed` - Duplicate completion attempt
- `repeat_limit` - Max repeats exceeded
- `expired` - Session timed out
- `serialization_failure` - Concurrent modification

## Rollback Plan

If issues arise:
1. Disable automatic verification: Set `telegram_auto_verification_enabled = false` for all tasks
2. Fall back to screenshot proof for existing Telegram tasks
3. Review `task_verification_attempts` for failed verification patterns
4. Check `telegram_chat_access` for bot access issues
5. Review logs in `supabase/functions/verify-task` for API errors
