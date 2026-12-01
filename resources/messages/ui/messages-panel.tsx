'use client';

import { Alert, Button, Loader, Select, Stack, Text, Title } from '@mantine/core';
import { Inbox } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import MessagesInbox from './messages-inbox';
import styles from './messages-inbox.module.css';

type ReadableProject = { id: string; name: string; slug: string };
type ProjectsResponse = {
  projects?: (ReadableProject & { canReadMessages: boolean })[];
  message?: string;
};
type Problem = { session: boolean; message: string };

/**
 * Messages panel: choose a project and see its inbox.
 *
 * The URL holds the selection, so it survives reloads and can be shared. A project missing from the
 * list still opens from its URL: members with `messages:read` but not `project:read` cannot list it.
 * The inbox routes decide the access in every case.
 */
export default function MessagesPanel({ projectId }: { projectId: string | null }) {
  const router = useRouter();
  const [projects, setProjects] = useState<ReadableProject[] | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetch('/api/projects', { cache: 'no-store' })
      .then(async (response) => ({ response, result: await response.json() as ProjectsResponse }))
      .then(({ response, result }) => {
        if (!active) return;
        if (response.ok) {
          setProjects((result.projects ?? []).filter((project) => project.canReadMessages));
          setProblem(null);
          return;
        }
        setProblem(response.status === 401
          ? { session: true, message: 'Inicia sesión para consultar los mensajes.' }
          : { session: false, message: result.message ?? 'No se pudieron cargar tus proyectos.' });
      })
      .catch(() => {
        if (active) setProblem({ session: false, message: 'No se pudo conectar con el servidor. Inténtalo de nuevo.' });
      });
    return () => { active = false; };
  }, [attempt]);

  const selectedId = projectId ?? projects?.[0]?.id ?? null;
  const listed = projects?.some((project) => project.id === selectedId) ?? false;

  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <Title order={1} className={styles.title}>Mensajes</Title>
          {projects && projects.length > 0 && (
            <Select
              label="Proyecto"
              className={styles.projectSelect}
              placeholder="Elige un proyecto"
              data={projects.map((project) => ({ value: project.id, label: `${project.name} (/s/${project.slug})` }))}
              value={listed ? selectedId : null}
              allowDeselect={false}
              searchable={projects.length > 8}
              nothingFoundMessage="Ningún proyecto coincide."
              onChange={(value) => {
                if (value) router.replace(`/app/messages?project=${encodeURIComponent(value)}`);
              }}
            />
          )}
        </header>

        {problem ? (
          <Alert color="red" role="alert" title="No se pudo completar la solicitud">
            <Stack gap="sm" align="flex-start">
              <Text size="sm">{problem.message}</Text>
              {problem.session
                ? <Button component="a" href="/">Iniciar sesión</Button>
                : <Button variant="default" onClick={() => { setProblem(null); setAttempt(attempt + 1); }}>Reintentar</Button>}
            </Stack>
          </Alert>
        ) : !projects ? (
          <div className={styles.centered} role="status" aria-label="Cargando proyectos"><Loader /></div>
        ) : selectedId ? (
          <MessagesInbox key={selectedId} projectId={selectedId} showProjectName={!listed} />
        ) : (
          <div className={styles.centered}>
            <Inbox size={26} strokeWidth={1.7} aria-hidden="true" />
            <Text c="var(--muted)">No tienes proyectos con mensajes disponibles.</Text>
          </div>
        )}
      </div>
    </main>
  );
}
