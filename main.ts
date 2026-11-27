// Launch Sniper: pump.fun coins move in the first slots after creation.
// Buy only launches whose creator put in 0.1-0.9 SOL with a small
// unbundled crowd. Buy small, take profit fast, cut losers, never hold
// long: the edge is the opening seconds. No clock, no randomness, no I/O
// but stdio, so two runs give identical action logs.
const B = 10000n;
const MAX_AGE = 3, STAKE = 100000000n, MIN_BUY = 10000000n;
const MIN_REAL = 300000000n, MAX_REAL = 30000000000n, MAX_BUYERS = 3;
const MIN_DEV = 100000000n, MAX_DEV = 900000000n;
const TP = 1500, SL = 1500, HOLD = 35, ARM = 1000, DROP = 500, MAXPOS = 5;
const C: any = new Map(), H: any = new Map(), P: any = new Map(), D: any = new Set();
let nid = 1, cash = 0n, tx = 105000n;
const sv = (t: bigint, q: bigint, v: bigint) => ((t * q) / (v + t) * (B - 125n)) / B;
function open(): number {
  const s: any = new Set(H.keys());
  for (const p of P.values()) if (p.s === "b") s.add(p.m);
  return s.size;
}
function free(): bigint {
  let f = cash;
  for (const p of P.values()) { f -= tx; if (p.s === "b") f -= p.a; }
  return f;
}
function fill(f: any): void {
  P.delete(f.client_id);
  if (f.status !== "filled") return;
  const m = f.mint;
  if (f.side === "buy") {
    const t = BigInt(f.token_amount), c = BigInt(f.quote_lamports) + BigInt(f.tx_fee_lamports);
    const h = H.get(m);
    if (h) { h.t += t; h.c += c; if (c > h.p) h.p = c; }
    else H.set(m, { t, c, s: f.slot, p: c });
  } else {
    const h = H.get(m);
    if (h) { h.t -= BigInt(f.token_amount); if (h.t <= 0n) H.delete(m); }
  }
}
function batch(b: any): any[] {
  const slot = b.slot, o: any[] = [];
  for (const f of b.fills) fill(f);
  cash = BigInt(b.account.cash_lamports);
  for (const m of b.marks) {
    const c = C.get(m.mint);
    if (c) {
      c.q = BigInt(m.virtual_quote_reserves); c.v = BigInt(m.virtual_token_reserves);
      c.r = BigInt(m.real_quote_reserves); c.rt = BigInt(m.real_token_reserves);
    }
  }
  for (const e of b.events) {
    if (e.event === "CreateEvent") {
      const q = BigInt(e.virtual_quote_reserves), v = BigInt(e.virtual_token_reserves);
      C.set(e.mint, {
        m: e.mint, s: e.slot, cr: e.creator, q, v, r: 0n,
        rt: BigInt(e.real_token_reserves), n: 0, b: new Set(),
        d: 0n, ds: false, x: false, p: (q * 1000000000n) / v,
      });
    } else if (e.event === "TradeEvent") {
      let c = C.get(e.mint);
      if (!c) {
        c = { m: e.mint, s: -1, cr: e.creator, q: 0n, v: 0n, r: 0n, rt: 0n, n: 0, b: new Set(), d: 0n, ds: false, x: false, p: 0n };
        C.set(e.mint, c);
      }
      c.q = BigInt(e.virtual_quote_reserves); c.v = BigInt(e.virtual_token_reserves);
      c.r = BigInt(e.real_quote_reserves); c.rt = BigInt(e.real_token_reserves);
      c.n++;
      const s = BigInt(e.sol_amount);
      if (e.is_buy) { if (e.user === c.cr) c.d += s; else c.b.add(e.user); }
      else if (e.user === c.cr) c.ds = true;
      if (!c.p) c.p = (c.q * 1000000000n) / c.v;
    } else {
      const c = C.get(e.mint);
      if (c) c.x = true;
    }
  }
  for (const [m, h] of H) {
    const c = C.get(m);
    if (!c) continue;
    let s = false;
    for (const p of P.values()) if (p.m === m && p.s === "s") s = true;
    if (s) continue;
    const v = sv(h.t, c.q, c.v) - tx;
    if (v > h.p) h.p = v;
    const up = v >= (h.c * (B + BigInt(TP))) / B;
    const dn = v <= (h.c * (B - BigInt(SL))) / B;
    const old = slot - h.s >= HOLD;
    const tr = h.p >= (h.c * (B + BigInt(ARM))) / B && v <= (h.p * (B - BigInt(DROP))) / B;
    if (up || dn || old || tr || c.ds) {
      const id = `o${nid++}`;
      o.push({ side: "sell", client_id: id, mint: m, token_amount: h.t.toString(), max_slippage_bps: 10000 });
      P.set(id, { s: "s", m, a: h.t });
      D.add(m);
    }
  }
  if (open() < MAXPOS) {
    for (const [m, c] of C) {
      if (open() >= MAXPOS) break;
      if (H.has(m) || D.has(m) || c.x) continue;
      const age = slot - c.s;
      if (c.s < 0 || age < 0 || age > MAX_AGE) continue;
      if (c.r < MIN_REAL || c.r > MAX_REAL) continue;
      if (c.b.size > MAX_BUYERS) continue;
      if (c.d < MIN_DEV || c.d > MAX_DEV) continue;
      if (c.ds) continue;
      let sp = STAKE;
      const cap = c.r / 100n;
      if (sp > cap) sp = cap;
      if (sp < MIN_BUY) continue;
      if (free() < sp + tx) continue;
      const id = `o${nid++}`;
      o.push({ side: "buy", client_id: id, mint: m, quote_lamports: sp.toString(), max_slippage_bps: 10000 });
      P.set(id, { s: "b", m, a: sp });
      D.add(m);
    }
  }
  return o;
}
async function main(): Promise<void> {
  let buf = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    buf += chunk;
    let i = buf.indexOf("\n");
    while (i !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      i = buf.indexOf("\n");
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.type === "hello") {
        cash = BigInt(msg.capital.lamports);
        tx = BigInt(msg.fees.base_fee_lamports) + BigInt(msg.fees.priority_fee_lamports);
      } else if (msg.type === "batch") {
        process.stdout.write(JSON.stringify({ type: "reply", seq: msg.seq, orders: batch(msg) }) + "\n");
      } else if (msg.type === "done") return;
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
