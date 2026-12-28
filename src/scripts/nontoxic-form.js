(() => {
  const form = document.getElementById('customer-form');
  const formError = document.getElementById('form-error');
  const button = form.querySelector('button');
  const fields = ['name', 'phone', 'email'].map((id) => document.getElementById(id));

  // Same rules as validate() in nontoxic-api/server.mjs
  const messages = {
    name: 'Enter your first and last name.',
    phone: 'Enter your phone number with the area code, for example 555 123 4567.',
    email: 'Enter your email address, for example name@example.com.',
  };
  const isValid = {
    name: (v) => v.length > 0,
    phone: (v) => { const n = v.replace(/\D/g, '').length; return n >= 10 && n <= 15; },
    email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  };

  form.noValidate = true; // our own messages instead of the browser bubbles

  function show(input, valid) {
    const error = document.getElementById(`${input.id}-error`);
    if (valid) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
    error.textContent = valid ? '' : messages[input.id];
    error.hidden = valid;
  }
  const check = (input) => {
    const valid = isValid[input.id](input.value.trim());
    show(input, valid);
    return valid;
  };

  for (const input of fields) {
    input.addEventListener('blur', () => { if (input.value.trim()) check(input); });
    input.addEventListener('input', () => {
      if (input.hasAttribute('aria-invalid') && isValid[input.id](input.value.trim())) show(input, true);
    });
  }

  function failed() {
    const link = document.createElement('a');
    link.href = 'mailto:appointments@philgodlewski.live';
    link.textContent = 'appointments@philgodlewski.live';
    formError.replaceChildren('Your information was not sent. Please try again, or email us at ', link, '.');
    formError.hidden = false;
  }

  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    formError.hidden = true;
    const invalid = fields.filter((input) => !check(input));
    if (invalid.length) {
      invalid[0].focus();
      return;
    }

    sending = true;
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Sending…';
    try {
      const res = await fetch(form.action, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
      });
      const data = await res.json();
      if (data.ok) {
        location.assign('/nontoxic/thank-you');
        return;
      }
      const input = data.field && document.getElementById(data.field);
      if (input) {
        show(input, false);
        input.focus();
      } else failed();
    } catch {
      failed();
    }
    sending = false;
    button.removeAttribute('aria-disabled');
    button.textContent = 'Submit';
  });
})();
