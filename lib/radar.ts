// Token Radar model ("comps-1"): what a protocol's token would be worth if its record stayed as it is.
//
// Every number comes from the sealed snapshot. Nothing is keyed on a protocol's name:
//
//   implied = TVL x category multiple x momentum x runway x structure x reach
//
//   category multiple  the median market-cap-to-TVL ratio of the snapshot's protocols whose token already
//                      trades in the same DefiLlama category, shrunk toward the whole market's median by
//                      how few comparables the category has (a log-space average weighted n : PRIOR_N)
//   momentum           1 + 0.6 * tanh(change_7d / 20): this week's TVL flow, bounded to 0.4..1.6
//   runway             how long the protocol has run with no token: 0.70 at listing, rising to 1.20 at two
//                      years (a points season matured, users waiting), easing to 1.00 past four years
//                      (a protocol that never issued may never issue); 0.85 when the listing day is unknown
//   structure          1.00 for a protocol that stands alone; 0.12 for a product of a token that already
//                      trades (liquid staking, bridges, versioned pools, wrapped/staked names, exchange
//                      products): its value tends to accrue to the parent's token
//   reach              1 + 0.04 per extra chain, up to 5 extra chains
//
// The farm economics turn the implied value into what a farmer can expect: a community drop of
// DROP_SHARE of the implied value, spread over a SEASON_DAYS season pro rata to TVL share.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'comps-1';

export const PARAMS = {
  prior_n: 5,
  multiple_min: 0.03,
  multiple_max: 1.5,
  momentum_weight: 0.6,
  momentum_scale: 20,
  runway_start: 0.7,
  runway_peak: 1.2,
  runway_peak_days: 730,
  runway_stale_days: 1460,
  runway_stale: 1.0,
  runway_unknown: 0.85,
  derivative_discount: 0.12,
  reach_step: 0.04,
  reach_max_extra: 5,
  drop_share: 0.08,
  season_days: 180,
  deposit_usd: 1000,
  hold_days: 90,
} as const;

