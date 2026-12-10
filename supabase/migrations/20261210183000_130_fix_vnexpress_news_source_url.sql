-- Replace dead VnExpress RSS endpoint (HTTP 404) with reliable Google News RSS scoped to vnexpress.net

UPDATE public.news_sources
SET
  source_type = 'google_news_rss',
  feed_url = 'https://news.google.com/rss/search?q=site:vnexpress.net+pickleball&hl=vi&gl=VN&ceid=VN:vi',
  keyword_filter = '{}'::text[],
  last_error = NULL
WHERE feed_url = 'https://vnexpress.net/rss/the-thao.rss';

NOTIFY pgrst, 'reload schema';
