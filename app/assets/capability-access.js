(() => {
  'use strict';

  let accessContext = null;
  let capabilitySet = new Set();
  let refreshPromise = null, owner = null;
  let replayingReady = false;
  let queuedReady = null;
  let uiGatesPromise = null;

  const array = value => Array.isArray(value) ? value : [];
  const roleCodes = value => array(value).map(role => typeof role === 'string' ? role : role?.code).filter(Boolean);

  function effectiveRoute(app) {
    const effectiveRoles = app.getEffectiveRoles?.() || [];
    const resolved = window.TaejangAuthRouting?.resolveRoleRoute?.(effectiveRoles);
    return resolved?.code || app.getActualRoute?.() || null;
  }

  function installApi(context, version = 1) {
    const app = window.TaejangApp;
    if (!app) return;
    accessContext = context || app.getContext?.() || null;
    capabilitySet = new Set(array(accessContext?.capabilities));

    if (!app.getActualRoute) {
      const originalRoute = app.getRoute?.bind(app);
      app.getActualRoute = () => originalRoute?.() || null;
    }

    app.getAccessContext = () => accessContext;
    app.getActualRoles = () => roleCodes(accessContext?.actual_roles || accessContext?.roles);
    app.getEffectiveRoles = () => roleCodes(accessContext?.effective_roles || accessContext?.roles);
    app.getCapabilities = () => [...capabilitySet];
    app.hasCapabilityContract = () => Number(accessContext?.access_contract_version || version) >= 2;
    app.can = capability => app.hasCapabilityContract() && capabilitySet.has(capability);
    app.getEffectiveRoute = () => effectiveRoute(app);
    app.getRoute = () => effectiveRoute(app);
    app.getPersona = () => ({
      id: accessContext?.id || app.getContext?.()?.id || null,
      display_name: accessContext?.display_name || app.getContext?.()?.display_name || null,
      kind: accessContext?.role_simulation?.active ? 'role_preset' : 'account',
      actual_roles: app.getActualRoles(),
      effective_roles: app.getEffectiveRoles(),
      capabilities: app.getCapabilities(),
      actual_route: app.getActualRoute(),
      effective_route: app.getEffectiveRoute(),
      role_simulation: accessContext?.role_simulation || null,
    });
  }

  function isMissingV2(error) {
    const message = String(error?.message || '');
    return error?.status === 404
      || /get_my_access_context_v2|PGRST202|function.*does not exist/i.test(message);
  }

  function ensureUiGates() {
    if (window.TaejangCapabilityUiGates) return Promise.resolve();
    if (uiGatesPromise) return uiGatesPromise;
    uiGatesPromise = new Promise(resolve => {
      const existing = document.querySelector('script[data-capability-ui-gates]');
      if (existing) {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', resolve, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'assets/capability-ui-gates.js';
      script.async = false;
      script.dataset.capabilityUiGates = '1';
      script.addEventListener('load', resolve, { once: true });
      script.addEventListener('error', () => {
        console.warn('Capability UI gates failed to load; server authorization remains authoritative.');
        resolve();
      }, { once: true });
      document.head.append(script);
    }).finally(() => { uiGatesPromise = null; });
    return uiGatesPromise;
  }

  async function refresh() {
    const app = window.TaejangApp;
    if (!app?.rpc) return null;
    if (owner === app && refreshPromise) return refreshPromise;
    // Install legacy guards only on first use. A background check must not
    // temporarily change the current account's route or remove its capabilities.
    if (owner !== app) {
      owner = app;
      installApi(app.getContext?.(), 1);
    }
    const job = (async () => {
      try {
        const context = await app.rpc('get_my_access_context_v2');
        if (app !== window.TaejangApp) return null;
        if (!(Number(context?.access_contract_version) >= 2)) throw new Error('INVALID_CAPABILITY_CONTEXT');
        installApi(context, 2);
        await window.TaejangMenuAuthority?.refresh();
        if (app !== window.TaejangApp) return null;
        await ensureUiGates();
        if (app !== window.TaejangApp) return null;
        document.dispatchEvent(new CustomEvent('taejang-capabilities-ready', {
          detail: {
            version: 2,
            capabilities: [...capabilitySet],
            actualRoles: app.getActualRoles(),
            effectiveRoles: app.getEffectiveRoles(),
            actualRoute: app.getActualRoute(),
            effectiveRoute: app.getEffectiveRoute(),
          },
        }));
        return context;
      } catch (error) {
        if (app !== window.TaejangApp) return null;
        if (!isMissingV2(error)) {
          console.warn('Capability context unavailable; keeping legacy route guards for this session.', error);
        }
        installApi(app.getContext?.(), 1);
        document.dispatchEvent(new CustomEvent('taejang-capabilities-ready', {
          detail: { version: 1, capabilities: [], fallback: true },
        }));
        return app.getContext?.() || null;
      }
    })();
    refreshPromise = job;
    try { return await job; } finally { if (refreshPromise === job) refreshPromise = null; }
  }

  // app-ui already delays the first app-ready until all feature modules are loaded.
  // This capture listener performs one additional replay after capability context is
  // resolved, so normal feature listeners start with TaejangApp.can() available.
  document.addEventListener('taejang-app-ready', event => {
    if (replayingReady || !window.TaejangApp?.rpc || event.detail?.capabilitiesResolved) return;
    const app = window.TaejangApp;
    queuedReady = event;
    event.stopImmediatePropagation();
    void refresh().finally(() => {
      if (queuedReady !== event || window.TaejangApp !== app) return;
      queuedReady = null;
      const detail = event.detail || {};
      replayingReady = true;
      document.dispatchEvent(new CustomEvent('taejang-app-ready', { detail }));
      replayingReady = false;
    });
  }, true);

  window.TaejangCapabilityAccess = {
    refresh,
    getContext: () => accessContext,
    can: capability => capabilitySet.has(capability),
  };
  document.dispatchEvent(new CustomEvent('taejang-capability-access-ready'));
})();
