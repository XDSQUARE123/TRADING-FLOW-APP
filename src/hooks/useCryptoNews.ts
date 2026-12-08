import { useCallback, useEffect, useState } from 'react';
import type { NewsArticle } from '../types/market';
import { classifyNewsSentiment } from '../utils/newsSentiment';

const NEWS_CACHE_TTL_MS = 3 * 60_000; // 3-minute client cache

const LIVE_RSS_FEEDS: Array<{ source: string; url: string }> = [
  {
    source: 'Cointelegraph',
    url: 'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fcointelegraph.com%2Frss',
  },
  {
    source: 'CoinDesk',
    url: 'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fwww.coindesk.com%2Farc%2Foutboundfeeds%2Frss%2F',
  },
  {
    source: 'Decrypt',
    url: 'https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fdecrypt.co%2Ffeed',
  },
];

interface Rss2JsonItem {
  title?: string;
  pubDate?: string;
  link?: string;
  guid?: string;
  author?: string;
  description?: string;
  categories?: string[];
}

interface Rss2JsonResponse {
  status?: string;
  feed?: { title?: string };
  items?: Rss2JsonItem[];
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePubDateMs(pubDate?: string): number {
  if (!pubDate) return Date.now();
  // rss2json returns UTC strings like "2026-12-06 07:40:00"
  const normalized = pubDate.includes('T') ? pubDate : `${pubDate.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

let cachedNews: { articles: NewsArticle[]; fetchedAt: number } | null = null;

export interface UseCryptoNewsResult {
  articles: NewsArticle[];
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  refresh: () => void;
}

export function useCryptoNews(): UseCryptoNewsResult {
  const [articles, setArticles] = useState<NewsArticle[]>(() => cachedNews?.articles ?? []);
  const [loading, setLoading] = useState<boolean>(() => !cachedNews);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(
    () => cachedNews?.fetchedAt ?? null
  );

  const loadNews = useCallback(async (force = false) => {
    if (!force && cachedNews && Date.now() - cachedNews.fetchedAt < NEWS_CACHE_TTL_MS) {
      setArticles(cachedNews.articles);
      setLastUpdatedAt(cachedNews.fetchedAt);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const results = await Promise.allSettled(
        LIVE_RSS_FEEDS.map(async (feedCfg) => {
          const res = await fetch(feedCfg.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as Rss2JsonResponse;
          if (data.status !== 'ok' || !Array.isArray(data.items)) {
            throw new Error('Malformed feed response');
          }
          return data.items.map((item, idx): NewsArticle => {
            const title = stripHtmlTags(item.title || 'Crypto Market Update');
            const body = stripHtmlTags(item.description || '');
            const categories = Array.isArray(item.categories)
              ? item.categories.map((c) => String(c).trim()).filter(Boolean)
              : [];
            return {
              id: `${feedCfg.source}-${item.guid || item.link || idx}`,
              title,
              body,
              url: item.link || 'https://cointelegraph.com/',
              source: feedCfg.source,
              publishedAt: parsePubDateMs(item.pubDate),
              categories,
              tags: categories,
              sentiment: classifyNewsSentiment(title, body),
            };
          });
        })
      );

      const merged: NewsArticle[] = [];
      const seenTitles = new Set<string>();

      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const art of r.value) {
            const norm = art.title.toLowerCase();
            if (seenTitles.has(norm)) continue;
            seenTitles.add(norm);
            merged.push(art);
          }
        }
      }

      if (merged.length === 0) {
        throw new Error('No live news articles available');
      }

      merged.sort((a, b) => b.publishedAt - a.publishedAt);
      const topArticles = merged.slice(0, 45);
      const now = Date.now();
      cachedNews = { articles: topArticles, fetchedAt: now };
      setArticles(topArticles);
      setLastUpdatedAt(now);
      setLoading(false);
    } catch {
      setError('Live news feeds temporarily unavailable. Retry in a moment.');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNews(false);
    const interval = setInterval(() => {
      void loadNews(false);
    }, NEWS_CACHE_TTL_MS);
    return () => clearInterval(interval);
  }, [loadNews]);

  return {
    articles,
    loading,
    error,
    lastUpdatedAt,
    refresh: () => void loadNews(true),
  };
}
