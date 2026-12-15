/* ==========================================================
   Stock Advisor Pro — build-time configuration
   ----------------------------------------------------------
   Paste your Supabase project credentials here BEFORE running
   `npm run build:win`. These get baked into the installer that
   gets shipped to end users — they never see this screen, they
   just sign in / sign up with email + password.

   The anon key is safe to embed: it's the public-facing key
   protected by Row Level Security policies on the `user_data`
   table (see Settings → Cloud sync → setup walkthrough). The
   service_role key is what you must NEVER paste here.
   ========================================================== */
window.APP_CONFIG = {
  // 👇 paste your "Project URL" from Supabase → Project Settings → API
  SUPABASE_URL:'https://oqwfavzvgowvxfkqinsn.supabase.co',

  // 👇 paste your "anon (public)" key — NOT service_role
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9xd2Zhdnp2Z293dnhma3FpbnNuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgxNzI0OTIsImV4cCI6MjA5Mzc0ODQ5Mn0.OvNkMsppZeHDZKYpSWJ-LIFZd1rSLOsMHCPij2ZExrY',
};
