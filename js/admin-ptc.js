(function () {
  'use strict';

  const base = '/admin/ptc/';
  const sections = {
    access: 'Customer Access',
    technologies: 'Technology Catalogue',
    sources: 'Source Catalogue',
    intelligence: 'Intelligence Configuration',
    credentials: 'API keys',
    policies: 'Policies',
    operations: 'Operations',
  };
  const views = {
    overview: 'Overview', investigations: 'Investigations', costs: 'Usage and Costs',
    exceptions: 'Exceptions and Recovery', health: 'System Health', audit: 'Audit History',
  };
  const roles = { companion: 'Companion', research: 'Research', review: 'Review' };
  const labels = {
    userId: 'Platform user ID', emailId: 'Email', user_id: 'User ID', recorded_at: 'Recorded at (UTC)', actor: 'Changed by',
    id: 'Identifier', owner: 'Customer', source: 'Source', version: 'Version',
    max_input_tokens: 'Request size (serialized bytes)', max_output_tokens: 'Output tokens',
    expires_on: 'Replay expiry (UTC, exclusive)',
    public_age_days: 'Maximum public evidence age (days)',
    companion_dispatch: 'Allow protected Companion and Review models',
    research_execution_enabled: 'Allow protected Research dispatch',
    public_discovery: 'Search for public technology names with Exa',
    public_https: 'Read public documents directly over HTTPS',
    public_exa_contents: 'Read fresh public documents with Exa',
    public_evidence_terms: 'Reviewed public evidence policy revision',
    effort: 'Reasoning effort', capabilities: 'Tool routes', offline_enabled: 'Offline enabled',
    coverage: 'Coverage', limitations: 'Limitations', technology: 'Technology ID',
    name: 'Display name', location: 'Source location', rights: 'Rights reference',
    implementation: 'Technical identity', available: 'Available', enabled: 'Enabled',
    categories: 'Information categories', method: 'Acquisition route', category: 'Category',
  };

  function label(key) {
    return labels[key] || key.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  }

  function display(value) {
    if (value === 'request_saved') return 'Request saved';
    if (value == null) return 'Unavailable';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (Array.isArray(value)) return value.map(display).join(', ') || 'None';
    if (typeof value === 'object') {
      return Object.entries(value).map(([key, item]) => label(key) + ': ' + display(item)).join('; ');
    }
    return String(value);
  }

  function create({ request, clearSession, textEl, buttonEl }) {
    const content = document.getElementById('ptc-content');
    const modules = document.getElementById('ptc-modules');
    const status = document.getElementById('ptc-status');
    let module = 'access';
    let view = 'overview';
    let generation = 0;

    const el = (tag, text, css) => textEl(tag, css || '', text);
    const box = (parent, css = 'ptc-card') => {
      const node = el('div', '', css);
      parent.append(node);
      return node;
    };

    function action(parent, text, click, primary = false) {
      const button = buttonEl('btn ' + (primary ? 'btn-primary' : 'btn-secondary'), text);
      if (click) button.addEventListener('click', click);
      parent.append(button);
      return button;
    }

    function navigation(node, names, active, select) {
      node.replaceChildren();
      Object.entries(names).forEach(([key, title]) => {
        const tab = action(node, title, () => select(key));
        tab.setAttribute('aria-pressed', String(key === active));
      });
    }

    function isCost(key) {
      return module === 'operations' && view === 'costs' && key.endsWith('_micros');
    }

    function shownLabel(key) {
      return label(isCost(key) ? key.slice(0, -7) : key);
    }

    function shownValue(key, value) {
      if (isCost(key) && Number.isSafeInteger(value)) {
        return 'USD ' + (value / 1000000).toFixed(6);
      }
      return display(value);
    }

    function table(parent, title, records, columns, command) {
      if (!records?.length) {
        parent.append(el('p', title + ': no records available.', 'ptc-note'));
        return;
      }
      const wrap = box(parent, 'ptc-table');
      const grid = el('table');
      wrap.append(grid);
      grid.createCaption().textContent = title;
      const header = grid.createTHead().insertRow();
      if (command) columns = [...columns, 'action'];
      columns.forEach(key => {
        const cell = el('th', shownLabel(key));
        cell.scope = 'col';
        header.append(cell);
      });
      const body = grid.createTBody();
      records.forEach(row => {
        const tr = body.insertRow();
        for (const key of columns) {
          const cell = tr.insertCell();
          if (command && key === 'action') command(cell, row);
          else cell.textContent = shownValue(key, row[key]);
        }
      });
      if (wrap.scrollWidth > wrap.clientWidth) {
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', title);
      }
    }

    // Keep the type of existing durable settings. The service owns supported
    // choices, limits and eligibility. Empty fields never imply new authority.
    function fields(parent, values, choices = {}) {
      const grid = box(parent, 'ptc-grid');
      const reads = {};
      for (const [key, value] of Object.entries(values)) {
        const field = el('label', label(key));
        const list = Array.isArray(value);
        if (list) field.append(el('small', 'One per line', 'ptc-note'));
        const input = el(choices[key] ? 'select' : list || ['description', 'coverage', 'limitations'].includes(key) ? 'textarea' : 'input');
        input.name = key;
        if (choices[key]) {
          for (const option of choices[key]) input.add(new Option(String(option), option));
        } else if (typeof value === 'boolean') {
          input.type = 'checkbox';
          input.checked = value;
          field.className = 'ptc-toggle';
        } else if (typeof value === 'number') {
          input.type = 'number';
          input.step = 'any';
        }
        if (choices[key] && !Array.from(input.options).some(item => item.value === String(value))) {
          input.add(new Option(display(value), String(value)));
        }
        if (input.type !== 'checkbox') input.value = list ? value.join('\n') : value;
        field.append(input);
        grid.append(field);
        reads[key] = () => {
          if (input.type === 'checkbox') return input.checked;
          if (list) return input.value.split(/\r?\n/).filter(Boolean);
          if (typeof value === 'number') return input.value === '' ? null : Number(input.value);
          return input.value;
        };
      }
      return () => Object.fromEntries(Object.entries(reads).map(([key, read]) => [key, read()]));
    }

    function message(note, problem = false) {
      status.className = problem ? 'ptc-error' : 'ptc-note';
      status.textContent = note;
    }

    // Leaving Admin invalidates all outstanding views and clears private DOM.
    function clear() {
      generation += 1;
      modules.replaceChildren();
      content.replaceChildren();
      message('');
    }

    function failure(error, page) {
      if (page !== generation) return;
      if (error.status === 401) {
        clearSession('Your administrator session expired. Sign in again.');
        return;
      }
      if (error.status === 403) {
        clear();
        message('This account does not have permission for this PTC operation.', true);
        return;
      }
      const detail = error.status === 404 && module === 'access' ? 'The platform directory could not verify this ID. Check the directory results.' :
        error.status === 409 ? 'The revision changed. Refresh and review the latest values.' :
        error.body?.message || 'Service unavailable. Refresh to check the current state.';
      message(detail, true);
      status.focus();
    }

    async function save(button, path, data) {
      const page = generation;
      button.disabled = true;
      message('Saving...');
      try {
        await request(base + path, { method: 'POST', body: JSON.stringify(data), redirect: 'error' });
        if (page === generation) await load('Saved. Showing the current revision.');
      } catch (error) {
        failure(error, page);
      } finally {
        button.disabled = false;
      }
    }

    function edit(parent, title, submitText, path, reasonChoices) {
      const form = el('form', '', 'ptc-card');
      form.append(el('h3', title));
      parent.append(form);
      return build => {
        const reason = fields(form, { reason: reasonChoices?.[0] || '' }, reasonChoices ? { reason: reasonChoices } : {});
        const submit = action(form, submitText, null, true);
        submit.type = 'submit';
        form.addEventListener('submit', event => {
          event.preventDefault();
          save(submit, path, { ...build(), ...reason() });
        });
      };
    }

    function access(data) {
      const directory = box(content);
      directory.append(el('h3', 'Find a platform account'));
      const search = fields(directory, { 'user ID or email': '' });
      const matches = box(directory, 'ptc-results');
      const details = box(content, 'ptc-details');
      const page = generation;
      let query = 0;
      function inspect(id) {
        details.replaceChildren();
        const decisions = data.decisions.filter(item => item.user_id === id);
        const current = new Map();
        for (const decision of decisions) current.set(decision.permission, decision);
        const options = { customer: 'Customer', read: 'Operator - read', change: 'Operator - change' };
        const panel = box(details);
        const heading = el('h3', 'Product access for ' + id);
        heading.tabIndex = -1;
        panel.append(heading);
        panel.append(el('p', 'Operator access also needs the current platform ADMIN role. Customer and operator decisions are independent.', 'ptc-note'));
        for (const [permission, name] of Object.entries(options)) {
          const decision = current.get(permission);
          const granted = decision?.granted === true;
          const row = box(panel, 'ptc-actions');
          row.append(el('span', name + (granted ? ' - Granted' : ' - No grant')));
          action(row, (granted ? 'Revoke ' : 'Grant ') + name, event => {
            save(event.currentTarget, 'access', { user_id: id, permission, granted: !granted, expected: decision?.revision || 0, reason: explanation().reason });
          });
        }
        const explanation = fields(panel, { reason: '' });
        table(details, 'Decision history', decisions.slice().reverse(), ['revision', 'permission', 'granted', 'actor', 'reason', 'recorded_at']);
        heading.focus();
      }
      // Only the existing platform directory supplies names and emails. The
      // product store contains stable subject IDs and decisions only.
      const form = el('form');
      directory.prepend(form);
      form.append(directory.querySelector('h3'), directory.querySelector('.ptc-grid'));
      const submit = action(form, 'Search users', null, true);
      submit.type = 'submit';
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const attempt = ++query;
        const needle = search()['user ID or email'].toLowerCase();
        matches.replaceChildren();
        try {
          const found = [];
          let cursor;
          do {
            const args = new URLSearchParams({ limit: '100' });
            if (cursor) args.set('cursor', cursor);
            const users = await request('/admin/users?' + args, { redirect: 'error' });
            if (page !== generation || query !== attempt) return;
            for (const user of users.items) {
              if ([user.userId, user.emailId].some(item => item && item.toLowerCase().includes(needle))) found.push(user);
            }
            cursor = users.nextCursor;
          } while (cursor);
          table(matches, 'Current platform directory matches', found, ['userId', 'emailId', 'status', 'roles'],
            (cell, user) => action(cell, 'Inspect', () => inspect(user.userId)));
        } catch (error) { failure(error, page); }
      });
      directory.append(el('p', 'Search follows all pages returned by the platform. Inspect by ID also shows earlier decisions and permits revocation for users absent from the directory.', 'ptc-note'));
      const exact = fields(directory, { user_id: '' });
      action(directory, 'Inspect by ID', () => inspect(exact().user_id));
      const current = new Map();
      data.decisions.forEach(item => current.set(JSON.stringify([item.user_id, item.permission]), item));
      table(content, 'Current product decisions', [...current.values()], ['user_id', 'permission', 'granted', 'recorded_at'],
        (cell, row) => action(cell, 'Inspect', () => inspect(row.user_id)));
    }

    function catalogue(data) {
      const technology = module === 'technologies';
      const rows = data[module];
      const prototype = technology ? data.new_technology : data.new_source;
      const title = technology ? 'Technology version' : 'Source';
      content.append(el('p', 'Registered coverage: ' + (data.registered.length ? display(data.registered) : 'None'), 'ptc-note'));
      const editor = box(content, 'ptc-details');
      function open(record) {
        editor.replaceChildren();
        const finish = edit(editor, record ? 'Edit ' + record.name : 'Add ' + title.toLowerCase(),
          'Save ' + title.toLowerCase(), module);
        const read = fields(editor.querySelector('form'), record || prototype);
        if (record) {
          for (const key of technology ? ['id', 'version'] : ['id']) {
            editor.querySelector('[name="' + key + '"]').readOnly = true;
          }
        }
        finish(() => ({ expected: data.revision, value: read() }));
        editor.querySelector('input').focus();
      }
      table(content, title + 's / Catalogue revision ' + data.revision, rows, Object.keys(prototype),
        (cell, row) => action(cell, 'Edit', () => open(row)));
      action(content, 'Add ' + title.toLowerCase(), () => open());
      if (!technology) {
        const finish = edit(content, 'Historical source grant / Revision ' + data.source_revision, 'Save source policy',
          'source-policy', data.reasons);
        const form = content.lastElementChild;
        form.append(el('p', data.evidence, 'ptc-note'));
        const read = fields(form, data.policy);
        finish(() => ({ expected: data.source_revision, value: read() }));
        table(content, 'Admitted execution sources', data.admissions, ['execution', 'id', 'family', 'admitted_at', 'revoked_at'],
          (cell, row) => {
            if (!row.revoked_at) action(cell, 'Revoke source', e => save(e.currentTarget, 'revoke-source', {
              execution: row.execution, source: row.id,
            }));
          });
      }
      content.append(el('p', 'Saving a record does not qualify new coverage or extend acquisition rights.', 'ptc-note'));
    }

    function credentials(data) {
      content.append(el('p', 'Keys are write-only. Use a key for the approved account in this environment. Changing a key can interrupt work already in progress.', 'ptc-note'));
      for (const [provider, name] of Object.entries({ openai_responses: 'OpenAI', exa: 'Exa' })) {
        const state = data.providers[provider];
        const form = el('form', '', 'ptc-card');
        form.autocomplete = 'off';
        const status = state.bound ? 'Admin key configured' :
          state.revision ? 'Key saved. Re-enter it after the supplier account is connected.' :
          state.account_available ? 'Approved account. Using operator custody.' : 'Account unavailable. Re-enter the key after connection to use it.';
        form.append(el('h3', name), el('p', status, 'ptc-note'));
        const field = el('label', name + ' API key');
        const input = el('input');
        input.type = 'password';
        input.autocomplete = 'new-password';
        input.className = 'ptc-api-key';
        input.spellcheck = false;
        input.autocapitalize = 'none';
        input.required = true;
        field.append(input);
        form.append(field);
        const button = action(form, state.revision ? 'Replace ' + name + ' key' : 'Save ' + name + ' key', null, true);
        button.type = 'submit';
        form.addEventListener('submit', event => {
          event.preventDefault();
          if (button.disabled || !input.value || !form.isConnected) return;
          const key = input.value;
          input.value = '';
          save(button, 'credentials', { provider, expected: state.revision, key });
        });
        content.append(form);
      }
    }

    function settings(data) {
      const intelligence = module === 'intelligence';
      const title = intelligence ? 'Agent routes' : 'Execution and quality controls';
      const finish = edit(content, title + ' / Revision ' + data.revision, 'Save changes', 'settings', data.reasons);
      const form = content.querySelector('form');
      form.append(el('p', 'Effective offline dispatch: ' + display(data.effective), 'ptc-note'));
      const reads = [];
      function group(name, record, choices = {}) {
        const block = el('fieldset');
        block.append(el('legend', name));
        form.append(block);
        return fields(block, record, choices);
      }
      function controls(name, keys) {
        const current = Object.fromEntries(keys.map(key => [key, data.settings[key]]));
        reads.push(group(name, current, data.choices));
      }
      if (intelligence) {
        form.append(el('p', 'Selections do not qualify models or permit dispatch. Review remains selective. Planning B is unqualified and inactive by default.', 'ptc-note'));
        Object.entries(roles).forEach(([key, name]) => {
          const read = group(name, data.settings[key], data.choices);
          reads.push(() => ({ [key]: read() }));
        });
        const snapshot = data.intelligence_status;
        if (snapshot) {
          const reasons = {
            available: 'Ready for a permitted request',
            emergency_stop: 'Emergency stop active',
            disabled: 'Dispatch disabled',
            revoked: 'Access revoked',
            provider_unavailable: 'Provider configuration unavailable',
            credential_unavailable: 'Credential unavailable',
            route_unavailable: 'Check provider rights and model settings',
            qualification_required: 'Qualification required',
          };
          form.append(el('h3', snapshot.stage + ' readiness at last read'));
          Object.entries(snapshot.roles).forEach(([key, state]) => {
            const [service, role] = key.split('.');
            const name = role === 'review' ? roles[service] + ' review' : roles[role];
            const evidence = state.qualified == null ? 'Evidence unavailable'
              : state.qualified ? 'Qualified' : 'Unqualified';
            const dispatch = state.enabled ? 'Configured on' : 'Configured off';
            const reason = reasons[state.reason] || 'Availability unknown';
            form.append(el('p', [...new Set([name, evidence, dispatch, reason])].join(' / '), 'ptc-note'));
          });
          form.append(el('p', 'Each request also checks customer access, consent and source rights.', 'ptc-note'));
        } else if (data.research_qualification) {
          const status = Object.entries(data.research_qualification)
            .map(([role, qualified]) => roles[role] + ' / ' + (qualified ? 'Qualified' : 'Qualification unconfirmed'));
          form.append(el('p', 'Research qualification at last read: ' + status.join(', '), 'ptc-note'));
        }
        form.append(el('p', 'Supported routes: ' + display(data.routes), 'ptc-note'));
      } else {
        form.append(el('p', 'Emergency stop overrides dispatch settings. Policy changes close protected investigations.', 'ptc-note'));
        controls('Execution', ['emergency_stop', 'companion_dispatch', 'research_execution_enabled', 'research_plan_enabled', 'research_plan_schema'].filter(key => key in data.settings));
        const execution = group('Requests and recovery', data.settings.resources);
        if ('public_discovery' in data.settings) {
          controls('Public research', ['public_discovery', 'public_https', 'public_exa_contents', 'public_evidence_terms']);
          form.append(el('p', 'Use a reviewed policy covering public access, limited excerpts, model processing, retention and citations. Configure supplier credentials under API keys. Exclusions and supplier permissions still apply.', 'ptc-note'));
        }
        controls('Evidence and advisory review', ['advisory_review_min_priority', 'reuse_public', 'public_age_days', 'public_sources', 'revoked_sources', 'revoked_exa_sources']);
        const tariff = group('Synthetic tariff / micro-USD', data.settings.tariff);
        reads.push(() => ({ resources: execution(), tariff: tariff() }));
        form.append(el('p', 'Supplier billing is managed externally. Source-specific settings are under Source Catalogue.', 'ptc-note'));
      }
      finish(() => ({ expected: data.revision, value: Object.assign({}, ...reads.map(read => read())) }));
    }

    function operations(data, filters) {
      const nav = el('nav');
      nav.setAttribute('aria-label', 'Operational views');
      navigation(nav, views, view, key => { view = key; load(); });
      content.append(nav);
      const criteria = view === 'audit' ? { actor: '', target: '', action: '' } :
        ['investigations', 'costs', 'exceptions'].includes(view) ?
          { owner: '', investigation: '', technology: '', version: '', status: '', from: '', to: '' } : null;
      if (criteria) {
        const form = el('form', '', 'ptc-card');
        form.autocomplete = 'off';
        const read = fields(form, { ...criteria, ...filters });
        const submit = action(form, 'Filter', null, true);
        submit.type = 'submit';
        action(form, 'Reset', () => load());
        form.addEventListener('submit', event => {
          event.preventDefault();
          load('', read());
        });
        content.append(form);
      }
      if (data.summary) {
        const list = el('dl', '', 'ptc-summary');
        content.append(list);
        for (const [key, value] of Object.entries(data.summary)) {
          const item = box(list);
          item.append(el('dt', shownLabel(key)), el('dd', shownValue(key, value)));
        }
      }
      if (data.note) content.append(el('p', data.note, 'ptc-note'));
      for (const [name, records] of Object.entries(data.tables)) {
        const change = name === 'executions' ? (cell, row) => {
          if (!row.revoked_at) action(cell, 'Revoke execution', event => {
            save(event.currentTarget, 'revoke-execution', { execution: row.id });
          });
        } : null;
        table(content, change ? 'Executions across the workspace (all customers)' : label(name), records, [...new Set(records.flatMap(row => Object.keys(row)))], change);
      }
    }

    async function load(feedback = '', filters = {}) {
      clear();
      const page = generation;
      navigation(modules, sections, module, key => { module = key; load(); });
      message('Loading ' + sections[module] + '...');
      const path = module === 'operations' ? 'operations/' + view : module;
      try {
        // Filters can include customer identifiers, so keep them out of access logs.
        const options = { cache: 'no-store', redirect: 'error' };
        if (Object.keys(filters).length) {
          options.method = 'POST';
          options.body = JSON.stringify(filters);
        }
        const result = await request(base + path, options);
        if (page !== generation) return;
        content.append(el('h2', sections[module]));
        if (module === 'credentials') credentials(result);
        else if (module === 'access') access(result);
        else if (module === 'operations') operations(result, filters);
        else if (module === 'technologies' || module === 'sources') catalogue(result);
        else settings(result);
        if (module !== 'operations' || view !== 'audit') {
          const history = el('details');
          history.append(el('summary', 'Revision and audit history'));
          content.append(history);
          history.addEventListener('toggle', async () => {
            if (!history.open) return;
            try {
              const scope = module === 'intelligence' || module === 'policies' ? 'settings' : module;
              const result = await request(base + 'operations/audit?module=' + scope, { cache: 'no-store', redirect: 'error' });
              if (page !== generation) return;
              const records = result.tables.history;
              history.querySelectorAll('div, p').forEach(child => child.remove());
              table(history, 'Changes', records, ['recorded_at', 'actor', 'target', 'action', 'revision', 'reason', 'before', 'after']);
            } catch (error) { failure(error, page); }
          });
        }
        message(feedback || 'Showing current ' + (module === 'operations' ? views[view] : sections[module]) + '.');
        status.focus();
      } catch (error) {
        failure(error, page);
      }
    }
    return { load, clear };
  }

  window.sjAdminPtc = { create };
}());
