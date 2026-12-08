import type { NewsArticle, NewsSentiment } from '../types/market';
import { stripUsdt } from './format';

const COIN_NAME_ALIASES: Record<string, string[]> = {
  BTC: ['BTC', 'BITCOIN'],
  ETH: ['ETH', 'ETHEREUM', 'ETHER'],
  SOL: ['SOL', 'SOLANA'],
  BNB: ['BNB', 'BINANCE'],
  XRP: ['XRP', 'RIPPLE'],
  DOGE: ['DOGE', 'DOGECOIN'],
  ADA: ['ADA', 'CARDANO'],
  AVAX: ['AVAX', 'AVALANCHE'],
  SUI: ['SUI'],
  LINK: ['LINK', 'CHAINLINK'],
  DOT: ['DOT', 'POLKADOT'],
  TON: ['TON', 'TONCOIN', 'TELEGRAM'],
  TRX: ['TRX', 'TRON'],
  NEAR: ['NEAR'],
  ARB: ['ARB', 'ARBITRUM'],
  OP: ['OP', 'OPTIMISM'],
  APT: ['APT', 'APTOS'],
  PEPE: ['PEPE'],
  SHIB: ['SHIB', 'SHIBA'],
  LTC: ['LTC', 'LITECOIN'],
  BCH: ['BCH', 'BITCOIN CASH'],
  UNI: ['UNI', 'UNISWAP'],
  AAVE: ['AAVE'],
  ATOM: ['ATOM', 'COSMOS'],
  INJ: ['INJ', 'INJECTIVE'],
  RENDER: ['RENDER', 'RNDR'],
  FET: ['FET', 'ASI', 'FETCH'],
  TAO: ['TAO', 'BITTENSOR'],
  WIF: ['WIF', 'DOGWIFHAT'],
  MATIC: ['MATIC', 'POLYGON', 'POL'],
  POL: ['POL', 'POLYGON', 'MATIC'],
  FIL: ['FIL', 'FILECOIN'],
  HBAR: ['HBAR', 'HEDERA'],
  XLM: ['XLM', 'STELLAR'],
  WBETH: ['WBETH', 'ETH', 'ETHEREUM'],
};

const BULLISH_KEYWORDS = [
  'surge',
  'surges',
  'rally',
  'rallies',
  'breakout',
  'soar',
  'soars',
  'bullish',
  'all-time high',
  'ath',
  'approval',
  'approved',
  'inflow',
  'inflows',
  'adoption',
  'partnership',
  'institutional',
  'accumulation',
  'accumulate',
  'upgrade',
  'launch',
  'milestone',
  'rebound',
  'outperform',
  'buy',
  'gains',
  'record high',
  'etf inflow',
  'treasury',
];

const BEARISH_KEYWORDS = [
  'crash',
  'plunge',
  'plunges',
  'dump',
  'bearish',
  'hack',
  'hacked',
  'exploit',
  'exploited',
  'lawsuit',
  'sec sues',
  'ban',
  'banned',
  'outflow',
  'outflows',
  'liquidation',
  'liquidations',
  'sell-off',
  'selloff',
  'slump',
  'drop',
  'drops',
  'falls',
  'decline',
  'fraud',
  'bankruptcy',
  'insolvent',
  'warning',
  'probe',
  'investigation',
  'rug pull',
  'delist',
  'delisting',
];

/**
 * Lightweight client-side keyword/phrase sentiment classifier for crypto news headlines + body.
 */
export function classifyNewsSentiment(title: string, body = ''): NewsSentiment {
  const headlineLower = title.toLowerCase();
  const snippetLower = body.slice(0, 320).toLowerCase();

  let score = 0;

  for (const kw of BULLISH_KEYWORDS) {
    if (headlineLower.includes(kw)) score += 2;
    else if (snippetLower.includes(kw)) score += 1;
  }

  for (const kw of BEARISH_KEYWORDS) {
    if (headlineLower.includes(kw)) score -= 2;
    else if (snippetLower.includes(kw)) score -= 1;
  }

  if (score >= 2) return 'BULLISH';
  if (score <= -2) return 'BEARISH';
  return 'NEUTRAL';
}

/**
 * Returns searchable ticker + full name aliases for a Binance USDT symbol (e.g. SOLUSDT -> ['SOL', 'SOLANA']).
 */
export function getCoinAliases(symbol: string): string[] {
  const base = stripUsdt(symbol.toUpperCase());
  const mapped = COIN_NAME_ALIASES[base];
  if (mapped) return mapped;
  return [base];
}

/**
 * Checks whether a news article is relevant to the currently selected symbol.
 */
export function matchesCoinNews(article: NewsArticle, symbol: string): boolean {
  const aliases = getCoinAliases(symbol);
  const categorySet = new Set(article.categories.map((c) => c.toUpperCase()));
  const tagSet = new Set(article.tags.map((t) => t.toUpperCase()));
  const haystack = `${article.title} ${article.body.slice(0, 260)}`.toUpperCase();

  for (const alias of aliases) {
    if (categorySet.has(alias) || tagSet.has(alias)) return true;
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(haystack)) return true;
  }
  return false;
}

/**
 * Formats an article publish timestamp (ms) into concise relative time (e.g., "8m ago", "2h ago").
 */
export function formatRelativeTime(publishedAtMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - publishedAtMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}
