// Netlify forwards the matched query string on declarative redirects. Remove the
// consumed legacy id so old bookmarks land directly on the exact article canonical.
import '../../assets/js/content.js';

export default function legacyArticleUrl(request, context) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  const group = url.pathname.slice(1).replace(/\.html$/, '');
  if (
    !id ||
    !globalThis.TAEJANG_CONTENT[group]?.some((item) => item.status === 'published' && item.id === id)
  ) {
    return context.next();
  }
  url.pathname = '/' + group + '/' + id;
  url.searchParams.delete('id');
  return Response.redirect(url, 301);
}
export const config = {
  path: ['/activities', '/activities.html', '/workplace', '/workplace.html'],
};
