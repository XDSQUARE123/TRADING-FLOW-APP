import { useMemo, useState } from 'react';
import { ExternalLink, Newspaper, RefreshCw } from 'lucide-react';
import type { NewsArticle, NewsSentiment } from '../types/market';
import { formatRelativeTime, matchesCoinNews } from '../utils/newsSentiment';
import { stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';

interface NewsFeedProps {
  selectedSymbol: string;
  articles: NewsArticle[];
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  onRefresh: () => void;
}

type NewsTab = 'coin' | 'all';

function getSentimentBadgeClass(sentiment: NewsSentiment): string {
  switch (sentiment) {
    case 'BULLISH':
      return 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/30';
    case 'BEARISH':
      return 'text-rose-700 dark:text-rose-300 bg-rose-500/12 border-rose-500/30';
    case 'NEUTRAL':
      return 'text-slate-600 dark:text-[#9CA2B4] bg-slate-100 dark:bg-white/[0.05] border-slate-200 dark:border-white/[0.1]';
  }
}

function sanitizeExternalUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return '#';
}

export function NewsFeed({
  selectedSymbol,
  articles,
  loading,
  error,
  lastUpdatedAt,
  onRefresh,
}: NewsFeedProps) {
  const [activeTab, setActiveTab] = useState<NewsTab>('coin');
  const baseTicker = stripUsdt(selectedSymbol.toUpperCase());

  const coinArticles = useMemo(
    () => articles.filter((a) => matchesCoinNews(a, selectedSymbol)),
    [articles, selectedSymbol]
  );

  const visibleArticles = activeTab === 'coin' ? coinArticles : articles;

  const sentimentSummary = useMemo(() => {
    let bullish = 0;
    let bearish = 0;
    let neutral = 0;
    for (const a of visibleArticles) {
      if (a.sentiment === 'BULLISH') bullish++;
      else if (a.sentiment === 'BEARISH') bearish++;
      else neutral++;
    }
    return { bullish, bearish, neutral };
  }, [visibleArticles]);

  return (
    <section
      aria-label="Live Crypto News and Sentiment Feed"
      className="space-y-4"
      data-testid="crypto-news-feed"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CoinIcon symbol={selectedSymbol} size={30} />
          <div>
            <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-slate-900 dark:text-white">
              Crypto News &amp; Sentiment
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-[#7D8294]">
              Live headlines with automated keyword sentiment classification
              {lastUpdatedAt ? ` · Cached ${formatRelativeTime(lastUpdatedAt)}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="News Feed Filter"
            className="flex items-center rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#14161D] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'coin'}
              onClick={() => setActiveTab('coin')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === 'coin'
                  ? 'bg-[#4B7BFF] text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
              }`}
            >
              {baseTicker} News ({coinArticles.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'all'}
              onClick={() => setActiveTab('all')}
              className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                activeTab === 'all'
                  ? 'bg-[#4B7BFF] text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
              }`}
            >
              All Market ({articles.length})
            </button>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh crypto news"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-[#D6DAE6] hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Sentiment Tally Strip */}
      <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#121319] px-4 py-2.5 text-xs">
        <span className="font-semibold text-slate-800 dark:text-[#D6DAE6]">Feed Sentiment</span>
        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
          {sentimentSummary.bullish} Bullish
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-white/15">
          ·
        </span>
        <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
          {sentimentSummary.bearish} Bearish
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-white/15">
          ·
        </span>
        <span className="font-mono text-slate-600 dark:text-[#9CA2B4] tabular-nums">
          {sentimentSummary.neutral} Neutral
        </span>
      </div>

      {error && articles.length === 0 ? (
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B6BEF]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry Feed</span>
          </button>
        </div>
      ) : loading && articles.length === 0 ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading live crypto news">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-2xl border border-slate-200 dark:border-white/[0.05] bg-slate-100 dark:bg-[#151720] animate-pulse"
            />
          ))}
        </div>
      ) : visibleArticles.length === 0 && activeTab === 'coin' ? (
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-8 text-center space-y-3">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#4B7BFF]/15 text-[#4B7BFF]">
            <Newspaper className="h-5 w-5" />
          </span>
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            No recent headlines specifically mentioning {baseTicker}
          </p>
          <p className="text-xs text-slate-600 dark:text-[#848899] max-w-md mx-auto">
            CryptoCompare updates every few minutes. Switch to All Market news to monitor broader
            macro and liquidity catalysts right now.
          </p>
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#3B6BEF] transition-colors"
          >
            <span>View All Market News ({articles.length})</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleArticles.slice(0, 30).map((article) => (
            <a
              key={article.id}
              href={sanitizeExternalUrl(article.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="group glass-surface flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 transition-all duration-150 hover:border-[#4B7BFF]/55 hover:bg-blue-50/40 dark:hover:bg-[#191C27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4B7BFF]"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wide ${getSentimentBadgeClass(
                      article.sentiment
                    )}`}
                  >
                    {article.sentiment}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-[#7D8294] tabular-nums">
                    {formatRelativeTime(article.publishedAt)}
                  </span>
                </div>

                <h3 className="text-[14px] font-semibold leading-snug text-slate-900 dark:text-white group-hover:text-blue-700 dark:group-hover:text-[#98B4FF] transition-colors line-clamp-2">
                  {article.title}
                </h3>

                {article.body && (
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-[#8B90A2] line-clamp-2">
                    {article.body}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-slate-200 dark:border-white/[0.05] pt-2.5 text-[11.5px] text-slate-500 dark:text-[#7D8294]">
                <span className="font-medium text-slate-700 dark:text-[#B8BECE] truncate">
                  {article.source}
                </span>
                <span className="inline-flex items-center gap-1 text-blue-600 dark:text-[#86A8FF] shrink-0">
                  <span>Read</span>
                  <ExternalLink className="h-3 w-3" />
                </span>
              </div>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
