(() => {
  'use strict';

  const toggle = document.getElementById('nav-toggle');
  toggle.hidden = false;
  document.getElementById('nav').addEventListener('click', event => {
    if (event.target.closest('a') && toggle.getAttribute('aria-expanded') === 'true') {
      toggle.click();
    }
  });

  // Like the PTC preview, these controls have no form owner or field names.
  const demo = document.getElementById('interest-form');
  const email = document.getElementById('email');
  const consent = document.getElementById('consent');
  const button = document.getElementById('preview-submit');
  const result = demo.querySelector('.form-result');

  function clearFeedback() {
    result.hidden = true;
    for (const field of [email, consent]) {
      field.removeAttribute('aria-invalid');
      document.getElementById(field.id + '-error').hidden = true;
    }
  }

  function tryDemo() {
    clearFeedback();
    const emailError = document.getElementById('email-error');
    emailError.textContent = email.validity.valueMissing
      ? 'Enter an email address to try the demo.'
      : 'Enter a valid email address, such as you@example.com.';

    for (const field of [email, consent]) {
      if (!field.validity.valid) {
        field.setAttribute('aria-invalid', 'true');
        document.getElementById(field.id + '-error').hidden = false;
        field.focus();
        return;
      }
    }

    email.value = '';
    document.getElementById('role').selectedIndex = 0;
    demo.querySelectorAll('input[type="checkbox"]').forEach(box => {
      box.checked = false;
    });
    result.hidden = false;
    result.focus();
  }

  email.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      tryDemo();
    }
  });
  demo.addEventListener('input', clearFeedback);
  button.addEventListener('click', tryDemo);
  button.disabled = false;
})();
