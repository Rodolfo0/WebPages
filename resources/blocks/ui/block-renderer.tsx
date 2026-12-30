import type { CSSProperties, ReactNode } from 'react';
import type { JsonValue, ThemeTokens } from '../../site-document';
import { blockThemeStyle } from './block-theme-style';
import styles from './block.module.css';

/** Property names the renderer receives outside the block props; schemas must reject them. */
export const BLOCK_RENDER_PROP_NAMES = ['theme', 'blockId', 'onAction', 'contactFormEndpoint'] as const;

export type HeadingLevel = 1 | 2 | 3;
export type BlockAlignment = 'left' | 'center' | 'right';

export type BlockAction = {
  type: 'contact-submit' | 'link-follow';
  payload?: Record<string, JsonValue>;
};

/** Props the renderer adds on top of the block's validated props. */
export type BlockRenderContext = {
  /** Id of the block instance; blocks derive page-unique ids from it. */
  blockId: string;
  /** Theme tokens of the document that owns the block instance. */
  theme: ThemeTokens;
  /** Optional editor hook; the public renderer ignores it. */
  onAction?: (action: BlockAction) => void;
  /**
   * Public route that receives contact form messages. Only the published-site renderer passes it;
   * without it (editor canvas, previews) the form renders disabled.
   */
  contactFormEndpoint?: string;
};

/**
 * Props received by a block renderer: its own validated props plus the render context.
 *
 * The two sides are kept separate instead of intersecting them, so block props never have to admit
 * the renderer's function-typed callbacks through their JSON index signature.
 */
export type BlockRenderProps<P extends Record<string, JsonValue>> = BlockRenderContext & {
  props: P;
};

export type BlockHeadingProps = {
  id: string;
  level: HeadingLevel;
  children: string;
  visuallyHidden?: boolean;
};

export function BlockHeading({ id, level, children, visuallyHidden = false }: BlockHeadingProps) {
  const Tag = `h${level}` as 'h1' | 'h2' | 'h3';
  return <Tag id={id} className={visuallyHidden ? styles.visuallyHidden : styles.heading}>{children}</Tag>;
}

export type BlockSectionProps = {
  /** Current section alignment, applied with logical text alignment. */
  align: BlockAlignment;
  /** Vertical density of the section frame and its content. */
  spacing: 'compact' | 'comfortable' | 'spacious';
  theme: ThemeTokens;
  /**
   * Optional in-page anchor rendered as the section id, so a sibling block can link to `#anchor`.
   * Unset means the section is not addressable, and the id attribute is omitted.
   */
  anchor?: string;
  /** Accessible name used by `aria-labelledby`; it points to a visible or hidden heading. */
  headingId: string;
  /** Visible text of the heading. It doubles as the accessible name of the section. */
  heading: string;
  headingLevel: HeadingLevel;
  /**
   * Where the heading is rendered. `frame` puts it above the content; `visually-hidden` keeps it only
   * as the accessible name; `content` means the block renders its own `BlockHeading` with `headingId`.
   */
  headingPlacement?: 'frame' | 'visually-hidden' | 'content';
  /** Hides the heading and the content from view while keeping the section in the document. */
  hidden: boolean;
  /** Optional class name attached to the section element. */
  className?: string;
  /** Visual setup identifier (e.g. 'default', 'modern', 'artsy'). */
  'data-setup'?: string;
  children: ReactNode;
};

/**
 * Visual frame shared by every block renderer.
 *
 * The section is semantically labelled, applies the document theme through custom properties and
 * never relies on dashboard styles, so the editor canvas and the public page look the same.
 */
export function BlockSection({
  align,
  spacing,
  theme,
  anchor,
  headingId,
  heading,
  headingLevel,
  headingPlacement = 'frame',
  hidden,
  className,
  'data-setup': dataSetup,
  children,
}: BlockSectionProps) {
  return (
    <section
      id={anchor || undefined}
      aria-labelledby={headingId}
      className={[styles.root, className].filter(Boolean).join(' ')}
      data-block-align={align}
      data-block-spacing={spacing}
      data-block-hidden={hidden ? 'true' : undefined}
      data-setup={dataSetup}
      // Visibility comes from the block stylesheet, so the block keeps its own appearance rules.
      inert={hidden || undefined}
      style={{ ...blockThemeStyle(theme), textAlign: align } as CSSProperties}
    >
      <div className={styles.inner}>
        {headingPlacement === 'content' ? null : (
          <BlockHeading id={headingId} level={headingLevel} visuallyHidden={headingPlacement === 'visually-hidden'}>
            {heading}
          </BlockHeading>
        )}
        <div className={styles.body}>{children}</div>
      </div>
    </section>
  );
}

export { styles as blockStyles };

