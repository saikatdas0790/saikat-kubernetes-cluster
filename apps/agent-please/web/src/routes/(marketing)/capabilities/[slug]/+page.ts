import { error } from '@sveltejs/kit';
import { capabilities } from '#lib/marketingContent.js';

export function entries() {
  return capabilities.map((capability) => ({ slug: capability.slug }));
}

export function load({ params }: { params: { slug: string } }) {
  const capability = capabilities.find(
    (candidate) => candidate.slug === params.slug
  );
  if (!capability) {
    error(404, 'Capability not found');
  }
  return { capability };
}