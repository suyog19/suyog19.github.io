(() => {
  'use strict';

  const dev = location.origin === 'https://dev.suyogjoshi.com';
  const base = 'https://api-dev.suyogjoshi.com/products/PTN/waitlist';
  // This file runs synchronously in the head. Keep proofs in this closure only.
  function readAction() {
    if (!location.hash || /^#(home|main|topics|how|waitlist|editions)$/.test(location.hash)) return null;
    const match = !location.search && /^#(confirm|withdraw)=([\w-]{43})$/.exec(location.hash);
    history.replaceState(null, '', location.pathname);
    return dev && match ? { purpose: match[1], token: match[2] } : {};
  }

  let action = readAction();

  if (!action && !location.search) {
    const fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@400;500;600&display=swap';
    document.head.append(fonts);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('nav-toggle');
    toggle.hidden = false;
    document.getElementById('nav').addEventListener('click', event => {
      if (event.target.closest('a') && toggle.getAttribute('aria-expanded') === 'true') {
        toggle.click();
      }
    });

    setupWaitlist();
  });

  function setupWaitlist() {
    const get = id => document.getElementById(id);
    const group = get('interest-form');
    const email = get('email');
    const fixture = /^synthetic(-[a-z0-9]{1,32})?@example\.invalid$/;
    const consent = get('consent');
    const submit = get('preview-submit');
    const resend = get('resend');
    const decide = get('proof-action');
    const result = get('form-result');
    const buttons = [submit, resend, decide];
    const heading = get('demo-heading');
    const registrationTitle = dev ? 'Join the early-access waitlist' : heading.textContent;
    heading.textContent = registrationTitle;
    const fields = group.querySelectorAll('input, select');
    let pending;

    get('return-to-form').addEventListener('click', () => {
      action = null;
      if (pending) {
        pending.abort();
        releaseControls();
      }
      resetFields();
      get('proof-panel').hidden = true;
      decide.hidden = decide.disabled = true;
      get('registration').hidden = false;
      heading.textContent = registrationTitle;
      group.setAttribute('aria-describedby', 'demo-note');
      get('demo-note').hidden = false;
      history.replaceState(null, '', location.pathname + '#waitlist');
      email.focus();
    });

    window.addEventListener('hashchange', () => {
      const next = readAction();
      if (next) {
        pending?.abort();
        releaseControls();
        action = next;
        showAction();
      }
    });
    window.addEventListener('pagehide', () => {
      pending?.abort();
      releaseControls();
      action = null;
      decide.disabled = true;
      resetFields();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && get('registration').hidden) {
        action = {};
        showAction();
      }
    });

    if (dev) {
      const notice = 'In development \u00b7 Approved inbox testing';
      document.querySelector('.demo-banner').textContent = notice;
      get('product-status').textContent = notice;
      get('test-info').textContent = 'Use your approved Dev inbox anytime. Open the email within 24 hours and choose Confirm registration to join.';
      get('demo-note').textContent = 'Signing up again will not send another email. To request a new link, enter your registered address below.';
      email.placeholder = 'you@example.com';
      submit.textContent = registrationTitle;
      get('privacy-info').firstChild.textContent = 'To leave the waitlist, open the withdrawal link and choose Withdraw registration. ';
      get('privacy-info').hidden = false;
      resend.hidden = get('resend-note').hidden = false;
      get('resend-note').textContent = 'Use your registered email. Allow 24 hours between requests. Up to three link emails in seven days, including signup.';
    }
    submit.disabled = resend.disabled = false;

    function feedback(message) {
      result.textContent = message;
      result.hidden = false;
      result.focus();
    }

    function clear() {
      get('email-error').hidden = get('consent-error').hidden = true;
      for (const field of [email, consent]) {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-errormessage');
      }
      result.hidden = true;
    }

    function resetFields() {
      clear();
      result.textContent = '';
      email.value = get('role').value = '';
      group.querySelectorAll('input[type=checkbox]').forEach(box => { box.checked = false; });
    }

    function invalid(field, message) {
      field.setAttribute('aria-invalid', 'true');
      const notice = get(field.id + '-error');
      notice.textContent = message;
      notice.hidden = false;
      field.setAttribute('aria-errormessage', notice.id);
      field.focus();
    }

    function showAction() {
      resetFields();
      get('registration').hidden = true;
      group.removeAttribute('aria-describedby');
      get('demo-note').hidden = true;
      get('proof-panel').hidden = false;
      const note = get('proof-note');
      note.hidden = false;
      heading.textContent = 'Manage early access';
      note.textContent = action.token
        ? 'Development test only. Links expire within 24 hours. Nothing changes until you choose the action below.'
        : 'This link is incomplete or unavailable here. Open the original development link.';
      decide.hidden = !action.token;
      decide.disabled = Boolean(pending) || !action.token;
      decide.textContent = action.purpose === 'confirm' ? 'Confirm registration' : 'Withdraw registration';
      note.focus();
    }

    function releaseControls() {
      pending = null;
      for (const field of fields) field.disabled = false;
      submit.disabled = resend.disabled = false;
      decide.disabled = !action?.token;
    }

    async function send(path, payload) {
      if (!dev || pending) return;
      for (const button of buttons) button.disabled = true;
      feedback('Sending request...');
      const proof = action;
      for (const field of fields) field.disabled = true;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(base + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          cache: 'no-store', body: JSON.stringify(payload), signal: controller.signal,
        });
        const accepted = response.status === 202 && (await response.json()).status === 'accepted';
        if (pending !== controller || proof !== action) return;
        if (accepted) {
          if (proof) {
            proof.token = null;
            decide.hidden = true;
            get('proof-note').hidden = true;
            feedback('Request received. If your link was valid and current, the change has been applied.');
          } else {
            resetFields();
            if (fixture.test(payload.email)) {
              feedback(path === '/resend'
                ? 'Dev simulation: No email was sent. Wait 24 hours between link requests.'
                : 'Dev simulation: No email was sent. Use the test link to confirm.');
            } else if (path === '/resend') {
              feedback('Request received. Check your approved inbox. Allow 24 hours between requests, with up to three link emails in seven days.');
            } else {
              feedback('Confirmation required. Open the link in your approved inbox within 24 hours, then choose Confirm registration to join the waitlist. Already signed up? Use the original email or request another link after 24 hours.');
            }
          }
        } else if (response.status === 429) {
          feedback('Too many requests. Wait a minute before trying again.');
        } else if (response.status === 400) {
          feedback(proof ? 'Check your original link and try again.' :
            'Check the test values and reload to review the current consent before registering again.');
        } else {
          feedback('The waitlist is unavailable. Try again later.');
        }
      } catch {
        if (pending === controller && proof === action) feedback('We could not verify the response. Check your connection and try again.');
      } finally {
        clearTimeout(timeout);
        if (pending === controller) releaseControls();
      }
    }

    function request(renew) {
      if (pending || action) return;
      clear();
      const address = email.value.trim().toLowerCase();
      if (!dev) {
        if (!email.validity.valid) return invalid(email, 'Enter a valid email address to try the demo.');
        if (!consent.checked) return invalid(consent, 'Check the consent box to try the demo.');
        resetFields();
        feedback('Demo complete. No information was saved or sent.');
        return;
      }
      if (!address || !email.validity.valid || address.length > 254 ||
          (address.endsWith('.invalid') && !fixture.test(address))) {
        invalid(email, 'Enter an approved test email address or synthetic@example.invalid.');
        return;
      }
      if (renew) {
        send('/resend', { email: address });
        return;
      }
      if (!consent.checked) {
        invalid(consent, 'Check the consent box to register for early access.');
        return;
      }
      const additionalData = {
        interests: Array.from(group.querySelectorAll('.check-grid input:checked'), input => input.value),
      };
      if (get('role').value) additionalData.professionalRole = get('role').value;
      send('', { email: address, consent: true, consentVersion: 'PTN-v1', additionalData, source: 'ptn' });
    }

    group.addEventListener('input', () => { if (!pending) clear(); });
    email.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        request(false);
      }
    });
    submit.addEventListener('click', () => request(false));
    resend.addEventListener('click', () => request(true));
    decide.addEventListener('click', () => {
      if (action?.token) send('/' + action.purpose, { token: action.token });
    });
    if (action) showAction();
  }
})();
