import type { CSSProperties } from 'react';
import { portfolioBlockRegistry, requireBlock, toBlockSchemaRegistry } from '../../blocks';
import { createSiteDocumentSchema, type SiteDocument, type ThemeTokens } from '../../site-document';
import type { PublishedSite } from '../domain/published-site';
import styles from './publication.module.css';

const snapshotSchema = createSiteDocumentSchema(toBlockSchemaRegistry(portfolioBlockRegistry));

/** One page of a published snapshot, validated with the same block registry as the editor. */
export type PublishedPage = {
  theme: ThemeTokens;
  blocks: SiteDocument['pages'][number]['blocks'];
};

/**
 * Reads the page at `pagePath` from the published snapshot.
 *
 * The snapshot was valid when it was published, but the block registry may have changed since then.
 * A snapshot that no longer validates is a live site that stopped working, so it is logged with ids
 * and no content, and resolves to null like a site that does not exist. A missing page also resolves
 * to null.
 */
export function readPublishedPage(
  site: Pick<PublishedSite, 'projectId' | 'siteVersionId' | 'document'>,
  pagePath: string,
): PublishedPage | null {
  const parsed = snapshotSchema.safeParse(site.document);
  if (!parsed.success) {
    console.error('published_snapshot_invalid', { projectId: site.projectId, siteVersionId: site.siteVersionId });
    return null;
  }

  const wanted = withoutTrailingSlash(pagePath);
  const page = parsed.data.pages.find((candidate) => withoutTrailingSlash(candidate.path) === wanted);
  return page ? { theme: parsed.data.site.theme, blocks: page.blocks } : null;
}

function withoutTrailingSlash(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

type PublishedSiteViewProps = {
  page: PublishedPage;
  /** Public route of the site's forms; only the published page enables them. */
  contactFormEndpoint: string;
};

/**
 * Public page of a published snapshot. It composes the same block renderers as the editor canvas,
 * without editor hooks. Hidden blocks are left out of the HTML, so their content is never sent.
 */
export default function PublishedSiteView({ page, contactFormEndpoint }: PublishedSiteViewProps) {
  const style = {
    background: page.theme.colors.background,
    color: page.theme.colors.text,
  } satisfies CSSProperties;

  return (
    <main className={styles.site} style={style}>
      {page.blocks.map((block) => {
        if (block.props.hidden === true) return null;
        const Block = requireBlock(portfolioBlockRegistry, block.type).reactComponent;
        return (
          <Block
            key={block.id}
            blockId={block.id}
            theme={page.theme}
            props={block.props}
            contactFormEndpoint={contactFormEndpoint}
          />
        );
      })}
    </main>
  );
}
