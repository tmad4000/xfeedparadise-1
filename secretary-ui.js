// Extension-owned Later controls. Text-only metadata; no scoring, network, or DOM snapshots.
(function () {
  'use strict';
  const popup = !['x.com', 'twitter.com', 'news.google.com'].includes(location.hostname);
  const protectedRoute = () => !popup && /^\/(messages|i\/chat|i\/direct_messages)(\/|$)/.test(location.pathname);
  if (globalThis.xfpSecretaryUI) return;
  globalThis.xfpSecretaryUI = true;
  let snapshot, selected, panel, host, root, cue, message, list, form, settingsForm;
  let shown = new Set(), articles = new Map();
  const expandedGroups = new Set();
  let renderedSignature = '';
  const api = async (action, extra = {}) => {
    const response = await chrome.runtime.sendMessage({ type: 'XFP_SECRETARY', action,
      operationId: crypto.randomUUID(), ...extra });
    if (!response || response.error) throw Error(response?.error || 'Storage unavailable; item was not saved');
    return response;
  };
  function el(tag, text, parent, attrs = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent?.append(node); return node;
  }
  function button(text, parent, action) {
    const b = el('button', text, parent, { type: 'button' });
    b.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); Promise.resolve().then(action).catch(error => tell(error.message)); });
    return b;
  }
  const tell = text => { if (message && !panel.hidden) message.textContent = text; else notify(text); };
  const dateText = ms => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const whenText = ms => new Date(ms).toLocaleString([], Math.abs(ms - Date.now()) < 6 * 86400000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { dateStyle: 'medium', timeStyle: 'short' });
  const minutes = value => { const [h, m] = value.split(':').map(Number); return h * 60 + m; };
  const timeText = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  function input(label, type, parent, value = '') {
    const wrap = el('label', label, parent); const node = el('input', '', wrap, { type });
    if (type === 'checkbox') node.checked = value === true; else node.value = value;
    return node;
  }
  function current(item) { return snapshot?.items.find(i => i.id === item.id); }
  async function change(action, item, extra = {}) {
    await api(action, { url: item.canonicalUrl, expectedRevision: item.revision || 0, ...extra });
    await refresh();
  }
  const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  function tonight() { const d = new Date(); d.setHours(20, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); return +d; }
  // One click saves to the next review window; the time can be changed afterwards.
  function quickSave(item, record) {
    const live = record && record.status !== 'removed';
    return change('save', { ...item, revision: record?.revision || 0 }, { title: item.title, scheduleKind: 'review',
      importance: live ? record.importance === true : false, reason: live ? record.reason || '' : '', timeZone: zone() });
  }
  function open(item) {
    selected = item; form.hidden = !item; panel.hidden = false;
    if (item) {
      form.replaceChildren();
      el('h3', 'Later · ' + (item.title || 'Saved item'), form);
      let busy = false;
      // Every choice saves in one click. Extras below apply to whichever time is picked.
      const save = async (kind, when) => {
        if (busy) return; busy = true;
        try {
          const due = when();
          if (!Number.isFinite(due)) { tell('Choose a date and time first.'); return; }
          await change('save', item, { title: item.title, scheduleKind: kind, dueAtUtc: due,
            importance: important.checked, reason: reason.value,
            urgentRequested: urgent.checked, urgentReason: urgent.checked ? urgentReason.value : '', urgentUntil: urgent.checked ? localInput(deadline.value) : 0,
            timeZone: zone() });
          tell('Saved for ' + dateText(due) + '.');
          form.hidden = true; selected = null;
        } catch (error) { tell(error.message + ' · original remains visible.'); }
        finally { busy = false; }
      };
      const first = button('Next review · ' + whenText(XFPSecretary.nextReview(Date.now(), snapshot.config)), form, () => save('review', () => XFPSecretary.nextReview(Date.now(), snapshot.config)));
      button('Tonight · ' + whenText(tonight()), form, () => save('instant', tonight));
      const custom = input('Or pick a time', 'datetime-local', form);
      button('Set time', form, () => save('instant', () => localInput(custom.value)));
      const more = el('details', '', form); el('summary', 'More options', more);
      const important = input('Important to me', 'checkbox', more, item.importance);
      const reason = input('Why return to this?', 'text', more, item.reason || ''); reason.maxLength = 200;
      const urgent = input('Urgent — show during quiet hours until a deadline', 'checkbox', more);
      const urgentReason = input('Urgent reason', 'text', more); urgentReason.maxLength = 200;
      const deadline = input('Urgent deadline (within 24 hours)', 'datetime-local', more);
      function localInput(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
        if (!match) return NaN;
        return +XFPSecretary.localTime(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]) * 60 + Number(match[5]));
      }
      button('Cancel', form, () => { form.hidden = true; selected = null; });
      first.focus();
    }
    render();
  }
  function render() {
    if (!snapshot || !list) return;
    const names = allLists();
    if (!names.includes(listFilter)) listFilter='';
    const signature = JSON.stringify([snapshot.config, snapshot.items, listFilter]);
    if (signature === renderedSignature) return;
    renderedSignature = signature;
    const focusKey = root.activeElement?.dataset.focusKey;
    const oldAnchor = opener?.dataset.focusKey;
    const scroll = panel.scrollTop;
    list.replaceChildren();
    if (names.length) {
      const filter = el('select','',list,{'aria-label':'Filter by list'});
      filter.dataset.focusKey='lists';
      el('option','All lists',filter,{value:''});
      names.forEach(name=>el('option',name,filter,{value:name}));
      filter.value=listFilter;
      filter.onchange=()=>{listFilter=filter.value;render();};
    }
    const visible = snapshot.items.filter(i=>!listFilter || i.lists?.includes(listFilter));
    const ready = visible.filter(i => i.ready).sort((a, b) => Number(b.importance) - Number(a.importance) || a.dueAtUtc - b.dueAtUtc);
    const scheduled = visible.filter(i => i.status === 'scheduled' && !i.ready).sort((a, b) => a.dueAtUtc - b.dueAtUtc);
    const saved = visible.filter(i => i.status === 'saved');
    const totalReady = snapshot.items.filter(i=>i.ready).length;
    cue.textContent = totalReady ? 'Later · '+totalReady+' ready' : 'Later';
    el('p', ready.length + ' ready · ' + scheduled.length + ' scheduled · ' + saved.length + ' saved. Kept in this browser only; no push alerts.', list);
    for (const [title, items] of [['Ready', ready], ['Scheduled', scheduled], ['Saved', saved], ['Done', visible.filter(i => i.status === 'done')]]) {
      if (!items.length) continue;
      const group = el('section', '', list); el('h3', title + ' (' + items.length + ')', group);
      let count = 0;
      function row(item) {
        const row = el('div', '', group, { class: 'item' });
        el('a', (item.importance ? 'Important · ' : '') + (item.title || item.canonicalUrl), row, { href: item.canonicalUrl, target: '_blank', rel: 'noopener noreferrer' });
        el('p', (item.reason ? item.reason + ' · ' : '') + 'Target: ' + dateText(item.dueAtUtc), row);
        if (item.lists?.length) el('p',item.lists.join(' · '),row);
        if (item.status !== 'done') button('Done', row, () => change('done', item)).dataset.focusKey = item.id + ':done';
        const manage = button('Options',row,()=>options(item,manage));
        manage.dataset.focusKey = item.id + ':options';
        manage.setAttribute('aria-haspopup','dialog');
      }
      count = expandedGroups.has(title) ? items.length : 3; items.slice(0, count).forEach(row);
      if (items.length > count) {
        const more = button('View all ' + items.length, group, () => { items.slice(count).forEach(row); count = items.length; expandedGroups.add(title); more.remove(); });
      }
    }
    if (focusKey) {
      const target = [...list.querySelectorAll('[data-focus-key]')].find(node => node.dataset.focusKey === focusKey);
      (target || cue).focus({preventScroll:true});
    }
    panel.scrollTop = scroll;
    if (oldAnchor) {
      opener = [...list.querySelectorAll('[data-focus-key]')].find(node=>node.dataset.focusKey === oldAnchor);
      if (!opener) closeMenu(false);
      else opener.setAttribute('aria-expanded','true');
    }
  }
  async function refresh() {
    if (protectedRoute()) { teardown(); return; }
    if (!host || !enabled) return;
    const ticket = ++request;
    const result = await api('list');
    if (ticket !== request || !enabled || protectedRoute() || !host) return;
    snapshot = result;
    if (!popup && !articles.size) scan(document.body);
    render();
    if (selected && (current(selected)?.status === 'removed' || (selected.revision > 0 && !current(selected)))) {
      const focused = form.contains(root.activeElement); selected = null; form.replaceChildren(); form.hidden = true; tell('Item removed.'); if (focused) cue.focus();
    }
    const digest = document.querySelector('[data-xfp-secretary="digest"]');
    if (digest && digest.dataset.readySignature !== readySignature()) {
      const focused = digest.contains(document.activeElement); digest.remove();
      if (focused) cue?.focus();
    }
    for (const [article, item] of articles) {
      if (!article.isConnected) { detach(article); continue; }
      reconcile(article, item);
    }
  }
  function create() {
    if (protectedRoute() || host) return;
    host = el('div', '', popup ? document.body : document.documentElement, { 'data-xfp-secretary': 'owned' });
    root = host.attachShadow({ mode: popup ? 'open' : 'closed' });
    el('style', `
      :host{all:initial;color-scheme:${popup?'dark':'light dark'};font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:light-dark(#192830,#edf3fa);
        --surface:light-dark(#fff,#16212e);--line:light-dark(#dbe3e6,#364554);--muted:light-dark(#546572,#afbdcb);
        --active:light-dark(#006d59,#75dbc1);--wash:light-dark(#e8f6f2,#203f40)}
      *{box-sizing:border-box}
      [hidden]{display:none!important}
      button,input,select{font:inherit;color:inherit;min-height:32px}
      button,summary{cursor:pointer}
      button{border:0;background:none;padding:5px 8px;font-weight:550;font-size:13px;border-radius:8px;color:var(--active)}
      button:hover,button:focus-visible{background:var(--wash)}
      :focus-visible{outline:2px solid var(--active);outline-offset:1px}
      button:disabled{opacity:.6}a{color:inherit;display:block;overflow-wrap:anywhere;text-decoration:none;font-weight:550}
      a:hover{text-decoration:underline}
      label{display:block;margin:8px 0}
      input:not([type=checkbox]),select{display:block;width:100%;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px}
      input[type=checkbox]{accent-color:#008674;margin:0 8px 0 0}
      h2,h3{margin:8px 0;font-size:15px;overflow-wrap:anywhere}h2{font-size:18px}
      p,small{margin:5px 0;color:var(--muted);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
      .item{border-top:1px solid var(--line);padding:10px 0}
      .head,.creator,.choices label{display:flex;align-items:center;justify-content:space-between;gap:6px}
      .choices{overflow-y:auto;max-height:28vh}
      .choices label{justify-content:flex-start;overflow-wrap:anywhere;min-height:32px;margin:0}
      .creator{margin:8px 0}
      .creator input{min-width:0}
      .primary{background:var(--wash)}
      #cue,#panel,#options,#error{background:var(--surface);box-shadow:0 6px 26px #09152320,0 1px 4px #09152314;border:1px solid var(--line)}
      #cue{${popup?'margin:6px 16px':'position:fixed;bottom:14px;left:14px;z-index:2147483600'};border-radius:24px;padding-inline:14px}
      #panel{${popup?'margin:0 8px;width:calc(100% - 16px)':'position:fixed;bottom:64px;left:12px;z-index:2147483601;width:min(360px,calc(100vw - 24px))'};
        max-height:75vh;overflow:auto;overscroll-behavior:contain;border-radius:16px;padding:12px 14px}
      #panel summary{color:var(--muted);font-weight:550;margin:12px 0}
      #options{position:fixed;z-index:2147483645;inset:auto;margin:0;padding:10px 12px;width:min(263px,calc(100vw - 16px));max-height:80vh;overflow:auto;border-radius:16px;overscroll-behavior:contain}
      #options>button{display:block;text-align:left;width:100%}
      #options .head{border-bottom:1px solid var(--line);margin-bottom:5px;padding:0 0 6px 7px}
      #options .head button,#options .undo{color:var(--muted)}
      #options small{display:block;margin:0 8px 6px}
      #options .primary{text-align:center}
      #options [role=status]{color:light-dark(#ad2834,#ff9d9d)}
      #error{position:fixed;bottom:66px;left:12px;max-width:calc(100vw - 24px);padding:12px;z-index:2147483646;border-radius:12px}
      #error:empty{display:none}
      @media(pointer:coarse){button,input,select,.choices label{min-height:44px}#options{left:8px!important;bottom:8px;top:auto!important;width:calc(100vw - 16px);padding-bottom:max(10px,env(safe-area-inset-bottom))}}
    `, root);
    menu = el('section','',root,{id:'options',role:'dialog'}); menu.hidden = true;
    errorToast = el('div','',root,{id:'error',role:'status','aria-live':'polite'});
    menu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();closeMenu();}});
    root.addEventListener('pointerdown',e=>{ if(!menu.contains(e.target) && !opener?.contains(e.target)) closeMenu(false); });
    cue = button('Later', root, () => open()); cue.id = 'cue';
    panel = el('section', '', root, { id: 'panel', 'aria-label': 'Later review and scheduling' }); panel.hidden = !popup;
    const heading=el('div','',panel,{class:'head'});
    el('h2', 'Later', heading);
    button('Close', heading, () => { panel.hidden = true; cue.focus(); });
    panel.addEventListener('keydown', e => { if (e.key === 'Escape') { panel.hidden = true; cue.focus(); } });
    message = el('p', '', panel, { id: 'message', role: 'status', 'aria-live': 'polite' });
    form = el('form', '', panel); form.hidden = true; form.onsubmit = e=>e.preventDefault();
    if (!popup) button('Show ready in feed', panel, injectDigest);
    list = el('div', '', panel);
    const details = el('details', '', panel); el('summary', 'Delivery and quiet windows', details);
    settingsForm = el('form', '', details);
    const day = el('select', '', el('label', 'Delivery day', settingsForm));
    ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].forEach((name, i) => el('option', name, day, { value: String(i) }));
    const fields = {};
    for (const [key, label] of [['deliveryStart','Delivery begins'],['deliveryEnd','Delivery ends'],['quietStart','Focus begins'],['quietEnd','Focus ends'],['bedtime','Quiet before bed'],['wake','Morning resumes']]) fields[key] = input(label + ' (local)', 'time', settingsForm);
    el('button', 'Save windows', settingsForm, { type: 'submit' });
    settingsForm.onsubmit = async event => {
      event.preventDefault();
      try {
        const config = { deliveryDay: Number(day.value) };
        for (const [key, node] of Object.entries(fields)) config[key] = minutes(node.value);
        await api('settings', { config }); await refresh(); tell('Windows saved. Recurring review follows this device’s local time zone.');
      } catch (error) { tell(error.message); }
    };
    button('Export local queue', panel, () => {
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob); const a = el('a', 'Download queue export', panel, { href: url, download: 'paradise-later.json' }); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 30000);
    });
    if (popup) button('Delete all Later data', panel, async () => { if (confirm('Delete all Later items? This cannot be undone.')) { await api('clear'); await refresh(); } });
    const active = generation;
    refresh().then(() => {
      if (generation !== active || !snapshot) return;
      day.value = snapshot.config.deliveryDay;
      for (const [key,node] of Object.entries(fields)) node.value = timeText(snapshot.config[key]);
    }).catch(e => {if (generation === active) tell(e.message);});
  }
  function identity(article) {
    if (article.closest('[data-xfp-secretary]')) return null;
    const anchors = article.querySelectorAll('a[href]');
    for (const a of anchors) {
      try {
        const source = XFPSecretary.canonical(a.href);
        const title = (article.querySelector('[data-testid="tweetText"]') || article.querySelector('h3,h4') || a).textContent.trim().slice(0, 300);
        return { ...source, title };
      } catch {}
    }
    return null;
  }
  const allLists = () => [...new Set(snapshot.items.flatMap(i => i.lists || []))].sort((a,b) => a.localeCompare(b));
  let menu, opener, errorToast, listFilter = '', hideTimer;
  function closeMenu(restore = true) {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    opener?.setAttribute('aria-expanded', 'false');
    if (restore && opener?.isConnected) opener.focus({preventScroll:true});
    opener = null;
  }
  function notify(text) {
    if (!errorToast) return;
    errorToast.textContent = text;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (errorToast) errorToast.textContent = ''; }, 5500);
  }
  function placeMenu() {
    if (!opener?.isConnected) return closeMenu(false);
    const rect = opener.getBoundingClientRect();
    const x = Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,rect.right-menu.offsetWidth));
    const below = rect.bottom + 5;
    const y = below + menu.offsetHeight <= innerHeight-8 ? below : Math.max(8,rect.top-menu.offsetHeight-5);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
  }
  function options(item, anchor, article) {
    if (!current(item) || current(item).status === 'removed') return;
    if (opener === anchor) return closeMenu();
    closeMenu(false);
    opener = anchor;
    anchor.setAttribute('aria-expanded','true');
    menu.hidden = false;
    menu.dataset.id = item.id;
    menu.setAttribute('aria-label','Saved post');
    const heading = el('div','',menu,{class:'head'});
    el('strong',item.status === 'scheduled' ? 'Saved · ' + whenText(item.dueAtUtc) : 'Saved',heading);
    button('Close',heading,()=>closeMenu()).setAttribute('aria-label','Close options');
    const lists = button('Lists',menu,()=>chooseLists(item));
    if (item.lists?.length) el('small',item.lists.join(', '),menu);
    button('Change time',menu,()=>{ closeMenu(false); open(item); });
    if (article && item.status === 'scheduled' && !article.classList.contains('xfp-secretary-deferred')) {
      button('Hide now',menu,()=>{ closeMenu(); shown.delete(item.id); const ui=controls.get(article); if(ui) ui.justSaved=false; reconcile(article,item); });
    }
    if (!article && item.status === 'scheduled') button('Keep saved',menu,async()=>{
      await change('saved',item); closeMenu();
    });
    button(article ? 'Undo' : 'Remove',menu,async()=>{
      try { await change('remove',item); closeMenu(); }
      catch(error) { notify(error.message); }
    }).className='undo';
    placeMenu(); lists.focus({preventScroll:true});
  }
  function chooseLists(item) {
    menu.replaceChildren();
    menu.setAttribute('aria-label','Lists');
    const head = el('div','',menu,{class:'head'});
    el('strong','Lists',head);
    button('Cancel',head,()=>closeMenu());
    const choices = el('div','',menu,{class:'choices'});
    const boxes = new Map();
    function add(name,checked) {
      const label = el('label','',choices);
      const box = el('input','',label,{type:'checkbox'});
      box.checked = checked;
      el('span',name,label);
      boxes.set(name,box);
    }
    for (const name of allLists()) add(name,item.lists?.includes(name));
    const creator = el('form','',menu,{class:'creator'});
    const field = el('input','',creator,{type:'text',placeholder:'New list','aria-label':'New list',maxlength:'48'});
    el('button','Create',creator,{type:'submit'});
    creator.onsubmit = event => {
      event.preventDefault();
      const name = field.value.normalize('NFC').trim().replace(/\s+/g,' ');
      if (!name) { field.focus(); return; }
      const known = [...boxes.keys()].find(n=>n.toLowerCase()===name.toLowerCase());
      if (known) boxes.get(known).checked = true;
      else add(name,true);
      field.value = ''; placeMenu(); field.focus();
    };
    const problem = el('div','',menu,{role:'status'});
    const done = button('Done',menu,async()=>{
      if (field.value.trim()) creator.requestSubmit();
      const lists = [...boxes].filter(([,box])=>box.checked).map(([name])=>name);
      done.disabled = true;
      try { await change('lists',item,{lists}); if (done.isConnected) closeMenu(); }
      catch(error) {problem.textContent=error.message;done.disabled=false;}
    });
    done.className='primary';
    placeMenu(); (boxes.values().next().value || field).focus({preventScroll:true});
  }

  function darkBackground(node) {
    for (let p=node;p;p=p.parentElement) {
      const rgb=getComputedStyle(p).backgroundColor.match(/[\d.]+/g);
      if (rgb && rgb.length>=3 && (rgb.length<4 || Number(rgb[3])>.7)) return rgb[0]*.30+rgb[1]*.59+rgb[2]*.11<140;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }
  const controls = new WeakMap();
  function detach(article) {
    const owned = controls.get(article);
    if (owned && owned.row.contains(opener)) closeMenu(false);
    owned?.row.remove();
    controls.delete(article); articles.delete(article);
    article.classList.remove('xfp-secretary-deferred');
  }
  function makeControls(article, item) {
    const row = el('div','',article,{class:'xfps-row','data-xfp-secretary':'row','data-xfp-ui':'later'});
    row.toggleAttribute('data-dark',darkBackground(article));
    const due = el('span','',row,{class:'xfps-due'});
    const show = button('Show now',row,()=>{
      shown.add(item.id); reconcile(article,item); main.focus({preventScroll:true});
    });
    const main = el('button','',row,{type:'button',class:'xfps-main'});
    // Use the same button and icon box for every state, even while storage acknowledges a write.
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    for (const [k,v] of Object.entries({viewBox:'0 0 24 24','aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round'})) svg.setAttribute(k,v);
    const path = document.createElementNS(svg.namespaceURI,'path'); svg.append(path); main.append(svg);
    const label = el('span','',main);
    main.addEventListener('click',async event=>{
      event.preventDefault(); event.stopPropagation();
      const live=articles.get(article);
      if (main.hasAttribute('aria-disabled') || !live || identity(article)?.id !== item.id || !snapshot) return;
      const record = current(item);
      if (record?.status === 'scheduled' || record?.status === 'saved') return options(record,main,article);
      main.setAttribute('aria-disabled','true');
      try { await quickSave(live,record); }
      catch(error) { if (row.isConnected) notify(error.message + ' · Not saved'); }
      finally { main.removeAttribute('aria-disabled'); }
    });
    return {row,main,label,due,path,show};
  }
  function reconcile(article,item) {
    const actual = identity(article);
    if (actual?.id !== item.id) { detach(article); if (actual) attach(article); return; }
    const record = current(item);
    const scheduled = record?.status === 'scheduled';
    const saved = scheduled || record?.status === 'saved';
    let ui = controls.get(article);
    if (ui && ui.id !== item.id) {detach(article);ui=null;}
    // Defer at the next mount. A local or cross-tab save never collapses a mounted post.
    if (ui && !ui.scheduled && scheduled) ui.justSaved = true;
    if (ui && !scheduled) { ui.justSaved = false; shown.delete(item.id); }
    const collapsed = scheduled && !ui?.justSaved && !shown.has(item.id);
    if (!ui) {
      ui = {id:item.id,...makeControls(article,item)};
      controls.set(article,ui);
      articles.set(article,item);
    } else if (ui.row.parentNode !== article) article.append(ui.row);
    ui.scheduled = scheduled;
    const signature = JSON.stringify([record?.revision,record?.ready,record?.dueAtUtc,collapsed]);
    if (ui.signature === signature) return;
    ui.signature = signature;
    article.classList.toggle('xfp-secretary-deferred',collapsed);
    ui.show.hidden = ui.due.hidden = !collapsed;
    ui.due.textContent = collapsed ? (record.ready ? 'Ready · ' : 'Later · ') + whenText(record.dueAtUtc) : '';
    ui.label.textContent = saved ? 'Saved' : 'Later';
    ui.main.toggleAttribute('data-saved',saved);
    ui.main.title = saved ? 'Lists, time and undo' : 'Save for the next review';
    ui.path.setAttribute('d',saved ? 'M5 12l4 4L19 6' : 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2');
    if (saved) ui.main.setAttribute('aria-haspopup','dialog');
    else {ui.main.removeAttribute('aria-haspopup');ui.main.removeAttribute('aria-expanded');}
    if (!saved && opener===ui.main) closeMenu();
  }
  function attach(article) {
    if (!snapshot || protectedRoute() || !article.isConnected) return;
    const item = identity(article);
    if (!item) { detach(article); return; }
    articles.set(article, item); reconcile(article, item);
  }
  function scan(node) {
    if (node.nodeType !== 1 || node.closest('[data-xfp-secretary]')) return;
    if (node.matches('article')) attach(node);
    node.querySelectorAll('article').forEach(attach);
  }
  function readySignature() {
    return snapshot.items.filter(i => i.ready).map(i => i.id + ':' + i.revision).sort().join('|');
  }
  function injectDigest() {
    if (protectedRoute()) return;
    const first = document.querySelector('article');
    if (!first) { tell('No supported feed boundary. Use the Later panel links.'); return; }
    document.querySelector('[data-xfp-secretary="digest"]')?.remove();
    const shelf = document.createElement('section'); shelf.setAttribute('data-xfp-secretary', 'digest'); shelf.className = 'xfps-digest';
    el('h2', 'Your Later review', shelf);
    const ready = snapshot.items.filter(i => i.ready).sort((a,b) => Number(b.importance)-Number(a.importance) || a.dueAtUtc-b.dueAtUtc);
    if (!ready.length) { tell('No items ready in this window.'); return; }
    shelf.dataset.readySignature = readySignature();
    ready.slice(0,3).forEach(item => { el('a', (item.importance ? 'Important · ' : '') + (item.title || item.canonicalUrl), shelf, { href: item.canonicalUrl, target: '_blank', rel: 'noopener noreferrer' }); });
    button('Review all ' + ready.length, shelf, () => open());
    button('Dismiss digest', shelf, () => shelf.remove());
    first.before(shelf); tell('Review inserted above the feed. Opening a link does not mark it done.');
  }
  let enabled = false, generation = 0, request = 0, observer, poll, routeTimer, route;
  function teardown() {
    generation++; request++;
    closeMenu(false);
    clearTimeout(hideTimer);
    host?.remove(); host = root = panel = menu = list = cue = message = errorToast = null;
    renderedSignature = ''; selected = null; listFilter = '';
    document.querySelector('[data-xfp-secretary="digest"]')?.remove();
    for (const article of articles.keys()) detach(article);
    snapshot = null; shown.clear();
  }
  function outside(e) {
    if (e.target !== host && !opener?.contains(e.target)) closeMenu(false);
  }
  function onScroll(e) {
    if (e.target !== host && e.target !== menu) closeMenu(false);
  }
  function onVisible() { if (!document.hidden && host) refresh().catch(()=>{}); }
  function routeChanged() {
    if (route === location.pathname) return;
    route = location.pathname; teardown(); create();
  }
  function activate(value) {
    if (toggle) { toggle.checked = value; toggle.disabled = false; }
    if (enabled === value) return;
    enabled = value;
    if (!enabled) {
      observer?.disconnect(); clearInterval(poll); clearInterval(routeTimer);
      document.removeEventListener('visibilitychange',onVisible);
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('scroll',onScroll,true);
      window.removeEventListener('resize',placeMenu);
      teardown(); return;
    }
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('scroll',onScroll,true);
    window.addEventListener('resize',placeMenu);
    route = location.pathname;
    create();
    if (popup) return;
    observer = new MutationObserver(mutations => {
      routeChanged();
      if (!snapshot || protectedRoute()) return;
      const affected = new Set();
      for (const m of mutations) {
        if (m.target.closest?.('[data-xfp-secretary]')) continue;
        const owner = m.target.closest?.('article');
        if (owner) affected.add(owner);
        for (const node of m.addedNodes) scan(node);
        for (const node of m.removedNodes) {
          if (node.nodeType !== 1 || node.isConnected) continue;
          if (articles.has(node)) detach(node);
          node.querySelectorAll('article').forEach(a=>{if (articles.has(a)) detach(a);});
        }
      }
      for (const a of affected) if (a.isConnected) attach(a);
    });
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href']});
    document.addEventListener('visibilitychange',onVisible);
    routeTimer = setInterval(routeChanged,500);
    poll = setInterval(onVisible,60000);
  }
  const toggle = popup && document.getElementById('xfpLaterEnabled');
  const hint = popup && document.getElementById('xfpLaterHint');
  const pref = 'xfpLaterEnabled';
  let preferenceVersion = 0;
  if (toggle) toggle.onchange = async () => {
    toggle.disabled = true;
    try {
      await chrome.storage.local.set({[pref]:toggle.checked});
      activate(toggle.checked);
      hint.textContent = enabled ? 'Later is on. One click saves a post.' : 'Filtering only. Your saved items are kept.';
    } catch { toggle.checked=enabled; hint.textContent='Could not change Later. Try again.'; }
    finally {toggle.disabled=false;}
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[pref]) { preferenceVersion++; activate(changes[pref].newValue !== false); }
    if (enabled && changes[XFPSecretary.KEY] && host) refresh().catch(() => {});
  });
  async function start() {
    const version=preferenceVersion;
    const stored=await chrome.storage.local.get(pref);
    if (version===preferenceVersion) activate(stored[pref] !== false);
  }
  start().catch(()=>{if(hint) hint.textContent='Later settings unavailable. Reopen the extension.';});
})();
