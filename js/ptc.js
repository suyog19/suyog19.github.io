(() => {
  'use strict';

  const dev = location.origin === 'https://dev.suyogjoshi.com';
  const base = 'https://api-dev.suyogjoshi.com/products/PTC/waitlist';
  // This file runs synchronously in the head. Keep proofs in this closure only.
  function readAction() {
    if (!location.hash || /^#(home|main|scope|how|waitlist|difference)$/.test(location.hash)) return null;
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
    if (!dev) {
      const analytics = document.createElement('script');
      analytics.src = 'https://www.googletagmanager.com/gtag/js?id=G-PKL56GJ38H';
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', 'G-PKL56GJ38H');
      document.head.append(analytics);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const toggleButton = document.getElementById('nav-toggle');
    const productNav = document.getElementById('nav');
    // script.js handles toggling, Escape and outside clicks. Without JS,
    // navigation stays expanded. Close it after an in-page selection too.
    toggleButton.hidden = false;
    productNav.addEventListener('click', (event) => {
      if (event.target.closest('a') && toggleButton.getAttribute('aria-expanded') === 'true') {
        toggleButton.click();
      }
    });
    if (action || dev) {
      setupWaitlist();
      return;
    }
    setupDemo();
  });

  function setupDemo() {
    // No form owner, field names, submission, serialization or persistence.
    const demo = document.getElementById('interest-form');
    const email = document.getElementById('email');
    const error = document.getElementById('email-error');
    const result = document.getElementById('form-result');
    const button = document.getElementById('preview-submit');

    function clearFeedback() {
      error.hidden = true;
      email.removeAttribute('aria-invalid');
      result.hidden = true;
    }

    function tryDemo() {
      clearFeedback();
      if (!email.validity.valid) {
        error.textContent = email.validity.valueMissing
          ? 'Enter an email address to try the demo.'
          : 'Enter a valid email address, such as you@example.com.';
        error.hidden = false;
        email.setAttribute('aria-invalid', 'true');
        email.focus();
        return;
      }

      result.hidden = false;
      result.focus();
    }

    email.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        tryDemo();
      }
    });
    demo.addEventListener('input', clearFeedback);
    button.addEventListener('click', tryDemo);
    button.disabled = false;
  }

  function setupWaitlist() {
    const get = id => document.getElementById(id);
    const group = get('interest-form');
    const email = get('email');
    const challenge = get('challenge');
    const consent = get('consent');
    const submit = get('preview-submit');
    const resend = get('resend');
    const decide = get('proof-action');
    const result = get('form-result');
    const buttons = [submit, resend, decide];
    const heading = get('demo-heading');
    const registrationTitle = heading.textContent;
    const fields = group.querySelectorAll('input, select, textarea');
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
      history.replaceState(null, '', './#waitlist');
      email.focus();
    });

    window.addEventListener('hashchange', () => {
      const next = readAction();
      if (next) {
        action = next;
        showAction();
      }
    });
    window.addEventListener('pagehide', () => {
      pending?.abort();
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

    if (!dev) {
      showAction();
      setupDemo();
      return;
    }

    document.querySelector('.demo-banner').textContent = 'In development \u00b7 Synthetic tests only';
    get('access-plan').textContent = 'We plan to invite people to try Companion before launch. This development test uses synthetic data only.';
    get('product-status').textContent = 'In development \u00b7 Synthetic tests only';
    get('demo-note').textContent = 'Development test only. Use synthetic@example.invalid or add a hyphen and up to 32 letters or digits before @. No email is sent.';
    get('demo-privacy').hidden = true;
    get('terms').hidden = false;
    consent.required = true;
    const privacy = document.createElement('a');
    privacy.href = '../privacy/';
    privacy.textContent = 'Privacy notice';
    get('privacy-link').append(privacy);
    email.setAttribute('autocapitalize', 'none');
    challenge.setAttribute('aria-describedby', 'challenge-hint');
    email.placeholder = 'synthetic@example.invalid';
    challenge.placeholder = 'Synthetic challenge';
    challenge.autocomplete = 'off';
    challenge.maxLength = 500;
    get('challenge-hint').hidden = false;
    resend.hidden = false;
    resend.setAttribute('aria-describedby', 'resend-note');
    get('resend-note').hidden = false;
    submit.disabled = resend.disabled = false;

    function feedback(message) {
      result.textContent = message;
      result.hidden = false;
      result.focus();
    }

    function clear() {
      get('email-error').hidden = true;
      for (const field of [email, challenge, consent]) {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-errormessage');
      }
      result.hidden = true;
    }

    function resetFields() {
      clear();
      if (dev) result.textContent = '';
      email.value = challenge.value = get('role').value = '';
      group.querySelectorAll('input[type=checkbox]').forEach(box => { box.checked = false; });
    }

    function invalid(field, message) {
      field.setAttribute('aria-invalid', 'true');
      const notice = field === email ? get('email-error') : result;
      notice.textContent = message;
      notice.hidden = false;
      field.setAttribute('aria-errormessage', notice.id);
      field.focus();
    }

    function showAction() {
      clear();
      get('registration').hidden = true;
      group.removeAttribute('aria-describedby');
      get('demo-note').hidden = true;
      get('proof-panel').hidden = false;
      get('proof-note').hidden = false;
      const note = get('proof-note');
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
      if (pending) return;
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
            feedback('Request accepted for simulation. No email was sent. Registration requires a separate confirmation. Choose Confirm registration on the test link within 24 hours. Wait 24 hours between link requests.');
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
      if (!/^synthetic(-[a-z0-9]{1,32})?@example\.invalid$/.test(address)) {
        invalid(email, 'Enter a valid email for testing, such as synthetic@example.invalid.');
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
        pilotInterest: get('pilot').checked,
      };
      if (get('role').value) additionalData.professionalRole = get('role').value;
      if (challenge.value.trim()) {
        if (challenge.value.trim() !== 'Synthetic challenge') {
          invalid(challenge, 'Leave this blank or enter exactly "Synthetic challenge" for testing.');
          return;
        }
        additionalData.biggestChallenge = challenge.value.trim();
      }
      send('', { email: address, consent: true, consentVersion: 'PTC-v1', additionalData, source: 'ptc' });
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
