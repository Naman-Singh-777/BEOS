/* Single shared state: session, alerts, per-room occupancy, pipeline settings. Persisted to localStorage. */
window.Store = (function () {
  const KEY = 'twinergy.v1', MODEL_KEY = 'twinergy.model';
  const defaults = () => ({
    theme: 'light', session: null, tab: 'overview',
    alerts: [], rooms: {}, savings: null, hvacOff: {}, cooldown: {}, liveWasteKwh: 0,
    settings: { windowMin: 5, smooth: true, assumeHvac: true, minStreak: 2, mode: 'off', url: '', pollSec: 10, rate: 10, hostelRooms: 464, minMin: 15, blockSize: 8 },
    demoStartedAt: 0,
  });
  let st = defaults(), model = null;
  const subs = new Set();

  function safe(fn) { try { return fn(); } catch (e) { return null; } }
  function load() {
    const raw = safe(() => localStorage.getItem(KEY));
    if (raw) { const o = safe(() => JSON.parse(raw)); if (o) { delete o.session; st = Object.assign(defaults(), o); st.settings = Object.assign(defaults().settings, o.settings || {}); } }
    const m = safe(() => localStorage.getItem(MODEL_KEY)); if (m) model = safe(() => JSON.parse(m));
  }
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => safe(() => {
      const { theme, alerts, hvacOff, cooldown, liveWasteKwh, settings, savings } = st;      // the signed-in user is never stored in the browser
      localStorage.setItem(KEY, JSON.stringify({ theme, alerts, hvacOff, cooldown, liveWasteKwh, settings, savings }));
    }), 150);
  }
  function emit(kind) { subs.forEach(f => f(kind)); }
  function set(patch, kind) { Object.assign(st, patch); save(); emit(kind || 'state'); }

  /* ---- alerts ---- */
  const isActive = a => a.status === 'pending' || a.status === 'acknowledged';
  function raise(room, extra) {
    if (st.alerts.some(a => a.room === room && isActive(a))) return null;
    const cd = st.cooldown[room]; if (cd && Date.now() < cd) return null;
    const loc = window.locateRoom(room, extra && extra.meta);
    const a = Object.assign({
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      room, building: loc.building, floor: loc.floor, status: 'pending',
      createdAt: Date.now(), source: 'pipeline',
    }, extra && extra.alert);
    st.alerts.unshift(a); save(); emit('alerts'); return a;
  }
  function ack(id) {
    const a = st.alerts.find(x => x.id === id);
    if (a && a.status === 'pending') { a.status = 'acknowledged'; a.ackAt = Date.now(); save(); emit('alerts'); }
  }
  function resolve(id, by) {
    const a = st.alerts.find(x => x.id === id);
    if (a && a.status !== 'resolved') {
      a.status = 'resolved'; a.resolvedAt = Date.now(); a.resolvedBy = by || 'admin';
      st.hvacOff[a.room] = true; st.cooldown[a.room] = Date.now() + 10 * 60 * 1000;
      save(); emit('alerts');
    }
  }
  const sameDay = t => new Date(t).toDateString() === new Date().toDateString();

  const q = {
    pending: () => st.alerts.filter(a => a.status === 'pending'),
    active: () => st.alerts.filter(isActive),
    completedToday: () => st.alerts.filter(a => a.status === 'resolved' && a.resolvedAt && sameDay(a.resolvedAt) ).length,
  };

  /* ---- rooms ---- */
  function updateRooms(list, source) {
    const now = Date.now();
    list.forEach(r => {
      const prev = st.rooms[r.room];
      const occupied = r.state === 'OCCUPIED';
      let hist = (prev && prev.hist) || [];
      if (r.hist) hist = r.hist;
      else if (!hist.length || hist[hist.length - 1].ts !== r.ts) hist = hist.concat({ ts: r.ts, prob: r.prob, ndist: r.feats ? r.feats.ndist : 0, mean: r.feats ? r.feats.mean : -72, occ: occupied }).slice(-10);
      st.rooms[r.room] = Object.assign({}, prev, {
        id: r.room, occupied, prob: r.prob, hvac: r.hvac, updatedAt: now, source: source || 'pipeline',
        baseOcc: prev ? prev.baseOcc : occupied, meta: r.meta || (prev && prev.meta),
        feats: r.feats || null, streak: r.streak || 0, emptyMin: r.emptyMin || 0, ts: r.ts || 0, hist,
      });
    });
    emit('rooms');
  }

  /* ---- savings: summary of the last Wi-Fi + electricity-bill analysis (set by the Savings tab) ---- */
  function setSavings(x) { st.savings = x; save(); emit('savings'); }
  /** Alerts that come from the savings analysis replace the previous ones; the status of a group already seen is kept. */
  function setSavingsAlerts(list) {
    const old = new Map(st.alerts.filter(a => a.source === 'savings').map(a => [a.id, a]));
    st.alerts = list.map(a => Object.assign(a, old.has(a.id) ? { status: old.get(a.id).status, createdAt: old.get(a.id).createdAt } : {})).concat(st.alerts.filter(a => a.source !== 'savings'));
    save(); emit('alerts');
  }

  load();
  window.addEventListener('storage', e => {
    if (e.key === KEY && e.newValue) {
      const o = safe(() => JSON.parse(e.newValue)); if (!o) return;
      st.alerts = o.alerts || []; st.hvacOff = o.hvacOff || {}; st.cooldown = o.cooldown || {}; st.liveWasteKwh = o.liveWasteKwh || 0;
      emit('alerts');
    }
  });

  return {
    get: () => st, set, sub: f => { subs.add(f); return () => subs.delete(f); }, emit,
    raise, ack, resolve, q, updateRooms, setSavings, setSavingsAlerts, isActive, save,
    getModel: () => model,
    setModel(m, persist) { model = m; if (persist !== false) safe(() => (m ? localStorage.setItem(MODEL_KEY, JSON.stringify(m)) : localStorage.removeItem(MODEL_KEY))); emit('model'); },
    reset() { st = Object.assign(defaults(), { theme: st.theme, session: st.session }); safe(() => localStorage.removeItem(KEY)); save(); emit('alerts'); emit('rooms'); },
    addWaste(k) { st.liveWasteKwh += k; save(); },
  };
})();
