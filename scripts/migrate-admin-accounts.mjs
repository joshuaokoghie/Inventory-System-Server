// Creates Supabase Auth users for the admins and links each one to a branch in
// public.profiles.
//
//   * Accounts with "legacyUsername" are migrated from public.users and keep
//     their current password: the bcrypt hash is handed to Supabase Auth as-is.
//   * Accounts without it are new: they get a random temporary password, printed
//     once, which the admin changes after first sign-in.
//
// Dry run by default; nothing is written without --apply.
//
// Usage, from backend/server:
//   node --env-file=.env scripts/migrate-admin-accounts.mjs accounts.json
//   node --env-file=.env scripts/migrate-admin-accounts.mjs accounts.json --apply
//
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY (sb_secret_... or the legacy
// service_role key) in the environment. Never commit either the key or
// accounts.json.

import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [configPath, flag] = process.argv.slice(2);
const apply = flag === '--apply';
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;

if (!configPath || !SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('Usage: node --env-file=.env scripts/migrate-admin-accounts.mjs <accounts.json> [--apply]');
  console.error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set.');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const fail = (message) => {
  console.error(`✗ ${message}`);
  process.exit(1);
};

// ---- Load and check the account list -------------------------------------
const accounts = JSON.parse(readFileSync(configPath, 'utf8'));
if (!Array.isArray(accounts) || accounts.length === 0) fail('accounts.json must be a non-empty array.');

// The legacy table is read only when an account migrates from it, so the
// script still works for adding branch admins after phase 3 drops password_hash.
const needsLegacy = accounts.some((a) => a.legacyUsername);
const [{ data: pharmacies, error: phErr }, { data: legacyUsers, error: luErr }, { data: profiles, error: prErr }] =
  await Promise.all([
    admin.from('pharmacies').select('id, name, is_active'),
    needsLegacy
      ? admin.from('users').select('id, username, password_hash, is_active')
      : Promise.resolve({ data: [], error: null }),
    admin.from('profiles').select('id, role, pharmacy_id, legacy_user_id'),
  ]);
if (phErr) fail(`Reading pharmacies: ${phErr.message}`);
if (luErr) fail(`Reading users: ${luErr.message}`);
if (prErr) fail(`Reading profiles (have the phase 1 migrations been applied?): ${prErr.message}`);

const emails = new Set();
const branchesTaken = new Set(profiles.filter((p) => p.role === 'branch_admin').map((p) => p.pharmacy_id));
const mainAdmins = accounts.filter((a) => a.role === 'main_admin').length
  + profiles.filter((p) => p.role === 'main_admin').length;
if (mainAdmins !== 1) fail(`There must be exactly one main_admin in total; this run would leave ${mainAdmins}.`);

const plan = accounts.map((a, i) => {
  const where = `accounts[${i}]`;
  if (!a.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email)) fail(`${where}: a valid "email" is required.`);
  if (emails.has(a.email.toLowerCase())) fail(`${where}: duplicate email ${a.email}.`);
  emails.add(a.email.toLowerCase());
  if (!['main_admin', 'branch_admin'].includes(a.role)) fail(`${where}: role must be main_admin or branch_admin.`);

  if (a.pharmacyId != null && !pharmacies.some((p) => p.id === a.pharmacyId)) {
    fail(`${where}: no pharmacy with id ${a.pharmacyId}.`);
  }
  if (a.role === 'branch_admin') {
    if (!a.pharmacyId) fail(`${where}: a branch_admin needs "pharmacyId".`);
    if (branchesTaken.has(a.pharmacyId)) fail(`${where}: ${a.pharmacyId} already has a branch admin.`);
    branchesTaken.add(a.pharmacyId);
  }

  let legacy = null;
  if (a.legacyUsername) {
    legacy = legacyUsers.find((u) => u.username === a.legacyUsername);
    if (!legacy) fail(`${where}: no legacy user named ${a.legacyUsername}.`);
    if (!legacy.is_active) fail(`${where}: legacy user ${a.legacyUsername} is inactive.`);
    if (!/^\$2[aby]\$\d\d\$/.test(legacy.password_hash ?? '')) fail(`${where}: ${a.legacyUsername} has no bcrypt hash.`);
    if (profiles.some((p) => p.legacy_user_id === legacy.id)) fail(`${where}: ${a.legacyUsername} is already migrated.`);
  }

  return { ...a, username: a.username ?? a.legacyUsername ?? null, legacy };
});

console.log(apply ? 'Applying:' : 'Dry run (add --apply to write):');
for (const a of plan) {
  const branch = a.pharmacyId ? pharmacies.find((p) => p.id === a.pharmacyId) : null;
  console.log(
    `  ${a.role.padEnd(12)} ${a.email.padEnd(32)} ` +
      `${branch ? `${branch.name} (${branch.id})` : 'all branches'}  ` +
      `${a.legacy ? `migrates "${a.legacy.username}", keeps password` : 'new account, temporary password'}`,
  );
}
if (!apply) process.exit(0);

// ---- Create the accounts --------------------------------------------------
for (const a of plan) {
  const temporaryPassword = a.legacy ? null : randomBytes(12).toString('base64url');

  const { data, error } = await admin.auth.admin.createUser({
    email: a.email,
    email_confirm: true,
    ...(a.legacy ? { password_hash: a.legacy.password_hash } : { password: temporaryPassword }),
    user_metadata: { username: a.username, must_change_password: !a.legacy },
  });
  if (error) fail(`Creating ${a.email}: ${error.message}`);

  const { error: profileError } = await admin.from('profiles').insert({
    id: data.user.id,
    role: a.role,
    pharmacy_id: a.pharmacyId ?? null,
    username: a.username,
    legacy_user_id: a.legacy?.id ?? null,
  });
  if (profileError) {
    // Do not leave an auth user without a profile.
    await admin.auth.admin.deleteUser(data.user.id);
    fail(`Linking ${a.email} to a profile: ${profileError.message} (auth user removed again)`);
  }

  console.log(
    `✓ ${a.email}` + (temporaryPassword ? `  temporary password: ${temporaryPassword}` : '  (existing password kept)'),
  );
}

console.log('\nDone. Hand each temporary password over privately; it is not stored anywhere else.');
