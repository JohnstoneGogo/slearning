import { createClient } from '@supabase/supabase-js';
import { prisma } from '../src/server/db';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const help = args.has('--help');
const limitArg = process.argv.slice(2).find(arg => arg.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : undefined;

if (help) {
  console.log('Usage: npm run auth:import-supabase-users [-- --apply] [--limit=COUNT]');
  console.log('Dry-run is the default. Existing Supabase identities are reported, never overwritten.');
  process.exit(0);
}
if (args.has('--apply') && args.has('--dry-run')) throw new Error('Choose either --apply or --dry-run, not both.');
if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
  throw new Error('--limit must be a positive whole number.');
for (const arg of args) {
  if (arg !== '--apply' && arg !== '--dry-run' && arg !== '--help' && !arg.startsWith('--limit='))
    throw new Error(`Unknown option: ${arg}`);
}

interface AuthUser {
  id: string;
  email?: string;
}

function createAdminClient() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey)
    throw new Error('Supabase Auth import requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function loadAuthUsers() {
  const supabase = createAdminClient();
  const users = new Map<string, AuthUser>();
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const user of data.users) {
      if (user.email) users.set(user.email.trim().toLowerCase(), user);
    }
    if (data.users.length < 1000) return users;
  }
}

async function main() {
  const supabase = createAdminClient();
  const [users, authUsers] = await Promise.all([
    prisma.user.findMany({
      where: { supabaseUserId: null },
      orderBy: { id: 'asc' },
      ...(limit === undefined ? {} : { take: limit }),
    }),
    loadAuthUsers(),
  ]);
  const counts = { eligible: 0, imported: 0, missingHash: 0, existingIdentity: 0 };

  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', candidates: users.length }));
  for (const user of users) {
    if (!user.passwordHash) {
      counts.missingHash++;
      console.log(JSON.stringify({ result: 'missing_password_hash', userId: user.id, email: user.email }));
      continue;
    }

    const email = user.email.trim().toLowerCase();
    const existing = authUsers.get(email);
    if (existing) {
      counts.existingIdentity++;
      console.log(JSON.stringify({ result: 'existing_auth_identity_conflict', userId: user.id, email, supabaseUserId: existing.id }));
      continue;
    }

    counts.eligible++;
    if (!apply) {
      console.log(JSON.stringify({ result: 'would_import', userId: user.id, email }));
      continue;
    }

    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password_hash: user.passwordHash,
      email_confirm: true,
      user_metadata: { full_name: user.fullName },
    });
    if (error || !data.user) {
      if (error?.status === 422 || error?.code === 'user_already_exists') {
        counts.existingIdentity++;
        console.log(JSON.stringify({ result: 'existing_auth_identity_conflict', userId: user.id, email }));
        continue;
      }
      throw error ?? new Error(`Supabase did not create an auth user for user ${user.id}.`);
    }

    try {
      const linkResult = await prisma.user.updateMany({
        where: { id: user.id, supabaseUserId: null },
        data: { supabaseUserId: data.user.id },
      });
      if (linkResult.count !== 1) throw new Error(`Could not link imported auth user to app user ${user.id}.`);
    } catch (error) {
      const { error: cleanupError } = await supabase.auth.admin.deleteUser(data.user.id);
      if (cleanupError) {
        console.error(JSON.stringify({ result: 'orphan_supabase_auth_user', userId: user.id, supabaseUserId: data.user.id }));
      }
      throw error;
    }
    authUsers.set(email, data.user);
    counts.imported++;
    console.log(JSON.stringify({ result: 'imported', userId: user.id, email, supabaseUserId: data.user.id }));
  }

  console.log(JSON.stringify({ summary: counts }));
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
