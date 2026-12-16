'use client';

import { Button, Group, Modal, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import type { SiteDetails } from '../domain/document';

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 160;

type SiteDetailsErrors = Partial<Record<keyof SiteDetails, string>>;

type SiteDetailsModalProps = {
  opened: boolean;
  onClose: () => void;
  details: SiteDetails;
  canEdit: boolean;
  /** Applies valid details to the draft; returns the field errors of invalid ones. */
  onChange: (details: SiteDetails) => SiteDetailsErrors | null;
};

/** Edits the title and description used by the public page, search engines and link previews. */
export function SiteDetailsModal({ opened, onClose, ...props }: SiteDetailsModalProps) {
  return (
    <Modal opened={opened} onClose={onClose} title="Datos del sitio" centered>
      {/* Mounted only while open, so each opening starts from the current draft. */}
      {opened && <SiteDetailsForm {...props} onClose={onClose} />}
    </Modal>
  );
}

function SiteDetailsForm({ details, canEdit, onChange, onClose }: Omit<SiteDetailsModalProps, 'opened'>) {
  const [draft, setDraft] = useState(details);
  const [errors, setErrors] = useState<SiteDetailsErrors>({});

  function update(patch: Partial<SiteDetails>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    setErrors(onChange(next) ?? {});
  }

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        Se muestran en la pestaña del navegador, en buscadores y al compartir el enlace. Se publican con la siguiente publicación.
      </Text>
      <TextInput
        label="Título"
        required
        maxLength={TITLE_MAX}
        description={`${draft.title.length}/${TITLE_MAX} caracteres`}
        value={draft.title}
        disabled={!canEdit}
        error={errors.title}
        onChange={(event) => update({ title: event.currentTarget.value })}
      />
      <Textarea
        label="Descripción"
        autosize
        minRows={2}
        maxRows={5}
        maxLength={DESCRIPTION_MAX}
        description={`${draft.description.length}/${DESCRIPTION_MAX} caracteres`}
        value={draft.description}
        disabled={!canEdit}
        error={errors.description}
        onChange={(event) => update({ description: event.currentTarget.value })}
      />
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>Cerrar</Button>
      </Group>
    </Stack>
  );
}
