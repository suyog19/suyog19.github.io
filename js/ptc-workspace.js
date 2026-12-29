(function () {
  'use strict';

  const auth = window.sjLearnerAuth;
  const byId = id => document.getElementById(id);
  const root = byId('workspace');
  const form = byId('intake');
  const choice = byId('choice');
  const save = byId('save');
  const history = byId('history');
  const feedback = byId('feedback');
  const update = byId('update');
  const collection = '/ptc/investigations';
  let session;
  let cycle = 0;
  let navigation = 0;
  let catalogue;
  let selected;
  let pending;
  let recheck;

  function node(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }

  function close() {
    cycle++;
    navigation++;
    session = null;
    root.hidden = true;
    pending = null;
    for (const field of form.elements) field.disabled = false;
    save.disabled = true;
    form.reset();
    catalogue = null;
    selected = null;
    choice.replaceChildren();
    history.replaceChildren();
    byId('record').replaceChildren();
    for (const id of ['account', 'update', 'feedback', 'scope']) byId(id).textContent = '';
  }

  // Discard late pages, including responses arriving during logout or restoration.
  async function call(path, receive, fail, options = {}) {
    const attempt = cycle;
    try {
      if (!session || session !== auth.token()) return close();
      const data = await auth.request(path, { redirect: 'error', ...options });
      if (attempt !== cycle) return;
      if (session !== auth.token()) return close();
      receive(data);
    } catch (error) {
      if (attempt !== cycle) return;
      if (session !== auth.token()) return close();
      if ([401, 403].includes(error.status)) {
        // An intermediary can reject a single request. Preserve the operation
        // only if this same session still passes the server's customer check.
        root.hidden = true;
        try {
          const decision = await auth.request('/ptc/session', { method: 'GET', redirect: 'error' });
          if (attempt !== cycle) return;
          if (session !== auth.token()) return close();
          if (decision.access !== 'customer') return recheck();
          root.hidden = false;
        } catch (_) {
          if (attempt === cycle) recheck();
          return;
        }
      }
      fail(error);
    }
  }

  function explain() {
    const item = catalogue?.choices[choice.value];
    if (item) selected = item;
    byId('scope').textContent = item ? [
      item.description, item.coverage, item.limitations, item.reference
    ].filter(Boolean).map(text => /[.!?]$/.test(text) ? text : text + '.').join(' ') :
      catalogue.choices.length ? 'Your previous selection is unavailable. Choose another technology and version.' :
      'No supported version is available. Keep your wording here and reload the catalogue.';
    save.disabled = !item;
    byId('reload').hidden = Boolean(item);
  }

  function loadChoices() {
    save.disabled = true;
    const retrying = document.activeElement === byId('reload');
    if (retrying) choice.focus();
    byId('reload').hidden = true;
    choice.replaceChildren();
    byId('scope').textContent = 'Loading supported versions...';
    const current = navigation;
    call('/ptc/catalogue', data => {
      if (current !== navigation) return;
      catalogue = data;
      choice.replaceChildren(...data.choices.map((item, index) =>
        new Option(item.name + ' ' + item.version + ' / ' + item.implementation, index)));
      // A catalogue refresh can reorder or withdraw versions while a draft is open.
      if (selected) {
        choice.selectedIndex = data.choices.findIndex(item =>
          item.id === selected.id && item.version === selected.version);
      }
      explain();
      if (retrying && document.activeElement === choice && !choice.options.length) byId('reload').focus();
    }, () => {
      if (current !== navigation) return;
      byId('scope').textContent = 'Catalogue unavailable. Your wording is still here.';
      byId('reload').hidden = false;
      if (retrying && document.activeElement === choice) byId('reload').focus();
    });
  }

  function scope(row) {
    return row.technology + ' ' + row.version;
  }

  function when(row) {
    return new Date(row.created_at).toLocaleString();
  }

  function refresh() {
    history.textContent = 'Loading investigations...';
    const current = navigation;
    call(collection, data => {
      if (current !== navigation) return;
      history.replaceChildren();
      if (!data.investigations.length) {
        history.textContent = 'No investigations yet. Save a request to find it here later.';
      }
      for (const row of data.investigations) {
        const link = node('a', '');
        link.href = '#investigation/' + row.investigation_id;
        link.append(node('strong', row.expression), node('small', scope(row) + ' | Request saved'), node('time', when(row)));
        history.append(link);
      }
    }, () => {
      if (current === navigation) history.textContent = 'Could not load investigations. Try refreshing history.';
    });
  }

  function focusHeading(panel) {
    const heading = panel.querySelector('h2');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function show(row) {
    const record = byId('record');
    record.replaceChildren(node('strong', 'Request saved'), node('p', row.expression));
    const fields = node('dl', '');
    const metadata = [
      ['Technology', scope(row)],
      ['Catalogue revision', row.catalogue_revision],
      ['Saved', when(row)],
      ['Investigation ID', row.investigation_id],
    ];
    if (row.relationships.length) metadata.push(['Relationship', row.relationships.join(', ')]);
    if (row.context) metadata.push(['Context', row.context]);
    for (const [name, value] of metadata) fields.append(node('dt', name), node('dd', value));
    record.append(fields);
    focusHeading(byId('detail'));
  }

  function navigate(saved) {
    if (!session) return;
    if (session !== auth.token()) return close();
    const current = ++navigation;
    const id = location.hash.slice('#investigation/'.length);
    const detail = location.hash.startsWith('#investigation/') && Boolean(id);
    byId('today').hidden = detail;
    byId('detail').hidden = !detail;
    byId('record').replaceChildren();
    update.textContent = '';
    if (!detail) {
      if (!pending && !form.elements.expression.disabled) loadChoices();
      refresh();
      if (location.hash) focusHeading(form);
      return;
    }
    if (saved) return show(saved);
    update.textContent = 'Opening investigation...';
    call(collection + '/' + encodeURIComponent(id), row => {
      if (current === navigation) show(row);
    }, error => {
      if (current !== navigation) return;
      update.textContent = error.status === 404 ? 'Investigation not found.' : 'Could not open this investigation. Refresh to retry.';
      focusHeading(byId('detail'));
    });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (save.disabled || !session) return;
    const values = new FormData(form);
    const item = catalogue.choices[choice.value];
    const submission = {
      expression: values.get('expression'), technology_id: item.id, version: item.version,
      catalogue_revision: catalogue.catalogue_revision,
      context: values.get('context'), relationships: values.getAll('relationship'),
    };
    // Keep the same key if the acknowledgement was lost. A successful save
    // releases the key so the same words can start a separate investigation.
    const draft = JSON.stringify(submission);
    if (!pending || pending.draft !== draft) pending = { draft, key: crypto.randomUUID() };
    save.disabled = true;
    for (const field of form.elements) field.disabled = true;
    feedback.textContent = 'Saving request...';
    const current = navigation;
    call(collection, row => {
      if (!row.investigation_id || row.status !== 'request_saved') throw new Error('Missing receipt');
      pending = null;
      for (const field of form.elements) field.disabled = false;
      form.reset();
      selected = null;
      feedback.textContent = '';
      save.disabled = false;
      if (current === navigation) {
        window.history.pushState(null, '', '#investigation/' + row.investigation_id);
        navigate(row);
      } else {
        const receipt = node('a', 'Request saved. Open investigation');
        receipt.href = '#investigation/' + row.investigation_id;
        update.replaceChildren(receipt);
        if (!byId('today').hidden) refresh();
      }
    }, error => {
      for (const field of form.elements) field.disabled = false;
      if (!byId('today').hidden && document.activeElement === document.body) save.focus();
      feedback.textContent = 'Save unconfirmed. Retry with the same wording or check your history.';
      if (error.status === 422) {
        feedback.textContent = 'Check the current technology selection. Your wording is still here.';
        pending = null;
        if (!byId('today').hidden) {
          if (document.activeElement === save) choice.focus();
          loadChoices();
        }
      }
    }, { method: 'POST', body: JSON.stringify({ ...submission, request_key: pending.key }) });
  });

  byId('reload').addEventListener('click', loadChoices);
  byId('refresh').addEventListener('click', refresh);
  choice.addEventListener('change', explain);
  window.addEventListener('hashchange', () => navigate());
  window.ptcWorkspace = {
    close,
    open(token, retry) {
      session = token;
      recheck = retry;
      const user = auth.readUser() || {};
      byId('account').textContent = user.emailId || user.userId || '';
      root.hidden = false;
      navigate();
    },
  };
}());
