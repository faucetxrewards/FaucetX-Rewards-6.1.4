export interface DailyMissionSettlementFailure {
  category: "schema_not_ready" | "permission_denied" | "database_error";
  httpStatus: 500 | 503;
  code: string;
  message: string;
}

export function dailyMissionSettlementFailure(
  databaseCode: string | undefined,
): DailyMissionSettlementFailure {
  if (
    databaseCode &&
    [
      "PGRST202",
      "PGRST203",
      "PGRST204",
      "PGRST205",
      "42883",
      "42703",
      "42P01",
    ].includes(databaseCode)
  ) {
    return {
      category: "schema_not_ready",
      httpStatus: 503,
      code: "settlement_schema_not_ready",
      message:
        "Daily mission settlement is not ready in the database. Apply the current Daily Missions migrations and refresh the Supabase schema cache.",
    };
  }

  if (databaseCode === "42501") {
    return {
      category: "permission_denied",
      httpStatus: 503,
      code: "settlement_permission_denied",
      message:
        "Daily mission settlement is missing database permissions. Reapply the current settlement migration grants.",
    };
  }

  return {
    category: "database_error",
    httpStatus: 500,
    code: "settlement_database_error",
    message:
      "Daily mission settlement failed without applying rewards. Check the daily-missions Edge Function logs.",
  };
}
