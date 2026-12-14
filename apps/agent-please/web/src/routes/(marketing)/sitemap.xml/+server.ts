import {
  capabilities,
  investorPage,
  legalPages,
  marketingSite
} from '#lib/marketingContent.js';

export const prerender = true;

export function GET() {
  const latestCapabilityUpdate = capabilities.reduce<string>(
    (latest, capability) =>
      capability.updatedAt > latest ? capability.updatedAt : latest,
    marketingSite.updatedAt
  );
  const pages = [
    { path: '/', updatedAt: latestCapabilityUpdate },
    { path: '/capabilities', updatedAt: latestCapabilityUpdate },
    ...capabilities.map((capability) => ({
      path: `/capabilities/${capability.slug}`,
      updatedAt: capability.updatedAt
    })),
    { path: '/investors', updatedAt: investorPage.updatedAt },
    ...Object.values(legalPages).map((page) => ({
      path: page.path,
      updatedAt: page.updatedAt
    }))
  ];
  const urls = pages
    .map(
      (page) =>
        `    <url><loc>${marketingSite.url}${page.path}</loc><lastmod>${page.updatedAt}</lastmod></url>`
    )
    .join('\n');
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;

  return new Response(sitemap, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600'
    }
  });
}