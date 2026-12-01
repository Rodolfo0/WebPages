'use client';

import { ActionIcon, Alert, NavLink } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { FolderKanban, LogOut, Mail, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import styles from './panel-shell.module.css';

const PANELS = [
  { href: '/app/projects', label: 'Proyectos', icon: FolderKanban },
  { href: '/app/messages', label: 'Mensajes', icon: Mail },
] as const;

const itemClassNames = { section: styles.itemIcon, label: styles.itemLabel };

/**
 * Frame of the private panels: navigation between them and the end of the session.
 *
 * On small screens the sidebar collapses to a rail of icons and expands over the content. The
 * breakpoint matches the one in the CSS module.
 */
export default function PanelShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const small = useMediaQuery('(max-width: 52rem)') ?? false;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const overlaid = small && expanded;

  useEffect(() => {
    if (!overlaid) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setExpanded(false);
      toggleRef.current?.focus();
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [overlaid]);

  async function signOut() {
    setExpanded(false);
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) {
        const result = await response.json() as { message?: string };
        setError(result.message ?? 'No se pudo cerrar la sesión.');
        return;
      }
      router.push('/');
    } catch {
      setError('No se pudo conectar con el servidor. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;

  return (
    <div className={styles.shell}>
      <aside id="panel-sidebar" className={styles.sidebar} data-expanded={expanded}>
        <div className={styles.group}>
          <div className={styles.toggle}>
            <ActionIcon
              ref={toggleRef}
              variant="subtle"
              color="gray"
              size="lg"
              aria-label={expanded ? 'Colapsar menú' : 'Expandir menú'}
              aria-expanded={expanded}
              aria-controls="panel-sidebar"
              onClick={() => setExpanded(!expanded)}
            >
              <ToggleIcon size={18} aria-hidden="true" />
            </ActionIcon>
          </div>
          <nav aria-label="Paneles" className={styles.group}>
            {PANELS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <NavLink
                  key={href}
                  component={Link}
                  href={href}
                  label={label}
                  classNames={itemClassNames}
                  active={active}
                  aria-current={active ? 'page' : undefined}
                  leftSection={<Icon size={18} aria-hidden="true" />}
                  onClick={() => setExpanded(false)}
                />
              );
            })}
          </nav>
        </div>
        <NavLink
          component="button"
          type="button"
          label="Cerrar sesión"
          classNames={itemClassNames}
          disabled={busy}
          leftSection={<LogOut size={18} aria-hidden="true" />}
          onClick={() => void signOut()}
        />
      </aside>
      {overlaid && <div className={styles.backdrop} aria-hidden="true" onClick={() => setExpanded(false)} />}
      <div className={styles.content} inert={overlaid}>
        {error && <Alert color="red" role="alert" m="md">{error}</Alert>}
        {children}
      </div>
    </div>
  );
}
