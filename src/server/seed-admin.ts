export type SeedAdminCredentials = {
  username: string;
  email: string;
  password: string;
};

type SeedAdminEnv = Record<string, string | undefined>;

export function getSeedAdminCredentials(
  env: SeedAdminEnv,
): SeedAdminCredentials {
  const username = env.ADMIN_USERNAME?.trim().toLowerCase();
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;

  if (!username || !email || !password) {
    throw new Error('Missing required seeding credentials. Check the environment variables documented in .env.example.');
  }
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSymbol = /[^a-zA-Z0-9]/.test(password);
  const charClasses = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  if (password.length < 16 || new Set(password).size < 8 || charClasses < 3) {
    throw new Error('ADMIN_PASSWORD must be at least 16 characters and contain 3 or more character classes (lowercase, uppercase, digits, symbols).');
  }

  return { username, email, password };
}