/** Categories whose products ride on a token that already trades elsewhere. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Anchor BTC']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const DAY_MS = 86_400_000;

export const hasToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;

/** Why a pre-token protocol is a product of a traded token, or null when it stands alone. */
export function derivativeReason(p: Protocol): string | null {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return `${p.category} product`;
  if (VERSIONED.test(p.name)) return 'versioned pool of an existing protocol';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked asset';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange product';
  return null;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const d = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(d) ? Math.max(0, d) : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export interface CategoryComp {
  category: string;
  comps: number;
  median_ratio: number | null;
  multiple: number;
}

/** The comparables table: every category's shrunk market-cap-to-TVL multiple, from traded tokens. */
export function categoryMultiples(protocols: Protocol[]): { global: number; table: Map<string, CategoryComp> } {
  const traded = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX');
  const ratios = new Map<string, number[]>();
  for (const p of traded) {
    const key = p.category ?? 'Uncategorised';
    if (!ratios.has(key)) ratios.set(key, []);
    ratios.get(key)!.push(p.mcap_usd! / p.tvl_usd);
  }
  const global = median(traded.map((p) => p.mcap_usd! / p.tvl_usd));
  const table = new Map<string, CategoryComp>();
  const cats = new Set([...ratios.keys(), ...protocols.map((p) => p.category ?? 'Uncategorised')]);
  for (const category of [...cats].sort()) {
    const rs = ratios.get(category) ?? [];
    const med = rs.length > 0 ? median(rs) : null;
    const n = rs.length;
    const logMix = med === null ? Math.log(global) : (n * Math.log(med) + PARAMS.prior_n * Math.log(global)) / (n + PARAMS.prior_n);
    table.set(category, { category, comps: n, median_ratio: med === null ? null : r4(med), multiple: r4(clamp(Math.exp(logMix), PARAMS.multiple_min, PARAMS.multiple_max)) });
  }
  return { global: r4(global), table };
}

export function momentum(change7d: number | null): number {
  return r4(1 + PARAMS.momentum_weight * Math.tanh((change7d ?? 0) / PARAMS.momentum_scale));
}

export function runway(age: number | null): number {
  if (age === null) return PARAMS.runway_unknown;
  const { runway_start: s, runway_peak: pk, runway_peak_days: pd, runway_stale_days: sd, runway_stale: st } = PARAMS;
  if (age <= pd) return r4(s + (pk - s) * (age / pd));
  if (age <= sd) return pk;
  return r4(Math.max(st, pk - (pk - st) * ((age - sd) / pd)));
}

export const reach = (chains: number): number => r4(1 + PARAMS.reach_step * Math.min(Math.max(chains - 1, 0), PARAMS.reach_max_extra));

/** A chain's cost of one ordinary transaction, in dollars, and the time to bridge funds onto it. */
const CHEAP_L2 = new Set(['Base', 'Arbitrum', 'Optimism', 'Ink', 'Unichain', 'Mantle', 'Monad', 'Plasma', 'Linea', 'Scroll', 'zkSync Era', 'Blast', 'Sonic', 'Berachain', 'Katana', 'HyperEVM', 'Plume Mainnet', 'Arc', 'Robinhood Chain', 'Pharos', 'Polygon', 'Avalanche', 'Flare', 'Sei', 'Mezo', 'Starknet', 'Core', 'CORE']);
const NEAR_FREE = new Set(['Solana', 'Sui', 'Aptos', 'Stellar', 'Algorand', 'Ripple', 'TON', 'Hyperliquid L1', 'Noble', 'Provenance', 'Near', 'Cardano', 'Bittensor']);
export function chainCost(chain: string): { gas: number; bridge_min: number; label: string } {
  if (chain === 'Ethereum') return { gas: 4, bridge_min: 0, label: 'Ethereum mainnet' };
  if (chain === 'Bitcoin') return { gas: 3, bridge_min: 60, label: 'Bitcoin' };
  if (chain === 'Binance') return { gas: 0.15, bridge_min: 10, label: 'BNB Chain' };
  if (chain === 'Tron') return { gas: 1.5, bridge_min: 10, label: 'Tron' };
  if (NEAR_FREE.has(chain)) return { gas: 0.02, bridge_min: 10, label: chain };
  if (CHEAP_L2.has(chain)) return { gas: 0.1, bridge_min: 5, label: chain };
  return { gas: 0.5, bridge_min: 15, label: chain };
}

/** The chain to farm on: where most of the TVL sits (DefiLlama lists it first), unless gas there costs
 *  $1 or more and another of the first three chains is cheaper. */
export function farmChain(p: Protocol): string {
  const top = p.chains.slice(0, 3);
  if (top.length === 0) return 'Ethereum';
  if (chainCost(top[0]!).gas < 1) return top[0]!;
  return [...top].sort((a, b) => chainCost(a).gas - chainCost(b).gas || top.indexOf(a) - top.indexOf(b))[0]!;
}

export interface Step { do: string; cost: string; time: string }

/** What a whole plan costs in fees and attention, for the board's cost column. */
export interface PlanCost { fees_usd: number; setup_min: number; weekly_min: number; days: number }

const usd = (n: number): string => (n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString('en-US')}`);

/** What to do with the deposit, by category: the action a points program counts. */
function coreAction(p: Protocol, chain: string, dep: number): { act: string; txs: number; risk: string } {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('curator') || c.includes('allocator') || c.includes('aggregator')) return { act: `Deposit ${usd(dep)} USDC into ${n}'s largest stablecoin vault on ${chain} (sort its vaults by TVL; pick one older than 30 days).`, txs: 2, risk: 'curator strategy loss' };
  if (c.includes('lend') || c === 'cdp' || c.includes('collateral')) return { act: `Supply ${usd(dep)} USDC to ${n} on ${chain}, then borrow 25% of it in another stablecoin and resupply it, keeping the health factor above 2.`, txs: 4, risk: 'liquidation if collateral depegs' };
  if (c.includes('cdp manager') || c.includes('stable') || c.includes('dual-token')) return { act: `Mint or buy ${usd(dep)} of ${n}'s stable asset on ${chain} and deposit it in its savings or staking module.`, txs: 3, risk: 'depeg of the stable asset' };
  if (c.includes('dex') || c.includes('liquidity manager') || c === 'farm') return { act: `Provide ${usd(dep)} of liquidity to ${n}'s deepest stable pair on ${chain} (a correlated pair keeps impermanent loss near zero) and stake the LP receipt if offered.`, txs: 3, risk: 'impermanent loss' };
  if (c.includes('derivative') || c.includes('perp') || c.includes('options') || c.includes('interest rate')) return { act: `Deposit ${usd(dep)} USDC as margin on ${n} and trade about ${usd(dep * 5)} of notional a week on a delta-neutral pair, or deposit into its liquidity vault instead.`, txs: 3, risk: 'trading fees and funding' };
  if (c.includes('basis') || c.includes('yield') || c.includes('cedefi')) return { act: `Deposit ${usd(dep)} USDC into ${n}'s main yield product on ${chain} and keep the receipt token in the same wallet.`, txs: 2, risk: 'strategy or counterparty loss' };
  if (c.includes('rwa')) return { act: `Complete ${n}'s onboarding (KYC if required) and buy ${usd(dep)} of its tokenised yield product on ${chain}.`, txs: 2, risk: 'issuer and redemption delay' };
  if (c.includes('restak') || c.includes('staking') || c.includes('btc')) return { act: `Stake or restake ${usd(dep)} of the supported asset through ${n} on ${chain} and keep the receipt token unspent.`, txs: 2, risk: 'slashing and unbonding delay' };
  if (c.includes('bridge')) return { act: `Bridge ${usd(dep)} of USDC to ${chain} through ${n}, use it in one app there, then bridge back once a month.`, txs: 2, risk: 'bridge exploit' };
  if (c.includes('prediction')) return { act: `Fund ${usd(dep)} on ${n} and keep two or three small positions open on liquid markets.`, txs: 4, risk: 'losing positions' };
  if (c.includes('insurance')) return { act: `Deposit ${usd(dep)} USDC as underwriting capital in ${n}'s cover pool on ${chain}.`, txs: 2, risk: 'claims paid from the pool' };
  if (c.includes('payment') || c.includes('card')) return { act: `Route ${usd(dep)} of real payments through ${n} over the season, at least four separate transfers.`, txs: 4, risk: 'operator custody' };
  if (c.includes('chain')) return { act: `Bridge ${usd(dep)} onto ${n} and use two of its native apps (a swap and a deposit).`, txs: 4, risk: 'thin liquidity' };
  return { act: `Deposit ${usd(dep)} USDC into ${n}'s main product on ${chain} and keep the position open.`, txs: 2, risk: 'smart contract loss' };
}

