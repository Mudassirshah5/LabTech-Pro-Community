// Renders the sidebar into #app-sidebar. Set window.ACTIVE_PAGE before including.
(function () {
  const page = window.ACTIVE_PAGE || '';

  const links = [
    {
      href: '/index.html', label: 'Dashboard', key: 'dashboard',
      tooltip: 'Dashboard',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="6.5" height="6.5" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
        <rect x="1" y="10.5" width="6.5" height="6.5" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
        <rect x="10.5" y="1" width="6.5" height="6.5" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
        <rect x="10.5" y="10.5" width="6.5" height="6.5" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
      </svg>`
    },
    {
      href: '/new-entry.html', label: 'New Entry', key: 'new-entry',
      tooltip: 'New Entry',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="9" cy="9" r="7.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M9 5.5V12.5M5.5 9H12.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`
    },
    {
      href: '/patients.html', label: 'Patients', key: 'patients',
      tooltip: 'Patient directory',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
        <circle cx="9" cy="5.5" r="3"/>
        <path d="M2.5 15.5V14a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v1.5"/>
      </svg>`
    },
    {
      href: '/my-entries.html', label: 'My Entries', key: 'my-entries',
      tooltip: 'My Entries',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="2" y="3" width="14" height="12" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M5 7H13M5 10H10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`
    },
    {
      href: '/pending-tests.html', label: 'Pending Tests', key: 'pending-tests',
      tooltip: 'Pending Tests',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="9" cy="9" r="7.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M9 5V9.5L12 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`
    },
    {
      href: '/admin.html', label: 'Admin', key: 'admin',
      tooltip: 'Admin Portal',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M9 13.5C11.4853 13.5 13.5 11.4853 13.5 9C13.5 6.51472 11.4853 4.5 9 4.5C6.51472 4.5 4.5 6.51472 4.5 9C4.5 11.4853 6.51472 13.5 9 13.5Z" stroke="currentColor" stroke-width="1.5"/>
        <path d="M12.5 12.5L15 15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M9 7.5C9.82843 7.5 10.5 8.17157 10.5 9C10.5 9.82843 9.82843 10.5 9 10.5C8.17157 10.5 7.5 9.82843 7.5 9C7.5 8.17157 8.17157 7.5 9 7.5Z" stroke="currentColor" stroke-width="1.5"/>
      </svg>`
    },
    {
      href: '/guide.html', label: 'User Guide', key: 'guide',
      tooltip: 'User Guide & Help',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M2.5 4C2.5 3.17 3.17 2.5 4 2.5H8C8.55 2.5 9 2.95 9 3.5V15.5C9 14.95 8.55 14.5 8 14.5H4C3.17 14.5 2.5 13.83 2.5 13V4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M15.5 4C15.5 3.17 14.83 2.5 14 2.5H10C9.45 2.5 9 2.95 9 3.5V15.5C9 14.95 9.45 14.5 10 14.5H14C14.83 14.5 15.5 13.83 15.5 13V4Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M5 6H7M5 8.5H7M11 6H13M11 8.5H13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`
    },
    {
      href: '/about.html', label: 'About', key: 'about',
      tooltip: 'About Software',
      icon: `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="9" cy="9" r="7.5" stroke="currentColor" stroke-width="1.5"/>
        <path d="M9 13V8M9 5H9.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`
    }
  ];

  const navHtml = links.map((l) => {
    const badgeHtml = l.key === 'pending-tests'
      ? `<span class="nav-badge" id="sidebar-pending-badge" style="display:none;">0</span>`
      : '';
    const divider = l.key === 'admin' ? '<div class="sidebar-divider" aria-hidden="true"></div>' : '';
    return `${divider}<a href="${l.href}" class="${l.key === page ? 'active' : ''}" title="${l.tooltip}" data-nav-key="${l.key}" aria-label="${l.tooltip}"${l.key === page ? ' aria-current="page"' : ''}>
      ${l.icon}
      <span class="nav-label">${l.label}</span>
      ${badgeHtml}
    </a>`;
  }).join('');

  const sunIcon = `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="nav-icon"><circle cx="9" cy="9" r="4"/><path d="M9 2v2M9 14v2M2 9h2M14 9h2M4.05 4.05l1.41 1.41M12.54 12.54l1.41 1.41M4.05 13.95l1.41-1.41M12.54 5.46l1.41-1.41"/></svg>`;
  const moonIcon = `<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="nav-icon"><path d="M15.5 12.2A6.5 6.5 0 115.8 2.5a6.5 6.5 0 009.7 9.7z"/></svg>`;

  const focusable = 'a[href], button, input, select, textarea, summary, [tabindex]';
  const searchIcon = `<svg class="nav-icon" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.5"/>
    <path d="M12.2 12.2L16 16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`;

  function renderAppHeader(main) {
    const header = document.createElement('header');
    header.className = 'app-header';
    const context = page === 'admin' ? 'Administration'
      : ['about', 'guide'].includes(page) ? 'Help & product' : 'Laboratory workspace';
    header.innerHTML = `<div class="app-header-inner">
      <span class="app-header-context"></span>
      <button type="button" id="header-quick-jump-btn" class="btn app-header-search" aria-label="Quick Jump search"
        aria-haspopup="dialog" aria-controls="quick-jump-dialog" aria-keyshortcuts="Control+K /">
        ${searchIcon}<span>Quick Jump</span><kbd aria-hidden="true">Ctrl+K</kbd>
      </button>
    </div>`;
    header.querySelector('.app-header-context').textContent = context;
    main.before(header);
    return header.querySelector('button');
  }

  function visible(control) {
    return control && control.getClientRects().length > 0 && !control.matches(':disabled');
  }

  function preparePage(sidebar) {
    const main = document.querySelector('main');
    if (main) {
      main.id ||= 'main-content';
      main.tabIndex = -1;
      const skip = document.createElement('a');
      skip.className = 'skip-link';
      skip.href = '#' + main.id;
      skip.textContent = 'Skip to main content';
      sidebar.before(skip);
    }
    document.getElementById('toast')?.setAttribute('role', 'status');

    // Keep wide data tables usable at zoom without sending the whole page sideways.
    document.querySelectorAll('table').forEach(table => {
      if (!table.classList.contains('pv-table')) table.classList.add('data-table');
      const region = table.parentElement;
      if (region.classList.contains('table-scroll')) return;
      const wrapper = document.createElement('div');
      wrapper.className = 'table-scroll';
      const caption = table.caption?.textContent.trim();
      const section = table.closest('section, .panel');
      const heading = section?.querySelector('h2, h3')?.textContent.trim();
      wrapper.setAttribute('role', 'region');
      wrapper.setAttribute('aria-label', caption || table.getAttribute('aria-label') || heading || 'Scrollable data table');
      table.before(wrapper);
      wrapper.append(table);
      const resize = new ResizeObserver(() => {
        if (wrapper.scrollWidth > wrapper.clientWidth) wrapper.tabIndex = 0;
        else wrapper.removeAttribute('tabindex');
      });
      resize.observe(wrapper);
      resize.observe(table);
    });
  }

  function manageDialogFocus() {
    const overlays = [...document.querySelectorAll('.modal-overlay')];
    // Fixed overlays must be outside the transformed page entrance surface.
    const nested = overlays.filter(overlay => overlay.closest('.app-main'));
    for (const overlay of nested) document.body.append(overlay);
    const toast = nested.length ? document.getElementById('toast') : null;
    if (toast?.closest('.app-main')) document.body.append(toast);
    let active = null;
    let returnFocus;
    let lastPageFocus = document.activeElement;
    const inerted = [];
    const tabbable = dialog => [...dialog.querySelectorAll(focusable)]
      .filter(control => visible(control) && control.tabIndex >= 0 && !control.closest('[inert], [hidden]'));

    function focusDialog(dialog) {
      const initial = dialog.querySelector('[data-dialog-focus], [autofocus]');
      (visible(initial) ? initial : tabbable(dialog)[0] || dialog).focus();
    }

    function syncDialog() {
      const opened = overlays.filter(overlay => overlay.classList.contains('open')).at(-1);
      if (opened === active?.overlay) return;
      const old = active;
      active = null;
      for (const node of inerted.splice(0)) node.inert = false;
      document.body.classList.toggle('dialog-open', Boolean(opened));
      if (opened) {
        const dialog = opened.querySelector('[role="dialog"], [role="alertdialog"]') || opened.firstElementChild;
        if (!dialog) return;
        if (!old) returnFocus = document.getElementById(opened.dataset.dialogReturn || '') || lastPageFocus;
        delete opened.dataset.dialogReturn;
        active = { overlay: opened, dialog };
        dialog.tabIndex = -1;
        for (let node = opened; node !== document.body; node = node.parentElement) {
          for (const sibling of node.parentElement.children) {
            if (sibling === node || sibling.inert || sibling.matches('script, style, #toast')) continue;
            sibling.inert = true;
            inerted.push(sibling);
          }
        }
        if (!dialog.contains(document.activeElement)) focusDialog(dialog);
      } else if (old) {
        const target = returnFocus;
        requestAnimationFrame(() => {
          if (active) return;
          const destination = target !== document.body && visible(target) ? target : document.querySelector('main');
          destination?.focus({ preventScroll: true });
        });
      }
    }

    const observer = new MutationObserver(syncDialog);
    for (const overlay of overlays) observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('focusin', event => {
      if (active && !active.dialog.contains(event.target)) focusDialog(active.dialog);
      if (!active && event.target !== document.body && !event.target.closest('.modal-overlay')) lastPageFocus = event.target;
    });
    document.addEventListener('click', event => {
      const trigger = event.target.closest(focusable);
      if (!active && trigger && !trigger.closest('.modal-overlay')) lastPageFocus = trigger;
    }, true);
    document.addEventListener('keydown', event => {
      const nativeDialog = document.activeElement?.closest('dialog:modal');
      const dialog = nativeDialog || active?.dialog;
      if (!dialog) return;
      if (event.key === 'Escape' && !nativeDialog) {
        const close = dialog.querySelector('[data-dialog-close], .modal-close, .btn-close, [data-dismiss="modal"]');
        if (visible(close)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          close.click();
        }
      }
      if (event.key === 'Tab') {
        const controls = tabbable(dialog);
        const first = controls[0];
        const last = controls.at(-1);
        const focused = document.activeElement;
        if (!first || (event.shiftKey && (focused === first || focused === dialog)) || (!event.shiftKey && focused === last)) {
          event.preventDefault();
          (event.shiftKey ? last || dialog : first || dialog).focus();
        }
      }
    }, true);
    syncDialog();
    return trigger => { lastPageFocus = trigger; };
  }

  function setupSidebar(sidebar) {
    const root = document.documentElement;
    const mobile = matchMedia('(max-width: 600px)');
    const desktop = matchMedia('(width > 1100px)');
    const preference = 'labtech.sidebar';
    const toggle = sidebar.querySelector('#sidebar-density-toggle');
    const menu = document.createElement('button');
    menu.type = 'button';
    menu.id = 'sidebar-menu';
    menu.className = 'btn sidebar-menu';
    menu.setAttribute('aria-label', 'Open navigation');
    menu.setAttribute('aria-haspopup', 'dialog');
    menu.setAttribute('aria-controls', 'sidebar-drawer');
    menu.setAttribute('aria-expanded', 'false');
    menu.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 4h14M2 9h14M2 14h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    sidebar.before(menu);

    const drawer = document.createElement('dialog');
    drawer.id = 'sidebar-drawer';
    drawer.className = 'sidebar-drawer';
    drawer.setAttribute('aria-label', 'Navigation');
    document.body.append(drawer);
    const close = sidebar.querySelector('#sidebar-drawer-close');

    let collapsed = false;
    function loadDensity() {
      try { collapsed = localStorage.getItem(preference) === 'collapsed'; } catch { /* Keep the current view. */ }
      syncDensity();
    }
    function syncDensity() {
      root.classList.toggle('sidebar-collapsed', collapsed);
      sidebar.classList.toggle('is-compact', !desktop.matches || collapsed);
      toggle.setAttribute('aria-expanded', String(!collapsed));
      const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
      toggle.title = label;
      toggle.setAttribute('aria-label', label);
    }
    loadDensity();
    desktop.addEventListener('change', syncDensity);
    window.addEventListener('pageshow', event => {
      if (event.persisted) loadDensity();
    });

    function closeDrawer(restore = true) {
      if (!drawer.open) return;
      drawer.close();
      menu.after(sidebar);
      menu.setAttribute('aria-expanded', 'false');
      root.classList.remove('sidebar-drawer-open');
      if (restore && mobile.matches) menu.focus({ preventScroll: true });
    }

    menu.addEventListener('click', () => {
      if (!mobile.matches || drawer.open || document.querySelector('dialog:modal, .modal-overlay.open')) return;
      drawer.append(sidebar);
      drawer.showModal();
      menu.setAttribute('aria-expanded', 'true');
      root.classList.add('sidebar-drawer-open');
      close.focus();
    });
    close.addEventListener('click', () => closeDrawer());
    drawer.addEventListener('cancel', event => {
      event.preventDefault();
      closeDrawer();
    });
    drawer.addEventListener('click', event => {
      if (event.target === drawer) closeDrawer();
    });
    sidebar.addEventListener('click', event => {
      const link = event.target.closest('a[href]');
      if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) closeDrawer();
    });
    mobile.addEventListener('change', () => {
      if (!drawer.open) return;
      closeDrawer(false);
      const destination = desktop.matches ? toggle : sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('.sidebar-nav a');
      destination?.focus({ preventScroll: true });
    });
    window.addEventListener('pagehide', () => closeDrawer(false));
    toggle.addEventListener('click', () => {
      collapsed = !collapsed;
      syncDensity();
      try { localStorage.setItem(preference, collapsed ? 'collapsed' : 'expanded'); } catch { /* Keep the current view. */ }
    });
    return { drawer, closeDrawer };
  }

  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('app-sidebar');
    if (!el) return;

    // Render the full sidebar immediately so nav is available instantly.
    // The brand placeholder gets replaced once report-settings loads.
    el.innerHTML = `
      <div class="sidebar-brand">
        <img id="sidebar-lab-logo" src="/img/lab-tech-pro-logo.png" alt="" class="sidebar-brand-logo">
        <div class="sidebar-brand-text">
          <span id="sidebar-lab-name" class="sidebar-brand-name">Laboratory</span>
        </div>
        <button type="button" class="sidebar-control" id="sidebar-density-toggle" aria-controls="sidebar-links" aria-label="Collapse sidebar">
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3 3h12v12H3zM7 3v12m5-9-2 3 2 3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
        </button>
        <button type="button" class="sidebar-control" id="sidebar-drawer-close" aria-label="Close navigation" autofocus>
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m4 4 10 10M14 4 4 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="sidebar-quick-wrap">
        <button type="button" id="sidebar-quick-jump-btn" class="sidebar-quick-btn" title="Quick Jump (Ctrl+K or /)" aria-label="Quick Jump" aria-keyshortcuts="Control+K /" aria-haspopup="dialog" aria-controls="quick-jump-dialog">
          ${searchIcon}
          <span class="nav-label">Quick Jump</span>
          <kbd class="quick-kbd">Ctrl+K</kbd>
        </button>
      </div>
      <nav id="sidebar-links" class="sidebar-nav" aria-label="Main navigation">
        ${navHtml}
      </nav>
      <div class="sidebar-bottom">
        <button id="theme-toggle" class="btn btn-ghost sidebar-theme-toggle" type="button" title="Toggle theme" aria-label="Dark theme" aria-pressed="false">
          <span id="theme-icon-wrap" style="display:flex; margin-right: -2px;"></span>
          <span class="nav-label" id="theme-text">Dark Mode</span>
        </button>
        <a href="/about.html" class="sidebar-product-link" aria-label="About LabTech Pro Community" title="About LabTech Pro Community">
          <img src="/img/lab-tech-pro-logo.png" alt="">
          <span><strong>LabTech Pro Community</strong></span>
        </a>
      </div>
    `;
    preparePage(el);
    const main = document.querySelector('main');
    const headerSearch = main && renderAppHeader(main);
    const { drawer, closeDrawer } = setupSidebar(el);

    // ── Hydrate lab branding from Report Settings ───────────────────────────
    // /api/report-settings is a public (no-auth) GET route — safe to call from any page.
    // We cache in sessionStorage so navigating between pages is instant;
    // a fresh fetch still runs in the background on every page load so any changes
    // made in Report Settings show up on the very next page navigation.
    const CACHE_KEY = 'sidebar_lab_settings';
    const nameEl  = document.getElementById('sidebar-lab-name');
    const logoEl  = document.getElementById('sidebar-lab-logo');

    const productLogo = '/img/lab-tech-pro-logo.png';
    logoEl.addEventListener('error', () => {
      if (logoEl.getAttribute('src') !== productLogo) logoEl.src = productLogo;
    });
    function applyLabBranding(settings) {
      nameEl.textContent = settings.lab_name?.trim() || 'Laboratory';
      nameEl.title = nameEl.textContent;
      const source = settings.logo_url || productLogo;
      if (logoEl.getAttribute('src') !== source) logoEl.src = source;
    }

    // Apply cached value immediately (no visual flash between page navigations)
    const cached = sessionStorage.getItem(CACHE_KEY);
    if (cached) {
      try { applyLabBranding(JSON.parse(cached)); } catch (e) { /* ignore corrupt cache */ }
    }

    // Always re-fetch so Report Settings changes are picked up on the next page load
    fetch('/api/report-settings')
      .then(r => r.ok ? r.json() : null)
      .then(settings => {
        if (!settings) return;
        sessionStorage.setItem(CACHE_KEY, JSON.stringify(settings));
        applyLabBranding(settings);
      })
      .catch(() => { /* Keep the cached or default identity. */ });

    // ── Theme toggle ────────────────────────────────────────────────────────
    const themeToggle = document.getElementById('theme-toggle');
    const themeIconWrap = document.getElementById('theme-icon-wrap');
    const themeText = document.getElementById('theme-text');

    function updateThemeUI() {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      themeIconWrap.innerHTML = isDark ? sunIcon : moonIcon;
      themeText.textContent = isDark ? 'Light Mode' : 'Dark Mode';
      themeToggle.setAttribute('aria-pressed', String(isDark));
    }

    updateThemeUI();

    themeToggle.addEventListener('click', () => {
      document.documentElement.classList.add('theme-transition');
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (isDark) {
        document.documentElement.removeAttribute('data-theme');
        localStorage.setItem('theme', 'light');
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem('theme', 'dark');
      }
      updateThemeUI();
      setTimeout(() => document.documentElement.classList.remove('theme-transition'), 250);
    });

    // ── Live Pending Count Badge ───────────────────────────────────────────
    function refreshPendingBadge() {
      const request = window.ACTIVE_PAGE === 'dashboard'
        ? api.getDashboardStats()
        : fetch('/api/stats').then((r) => (r.ok ? r.json() : null));
      request
        .then((stats) => {
          const badge = document.getElementById('sidebar-pending-badge');
          if (!badge || !stats) return;
          const count = Number(stats.pendingVisits) || 0;
          badge.textContent = count > 99 ? '99+' : String(count);
          badge.style.display = count > 0 ? '' : 'none';
          const link = badge.closest('a');
          const label = count > 0 ? `Pending Tests (${count})` : 'Pending Tests';
          link.title = label;
          link.setAttribute('aria-label', label);
        })
        .catch(() => { /* ignore offline/network errors */ });
    }
    refreshPendingBadge();

    // ── Global Quick-Jump Palette (Ctrl+K / /) ─────────────────────────────
    function escNav(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    const quickJumpOverlay = document.createElement('div');
    quickJumpOverlay.id = 'quick-jump-overlay';
    quickJumpOverlay.className = 'modal-overlay';
    quickJumpOverlay.innerHTML = `
      <div class="modal quick-jump-modal" id="quick-jump-dialog" role="dialog" aria-modal="true" aria-labelledby="quick-jump-title">
        <h2 id="quick-jump-title" class="qj-title">Quick Jump</h2>
        <div class="quick-jump-input-row">
          ${searchIcon}
          <input type="search" id="quick-jump-input" maxlength="120" placeholder="PIN, patient, test, or page" aria-label="Quick Jump search" autocomplete="off" data-dialog-focus>
          <button type="button" class="btn btn-sm" data-dialog-close>Close</button>
        </div>
        <p id="quick-jump-status" class="hint-text" role="status"></p>
        <div id="quick-jump-results" class="quick-jump-results"></div>
        <span id="quick-jump-selection" class="qj-announcement" role="status"></span>
        <div class="quick-jump-footer">
          <span><kbd>↑↓</kbd> Navigate</span>
          <span><kbd>Enter</kbd> Open</span>
          <span><kbd>Alt+N</kbd> New Entry</span>
        </div>
      </div>
    `;
    document.body.appendChild(quickJumpOverlay);

    const qjInput = document.getElementById('quick-jump-input');
    const qjResults = document.getElementById('quick-jump-results');
    const qjStatus = document.getElementById('quick-jump-status');
    const qjSelection = document.getElementById('quick-jump-selection');
    let qjGeneration = 0;
    let qjTimer;
    let qjQuery;

    function renderQuickJump(query, visits = [], hasMore = false, preserveSelection = false) {
      const q = query.toLowerCase();
      const previousFocus = qjResults.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
      const selection = preserveSelection && qjSelection.textContent
        ? qjResults.querySelector('.selected')?.getAttribute('href')
        : null;
      const group = (title, rows) => rows.length
        ? `<h3 class="qj-group-title">${title}</h3><ul class="qj-group">${rows.join('')}</ul>`
        : '';
      const row = (href, content) => `<li><a class="qj-item" href="${escNav(href)}">${content}</a></li>`;
      const visitRows = visits.map(v => row(v.status === 'voided'
        ? `/my-entries.html?search=${encodeURIComponent(v.pin)}`
        : `/enter-results.html?visit=${Number(v.id)}&from=quick-jump`,
      `<span class="qj-main"><span class="mono qj-pin">${escNav(v.pin)}</span><span class="qj-name">${escNav(v.patient_name)}</span></span>`));
      if (hasMore && q) visitRows.push(row(`/my-entries.html?search=${encodeURIComponent(query)}`, 'See all matching visits'));
      const pageRows = links
        .filter(link => !q || link.label.toLowerCase().includes(q) || link.tooltip.toLowerCase().includes(q))
        .map(link => row(link.href, `<span class="qj-main">${link.icon}<span class="qj-name">${escNav(link.label)}</span></span>`));
      qjResults.innerHTML = group(q ? 'Matching visits' : 'Recent visits', visitRows)
        + group('Page shortcuts', pageRows);
      const items = Array.from(qjResults.querySelectorAll('.qj-item'));
      (items.find(item => item.getAttribute('href') === selection) || items[0])?.classList.add('selected');
      if (previousFocus) (items.find(item => item.getAttribute('href') === previousFocus) || qjInput).focus();
    }

    function lookupQuickJump() {
      const search = qjInput.value.trim();
      if (search === qjQuery) return;
      qjQuery = search;
      clearTimeout(qjTimer);
      const token = ++qjGeneration;
      qjSelection.textContent = '';
      renderQuickJump(search);
      qjStatus.textContent = search ? 'Searching visits…' : 'Loading recent visits…';
      qjTimer = setTimeout(async () => {
        try {
          const query = new URLSearchParams({ page_size: '6', search });
          const response = await fetch(`/api/visits?${query}`);
          if (!response.ok) throw new Error();
          const { items, next_cursor } = await response.json();
          if (token !== qjGeneration) return;
          renderQuickJump(search, items, Boolean(next_cursor), true);
          qjStatus.textContent = items.length
            ? `${items.length} ${search ? 'matching' : 'recent'} ${items.length === 1 ? 'visit' : 'visits'}.`
            : search ? 'No matching visits.' : 'No recent visits.';
        } catch {
          if (token === qjGeneration) qjStatus.textContent = 'Could not load visits. Change the search to retry.';
        }
      }, 140);
    }

    function openQuickJump(trigger) {
      if (drawer.open) closeDrawer();
      rememberDialogTrigger(trigger || document.activeElement);
      quickJumpOverlay.classList.add('open');
      qjInput.value = '';
      lookupQuickJump();
    }

    function closeQuickJump() {
      quickJumpOverlay.classList.remove('open');
      ++qjGeneration;
      clearTimeout(qjTimer);
      qjQuery = undefined;
      qjInput.value = '';
      qjResults.replaceChildren();
      qjStatus.textContent = '';
      qjSelection.textContent = '';
    }

    const quickBtn = document.getElementById('sidebar-quick-jump-btn');
    for (const trigger of [quickBtn, headerSearch]) {
      trigger?.addEventListener('click', () => openQuickJump(trigger));
    }
    quickJumpOverlay.querySelector('[data-dialog-close]').addEventListener('click', closeQuickJump);

    quickJumpOverlay.addEventListener('click', (e) => {
      if (e.target === quickJumpOverlay) closeQuickJump();
    });

    qjInput.addEventListener('input', lookupQuickJump);

    qjInput.addEventListener('keydown', (e) => {
      const els = Array.from(qjResults.querySelectorAll('.qj-item'));
      if (!els.length) return;
      let selected = els.findIndex(item => item.classList.contains('selected'));
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selected = (selected + 1) % els.length;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selected = (selected - 1 + els.length) % els.length;
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const active = els[selected] || els[0];
        if (active) window.location.href = active.getAttribute('href');
        return;
      } else {
        return;
      }
      els.forEach((el, i) => el.classList.toggle('selected', i === selected));
      const active = els[selected];
      qjSelection.textContent = active.textContent.trim().replace(/\s+/g, ' ');
      active.scrollIntoView({ block: 'nearest' });
    });

    // ── Global Keyboard Shortcuts ──────────────────────────────────────────
    window.addEventListener('keydown', (e) => {
      const anotherDialogOpen = document.body.classList.contains('dialog-open') && !quickJumpOverlay.classList.contains('open');
      if (anotherDialogOpen || document.querySelector('dialog:modal:not(#sidebar-drawer)')) return;
      if (drawer.open && e.key === 'Escape') return;
      // Ctrl+K / Cmd+K -> Open Quick Jump
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (quickJumpOverlay.classList.contains('open')) closeQuickJump();
        else openQuickJump();
        return;
      }
      // '/' when not typing in an input/textarea/select -> Open Quick Jump
      if (
        e.key === '/' &&
        !e.ctrlKey && !e.metaKey && !e.altKey &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement || {}).tagName)
      ) {
        e.preventDefault();
        openQuickJump();
        return;
      }
      // Alt + N -> Quick jump to New Entry
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        if (window.location.pathname !== '/new-entry.html') {
          window.location.href = '/new-entry.html';
        }
        return;
      }
      // Escape -> Dismiss Quick Jump, active search dropdowns, or modals
      if (e.key === 'Escape') {
        if (quickJumpOverlay.classList.contains('open')) {
          closeQuickJump();
          return;
        }
        const openResults = document.querySelectorAll('.search-results');
        openResults.forEach(el => { el.style.display = 'none'; });
        const openModals = document.querySelectorAll('.modal.show, .modal-open, .modal-overlay.open');
        openModals.forEach(m => {
          const closeBtn = m.querySelector('.modal-close, .btn-close, [data-dismiss="modal"]');
          if (closeBtn) closeBtn.click();
        });
      }
    });

    // ── Page navigation ────────────────────────────────────────────────────
    const rememberDialogTrigger = manageDialogFocus();

    // Cross-document View Transitions are handled automatically by the browser
    // via `@view-transition { navigation: auto }` in style.css (Chrome 126+).
    // No JS interception is needed or correct for real cross-page navigations —
    // intercepting and calling startViewTransition() breaks cross-document VT.
    // Links are left as normal <a> hrefs; the browser does the rest.
  });
})();
