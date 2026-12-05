// 1. Initialize Supabase (Use your existing Mocho Bites project URL & Anon Key)
const SUPABASE_URL = 'https://rdfignbjrceuyiarvuuz.supabase.co/rest/v1/';
const SUPABASE_ANON_KEY = 'sb_publishable_airSzEpavYssjD9omk2GDQ_iu-Lz0Z4';
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let pendingMfaFactorId = null;

// 2. Login Form Handler
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('login-btn');
  const errorEl = document.getElementById('login-error');
  errorEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Checking...';

  try {
    // Handle 2FA step if triggered
    if (pendingMfaFactorId) {
      const code = document.getElementById('admin-mfa').value.trim();
      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId: pendingMfaFactorId });
      if (chErr) throw chErr;

      const { error: verErr } = await supabase.auth.mfa.verify({
        factorId: pendingMfaFactorId,
        challengeId: challenge.id,
        code
      });
      if (verErr) throw verErr;
    } else {
      // Standard Email + Password Login
      const email = document.getElementById('admin-email').value.trim();
      const password = document.getElementById('admin-password').value;

      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      // Check if 2FA (MFA) is enrolled on this admin account
      const { data: mfaData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (mfaData?.nextLevel === 'aal2' && mfaData?.currentLevel !== 'aal2') {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        pendingMfaFactorId = factors.totp[0].id;
        document.getElementById('mfa-group').classList.remove('hidden');
        document.getElementById('admin-mfa').focus();
        btn.disabled = false;
        btn.textContent = 'Verify 2-Step Code';
        return;
      }
    }

    const { data: { user } } = await supabase.auth.getUser();
    await verifyAdminRoleAndBoot(user);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
  } finally {
    if (!pendingMfaFactorId) {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  }
});

// 3. Verify "admin" Role in public.profiles
async function verifyAdminRoleAndBoot(user) {
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (error || profile?.role !== 'admin') {
    await supabase.auth.signOut();
    const errorEl = document.getElementById('login-error');
    errorEl.textContent = 'Access denied: Admin role required.';
    errorEl.classList.remove('hidden');
    return;
  }

  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('admin-app').classList.remove('hidden');
  document.getElementById('admin-welcome-email').textContent = `Signed in as ${user.email}`;

  startInactivityTimer(30); // Auto-logout after 30 mins
}

// Check active session on page refresh
(async () => {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) await verifyAdminRoleAndBoot(session.user);
})();

// 4. Logout & Inactivity Auto-Logout
async function signOutAdmin() {
  await supabase.auth.signOut();
  location.reload();
}
document.getElementById('logout-btn').addEventListener('click', signOutAdmin);
document.getElementById('mobile-logout-btn').addEventListener('click', signOutAdmin);

function startInactivityTimer(minutes) {
  let timer;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      alert('Logged out due to inactivity.');
      signOutAdmin();
    }, minutes * 60 * 1000);
  };
  ['mousemove', 'keydown', 'touchstart', 'click'].forEach(evt =>
    document.addEventListener(evt, reset, { passive: true })
  );
  reset();
}

// 5. Navigation & Theme Toggle
document.querySelectorAll('[data-section]').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.section;
    document.querySelectorAll('[data-section]').forEach(b => b.classList.remove('active'));
    document.querySelectorAll(`[data-section="${target}"]`).forEach(b => b.classList.add('active'));
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.add('hidden'));
    document.getElementById(`section-${target}`).classList.remove('hidden');
  });
});

document.getElementById('sidebar-collapse-btn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
});

function toggleTheme() {
  const html = document.documentElement;
  const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
  html.dataset.theme = next;
  localStorage.setItem('mochi_admin_theme', next);
}
document.getElementById('theme-toggle-desktop').addEventListener('click', toggleTheme);
document.getElementById('theme-toggle-mobile').addEventListener('click', toggleTheme);
if (localStorage.getItem('mochi_admin_theme')) {
  document.documentElement.dataset.theme = localStorage.getItem('mochi_admin_theme');
}
