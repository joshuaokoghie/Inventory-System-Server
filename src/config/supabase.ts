// src/config/supabase.ts
import { createClient, SupabaseClient } from '@supabase/supabase-js';

// The project URL and publishable key are public by design: the browser
// app ships them too. Defaults mean the server runs without extra env vars.
export const SUPABASE_URL =
  process.env.SUPABASE_URL || 'https://vbrxwfaesrgowmzjmpco.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_LRhiD3EhtYgTAWkK2YICpw_McZT7NJD';

const serverOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

// Verifies users' access tokens. Needs only the public key.
export const supabaseAuth: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, serverOptions);

// Account management (the main admin resetting a branch admin's password).
// Only available when the server has the secret key; never sent to browsers.
export const supabaseAdmin: SupabaseClient | null = process.env.SUPABASE_SECRET_KEY
  ? createClient(SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, serverOptions)
  : null;
