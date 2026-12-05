(function () {
  'use strict';
  var REPO = 'ciaranm949/noti';
  var root = document.documentElement;
  root.classList.remove('no-js');
  root.classList.add('js');

  // Platform picker
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  function select(id, focus) {
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-panel') === id;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('data-panel')).hidden = !on;
      if (on && focus) t.focus();
    });
  }
  function detect() {
    var ua = navigator.userAgent || '';
    var plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    var s = (plat + ' ' + ua).toLowerCase();
    if (s.indexOf('win') !== -1 && s.indexOf('darwin') === -1) return 'p-windows';
    if (s.indexOf('mac') !== -1 && !/iphone|ipad/.test(s)) return 'p-macos';
    if (s.indexOf('linux') !== -1 || s.indexOf('x11') !== -1 || s.indexOf('cros') !== -1) {
      return /gnome|ubuntu|fedora/.test(s) ? 'p-gnome' : 'p-linux';
    }
    return 'p-macos';
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { select(t.getAttribute('data-panel'), false); });
    t.addEventListener('keydown', function (e) {
      var j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') j = (i + tabs.length - 1) % tabs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = tabs.length - 1;
      if (j !== null) { e.preventDefault(); select(tabs[j].getAttribute('data-panel'), true); }
    });
  });
  select(detect(), false);

  // Copy buttons
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (b) {
    b.addEventListener('click', function () {
      var text = document.getElementById(b.getAttribute('data-copy')).textContent.trim();
      function done(ok) {
        b.textContent = ok ? 'Copied' : 'Press Ctrl+C';
        setTimeout(function () { b.textContent = 'Copy'; }, 1800);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        var r = document.createRange();
        r.selectNodeContents(document.getElementById(b.getAttribute('data-copy')));
        var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        done(ok);
      }
    });
  });

  // Exact download links from the latest release. Failure keeps the fallback links.
  if (!window.fetch) return;
  fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
    .then(function (rel) {
      var urls = {}, sizes = {};
      (rel.assets || []).forEach(function (a) { urls[a.name] = a.browser_download_url; sizes[a.name] = a.size; });
      var names = Object.keys(urls);
      Array.prototype.forEach.call(document.querySelectorAll('a[data-asset]'), function (a) {
        var suffix = a.getAttribute('data-asset');
        for (var i = 0; i < names.length; i++) {
          var n = names[i];
          if (n === suffix || (n.length > suffix.length && n.slice(-suffix.length) === suffix && n.indexOf('Noti-') === 0)) {
            a.href = urls[n];
            a.title = n;
            var li = a.parentNode, fn = li.querySelector('.fname'), fs = li.querySelector('.fsize');
            if (fn) fn.textContent = n;
            if (fs && sizes[n]) fs.textContent = (sizes[n] / 1048576).toFixed(sizes[n] < 10485760 ? 1 : 0) + ' MB';
            return;
          }
        }
      });
      Array.prototype.forEach.call(document.querySelectorAll('[data-release]'), function (el) {
        el.innerHTML = '';
        el.appendChild(document.createTextNode('Latest release: ' + rel.tag_name + '. Every build is on the '));
        var l = document.createElement('a'); l.href = 'https://github.com/' + REPO + '/releases/latest'; l.textContent = 'releases page';
        el.appendChild(l); el.appendChild(document.createTextNode(', with a SHA256SUMS file.'));
      });
    })
    .catch(function () { /* keep the releases page links */ });
})();
