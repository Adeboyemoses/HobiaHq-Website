/* ============================================================
   Hobia Technologies - hobiahq.com
   No dependencies. ~6kb. Everything degrades gracefully.
   ============================================================ */
(function () {
  'use strict';

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarse = window.matchMedia('(hover: none)').matches;

  /* ---------------------------------------------------------
     1. Nav: sticky state + mobile menu
     --------------------------------------------------------- */
  var nav = document.getElementById('nav');
  var toggle = document.getElementById('navToggle');
  var menu = document.getElementById('mobileMenu');

  var onScrollNav = function () {
    if (window.scrollY > 24) nav.classList.add('is-stuck');
    else nav.classList.remove('is-stuck');
  };
  onScrollNav();
  window.addEventListener('scroll', onScrollNav, { passive: true });

  if (toggle && menu) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      menu.hidden = !open;
    });
    menu.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
        menu.hidden = true;
      }
    });
  }

  /* ---------------------------------------------------------
     2. Reveal on enter
     --------------------------------------------------------- */
  var revealables = document.querySelectorAll('.reveal');
  if (!('IntersectionObserver' in window) || reduced) {
    revealables.forEach(function (el) { el.classList.add('in'); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
    revealables.forEach(function (el) { io.observe(el); });
    // Hero is above the fold: show it immediately on next frame.
    requestAnimationFrame(function () {
      document.querySelectorAll('.hero .reveal').forEach(function (el) { el.classList.add('in'); });
    });
  }

  /* ---------------------------------------------------------
     3. Hero canvas: node network that connects itself.
        This is the guaranteed base layer. If the motion video
        never loads, the hero still moves.
     --------------------------------------------------------- */
  var canvas = document.getElementById('netCanvas');
  if (canvas && !reduced) {
    var ctx = canvas.getContext('2d', { alpha: true });
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var nodes = [];
    var W = 0, H = 0, raf = 0, running = true;

    var sizeCanvas = function () {
      var r = canvas.getBoundingClientRect();
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    };

    var seed = function () {
      var target = Math.min(80, Math.max(26, Math.round((W * H) / 22000)));
      nodes = [];
      for (var i = 0; i < target; i++) {
        nodes.push({
          x: Math.random() * W,
          y: Math.random() * H,
          vx: (Math.random() - 0.5) * 0.16,
          vy: (Math.random() - 0.5) * 0.16,
          r: Math.random() * 1.6 + 0.7
        });
      }
    };

    var draw = function () {
      ctx.clearRect(0, 0, W, H);
      var maxDist = Math.min(190, W * 0.17);

      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        n.x += n.vx; n.y += n.vy;
        if (n.x < -20) n.x = W + 20; else if (n.x > W + 20) n.x = -20;
        if (n.y < -20) n.y = H + 20; else if (n.y > H + 20) n.y = -20;
      }

      for (var a = 0; a < nodes.length; a++) {
        for (var b = a + 1; b < nodes.length; b++) {
          var dx = nodes[a].x - nodes[b].x;
          var dy = nodes[a].y - nodes[b].y;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d < maxDist) {
            var alpha = (1 - d / maxDist) * 0.34;
            ctx.strokeStyle = 'rgba(0,214,143,' + alpha.toFixed(3) + ')';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.moveTo(nodes[a].x, nodes[a].y);
            ctx.lineTo(nodes[b].x, nodes[b].y);
            ctx.stroke();
          }
        }
      }

      for (var k = 0; k < nodes.length; k++) {
        var p = nodes[k];
        ctx.fillStyle = k % 7 === 0 ? 'rgba(232,213,183,.85)' : 'rgba(234,244,240,.6)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      raf = requestAnimationFrame(draw);
    };

    sizeCanvas();
    draw();

    var resizeTimer;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(sizeCanvas, 180);
    });

    // Stop painting when the hero is off screen or the tab is hidden.
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting && !running) { running = true; draw(); }
          else if (!e.isIntersecting && running) { running = false; cancelAnimationFrame(raf); }
        });
      }, { threshold: 0 }).observe(canvas);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { cancelAnimationFrame(raf); running = false; }
      else if (!running) { running = true; draw(); }
    });
  }

  /* ---------------------------------------------------------
     4. Hero video: scroll scrubbed on capable devices,
        gentle autoplay loop everywhere else.
     --------------------------------------------------------- */
  var video = document.getElementById('heroVideo');
  var hero = document.getElementById('hero');

  if (video && !reduced) {
    var ready = false;
    var scrub = !coarse && window.innerWidth > 860;
    var target = 0, current = 0, vraf = 0;

    var markReady = function () {
      if (ready) return;
      ready = true;
      video.classList.add('is-ready');
      if (!scrub) {
        var p = video.play();
        if (p && p.catch) p.catch(function () { /* autoplay refused, canvas carries it */ });
      } else {
        loop();
      }
    };

    var loop = function () {
      if (!ready || !isFinite(video.duration) || video.duration <= 0) { vraf = requestAnimationFrame(loop); return; }
      var rect = hero.getBoundingClientRect();
      var progress = Math.min(1, Math.max(0, -rect.top / (rect.height || 1)));
      target = progress * (video.duration - 0.05);
      current += (target - current) * 0.14;
      if (Math.abs(target - current) > 0.008) {
        try { video.currentTime = current; } catch (e) { /* seek not ready */ }
      }
      vraf = requestAnimationFrame(loop);
    };

    video.addEventListener('loadeddata', markReady);
    video.addEventListener('canplay', markReady);
    video.addEventListener('error', function () {
      video.style.display = 'none'; // canvas keeps the hero alive
    }, true);
    if (video.readyState >= 2) markReady();

    // Never let a slow CDN block the reveal of the layer beneath.
    setTimeout(function () {
      if (!ready && video.networkState === 3) video.style.display = 'none';
    }, 6000);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) cancelAnimationFrame(vraf);
      else if (ready && scrub) loop();
    });
  }

  /* ---------------------------------------------------------
     5. Product shots: swap to a local asset when present,
        drop to the styled fallback panel when neither loads.
     --------------------------------------------------------- */
  document.querySelectorAll('.shot__frame img').forEach(function (img) {
    var local = img.getAttribute('data-local');
    if (local) {
      // Prefer a self hosted copy when the deploy includes one.
      var probe = new Image();
      probe.onload = function () { img.src = local; };
      probe.src = local;
    }
    img.addEventListener('error', function () { img.style.display = 'none'; });
  });

  /* ---------------------------------------------------------
     6. Metric count up
     --------------------------------------------------------- */
  var metrics = document.querySelectorAll('.metric b[data-count]');
  if (metrics.length && 'IntersectionObserver' in window && !reduced) {
    var mio = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        mio.unobserve(el);
        var to = parseFloat(el.getAttribute('data-count'));
        var pre = el.getAttribute('data-prefix') || '';
        var suf = el.getAttribute('data-suffix') || '';
        var dec = (String(to).split('.')[1] || '').length;
        var t0 = performance.now(), dur = 1100;
        var step = function (now) {
          var p = Math.min(1, (now - t0) / dur);
          var eased = 1 - Math.pow(1 - p, 3);
          el.textContent = pre + (to * eased).toFixed(dec) + suf;
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }, { threshold: 0.5 });
    metrics.forEach(function (m) { mio.observe(m); });
  }

  /* ---------------------------------------------------------
     7. Waitlist form -> /api/waitlist (Cloudflare Pages Function)
     --------------------------------------------------------- */
  var form = document.getElementById('waitlist');
  if (form) {
    var status = document.getElementById('status');
    var loadedAt = document.getElementById('loadedAt');
    if (loadedAt) loadedAt.value = String(Date.now());
    var emailField = document.getElementById('email');
    var submitBtn = document.getElementById('submitBtn');
    var valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (emailField.value || '').trim();
      var role = (form.querySelector('input[name="role"]:checked') || {}).value || 'operator';

      status.classList.remove('err');
      emailField.classList.remove('err');

      if (!valid.test(email)) {
        emailField.classList.add('err');
        status.classList.add('err');
        status.textContent = '! that address does not look right. try again.';
        emailField.focus();
        return;
      }

      submitBtn.disabled = true;
      status.textContent = '> transmitting...';

      fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email, role: role, source: 'hobiahq.com',
          cr_reference: (form.cr_reference && form.cr_reference.value) || '',
          loaded_at: loadedAt ? loadedAt.value : '',
          'cf-turnstile-response': (form.querySelector('[name="cf-turnstile-response"]') || {}).value || ''
        })
      }).then(function (r) {
        if (!r.ok) throw new Error('bad status');
        return r.json().catch(function () { return {}; });
      }).then(function () {
        form.innerHTML =
          '<p class="tl"><span class="prm">&gt;</span> access requested for <b>' +
          email.replace(/[<>&"]/g, '') + '</b></p>' +
          '<p class="tl muted">queued as <b>' + role + '</b>. we will be in touch shortly.</p>' +
          '<p class="tl muted">connection closed.</p>';
      }).catch(function () {
        submitBtn.disabled = false;
        status.classList.add('err');
        status.textContent = '! could not reach the server. email hello@hobiahq.com instead.';
      });
    });
  }

  /* ---------------------------------------------------------
     8. Footer year
     --------------------------------------------------------- */
  var year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());
})();
