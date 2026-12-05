export function classifyGroupStartMembership(status: string, isMember: boolean) {
  if (status === "left" || status === "kicked") {
    return { eligible: true, evidence: status };
  }
  if (status === "restricted" && !isMember) {
    return { eligible: true, evidence: "restricted_not_member" };
  }
  if (
    status === "creator" ||
    status === "administrator" ||
    status === "member" ||
    (status === "restricted" && isMember)
  ) {
    return { eligible: false, evidence: null, reason: "already_member" as const };
  }
  return { eligible: false, evidence: null, reason: "unavailable" as const };
}
