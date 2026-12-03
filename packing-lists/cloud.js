'use strict';

(() => {
  const config = window.PACKING_SUPABASE;
  const app = window.packingApp;
  const sessionKey = 'packing-lists.session.v1';
  const baseKey = 'packing-lists.sync-base.v1';
  const $ = selector => document.querySelector(selector);
  let session = null, base = null, busy = false, timer = null, paused = false, cancelConflict = null;
  let generation = 0;
  if (!app.available()) {
    $('#sync-status').textContent = 'Cloud sync is unavailable because local lists could not be loaded.';
    $('#sync-status').classList.add('error');
    return;
  }

  function status(message, error=false) {
    const el = $('#sync-status');
    el.textContent = message;
    el.classList.toggle('error', error);
  }
  function accountUI() {
    $('#account-button').textContent = session ? 'Account' : 'Sign in';
    $('#account-title').textContent = session ? 'Your account' : 'Sign in';
    $('#account-signed-out').hidden = !!session;
    $('#account-signed-in').hidden = !session;
    $('#account-email').textContent = session ? `Signed in as ${session.user.email}` : '';
  }
  function persistSession(value) {
    if (value) localStorage.setItem(sessionKey, JSON.stringify(value));
    else localStorage.removeItem(sessionKey);
    session = value;
    accountUI();
  }
  function persistBase(value) {
    localStorage.setItem(baseKey, JSON.stringify(value));
    base = value;
  }
  const {equal, merge} = window.PackingMerge;
  async function request(path, options={}, retry=true) {
    const headers = {'apikey':config.anonKey, 'Content-Type':'application/json', ...options.headers};
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response;
    try { response = await fetch(config.url + path, {...options, headers, signal:controller.signal}); }
    finally { clearTimeout(timeout); }
    if (response.status === 401 && retry && session?.refresh_token) {
      await refresh();
      return request(path, options, false);
    }
    let data;
    const text = await response.text();
    try { data = text ? JSON.parse(text) : null; }
    catch { throw new Error('The server returned an invalid response.'); }
    if (!response.ok) throw new Error(data?.error_description || data?.message || data?.msg || `Server error ${response.status}`);
    return data;
  }
  async function refresh() {
    const previous = session;
    if (!previous?.refresh_token) throw new Error('Your session expired. Please sign in again.');
    const data = await request('/auth/v1/token?grant_type=refresh_token', {method:'POST', body:JSON.stringify({refresh_token:previous.refresh_token})}, false);
    if (!data?.access_token || !data?.refresh_token || !data?.user?.id) throw new Error('Your session could not be refreshed. Please sign in again.');
    if (session !== previous) throw new Error('The account changed during refresh.');
    persistSession(data);
  }
  async function getCloud() {
    const rows = await request(`/rest/v1/packing_list_collections?user_id=eq.${encodeURIComponent(session.user.id)}&select=lists,revision`);
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('Invalid cloud collection response.');
    if (!rows.length) return {revision:0, lists:[]};
    if (!Number.isSafeInteger(rows[0].revision) || rows[0].revision < 1) throw new Error('Invalid cloud revision.');
    return {revision:rows[0].revision, lists:app.validateLists(rows[0].lists)};
  }
  async function writeCloud(revision, lists) {
    const result = await request('/rest/v1/rpc/save_packing_list_collection', {
      method:'POST', body:JSON.stringify({expected_revision:revision, new_lists:lists})
    });
    if (result !== null && (!Number.isSafeInteger(result) || result <= revision)) throw new Error('Invalid cloud save response.');
    return result;
  }
  function schedule(delay=400) {
    if (!session || paused) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }
  function chooseVersion(message) {
    return new Promise(resolve => {
      const dialog = $('#conflict-dialog');
      $('#conflict-message').textContent = message;
      const finish = choice => {
        $('#conflict-cloud').removeEventListener('click', cloud);
        $('#conflict-local').removeEventListener('click', local);
        dialog.removeEventListener('cancel', cancel);
        cancelConflict = null;
        dialog.close(); resolve(choice);
      };
      const cloud = () => finish('cloud'), local = () => finish('local');
      const cancel = event => { event.preventDefault(); finish(null); };
      $('#conflict-cloud').addEventListener('click', cloud);
      $('#conflict-local').addEventListener('click', local);
      dialog.addEventListener('cancel', cancel);
      cancelConflict = () => finish(null);
      dialog.showModal();
    });
  }
  async function sync() {
    if (!session || busy || paused) return;
    if (app.isEditing() || $('#account-dialog').open) { schedule(1000); return; }
    busy = true;
    const run = generation, uid = session.user.id;
    status('Syncing…');
    try {
      const remote = await getCloud();
      if (run !== generation) return;
      if (app.isEditing() || $('#account-dialog').open) { schedule(1000); return; }
      let local = app.getLists();
      const ownBase = base?.userId === uid ? base : null;
      if (ownBase?.revision > 0 && remote.revision === 0) throw new Error('The saved cloud collection is missing. Download a local backup and check your account.');
      let merged;
      if (!ownBase && remote.revision) {
        if (app.hasOnlyExamples() || equal(local, remote.lists)) merged = remote.lists;
        else {
          const choice = await chooseVersion('This device has changes and this account already has cloud lists. Choose which collection to keep.');
          if (run !== generation) return;
          if (!choice) { paused = true; status('Sync paused. Open Account and choose Sync now to resolve.', true); return; }
          merged = choice === 'cloud' ? remote.lists : app.getLists();
        }
      } else if (ownBase) {
        try { merged = merge(ownBase.lists, local, remote.lists); }
        catch (error) {
          if (error.message !== 'conflict') throw error;
          const choice = await chooseVersion('This device and the cloud changed the same content in different ways. Choose which collection to keep.');
          if (run !== generation) return;
          if (!choice) { paused = true; status('Sync paused. Open Account and choose Sync now to resolve.', true); return; }
          merged = choice === 'cloud' ? remote.lists : app.getLists();
          local = app.getLists();
        }
      } else merged = local;

      if (app.isEditing() || !equal(local, app.getLists())) { schedule(200); return; }
      let revision = remote.revision;
      if (!equal(merged, remote.lists) || remote.revision === 0) {
        revision = await writeCloud(remote.revision, merged);
        if (run !== generation) return;
        if (revision === null) { schedule(200); return; }
      }
      if (app.isEditing() || $('#account-dialog').open || !equal(local, app.getLists())) { schedule(200); return; }
      if (!equal(local, merged) ? !app.replaceLists(merged) : !app.persist()) throw new Error('Could not save the synced lists to this device.');
      persistBase({userId:uid, revision, lists:merged});
      status('All changes synced');
      if (!equal(app.getLists(), base.lists)) schedule(200);
      else schedule(3000);
    } catch (error) {
      if (run !== generation) return;
      console.error('Packing list sync failed:', error);
      status(`Sync failed: ${error.message}. Your local lists are still available; retrying.`, true);
      schedule(8000);
    } finally { busy = false; }
  }

  async function authenticate(signup) {
    const form = $('#account-form');
    if (!form.reportValidity()) return;
    const values = new FormData(form);
    const errorEl = $('#account-error');
    errorEl.textContent = '';
    const buttons = form.querySelectorAll('button');
    buttons.forEach(button => { button.disabled = true; });
    try {
      const path = signup ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
      const result = await request(path, {method:'POST', body:JSON.stringify({email:values.get('email').trim(), password:values.get('password')})}, false);
      const next = result?.session || result;
      if (!next?.access_token || !next?.refresh_token || !next?.user?.id) {
        if (signup && (result?.user || result?.id)) { errorEl.textContent = 'Check your email to confirm your account, then sign in.'; return; }
        throw new Error('Sign-in did not return a session.');
      }
      persistSession(next);
      generation++; paused = false;
      form.reset(); $('#account-dialog').close();
      status('Connecting to your cloud lists…'); schedule(0);
    } catch (error) { errorEl.textContent = error.message; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }
  $('#account-button').addEventListener('click', () => { $('#account-error').textContent = ''; accountUI(); $('#account-dialog').showModal(); });
  $('#account-close').addEventListener('click', () => $('#account-dialog').close());
  $('#account-form').addEventListener('submit', event => { event.preventDefault(); authenticate(false); });
  $('#account-signup').addEventListener('click', () => authenticate(true));
  $('#sync-now').addEventListener('click', () => { paused = false; $('#account-dialog').close(); schedule(0); });
  $('#conflict-backup').addEventListener('click', () => app.backup());
  $('#sign-out').addEventListener('click', async () => {
    if ((!base || base.userId !== session.user.id || !equal(base.lists, app.getLists())) && !window.confirm('Some local changes may not be synced. Sign out anyway? Your lists will remain on this device.')) return;
    const old = session;
    generation++; clearTimeout(timer); paused = false;
    let remoteError = false;
    try { await request('/auth/v1/logout', {method:'POST'}, false); }
    catch (error) { remoteError = true; console.error('Remote sign-out failed:', error); }
    if (session === old) {
      try { persistSession(null); }
      catch (error) { status(`Could not remove the saved session: ${error.message}`, true); return; }
      $('#account-dialog').close();
      status(remoteError ? 'Signed out on this device, but server sign-out failed.' : 'Not signed in · Lists stay on this device', remoteError);
    }
  });
  window.addEventListener('online', () => schedule(0));
  window.addEventListener('focus', () => schedule(0));
  window.addEventListener('storage', event => {
    if (event.key === 'packing-lists.v1') schedule(200);
    if (event.key === sessionKey) {
      generation++; clearTimeout(timer); paused = false;
      if (cancelConflict) cancelConflict();
      try {
        const next = event.newValue ? JSON.parse(event.newValue) : null;
        if (next && (!next.access_token || !next.refresh_token || !next.user?.id)) throw new Error('Invalid account session.');
        session = next; accountUI();
        if (session) { status('Connecting to your cloud lists…'); schedule(0); }
        else status('Not signed in · Lists stay on this device');
      } catch (error) { session = null; accountUI(); status(`Unable to update account: ${error.message}`, true); }
    }
  });
  $('#dialog').addEventListener('close', () => schedule(0));
  window.packingSync = {localChanged: () => schedule()};
  try {
    const savedSession = localStorage.getItem(sessionKey);
    const savedBase = localStorage.getItem(baseKey);
    if (savedSession) {
      const restored = JSON.parse(savedSession);
      if (!restored?.access_token || !restored?.refresh_token || !restored?.user?.id) throw new Error('Invalid saved account session.');
      session = restored;
    }
    if (savedBase) {
      const restoredBase = JSON.parse(savedBase);
      if (typeof restoredBase?.userId !== 'string' || !Number.isSafeInteger(restoredBase.revision) || !Array.isArray(restoredBase.lists)) throw new Error('Invalid saved sync baseline.');
      app.validateLists(restoredBase.lists);
      base = restoredBase;
    }
    accountUI();
    if (session) { status('Connecting to your cloud lists…'); schedule(0); }
  } catch (error) {
    console.error('Unable to restore packing list sync:', error);
    status(`Sync could not start: ${error.message}`, true);
  }
})();
