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
  let poll;
  const active = new Set([
    'queued', 'starting', 'planning', 'reviewing', 'correcting', 'resuming', 'restarting',
  ]);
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
    clearTimeout(poll);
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

  const progress = {
    request_saved: 'Request saved',
    pending: 'Awaiting a recorded outcome',
    unresolved: 'The last operation was interrupted. Contact support to check the saved outcome.',
    understood: 'Ready for your review',
    partially_understood: 'Some details need clarification',
    clarification_required: 'Waiting for your answer',
    queued: 'Requirement confirmed. Preparing to start.',
    starting: 'Requirement confirmed. Preparing to start.',
    resuming: 'Preparing to continue your research plan.',
    restarting: 'Preparing to continue your research plan.',
    planning: 'Companion is preparing your research plan.',
    reviewing: 'Your research plan is being reviewed.',
    correcting: 'Companion is refining your research plan.',
    confirmed: 'Requirement saved. Planning paused. Continue when available or update your requirement.',
    plan_adopted: 'Plan prepared. Research has not started.',
    review_required: 'Review is unfinished. Your requirement is saved. Check back later.',
    unsupported: 'Outside available coverage',
    partial: 'Only part of your request could be planned',
    non_success: 'A reviewed plan is unavailable',
    draft: 'Planning paused before completion. Check back later.',
    reuse: 'A previous plan was identified',
  };

  // Use only the fixed progress vocabulary. A reviewed internal result has
  // no customer-facing findings or delivery action in this increment.
  const research = new Map([
    ['investigating', 'Research is in progress. You can return later.'],
    ['assessing', 'Checking the findings against your request.'],
    ['scheduled', 'Research is waiting to continue.'],
    ['checking', 'Companion is checking the research.'],
    ['reconciliation', 'Research is paused while an earlier operation is checked.'],
    ['clarification', 'Research needs clarification. Review your request before updating it.'],
    ['stopped', 'Research stopped before completion. Your saved request is available here.'],
    ['full', 'Research complete. Findings are saved privately.'],
    ['partial', 'Research is partially complete. Open questions remain.'],
    ['unresolved', 'Research ended with unresolved questions.'],
  ]);

  function inProgress(row) {
    return active.has(row.status) || (row.status === 'plan_adopted' &&
      ['investigating', 'assessing', 'scheduled', 'checking'].includes(row.research));
  }

  function status(row) {
    if (row.status === 'plan_adopted' && research.has(row.research)) return research.get(row.research);
    return progress[row.status || 'request_saved'] || 'Open to check progress';
  }

  function refresh() {
    clearTimeout(poll);
    history.textContent = 'Loading investigations...';
    const current = navigation;
    call(collection, data => {
      if (current !== navigation) return;
      history.replaceChildren();
      if (!data.investigations.length) {
        history.textContent = 'No investigations yet. Save a request to find it here later.';
      }
      const tracking = [];
      for (const row of data.investigations) {
        const link = node('a', '');
        link.href = '#investigation/' + row.investigation_id;
        link.append(node('strong', row.expression), node('small', scope(row) + ' | ' + status(row)), node('time', when(row)));
        history.append(link);
        if (inProgress(row)) tracking.push({ row, label: link.querySelector('small') });
      }
      // Update text in place to preserve focus on a history link.
      if (tracking.length) watch(collection, result => {
        for (const item of tracking) {
          const saved = result.investigations.find(entry => entry.investigation_id === item.row.investigation_id);
          if (!saved) return refresh();
          item.row = saved;
          item.label.textContent = scope(saved) + ' | ' + status(saved);
        }
        return tracking.some(item => inProgress(item.row));
      });
    }, () => {
      if (current === navigation) history.textContent = 'Could not load investigations. Try refreshing history.';
    });
  }

  function focusHeading(panel) {
    const heading = panel.querySelector('h2');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // Use the same command receipt after a lost reply. Navigation invalidates
  // the callback so another record can never receive this turn.
  function conversation(record, row) {
    const turns = row.turns || [];
    const latest = turns.at(-1);
    const current = navigation;
    const actions = node('div', '');
    const message = node('p', '');
    message.setAttribute('role', 'status');
    const commands = new Map();

    function send(action, data, resume = false) {
      const signature = JSON.stringify([action, data]);
      if (!commands.has(signature)) commands.set(signature, (resume ? 'resume-' : '') + crypto.randomUUID());
      const controls = actions.querySelectorAll('button,textarea');
      const trigger = document.activeElement;
      controls.forEach(control => { control.disabled = true; });
      message.textContent = resume ? 'Continuing from your saved requirement...' :
        action === 'confirm' ? 'Recording your confirmation...' : 'Interpreting your request...';
      call(collection, result => {
        if (navigation !== current) return;
        show(result);
      }, error => {
        if (navigation !== current) return;
        // A lost reply may follow a committed confirmation. Resolve it with
        // a read before offering another action. Never repeat the POST here.
        if (action === 'confirm' && (!error.status || error.status >= 500)) {
          message.textContent = 'Checking whether your confirmation was saved...';
          watch(collection + '/' + encodeURIComponent(row.investigation_id), saved => {
            if (saved.status === row.status) {
              controls.forEach(control => { control.disabled = false; });
              message.textContent = 'Confirmation not yet visible. Check your requirement before retrying.';
              return false;
            }
            show(saved);
            return false;
          });
          return;
        }
        controls.forEach(control => { control.disabled = false; });
        if (document.activeElement === document.body && actions.contains(trigger)) trigger.focus();
        message.textContent = error.status === 409 ?
          'This investigation changed. Reopen it to review the saved version.' :
          'Companion is unavailable. Your request is saved. Reopen it to check progress.';
      }, { method: 'POST', body: JSON.stringify({
        ...data, action, investigation_id: row.investigation_id, operation: commands.get(signature),
      }) });
    }

    for (const turn of turns) {
      if (turn !== turns[0]) record.append(node('strong', 'You'), node('p', turn.expression));
      record.append(node('h3', turn.confirmed ? 'Confirmed requirement' : 'What Companion understood'));
      const list = node('ul', '');
      for (const need of turn.needs) {
        const item = node('li', need.statement);
        if (need.origin === 'essential_implied') item.append(node('small', 'Inferred from your request'));
        if (need.readiness === 'blocked') item.append(node('small', 'Needs clarification'));
        if (need.timing === 'ongoing') item.append(node('small', 'Ongoing'));
        if (need.priority === 'optional') item.append(node('small', 'Optional'));
        list.append(item);
      }
      for (const subject of turn.subjects) record.append(node('strong', subject));
      for (const relation of turn.relationships) record.append(node('small', relation));
      record.append(list);
      for (const fact of turn.facts) record.append(node('small', 'Context: ' + fact));
      for (const preference of turn.preferences) record.append(node('small', 'Preference: ' + preference));
      for (const unknown of turn.unknowns) record.append(node('small', 'Uncertain: ' + unknown));
      for (const exclusion of turn.exclusions) record.append(node('small', 'Excluded: ' + exclusion));
      if (turn.question) record.append(node('p', turn.question));
    }

    if (latest) {
      record.append(node('strong', 'Available coverage'), node('p', row.coverage));
    }
    for (const gap of row.limitations || []) record.append(node('small', 'Outside coverage: ' + gap));
    if (!row.status || row.status === 'request_saved') {
      const start = node('button', 'Understand my request');
      start.type = 'button';
      start.onclick = () => send('understand', {});
      actions.append(start);
    } else if (latest && !active.has(row.status) && !['pending', 'unresolved'].includes(row.status)) {
      const label = node('label', latest.question ? 'Your answer' : 'Refine your request');
      const text = node('textarea', '');
      label.htmlFor = text.id = 'refinement';
      text.rows = 3;
      const submit = node('button', latest.question ? 'Send answer' : 'Update requirement');
      submit.type = 'button';
      submit.onclick = () => send('turns', { parent: latest.turn, text: text.value });
      actions.append(label, text, submit);
      if (row.status === 'confirmed' && latest.confirmed && row.scope) {
        const resume = node('button', 'Continue planning');
        resume.type = 'button';
        resume.onclick = () => {
          if (text.value) {
            message.textContent = 'Send your edits or clear them to continue from the saved requirement.';
            text.focus();
            return;
          }
          send('confirm', { parent: latest.turn, scope: row.scope }, true);
        };
        actions.prepend(resume);
      }
      if (row.status === 'understood' && !latest.confirmed) {
        const confirm = node('button', 'Confirm requirement and scope');
        confirm.type = 'button';
        confirm.onclick = () => {
          if (text.value) {
            message.textContent = 'Send your edits or clear them before confirming the displayed scope.';
            text.focus();
            return;
          }
          send('confirm', { parent: latest.turn, scope: row.scope });
        };
        actions.append(confirm);
      }
    }
    record.append(actions, message);
  }

  // Only one read at a time. Ignore results after navigation or sign-out.
  function watch(path, apply) {
    const current = navigation;
    const next = () => {
      poll = setTimeout(() => {
        if (current !== navigation) return;
        call(path, result => {
          if (current !== navigation) return;
          update.textContent = '';
          if (apply(result)) next();
        }, error => {
          if (current !== navigation) return;
          if ([401, 403, 404].includes(error.status)) {
            update.textContent = 'Investigation unavailable. Reopen it to check access.';
            return;
          }
          update.textContent = 'Could not check progress. Trying again...';
          next();
        });
      }, 2000);
    };
    next();
  }

  function show(row, focus = true) {
    update.textContent = '';
    const record = byId('record');
    // Keep the live region mounted when an active operation completes.
    const stage = focus ? node('strong', status(row)) : record.firstElementChild;
    stage.setAttribute('role', 'status');
    stage.textContent = status(row);
    if (focus) record.replaceChildren(stage);
    while (stage.nextSibling) stage.nextSibling.remove();
    record.append(node('p', row.expression));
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
    conversation(record, row);
    if (focus) focusHeading(byId('detail'));
    if (inProgress(row)) {
      watch(collection + '/' + encodeURIComponent(row.investigation_id), saved => {
        if (!inProgress(saved)) return show(saved, false);
        stage.textContent = status(saved);
        return true;
      });
    }
  }

  function navigate(saved) {
    if (!session) return;
    if (session !== auth.token()) return close();
    clearTimeout(poll);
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
