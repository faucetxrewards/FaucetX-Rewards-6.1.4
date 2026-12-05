export async function settleAfterTelegramMembershipCheck<T>(
  retentionRequired: boolean,
  verifyMembership: () => Promise<{ status: string }>,
  settle: (membershipStatus: string) => Promise<T>,
): Promise<T | null> {
  if (retentionRequired) return null;
  const membership = await verifyMembership();
  return settle(membership.status);
}
