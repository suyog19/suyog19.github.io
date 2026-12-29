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
      if ([401, 403].includes(error.status)) return recheck();
      fail(error);
    }
  }

  function explain() {
    const item = catalogue?.choices[choice.value];
    byId('scope').textContent = item ? [
      item.description, item.coverage, item.limitations, item.reference
    ].filter(Boolean).map(text => /[.!?]$/.test(text) ? text : text + '.').join(' ') : 'No supported version is available. Keep your wording here and reload the catalogue.';
    save.disabled = !item;
    byId('reload').hidden = Boolean(item);
  }

  function loadChoices() {
    save.disabled = true;
    byId('reload').hidden = true;
    choice.replaceChildren();
    byId('scope').textContent = 'Loading supported versions...';
    const current = navigation;
    call('/ptc/catalogue', data => {
      if (current !== navigation) return;
      catalogue = data;
      choice.replaceChildren(...data.choices.map((item, index) =>
        new Option(item.name + ' ' + item.version + ' / ' + item.implementation, index)));
      explain();
    }, () => {
      if (current !== navigation) return;
      byId('scope').textContent = 'Catalogue unavailable. Your wording is still here.';
      byId('reload').hidden = false;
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
    update.textContent = 'Request saved';
    byId('detail').querySelector('h2').focus();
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
      if (location.hash) form.querySelector('h2').focus();
      return;
    }
    if (saved) return show(saved);
    update.textContent = 'Opening investigation...';
    call(collection + '/' + encodeURIComponent(id), row => {
      if (current === navigation) show(row);
    }, error => {
      if (current !== navigation) return;
      update.textContent = error.status === 404 ? 'Investigation not found.' : 'Could not open this investigation. Refresh to retry.';
      byId('detail').querySelector('h2').focus();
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
      feedback.textContent = '';
      save.disabled = false;
      if (current === navigation) {
        window.history.pushState(null, '', '#investigation/' + row.investigation_id);
        navigate(row);
      } else if (!byId('today').hidden) {
        refresh();
      }
    }, error => {
      for (const field of form.elements) field.disabled = false;
      feedback.textContent = 'Save unconfirmed. Retry with the same wording or check your history.';
      if (error.status === 422) {
        feedback.textContent = 'Check the current technology selection. Your wording is still here.';
        pending = null;
        loadChoices();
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
