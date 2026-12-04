/* Talks to the Twinergy server (same origin). Sign-in state lives in an HttpOnly cookie the page cannot read. */
window.Api = (function () {
  async function call(method, path, body, raw) {
    const h = { 'X-Twinergy': '1' }; let b;
    if (raw) { h['Content-Type'] = raw.type || 'application/octet-stream'; b = raw; } else if (body !== undefined) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
    let r; try { r = await fetch(path, { method, headers: h, body: b, credentials: 'same-origin', cache: 'no-store' }); } catch (e) { throw Object.assign(new Error('Cannot reach the Twinergy server. Check your connection and try again.'), { status: 0 }); }
    if (raw === false) return r;
    let j = null; try { j = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok) throw Object.assign(new Error((j && j.error) || (r.status === 404 ? 'The Twinergy server is not available at this address.' : 'Request failed (' + r.status + ').')), { status: r.status });
    if (j === null) throw Object.assign(new Error('The Twinergy server is not available at this address.'), { status: 404 });
    return j;
  }
  return {
    config: () => call('GET', '/api/config'), me: () => call('GET', '/api/me'),
    google: token => call('POST', '/api/auth/google', { token }), password: (email, password) => call('POST', '/api/auth/password', { email, password }), dev: (email, name) => call('POST', '/api/auth/dev', { email, name }),
    logout: () => call('POST', '/api/auth/logout'), role: role => call('POST', '/api/role', { role }), room: room => call('POST', '/api/student/room', { room }),
    block: () => call('GET', '/api/student/block'),
    publish: results => call('POST', '/api/admin/publish', { results }), published: () => call('GET', '/api/admin/publish'),
    notify: email => call('GET', '/api/admin/notify' + (email ? '?email=' + encodeURIComponent(email) : '')), notifyRun: (slot, force) => call('POST', '/api/admin/notify/run', { slot, force: !!force }),
    issues: () => call('GET', '/api/admin/issues'), report: (room, note) => call('POST', '/api/admin/issues', { room, note }),
    mapStatus: () => call('GET', '/api/admin/floormap/status'), mapUpload: file => call('POST', '/api/admin/floormap', undefined, file),
    async mapUrl() { const r = await call('GET', '/api/admin/floormap', undefined, false); if (!r.ok) throw new Error('The floor map could not be loaded.'); return URL.createObjectURL(await r.blob()); },
  };
})();
