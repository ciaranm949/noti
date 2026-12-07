(function () {
  'use strict';
  var REPO = 'ciaranm949/noti';
  var root = document.documentElement;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var all = function (sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); };

  // Themes, as Settings, Appearance shows them: point to preview, click to keep.

  var THEMES = window.NOTI_THEMES || {};
  var VARS = window.NOTI_VARS || {};
  var systemDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function saved() {
    try { return localStorage.getItem('noti-theme'); } catch (e) { return null; }
  }
  function systemTheme() { return systemDark && !systemDark.matches ? 'light' : 'dark'; }
  function shownImages(scheme) {
    all('img[data-dark]').forEach(function (img) {
      var want = img.getAttribute(scheme === 'light' ? 'data-light' : 'data-dark');
      if (img.getAttribute('src') !== want) img.setAttribute('src', want);
    });
  }
  function applyTheme(id) {
    if (window.notiApplyTheme && window.notiApplyTheme(id)) shownImages(THEMES[id].scheme);
  }
  function followSystem() {
    Object.keys(VARS).forEach(function (k) { root.style.removeProperty('--' + VARS[k]); });
    root.style.colorScheme = '';
    root.removeAttribute('data-theme');
    shownImages(systemTheme());
  }
  function current() { return saved() || null; }
  function restore() { if (current()) applyTheme(current()); else followSystem(); }
  function markThemes() {
    var keep = current() || systemTheme();
    all('.theme').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-id') === keep ? 'true' : 'false'); });
  }

  var grid = document.querySelector('[data-themes-grid]');
  if (grid) {
    Object.keys(THEMES).forEach(function (id) {
      var t = THEMES[id];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme';
      b.setAttribute('data-id', id);
      var sw = document.createElement('span');
      sw.className = 'swatches';
      t.swatches.forEach(function (c) {
        var s = document.createElement('span');
        s.className = 'swatch';
        s.style.background = c;
        sw.appendChild(s);
      });
      b.appendChild(sw);
      b.appendChild(document.createTextNode(t.name));
      b.addEventListener('mouseenter', function () { applyTheme(id); });
      b.addEventListener('focus', function () { applyTheme(id); });
      b.addEventListener('click', function () {
        try { localStorage.setItem('noti-theme', id); } catch (e) { /* kept for this visit only */ }
        applyTheme(id);
        markThemes();
      });
      grid.appendChild(b);
    });
    grid.addEventListener('mouseleave', restore);
    grid.addEventListener('focusout', function (e) { if (!grid.contains(e.relatedTarget)) restore(); });
    var reset = document.querySelector('[data-theme-reset]');
    if (reset) reset.addEventListener('click', function () {
      try { localStorage.removeItem('noti-theme'); } catch (e) { /* nothing saved */ }
      followSystem();
      markThemes();
    });
    markThemes();
  }
  restore();
  if (systemDark && systemDark.addEventListener) systemDark.addEventListener('change', function () { if (!current()) { followSystem(); markThemes(); } });

  // The widget. Rows and items as the app draws them, with a short story
  // that plays in a loop: mail arrives, an agent waits, a call rings.

  var widget = document.querySelector('[data-widget]');
  var NOTES = {
    waiting: { text: 'waiting', color: 'var(--urgent)', icon: 'status-blocked', urgent: true },
    failed: { text: 'failed', color: 'var(--urgent)', icon: 'status-failed', urgent: true },
    overdue: { text: 'overdue', color: 'var(--urgent)', icon: 'status-failed', urgent: true },
    done: { text: 'done', color: 'var(--ok-fill)', icon: 'status-done' },
    running: { text: 'running', color: 'var(--ghost)', icon: 'status-working', running: true },
    review: { text: 'review', color: 'var(--accent)', icon: 'status-idle' },
    unread: { text: 'unread', color: 'var(--accent)', icon: 'status-idle' },
    today: { text: 'today', color: 'var(--accent)', icon: 'status-idle' }
  };
  function start() {
    return {
      layout: state ? state.layout : 'standard', open: null, call: null, minutes: 11,
      rows: [
        { key: 'weather', icon: 'weather-cloudy', name: '12° · Dublin', detail: '15°' },
        { key: 'teams', icon: 'teams', name: 'Teams', items: [] },
        { key: 'outlook', icon: 'outlook', name: 'Outlook', items: [{ title: 'Invoice 2041', note: 'unread' }, { title: 'Lunch on Friday?', note: 'unread' }] },
        { key: 'meeting', icon: 'meeting', name: 'Design review', meeting: true },
        { key: 'claude', icon: 'brand-claude', tint: '#d97757', name: 'Claude', items: [{ title: 'api', note: 'waiting' }, { title: 'web', note: 'running' }, { title: 'docs', note: 'running' }] },
        { key: 'codex', icon: 'codex', name: 'Codex', items: [{ title: 'infra', note: 'running' }] },
        { key: 'github', icon: 'brand-github', name: 'GitHub', items: [{ title: '#412 Fix login redirect', note: 'running' }, { title: '#415 Bump dependencies', note: 'running' }] },
        { key: 'tasks', icon: 'tasks', name: 'Tasks', items: [{ title: 'Send invoice', note: 'overdue' }, { title: 'Review quote', note: 'today' }] }
      ]
    };
  }
  var state = null;
  state = start();
  var pulse = {};

  function row(key) { return state.rows.filter(function (r) { return r.key === key; })[0]; }
  function counts(r) {
    var c = { running: 0, attention: 0, urgent: false };
    (r.items || []).forEach(function (i) {
      var n = NOTES[i.note];
      if (n.running) c.running++;
      else if (!i.seen) { c.attention++; if (n.urgent) c.urgent = true; }
    });
    return c;
  }
  function kindOf(r) {
    var c = counts(r);
    if (c.attention === 0) return 'plain';
    if (c.urgent) return 'urgent';
    return r.key === 'codex' || r.key === 'claude' ? 'done' : 'new';
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(name, size, color) {
    var n = el('span', 'icon' + (size ? ' s' + size : ''));
    n.style.setProperty('--icon', 'url(icons/' + name + '.svg)');
    if (color) n.style.color = color;
    return n;
  }
  function countPill(r, mini) {
    var c = counts(r);
    var n = el('span', 'count ' + kindOf(r), String(c.attention));
    if (pulse[r.key] && !reduced) n.classList.add('pulse');
    return n;
  }
  function runChip(n) {
    var chip = el('span', 'run');
    chip.appendChild(icon('status-working', 10));
    chip.appendChild(document.createTextNode(String(n)));
    return chip;
  }
  function openable(r) { return r.items && r.items.length > 0 && !(r.key === 'teams' && state.call); }

  function fullRow(r) {
    var line = el('div', 'wrow');
    if (r.key === 'teams' && state.call) {
      line.className = 'wrow call';
      line.appendChild(icon('call'));
      line.appendChild(el('span', 'name', state.call));
      return line;
    }
    var c = counts(r);
    line.appendChild(icon(r.icon, 0, r.tint));
    line.appendChild(el('span', 'name', r.name));
    if (r.detail) {
      var d = el('span', 'detail');
      d.appendChild(icon('weather-high', 12));
      d.appendChild(document.createTextNode(r.detail));
      line.appendChild(d);
    } else if (r.meeting) {
      line.classList.add('empty');
      line.appendChild(el('span', 'count plain', state.minutes + 'm'));
    } else {
      if (c.running) line.appendChild(runChip(c.running));
      line.appendChild(countPill(r));
      if (!c.running && !c.attention) line.classList.add('empty');
    }
    if (openable(r)) {
      line.setAttribute('data-open', r.key);
      line.setAttribute('role', 'button');
      line.setAttribute('tabindex', '0');
      line.setAttribute('aria-expanded', state.open === r.key ? 'true' : 'false');
      if (state.open === r.key) line.classList.add('open');
    }
    return line;
  }
  function dropdown() {
    var r = row(state.open);
    if (!r || !openable(r)) return null;
    var box = el('div', 'dropdown');
    if (state.layout !== 'standard') box.appendChild(el('div', 'heading', r.name));
    r.items.forEach(function (i, n) {
      var note = NOTES[i.note];
      var item = el('div', 'item' + (i.seen && !note.running ? ' seen' : ''));
      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('data-item', String(n));
      item.appendChild(icon(note.icon, 10, note.color));
      item.appendChild(el('span', 'title', i.title));
      var t = el('span', 'note', note.text);
      t.style.color = note.color;
      item.appendChild(t);
      box.appendChild(item);
    });
    return box;
  }
  function miniItems(strip) {
    var box = el('div', 'mini');
    state.rows.forEach(function (r) {
      if (r.key === 'weather' || r.meeting) return;
      var c = counts(r);
      if (r.key === 'teams' && state.call) {
        var call = el('div', 'mini-item');
        call.appendChild(icon('call', 0, 'var(--ok-fill)'));
        box.appendChild(call);
        return;
      }
      if (!c.attention && !c.running) return;
      var item = el('div', 'mini-item');
      if (openable(r)) { item.setAttribute('data-open', r.key); item.setAttribute('role', 'button'); item.setAttribute('tabindex', '0'); }
      item.appendChild(icon(r.icon, 0, r.tint));
      if (strip) {
        var n = el('span', 'strip-count', String(c.attention || c.running));
        n.style.color = c.attention ? (kindOf(r) === 'urgent' ? 'var(--urgent)' : kindOf(r) === 'done' ? 'var(--ok-fill)' : 'var(--accent)') : 'var(--ghost)';
        item.appendChild(n);
      } else if (c.attention) {
        var p = countPill(r);
        item.appendChild(p);
      } else {
        item.appendChild(runChip(c.running));
      }
      box.appendChild(item);
    });
    return box;
  }
  function render() {
    if (!widget) return;
    widget.className = 'widget ' + state.layout + (state.call ? ' calling' : '');
    widget.innerHTML = '';
    if (state.layout === 'dot') {
      var urgent = 0, fresh = 0, running = 0;
      state.rows.forEach(function (r) { var c = counts(r); if (kindOf(r) === 'urgent') urgent += c.attention; else fresh += c.attention; running += c.running; });
      var dot = el('div', 'dot', String(urgent || fresh || running));
      dot.style.background = state.call ? 'var(--ok-fill)' : urgent ? 'var(--urgent)' : fresh ? 'var(--accent)' : 'var(--ghost)';
      dot.style.color = state.call ? 'var(--ok-text)' : urgent ? 'var(--urgent-text)' : fresh ? 'var(--accent-text)' : 'var(--ghost-text)';
      if (state.call) dot.textContent = '';
      if (state.call) dot.appendChild(icon('call', 0));
      widget.appendChild(dot);
    } else if (state.layout === 'standard') {
      var full = el('div', 'full');
      state.rows.forEach(function (r) {
        full.appendChild(fullRow(r));
        if (state.open === r.key) { var d = dropdown(); if (d) full.appendChild(d); }
      });
      widget.appendChild(full);
    } else {
      widget.appendChild(miniItems(state.layout === 'strip'));
      var dd = dropdown();
      if (dd) widget.appendChild(dd);
    }
    pulse = {};
  }

  // From the keyboard, the row keeps the focus after the widget is drawn again.
  function toggle(key, keyboard) {
    state.open = state.open === key ? null : key;
    render();
    var again = widget.querySelector('[data-open="' + key + '"]');
    if (again && keyboard) again.focus({ preventScroll: true });
  }
  function clickItem(n) {
    var r = row(state.open);
    if (!r || !r.items[n]) return;
    var i = r.items[n];
    if (!NOTES[i.note].running) i.seen = true;
    render();
  }
  if (widget) {
    widget.addEventListener('click', function (e) {
      var item = e.target.closest('[data-item]');
      if (item) { clickItem(Number(item.getAttribute('data-item'))); return; }
      var open = e.target.closest('[data-open]');
      if (open) toggle(open.getAttribute('data-open'), e.detail === 0);
      else if (state.layout === 'dot') setLayout('standard');
    });
    widget.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target.closest('[data-item], [data-open]');
      if (!t) return;
      e.preventDefault();
      t.click();
    });
  }

  // The story, one step every few seconds.
  var steps = [
    function () { row('outlook').items.unshift({ title: 'Re: Q3 numbers', note: 'unread' }); pulse.outlook = true; caption('New mail: the Outlook count goes up.'); },
    function () { row('claude').items[1].note = 'waiting'; pulse.claude = true; caption('A Claude session asks a question and waits for you.'); },
    function () { state.call = 'Jordan Lee'; if (state.open === 'teams') state.open = null; caption('A Teams call rings. One click would bring it forward.'); },
    function () { caption('A Teams call rings. One click would bring it forward.'); },
    function () { state.call = null; caption('The call is answered, and the row goes back.'); },
    function () { row('codex').items[0].note = 'done'; pulse.codex = true; caption('Codex finishes its task.'); },
    function () { row('github').items[0].note = 'failed'; pulse.github = true; state.minutes = 10; caption('A check fails on pull request #412.'); },
    function () { caption('Click a row to open it, and an item to go to it.'); },
    function () { caption('Click a row to open it, and an item to go to it.'); },
    function () { var layout = state.layout; state = start(); state.layout = layout; caption(''); }
  ];
  var step = 0, timer = null, playing = !reduced;
  var captionEl = document.querySelector('[data-caption]');
  var captionDefault = captionEl ? captionEl.textContent : '';
  function caption(text) { if (captionEl) captionEl.textContent = text || captionDefault; }
  function tick() {
    steps[step]();
    step = (step + 1) % steps.length;
    render();
  }
  var playButton = document.querySelector('[data-play]');
  function setPlaying(on) {
    playing = on;
    clearInterval(timer);
    timer = on ? setInterval(tick, 2600) : null;
    if (playButton) { playButton.textContent = on ? 'Pause' : 'Play'; playButton.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (!on) caption('');
  }
  if (playButton) playButton.addEventListener('click', function () { setPlaying(!playing); });
  // Only while the widget is on screen.
  if (widget && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (playing) { clearInterval(timer); timer = e.isIntersecting ? setInterval(tick, 2600) : null; } });
    }).observe(widget);
  }

  function setLayout(layout) {
    state.layout = layout;
    if (layout === 'dot') state.open = null;
    all('[data-layout]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-layout') === layout ? 'true' : 'false'); });
    render();
  }
  all('[data-layout]').forEach(function (b) { b.addEventListener('click', function () { setLayout(b.getAttribute('data-layout')); }); });
  render();
  setPlaying(playing);

  // Install: pick this computer's system, then copy buttons.

  function detect() {
    var ua = navigator.userAgent || '';
    var plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    var s = (plat + ' ' + ua).toLowerCase();
    if (s.indexOf('win') !== -1 && s.indexOf('darwin') === -1) return 'windows';
    if (s.indexOf('mac') !== -1 && !/iphone|ipad/.test(s)) return 'macos';
    if (s.indexOf('linux') !== -1 || s.indexOf('x11') !== -1 || s.indexOf('cros') !== -1) return 'linux';
    return 'macos';
  }
  var system = detect();
  var NAMES = { macos: 'macOS', windows: 'Windows', linux: 'Linux' };
  var quickLabel = document.querySelector('[data-quick-label]');
  var quickCmd = document.getElementById('quick-cmd');
  if (quickLabel) quickLabel.textContent = 'Install on ' + NAMES[system];
  if (quickCmd) quickCmd.textContent = document.getElementById('c-' + system).textContent;

  function installTabs(tablistId, initialPanel) {
    var tabs = all('[role="tab"]', document.getElementById(tablistId));
    function select(id, focus) {
      tabs.forEach(function (t) {
        var on = t.getAttribute('data-panel') === id;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('data-panel')).hidden = !on;
        if (on && focus) t.focus();
      });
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
    select(initialPanel, false);
  }
  installTabs('app-tabs', 'p-' + system);
  installTabs('browser-tabs', navigator.userAgent.indexOf('Firefox/') !== -1 ? 'p-firefox' : 'p-chrome');

  all('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var target = document.getElementById(b.getAttribute('data-copy'));
      var text = target.textContent.trim();
      function done(ok) {
        b.textContent = ok ? 'Copied' : 'Press Ctrl+C';
        setTimeout(function () { b.textContent = 'Copy'; }, 1800);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      } else {
        var r = document.createRange();
        r.selectNodeContents(target);
        var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        done(ok);
      }
    });
  });

  // Integrations: a search and category chips, as in Settings.

  var search = document.querySelector('[data-search]');
  var filter = 'all';
  function applyFilter() {
    var words = search ? search.value.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    var shown = 0;
    all('.group').forEach(function (g) {
      var any = false;
      var inCategory = filter === 'all' || g.getAttribute('data-category') === filter;
      all('.integration', g).forEach(function (c) {
        var hay = c.getAttribute('data-words');
        var ok = inCategory && words.every(function (w) { return hay.indexOf(w) !== -1; });
        c.hidden = !ok;
        if (ok) { any = true; shown++; }
      });
      g.hidden = !any;
    });
    var none = document.querySelector('[data-none]');
    if (none) none.hidden = shown > 0;
  }
  all('[data-filter]').forEach(function (b) {
    b.addEventListener('click', function () {
      filter = b.getAttribute('data-filter');
      all('[data-filter]').forEach(function (o) {
        var on = o === b;
        o.classList.toggle('current', on);
        o.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      applyFilter();
    });
  });
  if (search) search.addEventListener('input', applyFilter);

  // Exact download links from the latest release. Failure keeps the fallback links.

  if (!window.fetch) return;
  fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
    .then(function (rel) {
      var urls = {}, sizes = {};
      (rel.assets || []).forEach(function (a) { urls[a.name] = a.browser_download_url; sizes[a.name] = a.size; });
      var names = Object.keys(urls);
      all('a[data-asset]').forEach(function (a) {
        var suffix = a.getAttribute('data-asset');
        for (var i = 0; i < names.length; i++) {
          var n = names[i];
          if (n === suffix || (n.length > suffix.length && n.slice(-suffix.length) === suffix && n.indexOf('Noti-') === 0)) {
            a.href = urls[n];
            a.title = n;
            var field = a.closest('.field'), fn = field && field.querySelector('.fname'), fs = field && field.querySelector('.fsize');
            if (fn) fn.textContent = n;
            if (fs && sizes[n]) {
              fs.textContent = sizes[n] < 1048576
                ? Math.ceil(sizes[n] / 1024) + ' KB'
                : (sizes[n] / 1048576).toFixed(sizes[n] < 10485760 ? 1 : 0) + ' MB';
            }
            return;
          }
        }
      });
      var version = document.querySelector('[data-version]');
      if (version && rel.tag_name) { version.textContent = rel.tag_name; version.hidden = false; }
      all('[data-release]').forEach(function (p) {
        p.innerHTML = '';
        p.appendChild(document.createTextNode('Latest release: ' + rel.tag_name + '. Every build is on the '));
        var l = document.createElement('a'); l.href = 'https://github.com/' + REPO + '/releases/latest'; l.textContent = 'releases page';
        p.appendChild(l); p.appendChild(document.createTextNode(', with a SHA256SUMS file.'));
      });
    })
    .catch(function () { /* keep the releases page links */ });
})();
