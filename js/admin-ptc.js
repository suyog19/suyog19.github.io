(function () {
  'use strict';

  const base = '/admin/ptc/';
  const sections = {
    access: 'Customer Access',
    technologies: 'Technology Catalogue',
    sources: 'Source Catalogue',
    intelligence: 'Intelligence Configuration',
    policies: 'Policies',
    operations: 'Operations',
  };
  const views = {
    overview: 'Overview', budget: 'Budget authority', investigations: 'Investigations', costs: 'Usage and Costs',
    exceptions: 'Exceptions and Recovery', health: 'System Health', audit: 'Audit History',
  };
  const roles = { companion: 'Companion', research: 'Research', review: 'Review' };
  const labels = {
    userId: 'Platform user ID', emailId: 'Email', user_id: 'User ID', recorded_at: 'Recorded at (UTC)', actor: 'Changed by',
    id: 'Identifier', owner: 'Customer', source: 'Source', version: 'Version',
    max_input_tokens: 'Request size (serialized bytes)', max_output_tokens: 'Output tokens',
    expires_on: 'Replay expiry (UTC, exclusive)', global_micros: 'Overall budget (micro-USD)',
    owner_micros: 'Customer budget (micro-USD)', task_micros: 'Investigation budget (micro-USD)',
    role_micros: 'Agent budget (micro-USD)', public_age_days: 'Maximum public evidence age (days)',
    companion_dispatch: 'Allow protected Companion and Review models',
    research_execution_enabled: 'Allow research under existing execution grants',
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
        const cell = el('th', label(key));
        cell.scope = 'col';
        header.append(cell);
      });
      const body = grid.createTBody();
      records.forEach(row => {
        const tr = body.insertRow();
        for (const key of columns) {
          const cell = tr.insertCell();
          if (command && key === 'action') command(cell, row);
          else cell.textContent = display(row[key]);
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

    function settings(data) {
      const intelligence = module === 'intelligence';
      const title = intelligence ? 'Agent routes' : 'Execution, quality and financial controls';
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
        if (data.research_qualification) {
          const status = Object.entries(data.research_qualification)
            .map(([role, qualified]) => roles[role] + ' / ' + (qualified ? 'Eligible' : 'No matching grant'));
          form.append(el('p', 'Research role eligibility at last read: ' + status.join(', '), 'ptc-note'));
        }
        form.append(el('p', 'Supported routes: ' + display(data.routes), 'ptc-note'));
      } else {
        form.append(el('p', 'Current emergencies override earlier assignments. Policy changes close bound development and protected investigations.', 'ptc-note'));
        controls('Execution', ['emergency_stop', 'companion_dispatch', 'research_execution_enabled', 'research_plan_enabled', 'research_plan_schema'].filter(key => key in data.settings));
        const resources = Object.entries(data.settings.resources);
        const execution = group('Requests and recovery', Object.fromEntries(resources.filter(([key]) => !key.endsWith('_micros'))));
        controls('Evidence and advisory review', ['advisory_review_min_priority', 'reuse_public', 'public_age_days', 'public_sources', 'revoked_sources', 'revoked_exa_sources']);
        const budgets = group('Financial limits (micro-USD)', Object.fromEntries(resources.filter(([key]) => key.endsWith('_micros'))));
        const tariff = group('Synthetic tariff / micro-USD', data.settings.tariff);
        reads.push(() => ({ resources: { ...execution(), ...budgets() }, tariff: tariff() }));
        form.append(el('p', 'Spending authority is separate. No new spend is authorized. Source-specific settings are under Source Catalogue.', 'ptc-note'));
      }
      if (!intelligence && data.accounts?.length) {
        table(content, 'Bound development accounts', data.accounts, Object.keys(data.accounts[0]));
      }
      if (!intelligence && Object.keys(data.development).length) {
        const read = group('Current development settings', data.development);
        reads.push(() => ({ development: read() }));
      }
      finish(() => ({ expected: data.revision, value: Object.assign({}, ...reads.map(read => read())) }));
    }

    function budget(data) {
      const money = value => value == null ? 'Unverified' :
        'USD ' + (value / 1000000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
      const card = (title, css = '') => {
        const parent = box(content, 'ptc-card ' + css);
        parent.append(el('h3', title));
        return parent;
      };
      function amounts(parent, values) {
        const list = el('dl', '', 'ptc-summary');
        for (const [caption, value] of Object.entries(values)) {
          const item = box(list, 'ptc-measure');
          item.append(el('dt', caption), el('dd', money(value)));
        }
        parent.append(list);
      }

      const stage = data.stage;
      const time = value => new Date(value).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' }) + ' UTC';
      const headline = card(stage + ' / Standing budget', 'ptc-authority');
      headline.append(el('p', data.state, 'ptc-budget-state'));
      amounts(headline, {
        'Authorized now': data.approved,
        'Retained bookings': data.committed,
        'Authority remaining': data.remaining,
      });
      headline.append(el('p', 'Bookings include unresolved costs. Neither metering nor closing an investigation releases a booking.', 'ptc-note'));

      const terms = card('Companion and Review');
      const scope = data.roles.map(role => {
        const name = label(role.role);
        const provider = label(role.provider);
        const calls = data.calls?.[role.role];
        return name + ' / ' + provider + ' / ' + role.model + ' / ' + role.effort +
          (role.enabled ? '' : ' (disabled)') + (calls == null ? '' : ' / up to ' + calls + ' calls');
      });
      for (const route of scope) terms.append(el('p', route));
      terms.append(el('p', 'These routes cover Companion and Review. Research and source access require their own execution permissions.', 'ptc-note'));
      const funding = 'Protected broker: ' + data.broker + '. Funding: ' + data.funding +
        (data.verified_until ? ' through ' + time(data.verified_until) : '') + '.';
      terms.append(el('p', funding));
      if (data.state === 'Unavailable') {
        terms.append(el('p', 'Stage authority could not be verified. No approval is possible here. Ask the operator to check protected stage custody.', 'ptc-error'));
        return;
      }
      // DEV reserves each operation. Historical starts are attribution only.
      const shared = stage === 'DEV' && data.gross === null && data.capacity === null;
      const conditions = data.audience + ' / ' + data.qualification + ' scope. ' +
        (shared ? 'Eligible investigations share this budget. Each operation needs enough room for its own hold.' :
          data.runs_left + ' investigations left under the standing limit.');
      const statusText = data.stopped ? 'Emergency stop is active.' :
        !data.dispatch ? 'Protected dispatch is disabled.' :
          !data.calls ? 'Execution authority is unavailable. Check the approved roles and expiry.' :
            shared ? (data.funding === 'Verified' ? 'Funding verified. Check the remaining authority and fee headroom below.' :
              'Funding ' + String(data.funding).toLowerCase() + '. No new calls can start.') :
            data.capacity == null ? 'Funding unverified. No new calls can start.' :
              data.capacity ? 'Shared capacity for up to ' + data.capacity + ' new investigations. Customer access and other operating controls still apply.' :
                'No capacity for another complete booking.';
      terms.append(el('p', conditions), el('p', statusText, 'ptc-note'));
      if (data.uncertain) {
        terms.append(el('p', 'Financial recovery is pending. Review unknown effects before relying on headroom.', 'ptc-error'));
      }
      terms.append(el('p', 'Recorded end: ' + time(data.until) + '.'));
      terms.append(el('p', 'Funding is the last verified observation after commitments, not a live account balance.', 'ptc-note'));
      amounts(terms, {
        'Provider headroom': data.model_funds, 'Fee headroom': data.fee_funds,
        ...(shared ? {} : { 'Hold per investigation': data.gross }),
      });
      const limits = el('details');
      limits.append(el('summary', 'Authority and policy limits'));
      amounts(limits, {
        'Founder ceiling': data.maximum, 'Overall limit': data.global_limit,
        'Customer limit': data.owner_limit, 'Investigation limit': data.task_limit,
        'Agent limit': data.role_limit, ...(shared ? {} : { 'Model allocation': data.task }), 'Remaining fee limit': data.fee_room,
      });
      limits.append(el('p', 'Protected authority ends ' + time(data.expires) + '. A budget cannot extend it or change provider permissions.', 'ptc-note'));
      terms.append(limits);
      if (data.can_manage) {
        const editor = card('Manage standing authority');
        const form = el('form', '', 'ptc-grid');
        const field = el('label', 'Total budget in USD');
        const amount = el('input');
        amount.inputMode = 'decimal';
        amount.required = true;
        amount.placeholder = 'Enter total including fees';
        amount.pattern = '[0-9]+([.][0-9]{1,6})?';
        field.append(amount);
        editor.append(el('p', 'Set the total authorized amount for this scope, including any retained bookings. Spending authority is separate from verified funding.', 'ptc-note'), form);
        const life = el('label', 'Budget end (UTC)');
        const deadline = el('input');
        deadline.type = 'datetime-local';
        deadline.step = '1';
        deadline.max = data.expires.slice(0, 19);
        deadline.placeholder = 'Through protected end';
        const originalEnd = data.approved ? data.until : data.expires;
        life.append(deadline, el('small', 'If blank: ' + time(originalEnd)));
        form.append(field, life);
        const kind = data.history.length ? 'change' : 'approve';
        editor.append(el('p', 'Founder ceiling: ' + money(data.maximum) + '.', 'ptc-note'));
        action(form, 'Review budget', null, true).type = 'submit';
        const remove = data.approved ? action(form, 'Review revocation', () => review('revoke')) : null;
        if (remove) remove.type = 'button';
        const confirm = box(editor, 'ptc-review');
        confirm.hidden = true;

        function review(choice, micros) {
          const withdraw = choice === 'revoke';
          const validUntil = deadline.value ? deadline.value + 'Z' : originalEnd;
          form.hidden = true;
          confirm.hidden = false;
          const title = el('h4', withdraw ? 'Revoke standing authority?' : 'Authorize ' + money(micros) + ' in ' + stage + '?');
          title.tabIndex = -1;
          confirm.replaceChildren(title);
          confirm.append(el('p', stage + ' / ' + conditions));
          for (const route of scope) confirm.append(el('p', route));
          confirm.append(el('p', funding));
          confirm.append(el('p', 'The protected scope permits up to ' + money(data.maximum) + '. This decision cannot change that ceiling or the account rights.'));
          confirm.append(el('p', 'Each operation must meet current eligibility rules. Current provider headroom: ' +
            money(data.model_funds) + '. Fee headroom: ' + money(data.fee_funds) + '.'));
          confirm.append(el('p', 'Current status before this decision: ' + statusText, 'ptc-note'));
          amounts(confirm, {
            'Current approval': data.approved, 'Proposed total': withdraw ? 0 : micros,
            'Retained bookings': data.committed, ...(shared ? {} : { 'Next investigation': data.gross }),
          });
          if (withdraw) {
            confirm.append(el('p', 'This ends the standing approval for ' + stage + '. New sends stop. Prior commitments and unresolved calls remain. A new scope needs protected authorization.', 'ptc-error'));
          } else {
            const available = Math.max(0, micros - data.committed);
            confirm.append(el('p', 'Valid through ' + time(validUntil) + '. Remaining authority: ' + money(available) +
              '. Eligible investigations can start automatically without another approval, subject to funding, current access and policy limits.'));
            const insufficient = shared ?
              !(available > 0 && data.unassigned > 0 && data.model_funds > 0 && data.fee_funds > 0 && data.fee_room > 0) :
              available < data.gross || data.unassigned < data.gross || data.owner_limit < data.gross ||
              data.task_limit < data.task || data.model_funds == null || data.model_funds < data.task ||
              data.fee_funds == null || data.fee_funds < data.booking_fee || data.fee_room < data.booking_fee || !data.runs_left;
            if (insufficient || data.funding !== 'Verified' ||
              data.stopped || !data.dispatch || !data.calls || data.uncertain) {
              confirm.append(el('p', 'The proposed amount does not resolve every obstacle to the next investigation.', 'ptc-error'));
            }
            if (micros < data.committed) confirm.append(el('p', 'This change also stops further sends on existing bookings. No commitment is released.', 'ptc-error'));
          }
          const actions = box(confirm, 'ptc-actions');
          action(actions, 'Back', () => {
            confirm.hidden = true;
            form.hidden = false;
            amount.focus();
          });
          action(actions, withdraw ? 'Revoke authority' : kind === 'approve' ? 'Approve standing budget' : 'Confirm budget change', async click => {
            const button = click.currentTarget;
            button.disabled = true;
            const page = generation;
            const decision = { action: choice, expected: data.expected };
            if (!withdraw) {
              decision.amount_micros = micros;
              decision.until = validUntil;
            }
            try {
              await request(base + 'budget', { method: 'POST', body: JSON.stringify(decision), redirect: 'error' });
              if (page === generation) await load(withdraw ? 'Authority revoked. Existing commitments retained.' : 'Standing budget recorded. Review current capacity below.');
            } catch (error) {
              if (page !== generation) return;
              confirm.replaceChildren();
              if (error.status === 401 || error.status === 403) return failure(error, page);
              message('Refresh the budget to verify the recorded decision before trying again.', true);
              action(confirm, 'Refresh budget', () => load()).focus();
            }
          }, true);
          title.focus();
        }

        form.addEventListener('submit', event => {
          event.preventDefault();
          const [units, fraction = ''] = amount.value.split('.');
          const micros = Number(units + fraction.padEnd(6, '0'));
          if (!Number.isSafeInteger(micros) || micros <= 0 || micros > data.maximum) {
            message('Enter a positive USD total up to ' + money(data.maximum) + '.', true);
            amount.focus();
            return;
          }
          review(kind, micros);
        });
      } else {
        terms.append(el('p', data.state === 'Revoked' ? 'Revocation is final for this authority.' :
          'Read only. Spending decisions require explicit financial authority in this environment.', 'ptc-note'));
      }

      const spend = card('Usage and reconciliation');
      amounts(spend, {
        'Operation holds': data.held, 'Metered valuation': data.metered, 'Invoice confirmed': data.reconciled,
      });
      spend.append(el('p', data.pending + ' awaiting reconciliation / ' + data.uncertain +
        ' uncertain or breached. Operation holds are inside retained bookings. These figures cannot be added together.', 'ptc-note'));
      const estimate = el('details');
      estimate.append(el('summary', 'FM1 planning example / one security-support investigation'),
        el('p', 'Illustrative DEV estimate: USD 0.12 expected, USD 0.17 buffered. These are forecasts for the reference configuration, before account charges. They cannot fund dispatch.', 'ptc-note'));
      spend.append(estimate);
      table(content, 'Budget decisions', data.history.map(item => ({
        revision: item.revision, action: item.action, amount: money(item.micros), recorded_at: item.at, until: item.until, actor: item.actor,
      })), ['revision', 'action', 'amount', 'recorded_at', 'until', 'actor']);
    }

    function operations(data, filters) {
      const nav = el('nav');
      nav.setAttribute('aria-label', 'Operational views');
      navigation(nav, views, view, key => { view = key; load(); });
      content.append(nav);
      if (view === 'budget') return budget(data);
      const criteria = view === 'audit' ? { actor: '', target: '', action: '' } :
        ['investigations', 'costs', 'exceptions'].includes(view) ?
          { owner: '', investigation: '', technology: '', version: '', status: '', from: '', to: '' } : null;
      if (criteria) {
        const form = el('form', '', 'ptc-card');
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
          item.append(el('dt', label(key)), el('dd', display(value)));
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
      const path = module === 'operations' ? (view === 'budget' ? 'budget' : 'operations/' + view) : module;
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
        if (module === 'access') access(result);
        else if (module === 'operations') operations(result, filters);
        else if (module === 'technologies' || module === 'sources') catalogue(result);
        else settings(result);
        if (module !== 'operations' || !['audit', 'budget'].includes(view)) {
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
