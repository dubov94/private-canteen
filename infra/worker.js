// @ts-check
// Cloudflare Worker on the site's Workers Custom Domain: forwards every request unchanged to
// the Cloud Run service (env.ORIGIN) and returns its response unchanged. Public JSON is kept
// at the edge for as long as the origin's Cache-Control allows; everything else follows
// Cloudflare's default caching. Infrastructure only: the application lives in the service.

const PUBLIC_JSON = /^\/(?:[a-z]{2,3}\/recipes|languages)\.json$/;

export default {
  /**
   * @param {Request} request
   * @param {{ ORIGIN: string }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return Response.redirect(url.href, 301);
    }
    // Only the scheme and host change, so no path can lead anywhere but the origin.
    const origin = new URL(env.ORIGIN);
    url.protocol = origin.protocol;
    url.host = origin.host;
    /** @type {RequestInit} */
    const init = {
      // Redirects (the language choice at /) go back to the browser.
      redirect: 'manual',
      // Cloudflare does not cache JSON by default; this makes it eligible, with its TTL
      // taken from the origin (s-maxage). Never applied to pages or errors.
      ...(PUBLIC_JSON.test(url.pathname) ? { cf: { cacheEverything: true } } : {}),
    };
    return fetch(new Request(url, request), init);
  },
};
