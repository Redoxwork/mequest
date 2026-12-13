// MeQuest chain layer: reads straight from the onyx-1 RPC (no backend),
// writes through the Adena wallet.
(function () {
  const C = window.MQ_CONFIG;

  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const unb64 = (s) => decodeURIComponent(escape(atob(s || '')));

  // The testnet RPC sometimes answers 502 (no CORS header, so fetch throws).
  // Retry a few times before giving up.
  async function post(body) {
    let err;
    for (let i = 0; i < 12; i++) {
      try {
        const res = await fetch(C.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body });
        if (res.ok) return res;
        err = new Error('RPC ' + res.status);
      } catch (e) { err = e; }
      await new Promise((r) => setTimeout(r, Math.min(2000, 300 * (i + 1))));
    }
    throw err;
  }

  async function abci(path, data) {
    const res = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'abci_query', params: { path: path, data: b64(data) } }));
    const j = await res.json();
    const r = j.result && j.result.response && j.result.response.ResponseBase;
    if (!r) throw new Error('bad RPC response');
    if (r.Error) {
      const log = String(r.Log || '');
      if (/is not available|package not found/.test(log)) throw new Error('PENDING');
      const m = log.match(/ - ([^\n]+)/);
      throw new Error(m ? m[1] : 'query failed');
    }
    return unb64(r.Data);
  }

  // Render("<path>") of a realm, parsed as JSON.
  async function api(pkg, path) {
    const txt = await abci('vm/qrender', pkg + ':' + path);
    return JSON.parse(txt);
  }

  // Evaluate a read-only expression, e.g. CanClaim("g1...", 3). Returns the string value.
  async function evalStr(pkg, expr) {
    const out = await abci('vm/qeval', pkg + '.' + expr);
    const m = out.match(/^\("((?:[^"\\]|\\.)*)" string\)/);
    return m ? JSON.parse('"' + m[1] + '"') : out;
  }

  // Raw qeval text, e.g. '("x" string)\n(true bool)'
  async function evalRaw(expr) {
    return abci('vm/qeval', expr);
  }

  async function balance(addr) {
    const txt = await abci('bank/balances/' + addr, '');
    const m = txt.match(/(\d+)ugnot/);
    return m ? +m[1] : 0;
  }

  // ---------- wallet ----------
  const W = { address: '', connected: false, hasAdena: false };

  function detect() { W.hasAdena = !!window.adena; return W.hasAdena; }

  async function connect() {
    if (!detect()) throw new Error('NO_ADENA');
    const est = await window.adena.AddEstablish('MeQuest');
    if (est.status !== 'success' && est.type !== 'ALREADY_CONNECTED') throw new Error(est.message || 'connection refused');
    const acc = await window.adena.GetAccount();
    if (acc.status !== 'success') throw new Error(acc.message || 'no account');
    if (acc.data.chainId !== C.chainId) {
      const sw = await window.adena.SwitchNetwork(C.chainId);
      if (sw.status !== 'success') throw new Error('Switch Adena to the ' + C.chainId + ' network');
    }
    W.address = acc.data.address;
    W.connected = true;
    try { localStorage.setItem('mq-connected', '1'); } catch (e) {}
    return W.address;
  }

  // Reconnect silently if the user connected before. Adena injects itself a
  // moment after the page loads, so wait for it briefly first.
  async function resume() {
    try {
      if (localStorage.getItem('mq-connected') !== '1') return '';
      for (let i = 0; i < 25 && !window.adena; i++) await new Promise((r) => setTimeout(r, 120));
      if (!detect()) return '';
      await window.adena.AddEstablish('MeQuest'); // no popup once the site is already approved
      const acc = await window.adena.GetAccount();
      if (acc.status === 'success' && acc.data && acc.data.address) {
        if (acc.data.chainId && acc.data.chainId !== C.chainId) { try { await window.adena.SwitchNetwork(C.chainId); } catch (e) {} }
        W.address = acc.data.address; W.connected = true;
        return W.address;
      }
    } catch (e) {}
    return '';
  }

  // Which account is Adena on right now? '' if locked/unknown. Never opens a popup.
  async function currentAccount() {
    try {
      if (!detect()) return '';
      const acc = await window.adena.GetAccount();
      return acc && acc.status === 'success' && acc.data ? acc.data.address || '' : '';
    } catch (e) { return ''; }
  }

  // Call cb when the user switches account or network inside Adena.
  function watch(cb) {
    try {
      if (detect() && typeof window.adena.On === 'function') {
        window.adena.On('changedAccount', () => cb('account'));
        window.adena.On('changedNetwork', () => cb('network'));
        return true;
      }
    } catch (e) {}
    return false;
  }

  // Forget the wallet on this browser.
  function disconnect() {
    W.address = ''; W.connected = false;
    try { localStorage.removeItem('mq-connected'); } catch (e) {}
  }

  // Call a realm function through Adena. sendUgnot is optional.
  async function call(pkg, func, args, sendUgnot) {
    if (!W.connected) await connect();
    const res = await window.adena.DoContract({
      messages: [{
        type: '/vm.m_call',
        value: {
          caller: W.address,
          send: sendUgnot ? sendUgnot + 'ugnot' : '',
          pkg_path: pkg,
          func: func,
          args: (args || []).map(String)
        }
      }],
      gasFee: C.gasFee || 1000000,
      gasWanted: C.gasWanted || 50000000,
      memo: 'MeQuest'
    });
    if (res.status !== 'success') {
      const msg = (res.message || '') + ' ' + JSON.stringify(res.data || '');
      const m = msg.match(/(check failed[^"\\]*|already [^"\\]*|daily cap[^"\\]*|Legendary needs[^"\\]*|VIP only[^"\\]*|not quite[^"\\]*|quest expired|all winner slots are taken|only [^"\\]*)/);
      throw new Error(m ? m[1] : (res.message || 'Transaction failed'));
    }
    return res.data || {};
  }

  // Deploy a package through Adena (no Playground needed).
  // opts: { gasWanted, gasFee, maxDeposit } for bigger packages.
  async function deploy(path, files, opts) {
    opts = opts || {};
    if (!W.connected) await connect();
    const name = path.split('/').pop();
    const res = await window.adena.DoContract({
      messages: [{
        type: '/vm.m_addpkg',
        value: {
          creator: W.address,
          package: { name: name, path: path, files: files },
          send: '',
          max_deposit: opts.maxDeposit || ''
        }
      }],
      gasFee: opts.gasFee || (C.test ? 10000000 : 100000),
      gasWanted: opts.gasWanted || 50000000,
      memo: 'MeQuest'
    });
    if (res.status !== 'success') throw new Error((res.message || 'Deploy failed') + (res.data ? ' · ' + JSON.stringify(res.data).slice(0, 200) : ''));
    return res.data || {};
  }

  // Several realm calls in one transaction (one Adena approval).
  // calls: [{ pkg, func, args, send }] where send is ugnot.
  async function callMany(calls, opts) {
    opts = opts || {};
    if (!W.connected) await connect();
    const res = await window.adena.DoContract({
      messages: calls.map((c) => ({
        type: '/vm.m_call',
        value: { caller: W.address, send: c.send ? c.send + 'ugnot' : '', pkg_path: c.pkg, func: c.func, args: (c.args || []).map(String) }
      })),
      gasFee: opts.gasFee || C.gasFee || 1000000,
      gasWanted: opts.gasWanted || C.gasWanted || 50000000,
      memo: 'MeQuest'
    });
    if (res.status !== 'success') throw new Error((res.message || 'Transaction failed') + (res.data ? ' · ' + JSON.stringify(res.data).slice(0, 200) : ''));
    return res.data || {};
  }

  window.Chain = { api: api, evalStr: evalStr, evalRaw: evalRaw, balance: balance, connect: connect, resume: resume, disconnect: disconnect, currentAccount: currentAccount, watch: watch, call: call, callMany: callMany, deploy: deploy, wallet: W, detect: detect, config: C };
})();