/** A protocol's farm plan: concrete steps, each with what it costs and how long it takes. */
export function farmPlan(p: Protocol, chain: string, dropPer1k: number): { steps: Step[]; cost: PlanCost } {
  const dep = PARAMS.deposit_usd;
  const cc = chainCost(chain);
  const { act, txs, risk } = coreAction(p, chain, dep);
  const weekly = 13; // weeks in the hold
  const bridge = cc.bridge_min === 0
    ? { do: `Fund a fresh wallet on ${cc.label} with ${usd(dep)} USDC plus gas; keep this wallet for ${p.name} only so its activity is easy to prove.`, cost: `${usd(cc.gas)} gas`, time: '10 min' }
    : { do: `Fund a fresh wallet with ${usd(dep)} USDC and bridge it to ${cc.label} with the chain's canonical bridge or a large aggregator; keep this wallet for ${p.name} only.`, cost: `${usd(cc.gas + 1.5)} bridge fee and gas`, time: `${cc.bridge_min} min` };
  const fees = (cc.bridge_min === 0 ? cc.gas : cc.gas + 1.5) + txs * cc.gas + weekly * cc.gas + 2 * cc.gas + cc.gas;
  const cost: PlanCost = { fees_usd: Math.round(fees * 100) / 100, setup_min: (cc.bridge_min || 10) + 10 + txs * 3 + 5, weekly_min: 5, days: PARAMS.hold_days };
  const steps: Step[] = [
    bridge,
    { do: act, cost: `${usd(txs * cc.gas)} gas for ${txs} transactions; ${usd(dep)} capital at risk of ${risk}`, time: `${10 + txs * 3} min` },
    { do: `Open ${p.name}'s points or rewards page from its official app and confirm the wallet shows a balance within 48 hours; if no points program exists, note the deposit date as your proof of early use.`, cost: 'free', time: '5 min, then a 48 h check' },
    { do: `Each week add or rebalance once (a top-up, a claim and restake, or a vote) so the wallet is active in every weekly snapshot, not just the first.`, cost: `${usd(weekly * cc.gas)} gas over ${weekly} weeks`, time: '5 min a week' },
    { do: `Exit rule: withdraw if ${p.name}'s TVL falls more than 25% in a week, an audit or exploit warning appears, or the stable asset leaves its peg by more than 1%.`, cost: `${usd(cc.gas * 2)} gas to unwind`, time: '15 min when triggered' },
    { do: `Hold ${PARAMS.hold_days} days. At today's figures that is worth about ${usd(dropPer1k)} per $1,000 deposited if ${Math.round(PARAMS.drop_share * 100)}% of the implied value is dropped over a ${PARAMS.season_days}-day season.`, cost: 'capital locked; yield earned on top', time: `${PARAMS.hold_days} days` },
    { do: `At token launch claim only from the link on ${p.name}'s official site or account, record the claim value for tax, and decide to hold or sell within the first week.`, cost: `${usd(cc.gas)} gas`, time: '20 min' },
  ];
  return { steps, cost };
}

