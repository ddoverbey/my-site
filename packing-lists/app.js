'use strict';

const KEY = 'packing-lists.v1';
const icons = {
  squares:'<path d="M3.75 3.75h7.5v7.5h-7.5zM12.75 3.75h7.5v7.5h-7.5zM3.75 12.75h7.5v7.5h-7.5zM12.75 12.75h7.5v7.5h-7.5z"/>',
  plus:'<path d="M12 4.5v15m7.5-7.5h-15"/>',
  trash:'<path d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.96 51.96 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"/>',
  sparkles:'<path d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09l2.847.814-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.25 8.25l.452-1.58a2.5 2.5 0 0 1 1.717-1.717L22 4.5l-1.581-.452a2.5 2.5 0 0 1-1.717-1.717L18.25.75l-.452 1.581a2.5 2.5 0 0 1-1.717 1.717L14.5 4.5l1.581.453a2.5 2.5 0 0 1 1.717 1.717l.452 1.58Z"/>',
  undo:'<path d="m9 14.25-4.5-4.5L9 5.25M4.5 9.75h10.125a4.875 4.875 0 0 1 0 9.75H12"/>',
  redo:'<path d="m15 14.25 4.5-4.5L15 5.25m4.5 4.5H9.375a4.875 4.875 0 0 0 0 9.75H12"/>',
  moon:'<path d="M21.75 15.5A9.72 9.72 0 0 1 18 16.25a9.75 9.75 0 0 1-9.75-9.75c0-1.33.266-2.598.75-3.75a9.753 9.753 0 0 0-6 9c0 5.385 4.365 9.75 9.75 9.75a9.753 9.753 0 0 0 9-6Z"/>',
  sun:'<path d="M12 3v1.5m0 15V21m9-9h-1.5m-15 0H3m15.364-6.364-1.06 1.06M6.697 17.303l-1.06 1.06m12.727 0-1.06-1.06M6.697 6.697l-1.06-1.06M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z"/>',
  chevron:'<path d="m9 18 6-6-6-6"/>',
  star:'<path d="m11.48 3.5-2.32 4.7-5.19.75a.75.75 0 0 0-.42 1.28l3.75 3.65-.89 5.16a.75.75 0 0 0 1.09.79L12 17.4l4.64 2.43a.75.75 0 0 0 1.09-.79l-.89-5.16 3.75-3.65a.75.75 0 0 0-.42-1.28l-5.19-.75-2.32-4.7a.75.75 0 0 0-1.35 0Z"/>',
  folder:'<path d="M3.75 5.25a2.25 2.25 0 0 1 2.25-2.25h3.568c.597 0 1.17.237 1.591.659l1.182 1.182c.422.422.994.659 1.591.659H18a2.25 2.25 0 0 1 2.25 2.25v10.5A2.25 2.25 0 0 1 18 20.25H6a2.25 2.25 0 0 1-2.25-2.25V5.25Z"/>',
  flag:'<path d="M3.75 3v18m0-16.5c4.5-3 9 3 13.5 0v10.125c-4.5 3-9-3-13.5 0"/>',
  pencil:'<path d="m16.862 3.487 1.687-1.688a2.25 2.25 0 0 1 3.182 3.182L10.582 16.13a4.5 4.5 0 0 1-1.897 1.13L5.25 18.25l.99-3.435a4.5 4.5 0 0 1 1.13-1.897L16.862 3.487Zm0 0 3.182 3.182M18.75 13.5v4.75A2.75 2.75 0 0 1 16 21H5.75A2.75 2.75 0 0 1 3 18.25V8a2.75 2.75 0 0 1 2.75-2.75h4.75"/>',
  calendar:'<path d="M6.75 3v2.25m10.5-2.25v2.25M3.75 9h16.5M4.5 5.25h15a.75.75 0 0 1 .75.75v13.5a.75.75 0 0 1-.75.75h-15a.75.75 0 0 1-.75-.75V6a.75.75 0 0 1 .75-.75Z"/>',
  check:'<path d="m4.5 12.75 6 6 9-13.5"/>',
  x:'<path d="M6 18 18 6M6 6l12 12"/>',
  download:'<path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4.5 16.5v3a.75.75 0 0 0 .75.75h13.5a.75.75 0 0 0 .75-.75v-3"/>',
  upload:'<path d="M12 16.5v-12m0 0-4.5 4.5M12 4.5l4.5 4.5M4.5 16.5v3a.75.75 0 0 0 .75.75h13.5a.75.75 0 0 0 .75-.75v-3"/>',
  'arrow-right':'<path d="M4.5 12h15m0 0-6-6m6 6-6 6"/>',
  bag:'<path d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-19.5 0v5.625c0 1.036.84 1.875 1.875 1.875h15.75c1.036 0 1.875-.84 1.875-1.875V12.75m-19.5 0h19.5M9 9.75V6.375a3 3 0 0 1 6 0V9.75"/>'
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const item = (name, priority) => ({id:id(), name, priority, checked:false});
const section = (name, priority=4, color='#718c7c', necessary=false, names=[]) => ({id:id(), name, priority, color, necessary, items:names.map(n => item(n, priority)), children:[]});
const necessary = () => section('ABSOLUTELY NECESSARY', 1, '#e58d80', true);
const makeList = (name, color='#a8c990') => ({id:id(), name, color, date:'', resetDate:'', example:false, sections:[necessary()]});
const example = (name, color, essential, important, nice) => {
  const list = makeList(name, color);
  list.example = true;
  list.sections[0].items = ['Glasses or contacts','Phone','Wallet and ID','Phone charger','Medication'].map(n => item(n, 1));
  list.sections.push(section('Essentials', 2, '#d9b677', false, essential), section('Important', 3, '#8ebca0', false, important), section('Nice to Have', 4, '#a7b3b0', false, nice));
  return list;
};
const examples = () => [
  example('Moving to / from college','#d9b677',['Clothes and shoes','Toiletries','Bedding and towels','Important documents','Laundry supplies'],['Laptop and charger','School supplies','Kitchen basics','Room decorations'],['Books','Games','Musical instrument']),
  example('Long winter break','#b5a8d7',['Clothes for the weather','Toiletries','Retainer or personal care','Gifts'],['Laptop and charger','Study materials','Musical instrument'],['Books','Games','Favorite snacks']),
  example('3 day camping trip','#8ebca0',['Tent and stakes','Sleeping bag and pad','Water and food','Weather-appropriate clothes','First aid kit'],['Headlamp and batteries','Camp stove and fuel','Toiletries','Rain gear'],['Camp chair','Book','Games']),
  example('Weekend flight trip','#8fb9cb',['Travel documents','Clothes and underwear','Travel-size toiletries','Flight itinerary'],['Laptop or tablet','Headphones','Charging cable'],['Book','Snacks','Travel pillow']),
  example('2 week camping trip (by car)','#cb9f80',['Tent and stakes','Sleeping bag and pad','Water and food','Clothes and rain gear','First aid kit'],['Camp stove and fuel','Cooler','Headlamps and batteries','Cooking supplies','Maps'],['Camp chairs','Games','Camera']),
  example('2 week vacation','#c5a5bb',['Travel documents','Clothes and underwear','Toiletries','Booking information'],['Chargers and adapters','Weather-appropriate shoes','Sunglasses'],['Book','Camera','Swimwear'])
];

const $ = selector => document.querySelector(selector);
let state;
let undoStack = [], redoStack = [], hideChecked = false, activeId, dialogAction;
const itemDrafts = new Map();
let noticeTimer;
function notify(message) {
  const el = $('#notice'); el.textContent = message; el.classList.add('visible');
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => el.classList.remove('visible'), 5000);
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); window.packingSync?.localChanged(); return true; }
  catch (error) { notify('Could not save your lists on this device. Check your browser storage settings.'); console.error('Unable to save packing lists:', error); return false; }
}
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {lists:examples(), theme:'system'};
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.lists)) throw new Error('Invalid packing list data');
    return data;
  } catch (error) {
    console.error('Unable to load packing lists:', error);
    notify('Could not read saved lists. Your saved data has not been overwritten.');
    return null;
  }
}
const clone = value => JSON.parse(JSON.stringify(value));
const current = () => state.lists.find(l => l.id === activeId);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};
function walk(sections, callback, locked=false) {
  for (const s of sections) { const isLocked = locked || s.necessary; callback(s, isLocked); walk(s.children, callback, isLocked); }
}
function findSection(list, sectionId) {
  let found;
  walk(list.sections, (s, locked) => { if (s.id === sectionId) found = {section:s, locked}; });
  return found;
}
function findItem(list, itemId) {
  let found;
  walk(list.sections, (s, locked) => { const i = s.items.find(x => x.id === itemId); if (i) found = {item:i, section:s, locked}; });
  return found;
}
function expire() {
  let changed = false;
  for (const list of state.lists) {
    let hasChecked = false;
    if (list.date && list.date < today()) walk(list.sections, s => { if (s.items.some(i => i.checked)) hasChecked = true; });
    if (list.date && list.date < today() && (list.resetDate !== list.date || hasChecked)) {
      walk(list.sections, s => s.items.forEach(i => { i.checked = false; }));
      list.resetDate = list.date; changed = true;
    }
  }
  if (changed) {
    undoStack = []; redoStack = []; save();
    notify('A departure date passed. Its checkboxes have been reset for next time.');
  }
  return changed;
}
function mutate(fn, shouldRender=true) {
  expire();
  undoStack.push(clone(state)); if (undoStack.length > 100) undoStack.shift();
  redoStack = []; fn(); const saved = save();
  if (shouldRender) render();
  else { $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length; }
  return saved;
}
function history(from, to) {
  if (expire()) { render(); return; }
  if (!from.length) return;
  to.push(clone(state)); state = from.pop();
  if (!current()) activeId = state.lists[0]?.id;
  save(); render();
}
function setTheme() {
  let theme = state.theme;
  if (theme !== 'light' && theme !== 'dark') theme = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  $('#theme').innerHTML = svg(theme === 'dark' ? 'sun' : 'moon');
  $('#theme').title = `Theme: ${state.theme || 'system'} (click to change)`;
  $('#theme').setAttribute('aria-label', $('#theme').title);
}
function priority(p, type, target, locked, name) {
  const colors = ['','var(--red)','var(--yellow)','var(--green)','var(--white)'];
  const label = locked ? 'Priority 1, locked in Absolutely Necessary' : `Change priority for ${name}`;
  if (locked) return `<span class="priority" style="--priority:${colors[p]}" title="${esc(label)}" aria-label="${esc(label)}">${svg('flag')} P${p}</span>`;
  return `<label class="priority priority-control" style="--priority:${colors[p]}">${svg('flag')} P${p}<select data-action="priority" data-type="${type}" data-id="${target}" aria-label="${esc(label)}">${[1,2,3,4].map(value => `<option value="${value}" ${value === p ? 'selected':''}>P${value} — ${['','Red · absolutely necessary','Yellow · essential','Green · important','No color · nice to have'][value]}</option>`).join('')}</select></label>`;
}
function editableName(type, target, name, className) {
  return `<button type="button" class="inline-name ${className}" data-action="inline-edit" data-type="${type}" data-id="${target}" aria-label="Edit ${type} name: ${esc(name)}" title="Click to edit">${esc(name)}</button>`;
}
function counts(list) {
  let total=0, done=0;
  walk(list.sections, s => s.items.forEach(i => { total++; if (i.checked) done++; }));
  return {total, done};
}
function formatDate(value) {
  const [y,m,d] = value.split('-').map(Number);
  return new Date(y,m-1,d).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
}
function renderSection(s, locked=false, expired=false) {
  locked = locked || s.necessary;
  const visible = s.items.filter(i => !hideChecked || !i.checked);
  return `<section class="section" style="--section-color:${esc(s.color)}">
    <div class="section-header"><span class="section-icon">${svg(s.necessary ? 'star':'folder')}</span><div class="section-title"><h3>${editableName('section', s.id, s.name, '')}</h3><p>${s.necessary ? 'The things you can’t leave without' : `${s.items.length} ${s.items.length === 1 ? 'item' : 'items'} · default P${locked ? 1 : s.priority}`}</p></div>
    ${priority(locked ? 1 : s.priority, 'section', s.id, locked, s.name)}<div class="section-actions"><button class="icon-button" data-action="edit-section" data-id="${s.id}" aria-label="Edit ${esc(s.name)}" title="Edit section">${svg('pencil')}</button><button class="icon-button" data-action="delete-section" data-id="${s.id}" aria-label="Delete ${esc(s.name)}" title="Delete section">${svg('trash')}</button></div></div>
    <div class="items">${visible.map(i => `<div class="item ${i.checked ? 'done':''}"><input type="checkbox" data-action="check" data-id="${i.id}" aria-label="Pack ${esc(i.name)}" ${i.checked ? 'checked':''} ${expired ? 'disabled title="Set a new departure date to pack again"':''}>${editableName('item', i.id, i.name, 'item-name')}${priority(locked ? 1 : i.priority, 'item', i.id, locked, i.name)}<div class="item-actions"><button class="icon-button" data-action="edit-item" data-id="${i.id}" aria-label="Edit ${esc(i.name)}" title="Edit item">${svg('pencil')}</button><button class="icon-button" data-action="delete-item" data-id="${i.id}" aria-label="Delete ${esc(i.name)}" title="Delete item">${svg('trash')}</button></div></div>`).join('')}${!visible.length && s.items.length ? '<div class="empty-section">Checked items are hidden.</div>':''}
    <div class="quick-add"><span aria-hidden="true">${svg('plus')}</span><textarea rows="1" maxlength="150" data-quick-add="${s.id}" aria-label="Add item to ${esc(s.name)}" placeholder="Add an item…" title="Enter to add; Shift+Enter for a new line">${esc(itemDrafts.get(s.id) || '')}</textarea><button type="button" class="add-link" data-action="submit-item" data-id="${s.id}" aria-label="Add item to ${esc(s.name)}">Add</button></div><div class="quick-hint">Enter to add · Shift+Enter for a new line</div></div>
    <div class="section-footer"><button class="add-link" data-action="add-child" data-id="${s.id}">${svg('plus')} Add subsection</button></div>
    ${s.children.length ? `<div class="children">${s.children.map(child => renderSection(child, locked, expired)).join('')}</div>`:''}</section>`;
}
function render() {
  const focused = document.activeElement;
  const quickFocus = focused?.matches('[data-quick-add]') ? {id:focused.dataset.quickAdd, start:focused.selectionStart, end:focused.selectionEnd} : null;
  if (focused?.matches('[data-inline-type]')) finishInlineEdit(focused);
  const sectionIds = new Set();
  for (const list of state.lists) walk(list.sections, section => sectionIds.add(section.id));
  for (const key of itemDrafts.keys()) if (!sectionIds.has(key)) itemDrafts.delete(key);
  setTheme();
  $('#list-count').textContent = state.lists.length;
  $('#lists').innerHTML = state.lists.map(l => `<button class="list-tab ${l.id === activeId ? 'active':''}" data-action="select-list" data-id="${l.id}" style="--list-color:${esc(l.color)}" ${l.id === activeId ? 'aria-current="page"':''}><span class="dot"></span><span class="name">${esc(l.name)}</span>${l.example ? '<span class="eyebrow">EXAMPLE</span>':''}<span class="arrow">${svg('chevron')}</span></button>`).join('');
  $('#clear-examples').hidden = !state.lists.some(l => l.example);
  $('#export-list').disabled = !current();
  $('#export-all').disabled = !state.lists.length;
  $('#undo').disabled = !undoStack.length; $('#redo').disabled = !redoStack.length;
  const list = current();
  if (!list) {
    $('#content').innerHTML = `<div class="empty-state"><span class="empty-icon">${svg('bag')}</span><h2>Ready for your next adventure?</h2><p>Create a list and make packing a little easier.</p><button class="button primary" data-action="new-list">${svg('plus')} Create a list</button></div>`;
    return;
  }
  const {total, done} = counts(list), expired = !!list.date && list.date < today();
  $('#content').innerHTML = `<div class="intro"><div><div class="kicker">${list.example ? 'EXAMPLE PACKING LIST' : 'YOUR PACKING LIST'}</div><h1>${esc(list.name)}</h1><p class="subtitle">A little preparation goes a long way.</p></div><div class="intro-actions"><button class="outline-button" data-action="edit-list">${svg('pencil')} Edit list</button><button class="icon-button" data-action="delete-list" aria-label="Delete list" title="Delete list">${svg('trash')}</button></div></div>
    <div class="overview"><div class="overview-card"><div class="overview-top"><span class="overview-label">${svg('check')} Packing progress</span><span class="overview-value">${done} <span style="color:var(--faint);font-weight:400">/ ${total} packed</span></span></div><div class="progress"><span style="width:${total ? done/total*100 : 0}%"></span></div></div>
    <div class="overview-card"><div class="overview-top"><span class="overview-label">${svg('calendar')} Departure date</span><button class="date-button" data-action="edit-list">${list.date ? formatDate(list.date) : 'Set a date'}</button></div><p class="overview-note">${expired ? 'Reset complete. Set a new date to pack again.' : list.date ? 'Checks reset after this day, in your local time.' : 'Set a date to automatically reset checks.'}</p></div></div>
    <div class="section-bar"><h2>THE PACKING LIST</h2><div class="section-bar-actions"><label class="hide-toggle"><input type="checkbox" data-action="hide" ${hideChecked ? 'checked':''}> Hide packed</label><button class="button primary" data-action="add-section">${svg('plus')} Add section</button></div></div>
    ${list.sections.length ? list.sections.map(s => renderSection(s, false, expired)).join('') : '<div class="empty-section">No sections yet. Add one to start your list.</div>'}`;
  document.querySelectorAll('[data-quick-add]').forEach(resizeEditor);
  if (quickFocus) {
    const restored = document.querySelector(`[data-quick-add="${quickFocus.id}"]`);
    if (restored) { restored.focus({preventScroll:true}); restored.setSelectionRange(quickFocus.start, quickFocus.end); }
  }
}

