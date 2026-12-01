'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import styles from './section-stack.module.css';

type Section = {
  id: string;
  label: string;
  content: ReactNode;
};

/** A made-up portfolio, so visitors try the product's main gesture with real content. */
const SECTIONS: readonly Section[] = [
  {
    id: 'presentacion',
    label: 'Presentación',
    content: (
      <>
        <p className={styles.name}>Lucía Ferrer</p>
        <p className={styles.text}>Arquitecta paisajista en Valencia. Diseño patios, azoteas y jardines que necesitan poca agua.</p>
      </>
    ),
  },
  {
    id: 'experiencia',
    label: 'Experiencia',
    content: (
      <dl className={styles.rows}>
        <div><dt>Estudio propio</dt><dd>Desde 2021</dd></div>
        <div><dt>Taller Ribera, jefa de proyecto</dt><dd>2016 a 2021</dd></div>
        <div><dt>Viveros del Turia, prácticas</dt><dd>2015</dd></div>
      </dl>
    ),
  },
  {
    id: 'proyectos',
    label: 'Proyectos',
    content: (
      <dl className={styles.rows}>
        <div><dt>Azotea comunitaria en Ruzafa</dt><dd>180 m²</dd></div>
        <div><dt>Patio de una escuela en Benimaclet</dt><dd>640 m²</dd></div>
        <div><dt>Jardín seco en Godella</dt><dd>320 m²</dd></div>
      </dl>
    ),
  },
  {
    id: 'contacto',
    label: 'Contacto',
    content: (
      <p className={styles.text}>Cuéntame qué espacio tienes, dónde está y cuánto sol recibe. Respondo en uno o dos días.</p>
    ),
  },
];

type Direction = -1 | 1;
type PendingMove = { tops: Map<string, number>; focus: string };

export default function SectionStack() {
  const [order, setOrder] = useState(() => SECTIONS.map(({ id }) => id));
  const [openId, setOpenId] = useState(SECTIONS[0].id);
  const [announcement, setAnnouncement] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const pendingMove = useRef<PendingMove | null>(null);

  function folders() {
    return Array.from(list.current?.querySelectorAll<HTMLElement>('[data-section]') ?? []);
  }

  function move(section: Section, direction: Direction) {
    const from = order.indexOf(section.id);
    const to = from + direction;
    if (to < 0 || to >= order.length) return;

    pendingMove.current = {
      tops: new Map(folders().map((folder) => [folder.dataset.section!, folder.getBoundingClientRect().top])),
      focus: `[data-section="${section.id}"] [data-direction="${direction}"]`,
    };
    const next = [...order];
    [next[from], next[to]] = [next[to], next[from]];
    setOrder(next);
    setAnnouncement(`${section.label} está ahora en la posición ${to + 1} de ${order.length}.`);
  }

  useLayoutEffect(() => {
    const pending = pendingMove.current;
    if (!pending) return;
    pendingMove.current = null;

    // Reordering can detach the pressed button, which would drop keyboard focus.
    list.current?.querySelector<HTMLElement>(pending.focus)?.focus({ preventScroll: true });

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const folder of folders()) {
      const before = pending.tops.get(folder.dataset.section!);
      const offset = before === undefined ? 0 : before - folder.getBoundingClientRect().top;
      if (offset) {
        folder.animate?.(
          [{ transform: `translateY(${offset}px)` }, { transform: 'none' }],
          { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
    }
  }, [order]);

  return (
    <div className={styles.stack}>
      <ol ref={list} className={styles.folders}>
        {order.map((id, index) => {
          const section = SECTIONS.find((candidate) => candidate.id === id)!;
          const open = id === openId;
          const contentId = `section-${id}`;
          return (
            <li key={id} className={styles.folder} data-section={id} data-open={open}>
              <button
                type="button"
                className={styles.tab}
                aria-expanded={open}
                aria-controls={contentId}
                onClick={() => setOpenId(id)}
              >
                {section.label}
              </button>
              <div className={styles.sheet} onClick={() => setOpenId(id)}>
                <div id={contentId} className={styles.reveal} inert={!open}>
                  <div className={styles.clip}>
                    <div className={styles.content}>
                      <div className={styles.copy}>{section.content}</div>
                      <div className={styles.moves}>
                        {/* aria-disabled keeps the button focusable when a section reaches either end. */}
                        <button type="button" className={styles.move} data-direction={-1}
                          aria-label={`Subir ${section.label}`} aria-disabled={index === 0}
                          onClick={() => move(section, -1)}>
                          <ArrowUp size={18} aria-hidden="true" />
                        </button>
                        <button type="button" className={styles.move} data-direction={1}
                          aria-label={`Bajar ${section.label}`} aria-disabled={index === order.length - 1}
                          onClick={() => move(section, 1)}>
                          <ArrowDown size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className={styles.announcement} aria-live="polite">{announcement}</p>
    </div>
  );
}
