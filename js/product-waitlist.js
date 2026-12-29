(() => {
  'use strict';

  const product = document.currentScript.dataset.product;
  const companion = product === 'PTC';
  const dev = location.origin === 'https://dev.suyogjoshi.com';
  const production = location.origin === 'https://suyogjoshi.com';
  const base = (dev ? 'https://api-dev.suyogjoshi.com' : 'https://api.suyogjoshi.com') +
    '/products/' + product + '/waitlist';
  // This file runs synchronously in the head. Keep proofs in this closure only.
  function readAction() {
    if (!location.hash || /^#(home|main|scope|how|waitlist|difference|topics|editions)$/.test(location.hash)) return null;
    const match = !location.search && /^#(confirm|withdraw)=([\w-]{43})$/.exec(location.hash);
    history.replaceState(null, '', location.pathname);
    return (dev || production) && match ? { purpose: match[1], token: match[2] } : {};
  }

  let action = readAction();
  if (!action && !location.search) {
    const fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@400;500;600&display=swap';
    document.head.append(fonts);
    if (production) {
      const analytics = document.createElement('script');
      analytics.src = 'https://www.googletagmanager.com/gtag/js?id=G-PKL56GJ38H';
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', 'G-PKL56GJ38H', {
        page_location: location.origin + location.pathname,
      });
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
    setupWaitlist();
  });

  function setupWaitlist() {
    const get = id => document.getElementById(id);
    const group = get('interest-form');
    const email = get('email');
    const fixture = /^synthetic(-[a-z0-9]{1,32})?@example\.invalid$/;
    const challenge = get('challenge');
    const consent = get('consent');
    const submit = get('join-waitlist');
    const resend = get('resend');
    const decide = get('proof-action');
    const result = get('form-result');
    const buttons = [submit, resend, decide];
    const heading = get('waitlist-heading');
    const description = get('waitlist-note');
    const overview = get('product-overview');
    const panel = get('proof-panel');
    const back = get('return-to-form');
    const container = group.closest('.signup-grid');
    const registrationTitle = heading.textContent;
    const fields = group.querySelectorAll('input, select, textarea');
    let pending;

    back.addEventListener('click', () => {
      action = null;
      pending?.abort();
      releaseControls();
      resetFields();
      panel.hidden = true;
      overview.hidden = true;
      decide.hidden = decide.disabled = true;
      get('registration').hidden = !production && !dev;
      heading.textContent = registrationTitle;
      group.setAttribute('aria-describedby', description.id);
      decide.removeAttribute('aria-describedby');
      container.classList.remove('action-view');
      description.hidden = false;
      history.replaceState(null, '', location.pathname + '#waitlist');
      if (production || dev) email.focus();
      else heading.focus();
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
      releaseControls();
      action = null;
      decide.disabled = true;
      resetFields();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && !panel.hidden) {
        action = {};
        showAction();
      }
    });

    if (!dev && !production) {
      description.textContent = 'Registration is unavailable here. Please use the official product page.';
      if (action) showAction();
      return;
    }

    get('registration').hidden = false;
    description.textContent = dev
      ? 'Use your approved Dev inbox anytime. Repeat signup sends no new link. For supervised simulation without email, use synthetic@example.invalid.'
      : 'We\u2019ll send you a confirmation link. Use the same address for replacement links.';
    if (companion) {
      get('terms').hidden = false;
      consent.required = true;
      email.setAttribute('autocapitalize', 'none');
      challenge.setAttribute('aria-describedby', 'challenge-hint');
      challenge.autocomplete = 'off';
      challenge.maxLength = 500;
      get('challenge-hint').hidden = false;
      if (dev) {
        challenge.placeholder = 'Synthetic challenge';
        get('challenge-hint').textContent = 'Leave blank or use only Synthetic challenge in Dev.';
      }
    } else {
      get('privacy-info').hidden = false;
      if (dev) get('access-info').textContent = 'Use your approved Dev inbox anytime. Repeat signup sends no new link.';
    }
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
      for (const field of fields) {
        field.removeAttribute('aria-invalid');
        field.removeAttribute('aria-errormessage');
      }
      result.hidden = true;
    }

    function resetFields() {
      clear();
      result.textContent = '';
      email.value = get('role').value = '';
      if (challenge) challenge.value = '';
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
      pending?.abort();
      releaseControls();
      resetFields();
      back.hidden = Boolean(action.token);
      overview.hidden = false;
      get('registration').hidden = true;
      group.removeAttribute('aria-describedby');
      decide.setAttribute('aria-describedby', 'proof-note');
      container.classList.add('action-view');
      description.hidden = true;
      panel.hidden = false;
      const note = get('proof-note');
      note.hidden = false;
      heading.textContent = 'Manage early access';
      if (!action.token) {
        note.textContent = 'This link is incomplete or unavailable here. Open the original email to try again.';
      } else if (action.purpose === 'withdraw') {
        heading.textContent = 'Leave this waitlist?';
        note.textContent = 'Choose Leave the waitlist to stop early access messages for this product. Opening this page alone changes nothing.';
      } else {
        heading.textContent = 'Confirm your email address';
        note.textContent = 'Choose Confirm registration to join the waitlist. This link expires after 24 hours or at the end of the seven-day signup window, whichever comes first.';
      }
      decide.hidden = !action.token;
      decide.disabled = Boolean(pending) || !action.token;
      decide.textContent = action.purpose === 'confirm' ? 'Confirm registration' : 'Leave the waitlist';
      group.scrollIntoView({ block: 'center' });
      note.focus({ preventScroll: true });
    }

    function releaseControls() {
      pending = null;
      for (const field of fields) field.disabled = false;
      submit.disabled = resend.disabled = false;
      decide.disabled = !action?.token;
    }

    function finishAction(proof, receipt) {
      proof.token = null;
      back.hidden = true;
      panel.hidden = true;
      overview.hidden = false;
      decide.hidden = true;
      get('proof-note').hidden = true;
      if (production && receipt.applied === true) {
        const left = proof.purpose === 'withdraw';
        heading.textContent = left ? 'You have left the waitlist' : 'Your registration is confirmed';
        feedback(left
          ? 'You will receive no further early access updates for this product. Thank you.'
          : 'Thank you for joining the waitlist. We will keep you updated by email. No further action is needed.');
      } else if (production) {
        heading.textContent = 'This link is no longer available';
        feedback('The link may have expired or already been used. Check your latest email or request a replacement link.');
        panel.hidden = false;
        back.hidden = false;
      } else {
        heading.textContent = proof.purpose === 'confirm' ? 'Confirmation received' : 'Withdrawal requested';
        feedback(proof.purpose === 'withdraw'
          ? 'If your link was valid and current, you have left this waitlist. Thank you.'
            : 'If your link was valid and current, you have joined this waitlist. Thank you. No further action is needed.');
      }
    }

    async function send(path, payload) {
      if (pending || (!production && !dev)) return;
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
        const receipt = response.status === 202 ? await response.json() : null;
        const accepted = receipt?.status === 'accepted';
        if (pending !== controller || proof !== action) return;
        if (accepted) {
          if (proof) {
            finishAction(proof, receipt);
            return;
          }
          resetFields();
          if (dev && fixture.test(payload.email)) {
            feedback(path === '/resend'
              ? 'Dev simulation: No email was sent. Wait 24 hours between link requests.'
              : 'Dev simulation: No email was sent. Use the test link to confirm.');
          } else if (path === '/resend') {
            feedback('Request received. Check your inbox. Allow 24 hours between requests, with up to three link emails in seven days.');
          } else {
            feedback('Already signed up? Use your original email. Repeat signup sends no new link.');
            const reminder = document.createElement('strong');
            reminder.textContent = 'Confirmation required. Check your inbox.';
            result.prepend(reminder, ' Open the link in your confirmation email within 24 hours, then choose Confirm registration. Check your spam folder if needed.', document.createElement('br'));
          }
        } else if (response.status === 429) {
          feedback('Too many requests. Wait a minute before trying again.');
        } else if (response.status === 400) {
          if (proof) {
            back.hidden = false;
          }
          feedback(proof ? 'Check your original link and try again.' :
            'Check your details and reload to review the current consent before registering again.');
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
      if ((!production && !dev) || pending || action) return;
      clear();
      const address = email.value.trim().toLowerCase();
      if (!address || !email.validity.valid || address.length > 254 ||
          (address.endsWith('.invalid') && !(dev && fixture.test(address)))) {
        invalid(email, 'Enter a valid email address.');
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
      if (companion) additionalData.pilotInterest = consent.checked;
      if (challenge?.value.trim()) {
        if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(challenge.value.trim()) || challenge.value.trim().length > 500) {
          invalid(challenge, 'Use a single paragraph of up to 500 characters without control characters.');
          return;
        }
        if (dev && challenge.value.trim() !== 'Synthetic challenge') {
          invalid(challenge, 'Leave this blank or enter exactly "Synthetic challenge" for testing.');
          return;
        }
        additionalData.biggestChallenge = challenge.value.trim();
      }
      send('', { email: address, consent: true, consentVersion: product + '-v1', additionalData, source: product.toLowerCase() });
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