function openDialog(title, eyebrow, body, submit, action, danger=false) {
  $('#dialog-title').textContent = title; $('#dialog-eyebrow').textContent = eyebrow;
  $('#dialog-body').innerHTML = body; $('#dialog-submit').textContent = submit;
  $('#dialog-submit').className = `button ${danger ? 'danger':'primary'}`;
  dialogAction = action; $('#dialog').showModal();
  const first = $('#dialog-body input:not([type=color]), #dialog-body select');
  if (first) first.focus();
}
const field = (label, name, value='', type='text', extra='') => `<label class="field">${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const priorityField = value => `<label class="field">Default priority<select name="priority">${[1,2,3,4].map(p => `<option value="${p}" ${p === value ? 'selected':''}>P${p} — ${['','Red · absolutely necessary','Yellow · essential','Green · important','No color · nice to have'][p]}</option>`).join('')}</select><span class="field-help">New items inherit this priority; you can change them individually.</span></label>`;
const itemPriorityField = value => priorityField(value).replace('Default priority','Priority').replace('<span class="field-help">New items inherit this priority; you can change them individually.</span>','');
function listDialog(list) {
  const creating = !list;
  openDialog(creating ? 'Create a list':'Edit list', 'PACKING LIST', field('List name','name',list?.name || '', 'text','required maxlength="100" placeholder="Where are you headed?"') + field('Outline color','color',list?.color || '#a8c990','color') + field('Departure date (optional)','date',list?.date || '', 'date', `min="${today()}"`) + '<p class="field-help">Checked items reset after 11:59 pm on this date, using your device’s local time. Leave blank for no automatic reset.</p>', creating ? 'Create list':'Save changes', data => {
    const name = data.get('name').trim(); if (!name) { notify('Please enter a list name.'); return false; }
    const date = data.get('date'); if (date && date < today()) { notify('Choose today or a future departure date.'); return false; }
    mutate(() => {
      if (creating) { const l = makeList(name, data.get('color')); l.date = date; state.lists.push(l); activeId = l.id; }
      else { list.name = name; list.color = data.get('color'); if (list.date !== date) list.resetDate = ''; list.date = date; }
    }); return true;
  });
}
function sectionDialog(sectionInfo, parentInfo) {
  const s = sectionInfo?.section, locked = sectionInfo?.locked || parentInfo?.locked;
  openDialog(s ? 'Edit section' : parentInfo ? 'Add subsection':'Add section', 'ORGANIZE YOUR LIST', field('Section name','name',s?.name || '', 'text','required maxlength="100" placeholder="e.g. Toiletries"') + field('Outline color','color',s?.color || '#718c7c','color') + (locked ? '<p class="field-help">Items in the Absolutely Necessary section always have priority 1.</p>' : priorityField(s?.priority || 4)), s ? 'Save changes':'Add section', data => {
    const name = data.get('name').trim(); if (!name) { notify('Please enter a section name.'); return false; }
    mutate(() => {
      if (s) { s.name = name; s.color = data.get('color'); if (!locked) s.priority = Number(data.get('priority')); }
      else { const newSection = section(name, locked ? 1 : Number(data.get('priority')), data.get('color')); (parentInfo ? parentInfo.section.children : current().sections).push(newSection); }
    }); return true;
  });
}
function itemDialog(sectionInfo, itemInfo) {
  const i = itemInfo?.item, locked = sectionInfo.locked;
  openDialog(i ? 'Edit item':'Add item', sectionInfo.section.name, field('Item name','name',i?.name || '', 'text','required maxlength="150" placeholder="What do you need to pack?"') + (locked ? '<p class="field-help">This item is always priority 1.</p>' : itemPriorityField(i?.priority || sectionInfo.section.priority)), i ? 'Save changes':'Add item', data => {
    const name = data.get('name').trim(); if (!name) { notify('Please enter an item name.'); return false; }
    mutate(() => { if (i) { i.name = name; if (!locked) i.priority = Number(data.get('priority')); } else sectionInfo.section.items.push(item(name, locked ? 1 : Number(data.get('priority')))); }); return true;
  });
}
function confirmDialog(title, copy, action) {
  openDialog(title, 'PLEASE CONFIRM', `<p class="dialog-copy">${esc(copy)}</p>`, 'Delete', () => { mutate(action); return true; }, true);
}
function removeSection(sections, sectionId) {
  const index = sections.findIndex(s => s.id === sectionId);
  if (index !== -1) { sections.splice(index, 1); return true; }
  return sections.some(s => removeSection(s.children, sectionId));
}
function submitQuickItem(sectionId) {
  const info = findSection(current(), sectionId);
  const text = (itemDrafts.get(sectionId) || '').trim();
  if (!info || !text) { notify('Type an item before adding it.'); return; }
  itemDrafts.delete(sectionId);
  mutate(() => { info.section.items.push(item(text, info.locked ? 1 : info.section.priority)); });
  const input = document.querySelector(`[data-quick-add="${sectionId}"]`);
  if (input) input.focus();
}
function resizeEditor(input) {
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}
function startInlineEdit(button) {
  const type = button.dataset.type, target = button.dataset.id;
  const input = document.createElement('textarea');
  input.className = `inline-editor ${type === 'item' ? 'item-name' : ''}`;
  input.rows = 1; input.maxLength = type === 'item' ? 150 : 100;
  input.value = button.textContent;
  input.setAttribute('aria-label', `Edit ${type} name`);
  input.dataset.inlineType = type; input.dataset.id = target;
  button.replaceWith(input); resizeEditor(input); input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
function finishInlineEdit(input, cancel=false) {
  if (!input.isConnected) return;
  const type = input.dataset.inlineType;
  const info = type === 'item' ? findItem(current(), input.dataset.id) : findSection(current(), input.dataset.id);
  if (!info) return;
  const object = type === 'item' ? info.item : info.section;
  const name = input.value.trim();
  if (!cancel && !name) notify('A name cannot be empty. The previous name was kept.');
  if (!cancel && name && name !== object.name) mutate(() => { object.name = name; }, false);
  const container = document.createElement('span');
  container.innerHTML = editableName(type, input.dataset.id, object.name, type === 'item' ? 'item-name' : '');
  input.replaceWith(container.firstElementChild);
  const prioritySelect = document.querySelector(`[data-action="priority"][data-type="${type}"][data-id="${input.dataset.id}"]`);
  if (prioritySelect) prioritySelect.setAttribute('aria-label', `Change priority for ${object.name}`);
  if (type === 'item') {
    const checkbox = document.querySelector(`[data-action="check"][data-id="${input.dataset.id}"]`);
    if (checkbox) checkbox.setAttribute('aria-label', `Pack ${object.name}`);
  } else {
    const quickAdd = document.querySelector(`[data-quick-add="${input.dataset.id}"]`);
    const addButton = document.querySelector(`[data-action="submit-item"][data-id="${input.dataset.id}"]`);
    if (quickAdd) quickAdd.setAttribute('aria-label', `Add item to ${object.name}`);
    if (addButton) addButton.setAttribute('aria-label', `Add item to ${object.name}`);
  }
}
function downloadLists(lists, filename) {
  if (expire()) render();
  try {
    const data = {app:'packing-lists', version:1, exportedAt:new Date().toISOString(), lists};
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url; link.download = filename; document.body.appendChild(link);
    link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    console.error('Unable to download packing lists:', error);
    notify('Could not download the backup. Please try again.');
  }
}
function readBackup(data, preserveIds=false) {
  const invalid = () => { throw new Error('Invalid packing list backup'); };
  const validName = value => typeof value === 'string' && value.trim().length > 0;
  const validColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const validPriority = value => Number.isInteger(value) && value >= 1 && value <= 4;
  const validDate = value => {
    if (value === '') return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!data || data.app !== 'packing-lists' || data.version !== 1 || !Array.isArray(data.lists) || (!preserveIds && !data.lists.length)) invalid();
  const seen = new Set();
  function readId(source) {
    if (!preserveIds) return id();
    if (typeof source.id !== 'string' || !/^[a-z0-9-]+$/i.test(source.id) || seen.has(source.id)) invalid();
    seen.add(source.id); return source.id;
  }
  function readSection(source, locked=false) {
    if (!source || !validName(source.name) || !validColor(source.color) || !validPriority(source.priority) || typeof source.necessary !== 'boolean' || !Array.isArray(source.items) || !Array.isArray(source.children)) invalid();
    locked = locked || source.necessary;
    const result = section(source.name, locked ? 1 : source.priority, source.color, source.necessary);
    result.id = readId(source);
    result.items = source.items.map(sourceItem => {
      if (!sourceItem || !validName(sourceItem.name) || !validPriority(sourceItem.priority) || typeof sourceItem.checked !== 'boolean') invalid();
      return {...item(sourceItem.name, locked ? 1 : sourceItem.priority), id:readId(sourceItem), checked:sourceItem.checked};
    });
    result.children = source.children.map(child => readSection(child, locked));
    return result;
  }
  return data.lists.map(source => {
    if (!source || !validName(source.name) || !validColor(source.color) || !validDate(source.date) || !validDate(source.resetDate) || typeof source.example !== 'boolean' || !Array.isArray(source.sections)) invalid();
    const result = {id:readId(source), name:source.name, color:source.color, date:source.date, resetDate:source.resetDate, example:source.example, sections:source.sections.map(s => readSection(s))};
    if (!preserveIds && result.date && result.date < today()) {
      walk(result.sections, s => s.items.forEach(i => { i.checked = false; }));
      result.resetDate = result.date;
    }
    return result;
  });
}
document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]'); if (!button || !state) return;
  const action = button.dataset.action, target = button.dataset.id, list = current();
  if (action === 'select-list') { activeId = target; render(); return; }
  if (action === 'new-list') { listDialog(); return; }
  if (!list) return;
  if (action === 'edit-list') listDialog(list);
  else if (action === 'delete-list') confirmDialog('Delete this list?', `“${list.name}” and all its sections and items will be removed. You can undo this.`, () => { state.lists = state.lists.filter(l => l.id !== list.id); activeId = state.lists[0]?.id; });
  else if (action === 'add-section') sectionDialog();
  else if (action === 'add-child') sectionDialog(null, findSection(list, target));
  else if (action === 'inline-edit') startInlineEdit(button);
  else if (action === 'submit-item') submitQuickItem(target);
  else if (action === 'edit-section') sectionDialog(findSection(list, target));
  else if (action === 'delete-section') { const s = findSection(list, target).section; confirmDialog('Delete this section?', `“${s.name}” and everything inside it will be removed. You can undo this.`, () => removeSection(list.sections, target)); }
  else if (action === 'add-item') itemDialog(findSection(list, target));
  else if (action === 'edit-item') { const info = findItem(list, target); itemDialog({section:info.section, locked:info.locked}, info); }
  else if (action === 'delete-item') { const info = findItem(list, target); mutate(() => { info.section.items = info.section.items.filter(i => i.id !== target); }); }
});
document.addEventListener('input', event => {
  if (event.target.matches('[data-quick-add]')) itemDrafts.set(event.target.dataset.quickAdd, event.target.value);
  if (event.target.matches('[data-quick-add], [data-inline-type]')) resizeEditor(event.target);
});
document.addEventListener('keydown', event => {
  const input = event.target;
  if (event.isComposing || event.keyCode === 229) return;
  if (input.matches('[data-quick-add]') && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault(); submitQuickItem(input.dataset.quickAdd);
  } else if (input.matches('[data-inline-type]')) {
    if (event.key === 'Escape') { event.preventDefault(); finishInlineEdit(input, true); }
    else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); input.blur(); }
  }
});
document.addEventListener('focusout', event => {
  if (event.target.matches('[data-inline-type]')) finishInlineEdit(event.target);
});
document.addEventListener('change', event => {
  if (!state) return;
  const action = event.target.dataset.action;
  if (action === 'hide') { hideChecked = event.target.checked; render(); }
  if (action === 'priority') {
    const info = event.target.dataset.type === 'item' ? findItem(current(), event.target.dataset.id) : findSection(current(), event.target.dataset.id);
    const value = Number(event.target.value);
    if (!info || info.locked || !Number.isInteger(value) || value < 1 || value > 4) { notify('This priority cannot be changed.'); render(); return; }
    mutate(() => { (event.target.dataset.type === 'item' ? info.item : info.section).priority = value; });
  }
  if (action === 'check') {
    const list = current();
    if (expire() || (list.date && list.date < today())) { render(); notify('Set a new departure date or clear it before packing again.'); return; }
    const info = findItem(list, event.target.dataset.id);
    mutate(() => { info.item.checked = event.target.checked; });
  }
});
$('#new-list').addEventListener('click', () => listDialog());
$('#new-list-small').addEventListener('click', () => listDialog());
$('#clear-examples').addEventListener('click', () => confirmDialog('Clear all examples?', 'This removes all six example lists, including any edits you made to them. Your own lists will stay. You can undo this.', () => { state.lists = state.lists.filter(l => !l.example); if (!current()) activeId = state.lists[0]?.id; }));
$('#undo').addEventListener('click', () => history(undoStack, redoStack));
$('#redo').addEventListener('click', () => history(redoStack, undoStack));
$('#theme').addEventListener('click', () => { const theme = state.theme || 'system'; mutate(() => { state.theme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'; }); });
$('#export-list').addEventListener('click', () => {
  const list = current();
  if (list) downloadLists([list], `packing-list-${today()}.json`);
});
$('#export-all').addEventListener('click', () => downloadLists(state.lists, `packing-lists-${today()}.json`));
$('#import-button').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  let lists;
  try {
    lists = readBackup(JSON.parse(await file.text()));
  } catch (error) {
    console.error('Unable to import packing lists:', error);
    notify('Could not import this file. Choose a valid Packing Lists JSON backup.');
    return;
  }
  const saved = mutate(() => { state.lists.push(...lists); activeId = lists[0].id; });
  if (saved) notify(`Imported ${lists.length} list${lists.length === 1 ? '' : 's'}. Past departure dates have been reset.`);
});
$('#dialog-close').addEventListener('click', () => $('#dialog').close());
$('#dialog-cancel').addEventListener('click', () => $('#dialog').close());
$('#dialog-form').addEventListener('submit', event => { event.preventDefault(); if (dialogAction(new FormData(event.currentTarget)) !== false) $('#dialog').close(); });
window.addEventListener('storage', event => { if (event.key === KEY) { const loaded = load(); if (loaded) { const wasEditing = $('#dialog').open; if (wasEditing) $('#dialog').close(); state = loaded; undoStack = []; redoStack = []; if (!current()) activeId = state.lists[0]?.id; expire(); render(); notify(wasEditing ? 'Lists changed in another tab. Reopen the editor to make your changes.' : 'Lists updated from another tab.'); } } });
window.addEventListener('focus', () => { if (state && expire()) render(); });
window.addEventListener('beforeunload', event => {
  if ([...itemDrafts.values()].some(value => value.trim()) || document.querySelector('[data-inline-type]')) {
    event.preventDefault(); event.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && state && expire()) render(); });
if (typeof matchMedia === 'function') { const media = matchMedia('(prefers-color-scheme: light)'); if (media.addEventListener) media.addEventListener('change', () => { if (state && (!state.theme || state.theme === 'system')) setTheme(); }); }
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = svg(el.dataset.icon); });
function scheduleMidnight() {
  const next = new Date();
  next.setHours(24, 0, 0, 0);
  setTimeout(() => { if (expire()) render(); scheduleMidnight(); }, next.getTime() - Date.now() + 50);
}
window.packingApp = {
  available: () => !!state,
  getLists: () => clone(state.lists),
  validateLists: lists => readBackup({app:'packing-lists', version:1, lists}, true),
  persist: () => {
    try { return localStorage.getItem(KEY) === JSON.stringify(state) || save(); }
    catch (error) { console.error('Unable to access packing list storage:', error); notify('Could not access storage on this device.'); return false; }
  },
  hasOnlyExamples: () => {
    const stripIds = (value) => {
      if (Array.isArray(value)) return value.map(stripIds);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'id').map(([key, child]) => [key, stripIds(child)]));
      return value;
    };
    return JSON.stringify(stripIds(state.lists)) === JSON.stringify(stripIds(examples()));
  },
  replaceLists: lists => {
    state.lists = clone(lists);
    undoStack = []; redoStack = [];
    if (!current()) activeId = state.lists[0]?.id;
    const saved = save(); expire(); render(); return saved;
  },
  backup: () => downloadLists(state.lists, `packing-lists-${today()}.json`),
  isEditing: () => $('#dialog').open || !!document.querySelector('[data-inline-type]') || [...itemDrafts.values()].some(value => value.trim())
};
state = load();
if (state) { activeId = state.lists[0]?.id; expire(); render(); scheduleMidnight(); setInterval(() => { if (expire()) render(); }, 30000); }
else { document.querySelectorAll('button').forEach(button => { button.disabled = true; }); $('#content').innerHTML = '<div class="empty-state"><h2>Lists could not be loaded</h2><p>Check your browser storage settings and reload the page.</p></div>'; }
