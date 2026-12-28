(() => {
  'use strict';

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
})();
