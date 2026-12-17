/** Session and token signing must use an explicitly configured server secret. */
export function getServerSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() || process.env.JWT_SECRET?.trim();
  if (!configured || configured.length < 32) {
    throw new Error('A server signing secret of at least 32 characters is required.');
  }
  return configured;
}
