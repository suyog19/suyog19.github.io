(function () {
  'use strict';

  const auth = window.sjLearnerAuth;
  const byId = id => document.getElementById(id);
  const root = byId('workspace');
  const form = byId('intake');
  const choice = byId('choice');
  const save = byId('save');
  const history = byId('history');
  const filter = byId('history-filter');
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
    filter.value = 'all';
    filter.hidden = true;
    byId('no-matches').hidden = true;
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
    const open = choice.value === 'open';
    if (item || open) selected = item;
    byId('scope').textContent = item ? [
      item.description, item.coverage, item.limitations, item.reference
    ].filter(Boolean).map(text => /[.!?]$/.test(text) ? text : text + '.').join(' ') :
      open ? 'Name the technology in your question. Include a version if it matters.' :
      'Your previous selection is unavailable. Choose another option to continue.';
    save.disabled = !item && !open;
    byId('reload').hidden = Boolean(item) || (open && catalogue.choices.length > 0);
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
      choice.replaceChildren(new Option('Use my question', 'open'), ...data.choices.map((item, index) =>
        new Option(item.name + ' ' + item.version + ' / ' + item.implementation, index)));
      // A catalogue refresh can reorder or withdraw versions while a draft is open.
      if (selected) {
        const index = data.choices.findIndex(item =>
          item.id === selected.id && item.version === selected.version);
        choice.selectedIndex = index < 0 ? -1 : index + 1;
      }
      explain();
      if (retrying && document.activeElement === choice && !choice.options.length) byId('reload').focus();
    }, () => {
      if (current !== navigation) return;
      if (!selected) {
        catalogue = { choices: [] };
        choice.replaceChildren(new Option('Use my question', 'open'));
        explain();
      } else {
        byId('scope').textContent = 'Reload to check your saved selection.';
      }
      byId('reload').hidden = false;
      if (retrying && document.activeElement === choice) byId('reload').focus();
    });
  }

  function scope(row) {
    return row.technology ? [row.technology, row.version].filter(Boolean).join(' ') : 'From your question';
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

  const research = new Map([
    ['investigating', 'Research is in progress. You can return later.'],
    ['assessing', 'Checking the findings against your request.'],
    ['scheduled', 'Research is waiting to continue.'],
    ['checking', 'Companion is checking the research.'],
    ['reconciliation', 'Research is paused while an earlier operation is checked.'],
    ['clarification', 'Research needs clarification. Review your request before updating it.'],
    ['stopped', 'Research stopped before completion. Your saved request is available here.'],
    ['full', 'Research complete. Open to check the findings.'],
    ['partial', 'Research is partially complete. Open questions remain.'],
    ['unresolved', 'Research ended with unresolved questions.'],
    ['unavailable', 'The saved research version could not be verified. Your request remains available.'],
  ]);

  function inProgress(row) {
    return active.has(row.status) || (row.status === 'plan_adopted' &&
      ['investigating', 'assessing', 'scheduled', 'checking'].includes(row.research));
  }

  function status(row) {
    if (row.outcome?.availability === 'limited') return 'Partial view. Some evidence is unavailable.';
    if (row.outcome?.availability === 'available' && row.outcome.coverage === 'full') return 'Research complete. Findings available.';
    if (row.outcome && ['withheld', 'unavailable'].includes(row.outcome.availability)) return 'Research saved. Findings unavailable.';
    if (row.outcome?.availability === 'available' && research.has(row.outcome.coverage)) return research.get(row.outcome.coverage);
    if (row.status === 'plan_adopted' && research.has(row.research)) return research.get(row.research);
    return progress[row.status || 'request_saved'] || 'Open to check progress';
  }

  // The list reports research progress. Opening an edition checks current
  // disclosure rights. Never preload private answers just to classify links.
  function group(row) {
    if (inProgress(row)) return 'ongoing';
    if (row.status === 'plan_adopted') {
      if (row.research === 'full') return 'complete';
      if (['partial', 'unresolved'].includes(row.research)) return 'partial';
      if (row.research === 'unavailable') return 'unavailable';
      if (row.research !== 'clarification') return 'other';
    }
    if (['understood', 'clarification_required', 'partially_understood', 'confirmed', 'unresolved'].includes(row.status)
      || row.research === 'clarification') return 'attention';
    return 'other';
  }

  function filterHistory() {
    for (const link of history.querySelectorAll('a')) {
      const hide = filter.value !== 'all' && filter.value !== link.dataset.group;
      // A background update can move a focused investigation out of the selection.
      if (hide && document.activeElement === link) filter.focus();
      link.hidden = hide;
    }
    byId('no-matches').hidden = !history.children.length || Boolean(history.querySelector('a:not([hidden])'));
  }

  function refresh() {
    clearTimeout(poll);
    history.textContent = 'Loading investigations...';
    byId('no-matches').hidden = true;
    const current = navigation;
    call(collection, data => {
      if (current !== navigation) return;
      history.replaceChildren();
      if (!data.investigations.length) {
        history.textContent = 'No investigations yet. Save a request to find it here later.';
      }
      filter.hidden = !data.investigations.length;
      const tracking = [];
      for (const row of data.investigations) {
        const link = node('a', '');
        link.href = '#investigation/' + row.investigation_id;
        link.dataset.group = group(row);
        link.append(node('strong', row.expression), node('small', status(row)), node('time', scope(row) + ' | ' + when(row)));
        history.append(link);
        if (inProgress(row)) tracking.push({ row, label: link.querySelector('small') });
      }
      filterHistory();
      // Update text in place to preserve focus on a history link.
      if (tracking.length) watch(collection, result => {
        for (const item of tracking) {
          const saved = result.investigations.find(entry => entry.investigation_id === item.row.investigation_id);
          if (!saved) return refresh();
          item.row = saved;
          item.label.textContent = status(saved);
          item.label.parentElement.dataset.group = group(saved);
        }
        filterHistory();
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

  // Keep saved prose as text. Only the checked source controls create links.
  function answerParagraphs(panel, answer) {
    for (const paragraph of answer.split(/\r?\n\s*\r?\n/)) {
      const text = paragraph
        .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gi, '$1')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1');
      if (text.trim()) panel.append(node('p', text));
    }
  }

  // Only application-owned components are mounted. Source text is inert even
  // when it resembles HTML, a command or a protocol handler.
  function evidenceLink(source) {
    const label = source.title;
    try {
      const url = new URL(source.url);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
        const link = node('a', label + ' | ' + url.hostname);
        link.href = url.href;
        link.referrerPolicy = 'no-referrer';
        link.rel = 'noopener noreferrer';
        link.target = '_blank';
        return link;
      }
    } catch {
      // Bibliographic text still identifies an edition without a usable URL.
    }
    return node('span', label);
  }

  function evidence(claim, sources) {
    const drawer = node('details', '');
    drawer.append(node('summary', 'Sources and dates'));
    for (const [label, keys] of [['Supports', claim.supporting], ['Counterevidence', claim.opposing]]) {
      if (!keys.length) continue;
      drawer.append(node('strong', label));
      const list = node('ul', '');
      const seen = new Set();
      for (const key of keys) {
        const source = sources[key];
        const signature = JSON.stringify(source);
        if (seen.has(signature)) continue;
        seen.add(signature);
        const item = node('li', '');
        item.append(evidenceLink(source));
        const types = { official: 'Official', independent: 'Independent', practitioner: 'Practitioner', media: 'Media' };
        const meta = [Object.hasOwn(types, source.family) && types[source.family],
          source.edition && !source.edition.startsWith('sha256:') && source.edition];
        if (source.published_at) meta.push('Published ' + source.published_at.slice(0, 10));
        meta.push('Checked ' + source.observed_at.slice(0, 10) + ' UTC');
        item.append(node('small', meta.filter(Boolean).join(' | ')));
        for (const limit of source.limitations) {
          item.append(node('small', limit === 'possibly_truncated' ? 'Only part of this source may have been available.' : limit));
        }
        list.append(item);
      }
      drawer.append(list);
    }
    return drawer;
  }

  function points(parent, title, entries) {
    if (!entries.length) return;
    if (title) parent.append(node('h4', title));
    const list = node('ul', '');
    for (const entry of entries) list.append(node('li', entry));
    parent.append(list);
  }

  function reactions(panel, row) {
    const result = row.outcome;
    const controls = node('div', '');
    const notice = node('small', '');
    notice.setAttribute('role', 'status');
    const current = navigation;
    controls.className = 'private-feedback';
    controls.append(node('strong', 'Did this help?'));
    for (const [key, label] of [['helpful', 'Yes'], ['unclear', 'Still unclear'], [null, 'Undo']]) {
      const button = node('button', label);
      button.type = 'button';
      button.dataset.vote = key || '';
      button.onclick = () => {
        const buttons = controls.querySelectorAll('button');
        for (const item of buttons) item.disabled = true;
        const data = { action: 'feedback', investigation_id: row.investigation_id,
          edition: result.edition, operation: crypto.randomUUID(), reaction: key };
        call(collection, saved => {
          if (current !== navigation || !panel.isConnected) return;
          // A new release or a rights change invalidates the mounted projection.
          if (JSON.stringify({ ...saved.outcome, reaction: result.reaction }) !== JSON.stringify(result)) {
            show(saved);
            return;
          }
          result.reaction = saved.outcome.reaction;
          reflect();
          notice.textContent = result.reaction ? 'Feedback saved.' : 'Feedback removed.';
          if (!key) buttons[0].focus();
        }, error => {
          if (current !== navigation || !panel.isConnected) return;
          if ([401, 403, 404, 409].includes(error.status)) {
            panel.replaceChildren(node('p', 'Reopen the investigation to check access to this version.'));
            return;
          }
          reflect();
          notice.textContent = 'Could not confirm feedback. Reopen to check your choice.';
        }, { method: 'POST', body: JSON.stringify(data) });
      };
      controls.append(button);
    }
    function reflect() {
      for (const b of controls.querySelectorAll('button')) {
        b.disabled = false;
        if (b.dataset.vote) b.setAttribute('aria-pressed', String(b.dataset.vote === result.reaction));
        else b.hidden = !result.reaction;
      }
    }
    reflect();
    panel.append(controls, notice);
  }

  function findingsPanel(row, prefix = 'current') {
    const outcome = row.outcome;
    const panel = node('section', '');
    panel.className = 'outcome';
    if (!['available', 'limited'].includes(outcome.availability)) {
      panel.append(node('p', outcome.availability === 'withheld' ?
        'The evidence cannot currently be displayed. Your saved request is still available.' :
        'The saved findings are unavailable. Reopen this investigation to check again.'));
      return panel;
    }
    const labels = { fact: 'Finding', inference: 'Interpretation', conditional_advice: 'Conditional guidance' };
    if (!['full', 'partial', 'unresolved'].includes(outcome.coverage)) throw new TypeError('Unknown coverage');
    const partial = outcome.coverage !== 'full' || outcome.availability === 'limited';
    panel.append(node('h3', partial ? 'What the evidence supports so far' : 'What we found'));
    if (outcome.availability === 'limited') {
      panel.append(node('p', 'Some evidence is unavailable for display. The findings below cover only part of your request.'));
    }
    if (outcome.answer) answerParagraphs(panel, outcome.answer);
    // Checks can include an unserved customer request in its original wording.
    points(panel, 'What remains unanswered', outcome.checks);
    if (outcome.checked_at) panel.append(node('small', 'Research concluded ' + outcome.checked_at.slice(0, 10) + ' UTC. This is a saved assessment.'));
    if (partial && !outcome.answer && !outcome.checks.length) panel.append(node('strong', 'Some parts of your question remain open.'));
    points(panel, 'Assumptions', outcome.assumptions);
    points(panel, 'Other interpretations', outcome.alternatives);
    points(panel, 'Risks', outcome.risks);
    points(panel, 'Questions for you', outcome.clarification);
    const entries = Object.entries(outcome.findings);
    const numbers = new Map(entries.map(([key], i) => [key, i + 1]));
    const topics = node('div', '');
    const coverage = { supported: 'Supported', restricted: 'Some evidence withheld',
      unresolved: 'Unresolved', partial: 'Partly answered' };
    for (const topic of outcome.questions) {
      const item = node('div', '');
      item.className = 'topic';
      if (!Object.hasOwn(coverage, topic.coverage)) throw new TypeError('Unrecognized coverage');
      item.append(node('strong', coverage[topic.coverage]), node('p', topic.objective.join(' ')));
      if (topic.gaps.length) {
        const open = node('details', '');
        open.open = true;
        open.append(node('summary', 'What still needs checking (' + topic.gaps.length + ')'));
        points(open, '', topic.gaps);
        item.append(open);
      }
      if (topic.claims.length && entries.length > 1) {
        const links = node('nav', '');
        links.className = 'references';
        links.setAttribute('aria-label', 'Findings for ' + topic.objective.join(' '));
        for (const ref of topic.claims) {
          const target = node('button', 'Finding ' + numbers.get(String(ref)));
          target.type = 'button';
          target.onclick = () => byId(prefix + '-finding-' + ref).focus();
          links.append(target);
        }
        item.append(links);
      }
      topics.append(item);
    }
    const claims = node('div', '');
    for (const [index, claim] of entries) {
      if (!Object.hasOwn(labels, claim.kind)) throw new TypeError('Unknown finding');
      const card = node('section', '');
      card.className = 'finding';
      card.id = prefix + '-finding-' + index;
      card.tabIndex = -1;
      card.append(node('strong', labels[claim.kind] + (entries.length > 1 ? ' ' + numbers.get(index) : '')), node('p', claim.statement));
      points(card, '', claim.qualifications);
      if (claim.premises.length) {
        const premises = node('nav', '');
        premises.append(node('small', 'Relies on'));
        for (const k of claim.premises) {
          const jump = node('button', 'Finding ' + numbers.get(String(k)));
          jump.type = 'button';
          jump.onclick = () => byId(prefix + '-finding-' + k).focus();
          premises.append(jump);
        }
        card.append(premises);
      }
      if (claim.opposing.length) card.append(node('strong', 'Counterevidence is available under Sources and dates.'));
      if (claim.supporting.length || claim.opposing.length) card.append(evidence(claim, outcome.citations));
      claims.append(card);
    }
    // A standalone fact can appear to answer a decision the checks left
    // open. Show the actual scope and gaps before any individual findings.
    // Keep the single checked finding with its qualifications and sources.
    // The open checks above still govern the scope of this partial answer.
    if (outcome.availability === 'available' && outcome.coverage === 'partial' &&
        !outcome.answer && entries.length === 1 && outcome.questions.length === 1 &&
        outcome.questions[0].claims.includes(Number(entries[0][0]))) {
      panel.append(claims, topics);
    } else {
      panel.append(topics, claims);
    }
    points(panel, 'Outside this investigation', outcome.exclusions);
    const dates = Object.values(outcome.citations);
    if (new Set(dates.map(item => item.observed_at)).size > 1) {
      const timeline = node('details', '');
      timeline.append(node('summary', 'When was each source checked?'));
      const table = node('table', '');
      table.append(node('caption', 'Evidence in order of inspection'));
      const header = node('tr', '');
      for (const title of ['Checked (UTC)', 'Source']) {
        const th = node('th', title);
        th.scope = 'col';
        header.append(th);
      }
      table.append(header);
      const ordered = new Map();
      for (const source of dates) ordered.set(JSON.stringify(source), source);
      for (const source of [...ordered.values()].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))) {
        const line = node('tr', '');
        const moment = node('time', new Date(source.observed_at).toISOString().slice(0, 16).replace('T', ' '));
        moment.dateTime = source.observed_at;
        const cell = node('td', '');
        cell.append(moment);
        line.append(cell, node('td', source.title));
        table.append(line);
      }
      timeline.append(table);
      panel.append(timeline);
    }
    const history = node('details', '');
    history.append(node('summary', 'Research history and scope'));
    const list = node('ol', '');
    for (const prior of outcome.history) {
      const saved = prior.created_at ? ' | saved ' + prior.created_at + ' UTC' : ' | earlier private assessment';
      list.append(node('li', 'Earlier result ' + prior.revision + ' | superseded' + saved));
    }
    list.append(node('li', (prefix === 'current' ? 'Current result ' : 'Result for prior scope ') + outcome.revision +
      (outcome.checked_at ? ' | research concluded ' + outcome.checked_at.slice(0, 10) + ' UTC' : '')));
    history.append(list);

    panel.append(history);
    if (prefix === 'current') {
      const clarify = node('details', '');
      clarify.append(node('summary', 'How can I check a finding?'),
        node('p', 'Read the qualifications below each finding. Open Sources and dates to inspect the references and any counterevidence. The date checked records an earlier inspection.'));
      panel.append(clarify);
      reactions(panel, row);
    }
    return panel;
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
    if (row.outcome) record.append(node('small', [scope(row), row.context].filter(Boolean).join(' | ')));
    if (row.outcome) {
      for (const turn of (row.turns || []).slice(1)) record.append(node('p', turn.expression));
      const last = (row.turns || []).filter(turn => turn.confirmed).at(-1);
      if (last) {
        for (const fact of last.facts || []) record.append(node('small', fact));
        for (const exclusion of last.exclusions || []) record.append(node('small', 'Excluded: ' + exclusion));
      }
    }
    const fields = node('dl', '');
    const metadata = [
      ['Technology', scope(row)],
      ['Catalogue revision', row.technology_id ? row.catalogue_revision : 'No selection'],
      ['Saved', when(row)],
      ['Investigation ID', row.investigation_id],
    ];
    if (row.relationships.length) metadata.push(['Relationship', row.relationships.join(', ')]);
    if (row.context) metadata.push(['Context', row.context]);
    for (const [name, value] of metadata) fields.append(node('dt', name), node('dd', value));
    if (row.outcome) {
      try {
        record.append(findingsPanel(row));
      } catch {
        record.append(node('p', 'Could not display this edition. Reopen your saved investigation to try again.'));
      }
      const context = node('details', '');
      context.append(node('summary', 'Original request and confirmed scope'), fields);
      conversation(context, row);
      record.append(context);
      if (context.querySelector('#refinement')) {
        const follow = node('button', 'Refine this request');
        follow.type = 'button';
        follow.onclick = () => {
          context.open = true;
          context.querySelector('#refinement').focus();
        };
        // Keep the existing command and confirmation controls on the adopted thread.
        record.append(node('small', 'Changing the question needs a new scope review.'), follow);
      }
    } else {
      record.append(fields);
      conversation(record, row);
    }
    for (const [position, previous] of (row.earlier_outcomes || []).entries()) {
      const earlier = node('details', '');
      earlier.append(node('summary', 'Previous scope: ' + previous.expression));
      try {
        earlier.append(findingsPanel(previous, 'past-' + position));
      } catch {
        earlier.append(node('p', 'This earlier version cannot be displayed.'));
      }
      record.append(earlier);
    }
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
      if (location.hash) focusHeading(byId('today'));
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
    const item = catalogue?.choices[choice.value];
    const submission = {
      expression: values.get('expression'), technology_id: item?.id ?? '', version: item?.version ?? '',
      ...(item ? { catalogue_revision: catalogue.catalogue_revision } : {}),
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
  byId('new-request').addEventListener('click', () => focusHeading(form));
  filter.addEventListener('change', filterHistory);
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
