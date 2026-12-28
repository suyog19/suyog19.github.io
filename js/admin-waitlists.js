(function () {
  'use strict';

  const base = '/admin/product-waitlists';
  const product = base + '/PTC';
  const registrations = product + '/registrations';
  const ui = window.sjAdminUi;
  const capabilities = {
    monitoring: 'Monitoring', lifecycle: 'Lifecycle', discovery: 'Discovery',
    evaluation: 'Evaluation', learning: 'Learning', research: 'Research'
  };

  function csvCell(value) {
    const raw = String(value ?? '');
    const safe = /^\s*[\t\r\n=+\-@]/.test(raw) ? "'" + raw : raw;
    return '"' + safe.replace(/"/g, '""') + '"';
  }

  function download(rows, partial) {
    const columns = ['waitlistId', 'productId', 'status', 'createdAt', 'updatedAt', 'email',
      'professionalRole', 'interests', 'pilotInterest'];
    const lines = [columns.map(csvCell).join(',')];
    for (const row of rows) {
      const data = row.additionalData || {};
      lines.push([row.waitlistId, row.productId, row.status, row.createdAt, row.updatedAt, row.email,
        data.professionalRole, data.interests?.join('|'), data.pilotInterest].map(csvCell).join(','));
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    link.download = partial ? 'ptc-partial.csv' : 'ptc.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function create({ request, clearSession, textEl, buttonEl }) {
    const get = name => document.getElementById('wl-' + name);
    const content = get('content');
    const status = get('status');
    const list = get('list');
    const detail = get('detail');
    const next = get('next');
    const filters = get('filters');
    const search = get('search');
    const email = get('email');
    const from = get('from');
    const through = get('through');
    let pending;
    let query;
    let cursor;
    let page;
    let searchMode;
    let confirmingWithdrawal = false;

    function resetResults() {
      list.replaceChildren();
      detail.replaceChildren(textEl('p', 'admin-empty', 'Select a registration to review consent.'));
      next.hidden = true;
      cursor = null;
      get('export-status').textContent = '';
    }

    function clear() {
      if (pending) pending.abort();
      if (confirmingWithdrawal) document.getElementById('admin-action-dialog').close();
      pending = null;
      content.inert = false;
      content.hidden = true;
      status.textContent = '';
      filters.reset();
      search.reset();
      get('product').replaceChildren();
      get('summary').replaceChildren();
      get('interests').textContent = '';
      resetResults();
      query = null;
    }

    async function run(message, action) {
      if (pending || content.parentElement.closest('[hidden]')) return;
      let withdrawn = false;
      const controller = new AbortController();
      pending = controller;
      content.inert = true;
      status.textContent = message;
      async function call(path, body) {
        const data = await request(path, {
          method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
          cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
          signal: controller.signal
        });
        controller.signal.throwIfAborted();
        if (path.endsWith('/withdraw')) withdrawn = true;
        return data;
      }
      try {
        const message = await action(call);
        if (!controller.signal.aborted) status.textContent = message;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.status === 401 || error.status === 403) {
          clearSession(error.status === 401 ? 'Your admin session expired. Sign in again.' :
            'Administrator access denied. Sign in with an authorised account.');
          return;
        }
        const messages = {
          400: 'Check your filters or refresh to restart an expired page.',
          404: 'Record unavailable. Refresh data to check its current status.',
          429: 'Rate limit reached. Wait until the next minute before retrying.',
          503: 'Waitlist unavailable. Check reporting health before retrying.'
        };
        const failure = messages[error.status] || 'Request could not be verified. Refresh data and try again.';
        status.textContent = withdrawn ? 'Registration withdrawn. Refresh failed. ' + failure : failure;
      } finally {
        if (pending === controller) {
          pending = null;
          content.inert = false;
          status.focus();
        }
      }
    }

    async function summary(call) {
      const report = await call(product + '/summary');
      const metrics = [['Pending', report.pending], ['Confirmed', report.confirmed],
        ['Withdrawn', report.withdrawn], ['Pilot interest', report.pilotInterest]];
      get('summary').replaceChildren(...metrics.map(([label, count]) => {
        const card = document.createElement('div');
        card.append(textEl('strong', '', String(count)), label);
        return card;
      }));
      const counts = Object.entries(capabilities).map(([code, label]) => label + ' ' + report.interests[code]);
      get('interests').textContent = 'Pilot and capability counts cover all confirmed registrations. ' + counts.join(' / ');
    }

    // The UI includes both selected dates. The API excludes the upper UTC boundary.
    function dates() {
      const params = new URLSearchParams({ limit: '50' });
      if (from.value) params.set('createdFrom', from.value + 'T00:00:00Z');
      if (through.value) params.set('createdBefore', new Date(through.valueAsNumber + 86400000).toISOString());
      return params;
    }

    async function showPage(call, continuation) {
      const params = new URLSearchParams(query);
      if (continuation) params.set('cursor', continuation);
      resetResults();
      let result;
      if (searchMode) {
        result = await call(registrations + '/search', { email: email.value });
      } else {
        result = await call(registrations + '?' + params);
      }
      page = continuation ? page + 1 : 1;
      cursor = result.nextCursor;
      next.hidden = !cursor;
      for (const item of result.items) {
        const button = buttonEl('admin-list-item', '');
        button.append(textEl('strong', '', ui.label(item.status)), textEl('span', '', ui.date(item.createdAt)),
          textEl('span', 'admin-list-meta', item.waitlistId));
        button.onclick = () => inspect(item.waitlistId, button);
        list.append(button);
      }
      const message = searchMode ? 'Exact match' : 'Page ' + page;
      if (!result.items.length) {
        const empty = cursor ? 'No matches on this page. Continue to the next page.' : 'No matching registrations on this page.';
        list.append(textEl('p', 'admin-empty', empty));
        return message + '. ' + empty;
      }
      return message + ' (' + result.items.length + ')';
    }

    async function refresh(call) {
      get('summary').replaceChildren();
      get('interests').textContent = '';
      resetResults();
      await summary(call);
      return showPage(call);
    }

    function load() {
      clear();
      run('Loading product waitlists...', async call => {
        const products = await call(base);
        const ptc = products.items.find(item => item.productId === 'PTC');
        if (!ptc) return 'No supported product waitlists are available.';
        get('product').add(new Option(ptc.displayName, ptc.productId));
        content.hidden = false;
        query = dates();
        searchMode = false;
        return refresh(call);
      });
    }

    function inspect(id, selected) {
      run('Loading registration...', async call => {
        detail.replaceChildren();
        list.querySelector('[aria-current]')?.removeAttribute('aria-current');
        const path = registrations + '/' + encodeURIComponent(id);
        const row = await call(path);
        if (row.waitlistId !== id || row.productId !== 'PTC') throw new Error();
        selected.setAttribute('aria-current', 'true');
        const data = row.additionalData || {};
        const fields = [
          ['Status', ui.label(row.status)], ['Reference', id], ['Created', ui.date(row.createdAt)],
          ['Updated', ui.date(row.updatedAt)], ['Consent', ui.label(row.consent)], ['Version', row.consentVersion],
          ['Consented', ui.date(row.consentedAt)], ['Confirmed', ui.date(row.confirmedAt)],
          ['Withdrawn', ui.date(row.withdrawnAt)]
        ];
        const active = ['PENDING', 'CONFIRMED'].includes(row.status);
        if (active) {
          fields.unshift(['Email', row.email]);
          fields.push(['Source', row.source], ['Professional role', data.professionalRole],
            ['Interests', data.interests?.map(code => capabilities[code]).join(', ')],
            ['Pilot interest', ui.label(data.pilotInterest)], ['Biggest challenge', data.biggestChallenge]);
        }
        const grid = document.createElement('dl');
        grid.className = 'admin-detail-grid';
        for (const [label, value] of fields) {
          const pair = document.createElement('div');
          pair.append(textEl('dt', '', label), textEl('dd', '', value || 'Not provided'));
          grid.append(pair);
        }
        detail.append(textEl('h3', '', 'Registration details'), grid);
        if (active) {
          const withdraw = buttonEl('btn btn-secondary', 'Withdraw registration');
          withdraw.onclick = async () => {
            confirmingWithdrawal = true;
            const answer = await ui.dialog({
              title: 'Withdraw this registration?',
              description: 'This stops contact and prevents rejoining under this consent version.',
              confirmLabel: 'Confirm withdrawal'
            });
            confirmingWithdrawal = false;
            if (!answer || !withdraw.isConnected || content.hidden) return;
            run('Withdrawing registration...', async submit => {
              detail.replaceChildren();
              await submit(path + '/withdraw', {});
              email.value = '';
              searchMode = false;
              filters.reset();
              query = dates();
              status.textContent = 'Registration withdrawn. Refreshing...';
              return 'Registration withdrawn. ' + await refresh(submit);
            });
          };
          detail.append(withdraw);
        }
        return 'Registration loaded.';
      }).then(() => {
        if (detail.childElementCount && !content.hidden) detail.focus();
      });
    }

    function applyFilters(event) {
      event.preventDefault();
      if (pending || content.hidden) return;
      email.value = '';
      query = dates();
      const state = get('state').value;
      if (state) query.set('status', state);
      searchMode = false;
      run('Loading registrations...', showPage);
    }

    filters.onsubmit = applyFilters;
    filters.onreset = () => {
      through.min = '';
      if (!content.hidden && !pending) {
        queueMicrotask(() => filters.requestSubmit());
      }
    };
    from.oninput = () => { through.min = from.value; };
    filters.oninput = () => {
      if (cursor) status.textContent = 'Apply the changed filters to restart pagination.';
      next.hidden = true;
      cursor = null;
      get('export-status').textContent = '';
    };
    search.onsubmit = event => {
      event.preventDefault();
      if (pending || content.hidden) return;
      searchMode = true;
      run('Searching...', showPage);
    };
    next.onclick = () => run('Loading next page...', call => showPage(call, cursor));
    get('export').onclick = () => {
      if (!filters.reportValidity()) return;
      const feedback = get('export-status');
      feedback.textContent = '';
      run('Preparing confirmed records...', async call => {
        const params = dates();
        const rows = [];
        let partial;
        let continuation;
        do {
          const result = await call(product + '/export?' + params);
          if (result.items.some(item => item.productId !== 'PTC' || item.status !== 'CONFIRMED')) throw new Error();
          const remaining = 100 - rows.length;
          rows.push(...result.items.slice(0, remaining));
          continuation = result.nextCursor;
          partial = result.partial || Boolean(continuation) || result.items.length > remaining;
          if (continuation) params.set('cursor', continuation);
        } while (continuation && rows.length < 100);
        if (rows.length) download(rows, partial);
        feedback.textContent = (partial ? 'Partial export. ' : '') + rows.length + ' confirmed rows.';
        return feedback.textContent;
      });
    };

    return { load, clear };
  }

  window.sjAdminWaitlists = { create };
}());
