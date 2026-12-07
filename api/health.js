// health — endpoint de prueba para que el cliente detecte si corre en Vercel.
// VIGÍA fusionado (2026-10-21): con ?vigia=1 revisa bodega (GitHub dragon-labs-data),
// RPC de World Chain y Kraken; si falla avisa Telegram (🐉) y despierta al agente
// vía CRYPTO_ALERT_WEBHOOK (solo en cambio de estado, máx 1 recordatorio/6h).
// Sin el parámetro responde igual que siempre (el cliente no nota nada).
// ¿Por qué aquí: Vercel Hobby permite máx 12 funciones y este proyecto ya está al tope.
const wrap = require('./_cors');
const _numLim = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };


const APP = 'dragontrade';
const PREFIX = '🐉 Dragon Trade';
const REPO = process.env.GITHUB_DATA_REPO || 'juanca42003177-oss/dragon-labs-data';
const BRANCH = 'damas-data';
const VIGIA_PATH = 'notify/vigia-dragon.json';
const RERECORDAR = 6 * 3600 * 1000;
const RPCS = [
  'https://worldchain-mainnet.g.alchemy.com/public',
  'https://worldchain.drpc.org',
];

function gh() { return process.env.GITHUB_TOKEN || process.env.GITHUB_TOKEN_2 || ''; }

