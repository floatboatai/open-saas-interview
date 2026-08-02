const TEST_DATABASE_CONFIRMATION = "confirm-reset";

export function assertDisposableTestDatabase(
  databaseUrl: string | undefined,
  resetConfirmation: string | undefined,
): void {
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required for PostgreSQL integration tests",
    );
  }
  if (resetConfirmation !== TEST_DATABASE_CONFIRMATION) {
    throw new Error(
      `AI_USAGE_TEST_DATABASE_RESET=${TEST_DATABASE_CONFIRMATION} is required before integration tests can clear data`,
    );
  }

  let databaseName: string;
  try {
    const parsedUrl = new URL(databaseUrl);
    if (
      parsedUrl.protocol !== "postgresql:" &&
      parsedUrl.protocol !== "postgres:"
    ) {
      throw new Error("unexpected protocol");
    }
    databaseName =
      decodeURIComponent(parsedUrl.pathname)
        .split("/")
        .filter(Boolean)
        .at(-1) ?? "";
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL URL");
  }

  if (!/(?:^|[_-])test$/i.test(databaseName)) {
    throw new Error(
      `Refusing to clear database "${databaseName}"; its name must end in _test or -test`,
    );
  }
}
