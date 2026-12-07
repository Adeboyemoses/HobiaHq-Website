// Hobia site script. The pages read and work without it; this adds the menu, the reveal and the form.
(function () {
  var d = document, root = d.documentElement;
  root.classList.remove('no-js'); root.classList.add('js');

  // mobile menu
  var btn = d.querySelector('.hdr__btn'), nav = d.getElementById('nav');
  if (btn && nav) btn.addEventListener('click', function () {
    var open = nav.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.textContent = open ? 'Close' : 'Menu';
  });

  // calm reveal on scroll
  var blocks = d.querySelectorAll('.sec .wrap, .band__in');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    blocks.forEach(function (b) { io.observe(b); });
  } else blocks.forEach(function (b) { b.classList.add('in'); });

  // contact form
  var MESSAGES = {
    invalid_email: 'That email address does not look right. Please check it.',
    rate_limited: 'Too many messages from this connection. Please try again in an hour, or email us.',
    challenge_required: 'Please complete the check and send again.',
    challenge_failed: 'The check did not pass. Please try again.'
  };
  d.querySelectorAll('[data-form]').forEach(function (form) {
    var note = form.querySelector('[data-form-note]'), submit = form.querySelector('button[type=submit]');
    form.elements.loaded_at.value = String(Date.now());
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var data = {};
      new FormData(form).forEach(function (v, k) { data[k] = v; });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(data.email || '').trim())) {
        note.className = 'form__note err'; note.textContent = MESSAGES.invalid_email; form.elements.email.focus(); return;
      }
      submit.disabled = true; note.className = 'form__note'; note.textContent = 'Sending…';
      fetch(form.action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return { ok: false }; }); })
        .then(function (res) {
          if (res.ok) {
            form.reset(); form.elements.loaded_at.value = String(Date.now());
            note.className = 'form__note ok'; note.textContent = 'Thank you. Your message is with us and we will reply within a couple of working days.';
          } else {
            note.className = 'form__note err';
            note.textContent = MESSAGES[res.error] || 'Something went wrong on our side. Please email us instead.';
          }
        })
        .catch(function () { note.className = 'form__note err'; note.textContent = 'We could not reach the server. Please check your connection or email us.'; })
        .then(function () { submit.disabled = false; });
    });
  });
})();