async function loadFile(path) {
  // 2026-10-25: reintento ante errores transitorios de la API de GitHub (504/5xx/red).
  // Un blip aislado no debe marcar falla ni despertar al agente. 404 sigue igual (archivo nuevo).
  const intentos = 3;
  for (let i = 1; ; i++) {
    let r;
    try {
      r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${BRANCH}`, {
        headers: { Authorization: `token ${gh()}`, Accept: 'application/vnd.github.raw+json' },
      });
    } catch (e) {
      if (i >= intentos) throw new Error('leer ' + path + ' HTTP red');
      await new Promise(ok => setTimeout(ok, i * 700));
      continue;
    }
    if (r.status === 404) return { sha: null, data: null };
    if (!r.ok) {
      if (r.status >= 500 && i < intentos) { await new Promise(ok => setTimeout(ok, i * 700)); continue; }
      throw new Error('leer ' + path + ' HTTP ' + r.status);
    }
    const sha = (r.headers.get('etag') || '').replace(/"/g, '') || null;
    let data = null;
    try { data = JSON.parse(await r.text()); } catch (e) { data = null; }
    return { sha, data };
  }
}

async function saveFile(path, sha, data, msg) {
  const api = `https://api.github.com/repos/${REPO}/contents/${path}`;
  const body = { message: msg, branch: BRANCH, content: Buffer.from(JSON.stringify(data, null, 1)).toString('base64') };
  if (sha) body.sha = sha;
  const put = await fetch(api, {
    method: 'PUT',
    headers: { Authorization: `token ${gh()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!put.ok) throw new Error('guardar ' + path + ' HTTP ' + put.status);
}

async function aviso(texto) {
  try {
    const tok = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID || '8022768138';
    if (!tok) return;
    await fetch('https://api.telegram.org/bot' + tok + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: texto }) });
  } catch (e) { }
}

async function despertarAgente(payload) {
  try {
    const url = process.env.CRYPTO_ALERT_WEBHOOK;
    if (!url) return false;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    return r.ok;
  } catch (e) { return false; }
}

module.exports = wrap(async (req, res) => {
  const q = req.query || {};
  if (q.vigia !== '1') return res.status(200).json({ ok: true, runtime: 'vercel', ts: Date.now(),
  // Auditoria 2026-12-07: reporta los limites REALES en efecto (sin secretos) para poder
  // comprobar en vivo que las variables de Vercel entraron y que un valor invalido no las apaga.
  premios: {
    autopago: process.env.PRIZE_AUTOPAY !== '0',
    max_cuenta: _numLim(process.env.PRIZE_MAX_CUENTA, 1),
    max_pago: _numLim(process.env.PRIZE_MAX_PAGO, 1),
    max_hora: _numLim(process.env.PRIZE_MAX_HORA, 5),
    max_dia: _numLim(process.env.PRIZE_MAX_DIA, 20), max_saldo: _numLim(process.env.PRIZE_MAX_SALDO, 1)
  }});

  const now = Date.now();

  // PRUEBA de la cadena (?vigia=1&test=1): despierta al agente sin marcar falla
  if (q.test === '1') {
    const problemas = ['PRUEBA de la cadena de soporte: verificá que Dragon Trade responda y avisale a Juan que todo funciona.'];
    const enviado = await despertarAgente({ app: APP, tipo: 'test', problemas, detalle: 'PRUEBA de Juan en Dragon Trade. Si leés esto, confirmá que la app y el bot de predicciones responden bien y avisale.', ts: Date.now() });
    await aviso(PREFIX + ': PRUEBA de la cadena de soporte disparada' + (enviado ? ' — agente despertado.' : ' — agente NO despertado: falta la variable CRYPTO_ALERT_WEBHOOK en Vercel.'));
    const raw = process.env.CRYPTO_ALERT_WEBHOOK || '';
    let host = '';
    if (!raw) host = 'VACIA';
    else { try { host = new URL(raw).hostname; } catch (e) { host = 'EXISTE_PERO_NO_ES_URL'; } }
    if (host === 'cwebhooks.base44.com') host = 'CORRECTA';
    else if (host !== 'VACIA' && host !== 'EXISTE_PERO_NO_ES_URL') host = 'APUNTA_A_OTRO_LADO';
    return res.status(200).json({ ok: true, prueba: 'disparada', agenteDespertado: enviado, estadoVariable: host });
    return res.status(200).json({ ok: true, prueba: 'disparada', agenteDespertado: enviado, urlApuntaA: host });
  }

  const problemas = [];

  // 1) bodega viva (subs y volumenes del bot)
  try {
    const f = await loadFile('notify/subs-dragon.json');
    if (!f || !f.data || !Array.isArray(f.data.subs)) problemas.push('bodega (subs-dragon.json en rama damas-data) no responde');
  } catch (e) { problemas.push('bodega falló: ' + String(e.message || e)); }

  // 2) RPC de World Chain: el bot de predicciones firma en cadena, sin RPC no resuelve mercados
  let rpcOk = false;
  for (const rpc of RPCS) {
    try {
      const r = await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) });
      const j = r.ok ? await r.json() : null;
      if (j && j.result) { rpcOk = true; break; }
    } catch (e) { }
  }
  if (!rpcOk) problemas.push('ningún RPC de World Chain responde (el bot no puede resolver mercados)');

  // 3) fuente de precios viva (para resolver mercados con precio de apertura).
  // 2026-11-09: el bot usa Kraken primero y Coinbase de respaldo (majorPriceAt).
  // Un 503 puntual de Kraken ya no marca falla: se reintenta 3 veces y, si sigue
  // caido, se verifica el plan B real (Coinbase). Solo es FALLA si NINGUNA
  // fuente responde, porque entonces el bot no puede resolver mercados.
  let krakenOk = false, krakenStatus = 0, cbOk = false;
  for (let i = 1; i <= 3 && !krakenOk; i++) {
    try {
      const r = await fetch('https://api.kraken.com/0/public/Ticker?pair=XBTUSD', { headers: { 'User-Agent': 'vigia' } });
      krakenStatus = r.status;
      if (r.ok) krakenOk = true;
    } catch (e) { krakenStatus = 0; }
    if (!krakenOk && i < 3) await new Promise(ok => setTimeout(ok, i * 1200));
  }
  if (!krakenOk) {
    try {
      const r = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/ticker', { headers: { 'User-Agent': 'vigia' } });
      if (r.ok) cbOk = true;
    } catch (e) { }
    if (!cbOk) problemas.push('fuente de precios caida: Kraken HTTP ' + (krakenStatus || 'red') + ' y Coinbase (respaldo) tampoco responde, el bot no puede resolver mercados');
  }
  const avisos = [];
  if (!krakenOk && cbOk) avisos.push('Kraken caido (HTTP ' + (krakenStatus || 'red') + '): el bot esta resolviendo precios con Coinbase de respaldo. Recuperacion automatica cuando Kraken vuelva.');

  const ok = problemas.length === 0;

  // estado con memoria: avisar SOLO en el cambio (y cada 6h si persiste)
  let st = { estado: 'ok', ultimoAviso: 0, desde: now };
  try {
    const f = await loadFile(VIGIA_PATH);
    if (f && f.data && f.data.estado) st = f.data;
  } catch (e) { }
  let cambio = false;
  if (ok && st.estado === 'falla') {
    cambio = true;
    await aviso(PREFIX + ': 🟢 todo volvió a la normalidad. — Vigía');
    st = { estado: 'ok', ultimoAviso: now, desde: st.desde || now };
  } else if (!ok && (st.estado !== 'falla' || now - (st.ultimoAviso || 0) > RERECORDAR)) {
    cambio = true;
    await aviso(PREFIX + ' 🔴 FALLA — Vigía detectó:\n' + problemas.map(p => '• ' + p).join('\n'));
    await despertarAgente({ app: APP, tipo: 'fallo', problemas, detalle: 'Fallo real en Dragon Trade detectado por el Vigía: ' + problemas.join(' | '), ts: now });
    st = { estado: 'falla', ultimoAviso: now, desde: st.estado === 'falla' ? (st.desde || now) : now };
  }
  if (cambio) {
    try {
      const f = await loadFile(VIGIA_PATH);
      await saveFile(VIGIA_PATH, f ? f.sha : null, st, 'vigia dragon: estado ' + st.estado);
    } catch (e) { }
  }

  res.status(ok ? 200 : 503).json({ ok, vigia: true, rpcOk, problemas, avisos });
});
