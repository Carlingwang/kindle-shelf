export function configuredAdminEmails() {
  return new Set(
    [process.env.KINDLE_ADMIN_EMAIL, ...(process.env.KINDLE_ADMIN_EMAILS ?? "").split(",")]
      .map((email) => email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email)),
  );
}

export function isAdminEmail(email: string | null | undefined) {
  return Boolean(email && configuredAdminEmails().has(email.trim().toLowerCase()));
}

export function isAdminConfigured() {
  return configuredAdminEmails().size > 0;
}