export const stepText = (s: Step): string => `${s.do} Cost: ${s.cost}. Time: ${s.time}.`.slice(0, 600);

export interface Row {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  token_status: 'pre-token';
  derivative: string | null;
  implied_value_usd: number;
  implied_to_tvl: number;
  drop_per_1k_usd: number;
  farm_chain: string;
  plan_cost: PlanCost;
  model: { category_multiple: number; comps: number; momentum: number; runway: number; structure: number; reach: number };
  farm_steps: string[];
  plan: Step[];
}

export interface Live {
  slug: string;
  name: string;
  category: string | null;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
}

export function buildRadar(s: Snapshot) {
  const { global, table } = categoryMultiples(s.protocols);
  const watch = new Set(s.watchlist);
  const candidates = s.protocols.filter((p) => watch.has(p.slug) || (!hasToken(p) && p.category !== 'CEX'));
  const scored = candidates.map((p) => {
    const comp = table.get(p.category ?? 'Uncategorised')!;
    const age = ageDays(s.as_of, p.listed_at);
    const deriv = watch.has(p.slug) ? null : derivativeReason(p);
    const m = { category_multiple: comp.multiple, comps: comp.comps, momentum: momentum(p.change_7d), runway: runway(age), structure: deriv === null ? 1 : PARAMS.derivative_discount, reach: reach(p.chains.length) };
    const implied = Math.max(1, Math.round(p.tvl_usd * m.category_multiple * m.momentum * m.runway * m.structure * m.reach));
    const dropPer1k = Math.round(((PARAMS.deposit_usd / Math.max(p.tvl_usd, 1)) * implied * PARAMS.drop_share * (PARAMS.hold_days / PARAMS.season_days)) * 100) / 100;
    return { p, age, deriv, m, implied, dropPer1k };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const rows: Row[] = scored.map((x, i) => {
    const chain = farmChain(x.p);
    const { steps: plan, cost } = farmPlan(x.p, chain, x.dropPer1k);
    return {
      rank: i + 1, slug: x.p.slug, name: x.p.name, category: x.p.category, chains: x.p.chains, tvl_usd: x.p.tvl_usd,
      change_7d: x.p.change_7d, listed_at: x.p.listed_at, age_days: x.age, watchlist: watch.has(x.p.slug), token_status: 'pre-token',
      derivative: x.deriv, implied_value_usd: x.implied, implied_to_tvl: r4(x.implied / x.p.tvl_usd), drop_per_1k_usd: x.dropPer1k,
      farm_chain: chain, plan_cost: cost, model: x.m, farm_steps: plan.map(stepText), plan,
    };
  });
  const live: Live[] = s.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, symbol: p.symbol, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: r4(p.mcap_usd! / p.tvl_usd), change_7d: p.change_7d }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);
  const tokenNoCap = s.protocols.filter((p) => hasToken(p) && (p.mcap_usd === null || p.mcap_usd === 0)).length;
  const comps = [...table.values()].filter((c) => c.comps > 0).sort((a, b) => b.comps - a.comps || a.category.localeCompare(b.category));
  return { rows, live, comps, global, tokenNoCap };
}

/** Refuse a board the gate would refuse, before anything is written. */
export function boardIssue(rows: Row[], s: Snapshot): string | null {
  const known = new Set(s.protocols.map((p) => p.slug));
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows`;
  for (const [i, r] of rows.entries()) {
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (r.rank !== i + 1) return `rank ${r.rank} at ${i}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `value rises at rank ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) return `bad value at ${r.slug}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12 || r.farm_steps.some((t) => t.trim().length < 20 || t.trim().length > 600)) return `farm steps at ${r.slug}`;
  }
  const have = new Set(rows.map((r) => r.slug));
  const missing = s.watchlist.filter((w) => !have.has(w));
  return missing.length > 0 ? `watchlist missing ${missing.join(', ')}` : null;
}

export function parseSnapshot(text: string): Snapshot {
  const o = JSON.parse(text) as Snapshot;
  if (typeof o.as_of !== 'string' || !Array.isArray(o.protocols) || !Array.isArray(o.watchlist) || typeof o.floor_usd !== 'number') throw new Error('snapshot.json is not the token-radar shape');
  return o;
}
