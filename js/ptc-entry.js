(function () {
  'use strict';

  const auth = window.sjLearnerAuth;
  const status = document.getElementById('ptc-status');
  const retry = document.getElementById('ptc-retry');
  const logout = document.getElementById('ptc-logout');

  function signIn() {
    window.location.replace('/learn/?continue=/ptc/app/');
  }

  // A browser history restore can finish after the customer has switched accounts.
  let generation = 0;
  async function enter() {
    window.ptcWorkspace.close();
    retry.hidden = true;
    status.textContent = 'Checking access...';
    if (!auth.ptcAvailable()) {
      status.textContent = 'Personal Technology Companion is available in development only.';
      return;
    }
    const attempt = ++generation;
    const session = auth.token();
    if (!session) return signIn();
    logout.hidden = false;

    // Only the backend can admit this session. Ignore stale responses after logout.
    try {
      const result = await auth.request('/ptc/session', { method: 'GET', redirect: 'error' });
      if (attempt !== generation || session !== auth.token()) return;
      if (result && result.access === 'customer') {
        status.textContent = 'You have access to Personal Technology Companion.';
        window.ptcWorkspace.open(session, enter);
        return;
      }
    } catch (error) {
      if (attempt !== generation || session !== auth.token()) return;
      if (error.status === 403) {
        status.textContent = 'This account does not have access to Personal Technology Companion. You can return to My Learning.';
        return;
      }
      // A proxy or PTC failure alone must never discard the Learning session.
      if (error.status === 401) {
        try {
          await auth.restore();
        } catch (identityError) {
          if (attempt === generation && !auth.token()) return signIn();
        }
      }
    }
    if (attempt !== generation) return;
    status.textContent = 'We could not verify access right now. Try again or return to My Learning.';
    retry.hidden = false;
  }

  logout.addEventListener('click', async () => {
    window.ptcWorkspace.close();
    generation += 1;
    logout.hidden = true;
    retry.hidden = true;
    status.textContent = 'Signing out...';
    if (await auth.logout()) {
      window.location.replace('/learn/');
    } else {
      status.textContent = 'Signed out on this device. The service could not confirm server logout.';
    }
  });

  retry.addEventListener('click', enter);
  window.addEventListener('pageshow', enter);
  window.addEventListener('pagehide', () => {
    window.ptcWorkspace.close();
    status.textContent = 'Checking access...';
    generation += 1;
    logout.hidden = true;
    retry.hidden = true;
  });
}());
