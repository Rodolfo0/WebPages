'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  Loader,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import type { HotkeyItem } from '@mantine/hooks';
import { DragDropProvider, DragOverlay, KeyboardSensor, PointerSensor, useDraggable, useDroppable } from '@dnd-kit/react';
import React, { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, Copy, Globe, ImageMinus, Monitor, Pencil, Redo2, Settings2, Smartphone, Trash2, Undo2, Upload } from 'lucide-react';
import { create, type Delta } from 'jsondiffpatch';
import { findMissingContentImageAltPaths, portfolioBlockRegistry, requireBlock } from '../../blocks';
import type { BlockProps, JsonValue, SiteDocument } from '../../site-document';
import {
  addBlockToDocument,
  BlockPropsValidationError,
  deleteBlockFromDocument,
  duplicateBlockInDocument,
  moveBlockInDocument,
  SiteDetailsValidationError,
  updateBlockProps,
  updateSiteDetails,
  type SiteDetails,
} from '../domain/document';
import styles from './editor.module.css';
import { SiteDetailsModal } from './site-details-modal';

type ProjectSummary = {
  id: string;
  name: string;
  slug: string;
  status: 'draft' | 'published' | 'archived';
  updatedAt: string;
  draftRevision: number;
  canEdit: boolean;
  canPublish: boolean;
};

type ProjectEditorResponse = {
  project?: ProjectSummary;
  draftDocument?: SiteDocument;
  message?: string;
};

type SaveDraftResponse = {
  project?: { draftRevision?: number };
  error?: string;
  message?: string;
};

type SaveStatus = 'saved' | 'saving' | 'error' | 'conflict';

const AUTOSAVE_DELAY_MS = 600;
/** Edits to the same text field closer than this pause are undone together. */
const HISTORY_GROUP_PAUSE_MS = 2000;

/** Read only from edit handlers; rendering never depends on the clock. */
function currentTime() {
  return Date.now();
}

class DraftConflictError extends Error {}

type EditorData = {
  project: ProjectSummary;
  draftDocument: SiteDocument;
};

type EditorAsset = { id: string; filename: string; createdAt: string };

type BlockSelection = {
  pageId: string;
  blockId: string;
};

type DropTarget = BlockSelection & { position: 'before' | 'after' };
type HistoryEntry = { delta: Delta };
type History = {
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** Text field whose edits the newest entry collects, and when it last changed. */
  group?: { key: string; at: number };
};
type EditorCommandScope = 'global' | 'editor' | 'canvas' | 'text-entry';
type EditorCommand = {
  id: string;
  hotkey: string;
  scope: EditorCommandScope;
  run: (event: globalThis.KeyboardEvent) => void;
};

const commandScopePriority: Record<EditorCommandScope, number> = {
  global: 0,
  editor: 1,
  canvas: 2,
  'text-entry': 2,
};

function isTextEntryTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (
    target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target.isContentEditable
    || target.closest('[contenteditable="true"]') !== null
  );
}

function isCommandScopeActive(scope: EditorCommandScope, event: globalThis.KeyboardEvent) {
  if (scope === 'global') return true;
  if (scope === 'editor') {
    return event.target instanceof Element
      && event.target.closest('[data-editor-command-scope~="editor"]') !== null;
  }
  if (scope === 'text-entry') return isTextEntryTarget(event.target);
  return event.target instanceof Element
    && event.target.closest('[data-editor-command-scope~="canvas"]') !== null;
}

const editorDiff = create({
  objectHash: (item, index) => {
    const id = (item as { id?: unknown }).id;
    return typeof id === 'string' ? id : `$$index:${index ?? 0}`;
  },
  cloneDiffValues: true,
});

function isSelected(selection: BlockSelection | null, pageId: string, blockId: string) {
  return selection !== null && selection.pageId === pageId && selection.blockId === blockId;
}

function selectionKey(selection: BlockSelection) {
  return JSON.stringify([selection.pageId, selection.blockId]);
}

function CanvasBlock({
  block,
  blockIndex,
  pageId,
  theme,
  selected,
  onSelect,
  registerFrame,
  draggable,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onMove,
  onRequestDelete,
  onDuplicate,
}: {
  block: SiteDocument['pages'][number]['blocks'][number];
  blockIndex: number;
  pageId: string;
  theme: SiteDocument['site']['theme'];
  selected: boolean;
  onSelect: (selection: BlockSelection) => void;
  registerFrame: (selection: BlockSelection, frame: HTMLDivElement | null) => void;
  draggable: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (event: React.DragEvent<HTMLDivElement>, selection: BlockSelection) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>, selection: BlockSelection) => void;
  onMove: (selection: BlockSelection, targetIndex: number) => void;
  onRequestDelete: (selection: BlockSelection) => void;
  onDuplicate: (selection: BlockSelection) => void;
}) {
  const definition = requireBlock(portfolioBlockRegistry, block.type);
  const BlockRenderer = definition.reactComponent;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.shiftKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      onSelect({ pageId, blockId: block.id });
      onDuplicate({ pageId, blockId: block.id });
      return;
    }
    if (event.key === 'Delete' || event.key === 'Del' || event.key === 'Backspace') {
      event.preventDefault();
      onSelect({ pageId, blockId: block.id });
      onRequestDelete({ pageId, blockId: block.id });
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      onSelect({ pageId, blockId: block.id });
      onMove({ pageId, blockId: block.id }, blockIndex + (event.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onSelect({ pageId, blockId: block.id });
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Seleccionar sección ${blockIndex + 1}: ${definition.label}`}
      aria-pressed={selected}
      data-selected={selected}
      className={styles.blockFrame}
      draggable={draggable}
      ref={(frame) => registerFrame({ pageId, blockId: block.id }, frame)}
      onClick={() => onSelect({ pageId, blockId: block.id })}
      onKeyDown={handleKeyDown}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(event) => onDragOver(event, { pageId, blockId: block.id })}
      onDrop={(event) => onDrop(event, { pageId, blockId: block.id })}
    >
      <div className={styles.renderedBlock} aria-hidden="true" inert>
        <BlockRenderer blockId={block.id} theme={theme} props={block.props} />
      </div>
    </div>
  );
}

type StructureDragData = {
  kind: 'section';
  pageId: string;
  blockId: string;
  blockIndex: number;
  blockCount: number;
  label: string;
  pagePath: string;
  selected: boolean;
};

type StructureDropData = {
  kind: 'section-position';
  pageId: string;
  blockId: string;
  position: DropTarget['position'];
};

const defaultPointerActivationConstraints = PointerSensor.defaults.activationConstraints;
function getStructurePointerActivationConstraints(event: PointerEvent) {
  if (typeof defaultPointerActivationConstraints !== 'function') return defaultPointerActivationConstraints;
  return defaultPointerActivationConstraints(event, { handle: undefined } as Parameters<typeof defaultPointerActivationConstraints>[1]);
}

const structurePointerSensor = PointerSensor.configure({
  activatorElements: (source) => [source.handle, source.element?.querySelector('[data-section-actions]')].filter((element): element is Element => element !== null && element !== undefined),
  activationConstraints: (event) => getStructurePointerActivationConstraints(event),
  preventActivation: (event, source) => {
    const target = event.target;
    const handle = source.handle;
    const actionArea = source.element?.querySelector('[data-section-actions]');
    return !(target instanceof Element && (handle?.contains(target) || actionArea?.contains(target)));
  },
});

function StructureSectionRow({
  id,
  data,
  canEdit,
  onKeyDown,
  children,
}: {
  id: string;
  data: StructureDragData;
  canEdit: boolean;
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
  children: (handleRef: (element: Element | null) => void) => React.ReactNode;
}) {
  const { ref, handleRef, isDragSource } = useDraggable({ id, data, disabled: !canEdit });

  return (
    <div ref={ref} className={styles.sectionRow} data-selected={data.selected} data-dragging-source={isDragSource} onKeyDown={onKeyDown}>
      <div className={styles.sectionRowInner}>{children(handleRef)}</div>
    </div>
  );
}

function StructureDropSlot({ data }: { data: StructureDropData }) {
  const { ref, isDropTarget } = useDroppable({ id: `slot:${data.pageId}:${data.blockId}:${data.position}`, data });
  return <div ref={ref} className={styles.sectionDropSlot} data-active={isDropTarget} aria-hidden="true" />;
}

function StructureSectionContents({
  data,
  canEdit,
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
  dragHandleRef,
}: {
  data: StructureDragData;
  canEdit: boolean;
  onSelect: () => void;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  dragHandleRef?: (element: Element | null) => void;
}) {
  return (
    <>
      <Button ref={dragHandleRef} data-drag-preview className={styles.sectionSelect} fullWidth size="compact-sm" variant={data.selected ? 'light' : 'subtle'} color={data.selected ? 'petroleo' : 'gray'} aria-pressed={data.selected} aria-label={`Seleccionar sección ${data.blockIndex + 1}: ${data.label}, página ${data.pagePath}`} title={data.label} onClick={onSelect} onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        onSelect();
        onMove(event.key === 'ArrowUp' ? -1 : 1);
      }}>
        <span className={styles.sectionIndex}>{data.blockIndex + 1}.</span>
        <span className={styles.sectionLabel}>{data.label}</span>
      </Button>
      <div className={styles.sectionActions} data-section-actions>
        <div className={styles.moveActions}>
          <Button className={styles.iconAction} size="compact-sm" variant="subtle" color="gray" aria-label={`Mover ${data.label} arriba`} title={`Mover ${data.label} arriba`} disabled={!canEdit || data.blockIndex === 0} onClick={() => onMove(-1)}><ArrowUp size={16} aria-hidden="true" /></Button>
          <Button className={styles.iconAction} size="compact-sm" variant="subtle" color="gray" aria-label={`Mover ${data.label} abajo`} title={`Mover ${data.label} abajo`} disabled={!canEdit || data.blockIndex === data.blockCount - 1} onClick={() => onMove(1)}><ArrowDown size={16} aria-hidden="true" /></Button>
        </div>
        <div className={styles.compositionActions}>
          <Button className={styles.iconAction} size="compact-sm" variant="subtle" color="gray" aria-label={`Duplicar ${data.label}`} title={`Duplicar ${data.label}`} disabled={!canEdit} onClick={onDuplicate}><Copy size={16} aria-hidden="true" /></Button>
          <Button className={styles.iconAction} size="compact-sm" color="red" variant="subtle" aria-label={`Eliminar ${data.label}`} title={`Eliminar ${data.label}`} disabled={!canEdit} onClick={onDelete}><Trash2 size={16} aria-hidden="true" /></Button>
        </div>
      </div>
    </>
  );
}

export default function ProjectEditor({ projectId }: { projectId: string }) {
  return <ProjectEditorSession key={projectId} projectId={projectId} />;
}

function ProjectEditorSession({ projectId }: { projectId: string }) {
  const [editorData, setEditorData] = useState<EditorData | null>(null);
  const [selection, setSelection] = useState<BlockSelection | null>(null);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [sectionsPanelVisible, setSectionsPanelVisible] = useState(true);
  const [history, setHistory] = useState<History>({ past: [], future: [] });
  const [catalogOpened, setCatalogOpened] = useState(false);
  const [siteDetailsOpened, setSiteDetailsOpened] = useState(false);
  const [blockPendingDelete, setBlockPendingDelete] = useState<{ pageId: string; blockId: string; label: string } | null>(null);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [propertyDraft, setPropertyDraft] = useState<BlockProps | null>(null);
  const [propertyErrors, setPropertyErrors] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [saveError, setSaveError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [publishSuccess, setPublishSuccess] = useState(false);
  const [reloadingDraft, setReloadingDraft] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageDragActive, setImageDragActive] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [projectAssets, setProjectAssets] = useState<EditorAsset[]>([]);
  const [imagePickerTargetPath, setImagePickerTargetPath] = useState<(string | number)[] | null>(null);
  const [assetPendingDelete, setAssetPendingDelete] = useState<EditorAsset | null>(null);
  const [assetPendingRename, setAssetPendingRename] = useState<EditorAsset | null>(null);
  const [renameFilename, setRenameFilename] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renamingAssetId, setRenamingAssetId] = useState<string | null>(null);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);
  const [draggedBlock, setDraggedBlock] = useState<BlockSelection | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  // The last draft the server confirmed, and the server revision it was stored under. Each save
  // sends that revision; the server rejects it if another tab saved a newer draft meanwhile.
  const lastSavedDraft = useRef('');
  const serverDraftRevision = useRef(0);
  const latestDraft = useRef<SiteDocument | null>(null);
  const saveInFlight = useRef(false);
  const saveQueued = useRef(false);
  const draftConflict = useRef(false);
  const canvasBlockFrames = useRef(new Map<string, HTMLDivElement>());
  const dragTargetBounds = useRef(new Map<string, DOMRect>());
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const skipSelectionScroll = useRef(false);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const imagePickerFileInputRef = useRef<HTMLInputElement | null>(null);
  const sectionsPanelRef = useRef<HTMLDivElement | null>(null);

  /** Pass the edited text field as `groupKey` so a run of keystrokes becomes one history entry. */
  function commitDocument(nextDocument: SiteDocument, groupKey?: string) {
    if (!editorData || JSON.stringify(nextDocument) === JSON.stringify(editorData.draftDocument)) return;
    const now = currentTime();
    const { group } = history;
    const openEntry = groupKey && group?.key === groupKey && now - group.at < HISTORY_GROUP_PAUSE_MS
      ? history.past.at(-1)
      : undefined;
    const previousDocument = openEntry
      ? editorDiff.unpatch(structuredClone(editorData.draftDocument), openEntry.delta) as SiteDocument
      : editorData.draftDocument;
    const delta = editorDiff.diff(previousDocument, nextDocument);
    const past = openEntry ? history.past.slice(0, -1) : history.past;
    // Without a delta the text is back where the group started, so there is nothing left to undo.
    setHistory({
      past: delta ? [...past, { delta }].slice(-20) : past,
      future: [],
      group: groupKey && delta ? { key: groupKey, at: now } : undefined,
    });
    if (saveStatus !== 'conflict') {
      setSaveStatus('saving');
      setSaveError('');
    }
    setEditorData({ ...editorData, draftDocument: nextDocument });
  }

  function changeSiteDetails(details: SiteDetails) {
    if (!editorData?.project.canEdit) return null;
    try {
      const field = details.title !== editorData.draftDocument.site.title ? 'title' : 'description';
      commitDocument(updateSiteDetails(editorData.draftDocument, details), `site:${field}`);
      return null;
    } catch (error) {
      if (error instanceof SiteDetailsValidationError) return error.fields;
      throw error;
    }
  }

  const syncSelectedProperties = useCallback((document: SiteDocument) => {
    if (!selection) return;
    const block = document.pages.find((page) => page.id === selection.pageId)
      ?.blocks.find((candidate) => candidate.id === selection.blockId);
    if (!block) return;
    const definition = portfolioBlockRegistry.get(block.type);
    setPropertyDraft(definition?.defaultProps
      ? { ...definition.defaultProps, ...block.props }
      : structuredClone(block.props));
    setPropertyErrors({});
  }, [selection]);

  const undoDocumentChange = useCallback(() => {
    if (!editorData?.project.canEdit || history.past.length === 0) return;
    const entry = history.past[history.past.length - 1];
    const previous = editorDiff.unpatch(structuredClone(editorData.draftDocument), entry.delta) as SiteDocument;
    setHistory((current) => ({
      past: current.past.slice(0, -1),
      future: [entry, ...current.future].slice(0, 20),
    }));
    if (saveStatus !== 'conflict') {
      setSaveStatus('saving');
      setSaveError('');
    }
    setEditorData({ ...editorData, draftDocument: previous });
    syncSelectedProperties(previous);
  }, [editorData, history, saveStatus, syncSelectedProperties]);

  const redoDocumentChange = useCallback(() => {
    if (!editorData?.project.canEdit || history.future.length === 0) return;
    const entry = history.future[0];
    const next = editorDiff.patch(structuredClone(editorData.draftDocument), entry.delta) as SiteDocument;
    setHistory((current) => ({
      past: [...current.past, entry].slice(-20),
      future: current.future.slice(1),
    }));
    if (saveStatus !== 'conflict') {
      setSaveStatus('saving');
      setSaveError('');
    }
    setEditorData({ ...editorData, draftDocument: next });
    syncSelectedProperties(next);
  }, [editorData, history, saveStatus, syncSelectedProperties]);

  function selectBlock(nextSelection: BlockSelection) {
    const panelScrollTop = sectionsPanelRef.current?.scrollTop ?? 0;
    setSelection(nextSelection);
    const page = editorData?.draftDocument.pages.find((candidate) => candidate.id === nextSelection.pageId);
    const block = page?.blocks.find((candidate) => candidate.id === nextSelection.blockId);
    const def = block ? portfolioBlockRegistry.get(block.type) : undefined;
    const initialProps = block
      ? (def?.defaultProps ? { ...def.defaultProps, ...block.props } : structuredClone(block.props))
      : null;
    setPropertyDraft(initialProps);
    setPropertyErrors({});
    requestAnimationFrame(() => {
      if (sectionsPanelRef.current) sectionsPanelRef.current.scrollTop = panelScrollTop;
    });
  }

  function registerCanvasBlock(selectionToRegister: BlockSelection, frame: HTMLDivElement | null) {
    const key = selectionKey(selectionToRegister);
    if (frame) {
      canvasBlockFrames.current.set(key, frame);
    } else {
      canvasBlockFrames.current.delete(key);
    }
  }

  const selectedPage = selection
    ? editorData?.draftDocument.pages.find((page) => page.id === selection.pageId)
    : undefined;
  const selectedBlock = selection
    ? selectedPage?.blocks.find((block) => block.id === selection.blockId)
    : undefined;
  const selectedDefinition = selectedBlock
    ? requireBlock(portfolioBlockRegistry, selectedBlock.type)
    : undefined;

  function humanizeProperty(key: string) {
    const labels: Record<string, string> = {
      setup: 'Estilo',
      headline: 'Titular', eyebrow: 'Texto superior', introduction: 'Presentación',
      imageAssetId: 'Imagen', imageAlt: 'Texto alternativo', ctaLabel: 'Texto del botón', ctaUrl: 'Enlace del botón',
      heading: 'Título', body: 'Contenido', message: 'Mensaje', email: 'Email', phone: 'Teléfono',
      location: 'Ubicación', copyright: 'Copyright', align: 'Alineación', spacing: 'Espaciado',
      hidden: 'Ocultar sección', accentColor: 'Color de énfasis', anchor: 'Ancla',
      entries: 'Entradas', items: 'Elementos', socials: 'Redes sociales', links: 'Enlaces',
      columns: 'Columnas', linkStyle: 'Estilo de enlaces', title: 'Título', summary: 'Resumen',
      quote: 'Opinión', person: 'Persona', role: 'Cargo', author: 'Autor', organization: 'Empresa', period: 'Periodo', description: 'Descripción',
      url: 'Enlace', linkLabel: 'Texto del enlace', label: 'Etiqueta', name: 'Nombre',
      formEnabled: 'Formulario de contacto', formSubmitLabel: 'Botón del formulario',
      formSuccessMessage: 'Mensaje de confirmación',
    };
    return labels[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase());
  }

  function updatePropertyDraft(nextDraft: BlockProps, groupKey?: string) {
    setPropertyDraft(nextDraft);
    if (!editorData || !selection || !selectedBlock) return;

    const missingImageAltPaths = findMissingContentImageAltPaths(nextDraft);
    if (missingImageAltPaths.length > 0) {
      setPropertyErrors(Object.fromEntries(missingImageAltPaths.map((path) => [path.map(String).join('.'), 'Añade texto alternativo para esta imagen.'])));
      return;
    }

    try {
      const nextDocument = updateBlockProps(
        editorData.draftDocument,
        selection.pageId,
        selection.blockId,
        nextDraft,
      );
      commitDocument(nextDocument, groupKey);
      setPropertyErrors({});
    } catch (error) {
      if (error instanceof BlockPropsValidationError) {
        const nextErrors: Record<string, string> = {};
        for (const issue of error.issues) {
          const issuePath = issue.path.map((segment) => String(segment)).join('.');
          const topKey = String(issue.path[0] ?? '');
          if (issuePath) nextErrors[issuePath] = issue.message;
          if (topKey && !nextErrors[topKey]) nextErrors[topKey] = issue.message;
        }
        setPropertyErrors(nextErrors);
      } else {
        setPropertyErrors({ root: error instanceof Error ? error.message : 'No se pudo actualizar la sección.' });
      }
    }
  }

  function maxLengthForProperty(key: string) {
    const limits: Record<string, number> = {
      headline: 120,
      introduction: 400,
      eyebrow: 60,
      imageAssetId: 128,
      imageAlt: 160,
      ctaLabel: 40,
      ctaUrl: 2048,
      heading: 60,
      body: 1200,
      message: 400,
      copyright: 120,
      location: 80,
      quote: 500,
      person: 80,
      role: 80,
      author: 80,
      organization: 80,
      period: 40,
      description: 400,
      summary: 300,
      title: 80,
      linkLabel: 40,
      url: 2048,
      label: 40,
      name: 80,
      anchor: 40,
      accentColor: 7,
      email: 254,
      phone: 40,
      formSubmitLabel: 40,
      formSuccessMessage: 160,
    };
    return limits[key];
  }

  function updateTextProperty(path: (string | number)[], value: JsonValue) {
    updateNestedProperty(path, value, JSON.stringify([selection, path]));
  }

  function updateNestedProperty(path: (string | number)[], value: JsonValue, groupKey?: string) {
    if (!propertyDraft || path.length === 0) return;
    const nextDraft = structuredClone(propertyDraft);
    let target = nextDraft as unknown as Record<string | number, JsonValue>;
    for (let index = 0; index < path.length - 1; index += 1) {
      target = target[path[index]] as unknown as Record<string | number, JsonValue>;
    }
    target[path[path.length - 1]] = value;
    updatePropertyDraft(nextDraft, groupKey);
  }

  async function uploadImage(file: File | null, targetPath: (string | number)[] = ['imageAssetId']) {
    if (!file || !editorData) return false;
    setUploadingImage(true);
    setUploadError('');
    try {
      const form = new FormData();
      form.set('file', file);
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, {
        method: 'POST',
        cache: 'no-store',
        body: form,
      });
      const result = await response.json().catch(() => ({})) as {
        asset?: EditorAsset;
        message?: string;
      };
      if (!response.ok) throw new Error(result.message ?? 'No se pudo subir la imagen.');
      if (!result.asset?.id) throw new Error('La subida no devolvió un identificador de imagen.');
      setProjectAssets((current) => [result.asset!, ...current.filter((asset) => asset.id !== result.asset!.id)]);
      updateNestedProperty(targetPath, result.asset.id);
      return true;
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'No se pudo subir la imagen.');
      return false;
    } finally {
      setUploadingImage(false);
    }
  }

  async function uploadImages(files: File[], targetPath: (string | number)[] = ['imageAssetId']) {
    if (files.length === 0 || !editorData?.project.canEdit) return false;
    setUploadingImage(true);
    setUploadError('');
    try {
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
      const uploadedAssets: EditorAsset[] = [];
      const failures: string[] = [];

      for (const file of files) {
        if (!allowedTypes.includes(file.type)) {
          failures.push(`${file.name}: tipo de imagen no permitido.`);
          continue;
        }

        try {
          const form = new FormData();
          form.set('file', file);
          const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, {
            method: 'POST',
            cache: 'no-store',
            body: form,
          });
          const result = await response.json().catch(() => ({})) as {
            asset?: EditorAsset;
            message?: string;
          };
          if (!response.ok) throw new Error(result.message ?? 'No se pudo subir la imagen.');
          if (!result.asset?.id) throw new Error('La subida no devolvió un identificador de imagen.');
          uploadedAssets.push(result.asset);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'No se pudo subir la imagen.';
          failures.push(`${file.name}: ${message}`);
        }
      }

      if (uploadedAssets.length > 0) {
        const uploadedIds = new Set(uploadedAssets.map((asset) => asset.id));
        setProjectAssets((current) => [...uploadedAssets, ...current.filter((asset) => !uploadedIds.has(asset.id))]);
        updateNestedProperty(targetPath, uploadedAssets[uploadedAssets.length - 1].id);
      }

      if (failures.length > 0) setUploadError(failures.join(' '));
      return uploadedAssets.length === files.length && failures.length === 0;
    } finally {
      setUploadingImage(false);
    }
  }

  async function renameImage(asset: EditorAsset) {
    if (!editorData?.project.canEdit) return false;
    setRenamingAssetId(asset.id);
    setRenameError('');
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(asset.id)}`, {
        method: 'PATCH',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: renameFilename }),
      });
      const result = await response.json().catch(() => ({})) as { asset?: EditorAsset; message?: string };
      if (!response.ok) throw new Error(result.message ?? 'No se pudo renombrar la imagen.');
      if (!result.asset) throw new Error('La respuesta no incluyó la imagen renombrada.');
      setProjectAssets((current) => current.map((candidate) => candidate.id === asset.id ? result.asset! : candidate));
      setAssetPendingRename(null);
      return true;
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : 'No se pudo renombrar la imagen.');
      return false;
    } finally {
      setRenamingAssetId(null);
    }
  }

  async function deleteImage(asset: EditorAsset) {
    if (!editorData?.project.canEdit) return false;
    setDeletingAssetId(asset.id);
    setUploadError('');
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(asset.id)}`, {
        method: 'DELETE',
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { error?: string; message?: string; draftDocument?: SiteDocument; draftRevision?: number };
      if (!response.ok) {
        const message = result.error === 'asset_in_use' || response.status === 409
          ? result.message ?? 'La imagen sigue en uso. Quita sus referencias de los bloques y publica una versión actualizada antes de eliminarla.'
          : result.message ?? 'No se pudo eliminar la imagen.';
        throw new Error(message);
      }
      setProjectAssets((current) => current.filter((candidate) => candidate.id !== asset.id));
      if (result.draftDocument) {
        setEditorData((current) => current ? { ...current, draftDocument: result.draftDocument! } : current);
        latestDraft.current = result.draftDocument;
        lastSavedDraft.current = JSON.stringify(result.draftDocument);
        if (typeof result.draftRevision === 'number') serverDraftRevision.current = result.draftRevision;
        setHistory({ past: [], future: [] });
        syncSelectedProperties(result.draftDocument);
      }
      return true;
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'No se pudo eliminar la imagen.');
      return false;
    } finally {
      setDeletingAssetId(null);
    }
  }

  /**
   * Saves the latest local draft. Only one request runs at a time, so responses cannot arrive out
   * of order; edits made while a request is pending are sent right after it with the new revision.
   * Local changes are never discarded here: a failure only changes the status shown to the user.
   */
  const saveDraftDocument = useCallback(async () => {
    if (draftConflict.current) return;
    if (saveInFlight.current) {
      saveQueued.current = true;
      return;
    }

    saveInFlight.current = true;
    try {
      for (;;) {
        saveQueued.current = false;
        const documentToSave = latestDraft.current;
        const serializedDraft = documentToSave ? JSON.stringify(documentToSave) : '';
        if (!documentToSave || serializedDraft === lastSavedDraft.current) {
          setSaveStatus('saved');
          setSaveError('');
          return;
        }

        setSaveStatus('saving');
        setSaveError('');
        try {
          const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
            method: 'PATCH',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftDocument: documentToSave,
              draftRevision: serverDraftRevision.current,
            }),
          });
          const result = await response.json().catch(() => ({})) as SaveDraftResponse;
          if (response.status === 409 && result.error === 'project_draft_conflict') {
            throw new DraftConflictError(result.message ?? 'Hay una versión más reciente del borrador.');
          }
          if (!response.ok) throw new Error(result.message ?? 'No se pudo guardar el borrador.');
          if (typeof result.project?.draftRevision !== 'number') {
            throw new Error('El servidor no confirmó la revisión guardada.');
          }

          serverDraftRevision.current = result.project.draftRevision;
          lastSavedDraft.current = serializedDraft;
        } catch (error) {
          if (error instanceof DraftConflictError) {
            draftConflict.current = true;
            setSaveStatus('conflict');
          } else {
            setSaveStatus('error');
          }
          setSaveError(error instanceof Error ? error.message : 'No se pudo guardar el borrador.');
          return;
        }

        if (!saveQueued.current) {
          const latestSerialized = latestDraft.current ? JSON.stringify(latestDraft.current) : '';
          // Newer edits still waiting for their pause keep the "saving" state until they are sent.
          if (latestSerialized === lastSavedDraft.current) {
            setSaveStatus('saved');
          }
          return;
        }
      }
    } finally {
      saveInFlight.current = false;
    }
  }, [projectId]);

  async function publishCurrentDraft() {
    if (!editorData?.project.canPublish || publishing) return;
    const localDraft = JSON.stringify(editorData.draftDocument);
    if (saveStatus !== 'saved' || localDraft !== lastSavedDraft.current || draftConflict.current) {
      setPublishError('Espera a que el borrador esté guardado antes de publicar.');
      return;
    }

    setPublishing(true);
    setPublishError('');
    setPublishSuccess(false);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/publish`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftRevision: serverDraftRevision.current }),
      });
      const result = await response.json().catch(() => ({})) as {
        project?: { status?: ProjectSummary['status']; siteVersionId?: string };
        message?: string;
      };
      if (!response.ok) throw new Error(result.message ?? 'No se pudo publicar el sitio.');
      setEditorData((current) => current && result.project?.status
        ? { ...current, project: { ...current.project, status: result.project.status } }
        : current);
      setPublishSuccess(true);
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : 'No se pudo publicar el sitio.');
    } finally {
      setPublishing(false);
    }
  }

  function renderPropertyEditor(key: string, value: JsonValue, path: (string | number)[]) {
    const exactPath = path.join('.');
    let imageOwner: unknown = propertyDraft;
    for (const segment of path.slice(0, -1)) {
      imageOwner = imageOwner && typeof imageOwner === 'object'
        ? (imageOwner as Record<string | number, unknown>)[segment]
        : undefined;
    }
    const imageAltRequired = key === 'imageAlt'
      && imageOwner !== null
      && typeof imageOwner === 'object'
      && typeof (imageOwner as Record<string, unknown>).imageAssetId === 'string'
      && ((imageOwner as Record<string, string>).imageAssetId.trim().length > 0);
    const missingImageAlt = key === 'imageAlt'
      && findMissingContentImageAltPaths(propertyDraft).some((missingPath) => missingPath.map(String).join('.') === exactPath);
    const error = propertyErrors[exactPath]
      ?? propertyErrors[String(path[0] ?? key)]
      ?? (missingImageAlt ? 'Añade texto alternativo para esta imagen.' : undefined);
    const label = humanizeProperty(key);
    const maxLength = maxLengthForProperty(key);
    const characterCount = typeof value === 'string'
      ? `${value.length}${maxLength ? `/${maxLength}` : ''}`
      : '';

    if (typeof value === 'boolean') {
      return (
        <Switch
          key={path.join('.')}
          label={label}
          checked={value}
          disabled={!editorData?.project.canEdit}
          error={error}
          onChange={(event) => updateNestedProperty(path, event.currentTarget.checked)}
        />
      );
    }

    if (typeof value === 'number') {
      return key === 'columns' ? (
        <Select
          key={path.join('.')}
          label={label}
          value={String(value)}
          disabled={!editorData?.project.canEdit}
          data={[{ value: '1', label: '1 columna' }, { value: '2', label: '2 columnas' }, { value: '3', label: '3 columnas' }]}
          error={error}
          onChange={(nextValue) => updateNestedProperty(path, nextValue ? Number(nextValue) : 0)}
        />
      ) : null;
    }

    if (typeof value === 'string') {
      if (key === 'setup') {
        return (
          <Select
            key={path.join('.')}
            label="Estilo"
            description="Elige el estilo visual para esta sección"
            value={value}
            disabled={!editorData?.project.canEdit}
            data={[
              { value: 'default', label: 'Clásico' },
              { value: 'modern', label: 'Moderno' },
              { value: 'artsy', label: 'Artístico' },
            ]}
            error={error}
            onChange={(nextValue) => updateNestedProperty(path, nextValue ?? 'default')}
          />
        );
      }
      if (key === 'imageAssetId') {
        const canEditImage = editorData?.project.canEdit ?? false;
        const selectedAsset = projectAssets.find((asset) => asset.id === value);
        return (
          <Stack key={path.join('.')} gap="xs">
            {projectAssets.length > 0 && (
              <Stack gap={6}>
                <Text size="sm" fw={500}>Imagen</Text>
                {selectedAsset ? (
                  <Card withBorder padding="xs" radius="md">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      {/* This image is served through the app's private asset route, so keep its URL unoptimized. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/assets/${encodeURIComponent(selectedAsset.id)}`} alt="" width={56} height={42}
                        style={{ width: 56, height: 42, objectFit: 'cover', borderRadius: 4, flexShrink: 0 }} />
                      <Text size="sm" title={selectedAsset.filename} lineClamp={1} style={{ minWidth: 0, flex: 1 }}>
                        {selectedAsset.filename}
                      </Text>
                    </div>
                  </Card>
                ) : (
                  <Text size="sm" c="dimmed">Sin imagen seleccionada</Text>
                )}
                <Button type="button" variant="default" disabled={!canEditImage || uploadingImage}
                  onClick={() => setImagePickerTargetPath(path)}>
                  {selectedAsset ? 'Cambiar imagen' : 'Elegir imagen'}
                </Button>
              </Stack>
            )}
            <input
              ref={imageFileInputRef}
              type="file"
              hidden
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0] ?? null;
                event.currentTarget.value = '';
                void uploadImage(file, path);
              }}
            />
            <div style={{ display: 'flex', gap: 8, width: '100%' }}>
              <Button
                type="button"
                variant="light"
                disabled={!canEditImage || uploadingImage}
                aria-label={uploadingImage ? 'Subiendo imagen' : 'Subir imagen'}
                title={uploadingImage ? 'Subiendo imagen' : 'Subir imagen'}
                onClick={() => imageFileInputRef.current?.click()}
                style={{ flex: 1 }}
              >{uploadingImage ? <Loader size="xs" /> : <Upload size={16} aria-hidden="true" />}
              </Button>
              <Button
                type="button"
                variant="subtle"
                color="red"
                aria-label="Quitar imagen"
                title="Quitar imagen"
                disabled={!canEditImage || uploadingImage || !value}
                style={{ flex: 1 }}
                onClick={() => {
                  setUploadError('');
                  updateNestedProperty(path, '');
                }}
              >
                <ImageMinus size={16} aria-hidden="true" />
              </Button>
            </div>
            {uploadError ? <Alert color="red" variant="light">{uploadError}</Alert> : null}
          </Stack>
        );
      }
      if (key === 'align') {
        return (
          <Select
            key={path.join('.')}
            label={label}
            value={value}
            disabled={!editorData?.project.canEdit}
            data={[
              { value: 'left', label: 'Izquierda' },
              { value: 'center', label: 'Centro' },
              { value: 'right', label: 'Derecha' },
            ]}
            error={error}
            onChange={(nextValue) => updateNestedProperty(path, nextValue ?? 'left')}
          />
        );
      }
      if (key === 'spacing') {
        return (
          <Select
            key={path.join('.')}
            label={label}
            value={value}
            disabled={!editorData?.project.canEdit}
            data={[
              { value: 'compact', label: 'Compacto' },
              { value: 'comfortable', label: 'Cómodo' },
              { value: 'spacious', label: 'Amplio' },
            ]}
            error={error}
            onChange={(nextValue) => updateNestedProperty(path, nextValue ?? 'comfortable')}
          />
        );
      }
      if (key === 'linkStyle') {
        return (
          <Select key={path.join('.')} label={label} value={value} data={[{ value: 'text', label: 'Texto' }, { value: 'buttons', label: 'Botones' }]}
            disabled={!editorData?.project.canEdit}
            error={error} onChange={(nextValue) => updateNestedProperty(path, nextValue ?? 'text')} />
        );
      }
      const isLong = ['introduction', 'message', 'body', 'summary', 'description', 'quote'].includes(key);
      if (isLong) {
        return (
          <Textarea key={path.join('.')} label={label} value={value} autosize minRows={2} maxRows={8}
            description={maxLength ? `${characterCount} caracteres` : undefined}
            maxLength={maxLength} disabled={!editorData?.project.canEdit}
            error={error} onChange={(event) => updateTextProperty(path, event.currentTarget.value)} />
        );
      }
      return (
        <TextInput
          key={path.join('.')}
          label={label}
          description={maxLength ? `${characterCount} caracteres` : undefined}
          placeholder={key === 'ctaUrl' || key === 'url' ? 'https://ejemplo.com' : undefined}
          maxLength={maxLength}
          disabled={!editorData?.project.canEdit}
          required={imageAltRequired}
          value={value}
          error={error}
          onChange={(event) => updateTextProperty(path, event.currentTarget.value)}
        />
      );
    }

    if (Array.isArray(value)) {
      if (value.every((item) => typeof item === 'string')) {
        return (
          <Textarea key={path.join('.')} label={label}
            description="Un elemento por línea"
            value={(value as string[]).join('\n')} autosize minRows={3}
            disabled={!editorData?.project.canEdit}
            error={error}
            onChange={(event) => updateTextProperty(path, event.currentTarget.value.split('\n'))} />
        );
      }
      return (
        <Stack key={path.join('.')} gap="sm">
          <Text size="sm" fw={700}>{label}</Text>
          {value.map((item, index) => (
            <Card key={index} withBorder padding="sm" radius="md">
              <Stack gap="sm">
                <Text size="xs" c="dimmed" fw={700}>{label} {index + 1}</Text>
                {item && typeof item === 'object' && !Array.isArray(item)
                  ? Object.entries(item).map(([childKey, childValue]) => renderPropertyEditor(
                      childKey,
                      childValue,
                      [...path, index, childKey],
                    ))
                  : null}
              </Stack>
            </Card>
          ))}
        </Stack>
      );
    }

    return null;
  }

  function addCatalogBlock(blockType: string) {
    if (!editorData?.project.canEdit) return;

    const pageId = selection?.pageId ?? editorData.draftDocument.pages[0]?.id;
    if (!pageId) {
      setCatalogError('No se encontró una página donde agregar la sección.');
      return;
    }

    try {
      const result = addBlockToDocument(editorData.draftDocument, pageId, blockType);
      commitDocument(result.document);
      setCatalogError('');
      setCatalogOpened(false);
      setCatalogSearch('');
      selectBlock({ pageId, blockId: result.blockId });
    } catch {
      setCatalogError('No se pudo agregar la sección. Inténtalo de nuevo.');
    }
  }

  function reorderBlock(pageId: string, blockId: string, targetIndex: number) {
    if (!editorData?.project.canEdit) return;
    const page = editorData.draftDocument.pages.find((candidate) => candidate.id === pageId);
    const currentIndex = page?.blocks.findIndex((block) => block.id === blockId) ?? -1;
    if (!page || currentIndex < 0 || targetIndex < 0 || targetIndex >= page.blocks.length || targetIndex === currentIndex) return;
    skipSelectionScroll.current = !isSelected(selection, pageId, blockId);
    commitDocument(moveBlockInDocument(editorData.draftDocument, pageId, blockId, targetIndex));
  }

  function duplicateBlock(pageId: string, blockId: string) {
    if (!editorData?.project.canEdit) return;
    const result = duplicateBlockInDocument(editorData.draftDocument, pageId, blockId);
    commitDocument(result.document);
    selectBlock({ pageId, blockId: result.blockId });
  }

  function deleteBlock(pageId: string, blockId: string) {
    if (!editorData?.project.canEdit) return;
    const page = editorData.draftDocument.pages.find((candidate) => candidate.id === pageId);
    if (!page) return;
    const index = page.blocks.findIndex((block) => block.id === blockId);
    const nextDocument = deleteBlockFromDocument(editorData.draftDocument, pageId, blockId);
    commitDocument(nextDocument);
    if (selection?.pageId === pageId && selection.blockId === blockId) {
      const nextBlock = page.blocks[Math.min(index, page.blocks.length - 2)] ?? page.blocks[index + 1];
      if (nextBlock) selectBlock({ pageId, blockId: nextBlock.id });
      else { setSelection(null); setPropertyDraft(null); setPropertyErrors({}); }
    }
  }

  function requestDeleteBlock(pageId: string, blockId: string) {
    if (!editorData?.project.canEdit) return;
    const block = editorData.draftDocument.pages
      .find((page) => page.id === pageId)?.blocks.find((candidate) => candidate.id === blockId);
    if (!block) return;
    setBlockPendingDelete({ pageId, blockId, label: requireBlock(portfolioBlockRegistry, block.type).label });
  }

  function handleBlockDragOver(event: React.DragEvent<HTMLElement>, target: BlockSelection) {
    if (!draggedBlock || draggedBlock.pageId !== target.pageId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    scrollCanvasDuringDrag(event);
    const targetKey = selectionKey(target);
    let bounds = dragTargetBounds.current.get(targetKey);
    if (!bounds) {
      bounds = event.currentTarget.getBoundingClientRect();
      dragTargetBounds.current.set(targetKey, bounds);
    }
    const position = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    setDropTarget((current) => current?.pageId === target.pageId && current.blockId === target.blockId && current.position === position
      ? current
      : { ...target, position });
  }

  function scrollCanvasDuringDrag(event: React.DragEvent<HTMLElement>) {
    const viewport = canvasViewportRef.current;
    if (!viewport || !viewport.contains(event.currentTarget)) return;

    const bounds = viewport.getBoundingClientRect();
    const edgeZone = Math.min(200, Math.max(96, bounds.height * 0.24));
    const pointerY = event.clientY;
    let direction = 0;
    let proximity = 0;

    if (pointerY < bounds.top + edgeZone) {
      direction = -1;
      proximity = Math.min(1, Math.max(0, (bounds.top + edgeZone - pointerY) / edgeZone));
    } else if (pointerY > bounds.bottom - edgeZone) {
      direction = 1;
      proximity = Math.min(1, Math.max(0, (pointerY - (bounds.bottom - edgeZone)) / edgeZone));
    }

    if (direction !== 0 && proximity > 0) {
      viewport.scrollTop += direction * Math.ceil(3 + 22 * proximity ** 2);
    }
  }

  function dropBlock(event: React.DragEvent<HTMLElement>, target: BlockSelection, positionOverride?: DropTarget['position']) {
    event.preventDefault();
    if (!draggedBlock || !dropTarget || draggedBlock.pageId !== target.pageId || !editorData) return;
    const page = editorData.draftDocument.pages.find((candidate) => candidate.id === target.pageId);
    const sourceIndex = page?.blocks.findIndex((block) => block.id === draggedBlock.blockId) ?? -1;
    const targetIndex = page?.blocks.findIndex((block) => block.id === target.blockId) ?? -1;
    if (sourceIndex >= 0 && targetIndex >= 0) {
      const position = positionOverride ?? dropTarget.position;
      let destinationIndex = targetIndex + (position === 'after' ? 1 : 0);
      if (sourceIndex < destinationIndex) destinationIndex -= 1;
      reorderBlock(target.pageId, draggedBlock.blockId, destinationIndex);
    }
    dragTargetBounds.current.clear();
    setDraggedBlock(null);
    setDropTarget(null);
  }

  function dropPlaceholder(pageId: string, blockId: string, position: DropTarget['position']) {
    if (!draggedBlock || draggedBlock.pageId !== pageId) return null;
    const page = editorData?.draftDocument.pages.find((candidate) => candidate.id === pageId);
    const sourceIndex = page?.blocks.findIndex((block) => block.id === draggedBlock.blockId) ?? -1;
    const targetIndex = page?.blocks.findIndex((block) => block.id === blockId) ?? -1;
    let destinationIndex = targetIndex + (position === 'after' ? 1 : 0);
    if (sourceIndex < destinationIndex) destinationIndex -= 1;
    const wouldMove = sourceIndex >= 0 && targetIndex >= 0 && destinationIndex !== sourceIndex;
    return wouldMove && dropTarget?.pageId === pageId && dropTarget.blockId === blockId && dropTarget.position === position
      ? <div
          className={styles.dropPlaceholder}
          data-position={position}
          aria-hidden="true"
          onDragOver={(event) => {
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'move';
            scrollCanvasDuringDrag(event);
            setDropTarget({ pageId, blockId, position });
          }}
          onDrop={(event) => {
            event.stopPropagation();
            dropBlock(event, { pageId, blockId }, position);
          }}
        />
      : null;
  }

  const normalizedQuery = catalogSearch
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const catalogBlocks = [...portfolioBlockRegistry.values()].filter((definition) => {
    const searchableText = `${definition.label} ${definition.description}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    return searchableText.includes(normalizedQuery);
  });

  const currentDraftJson = editorData ? JSON.stringify(editorData.draftDocument) : '';

  const editorCommands: EditorCommand[] = [
    { id: 'undo', hotkey: 'mod+z', scope: 'global', run: undoDocumentChange },
    { id: 'redo', hotkey: 'mod+y', scope: 'global', run: redoDocumentChange },
    { id: 'redo-shift-z', hotkey: 'mod+shift+z', scope: 'global', run: redoDocumentChange },
  ];
  const registeredHotkeys = [...new Set(editorCommands.map((command) => command.hotkey))];
  const hotkeys: HotkeyItem[] = registeredHotkeys.map((hotkey) => [
    hotkey,
    (event) => {
      const command = editorCommands
        .filter((candidate) => candidate.hotkey === hotkey && isCommandScopeActive(candidate.scope, event))
        .sort((first, second) => commandScopePriority[second.scope] - commandScopePriority[first.scope])[0];
      if (!command) return;
      event.preventDefault();
      command.run(event);
    },
    { preventDefault: false },
  ]);

  useHotkeys(hotkeys, [], true);

  const canPublishCurrentDraft = Boolean(
    editorData?.project.canPublish
      && saveStatus === 'saved'
      && !publishing,
  );

  useEffect(() => {
    latestDraft.current = editorData?.draftDocument ?? null;
    if (!editorData?.project.canEdit || !currentDraftJson || draftConflict.current) return;
    if (currentDraftJson === lastSavedDraft.current) {
      if (!saveInFlight.current) {
        setSaveStatus('saved');
        setSaveError('');
      }
      return;
    }

    setSaveStatus('saving');
    const timeout = window.setTimeout(() => {
      void saveDraftDocument();
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timeout);
  }, [currentDraftJson, editorData?.project.canEdit, editorData?.draftDocument, saveDraftDocument]);

  const hasUnsavedChanges = saveStatus !== 'saved';
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!selection) return;
    if (skipSelectionScroll.current) {
      skipSelectionScroll.current = false;
      return;
    }
    canvasBlockFrames.current
      .get(selectionKey(selection))
      ?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
  }, [selection]);

  const applyLoadedDraft = useCallback((result: ProjectEditorResponse, keepSelection: boolean) => {
    if (!result.project || !result.draftDocument) {
      throw new Error('La respuesta no incluye el borrador del proyecto.');
    }
    const { project, draftDocument } = result;

    setEditorData({ project, draftDocument });
    setHistory({ past: [], future: [] });
    latestDraft.current = draftDocument;
    lastSavedDraft.current = JSON.stringify(draftDocument);
    serverDraftRevision.current = project.draftRevision;
    draftConflict.current = false;
    setSaveStatus('saved');
    setSaveError('');

    const keptBlock = keepSelection && selection
      ? draftDocument.pages.find((page) => page.id === selection.pageId)
        ?.blocks.find((block) => block.id === selection.blockId)
      : undefined;
    const firstPage = draftDocument.pages[0];
    const nextSelection = keptBlock && selection
      ? selection
      : firstPage?.blocks[0] ? { pageId: firstPage.id, blockId: firstPage.blocks[0].id } : null;
    const nextBlock = keptBlock ?? firstPage?.blocks[0];

    setSelection(nextSelection);
    if (nextSelection && nextBlock) {
      const def = portfolioBlockRegistry.get(nextBlock.type);
      setPropertyDraft(def?.defaultProps
        ? { ...def.defaultProps, ...nextBlock.props }
        : structuredClone(nextBlock.props));
    } else {
      setPropertyDraft(null);
    }
    setPropertyErrors({});
  }, [selection]);

  async function fetchProjectDraft(signal?: AbortSignal) {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
      cache: 'no-store',
      signal,
    });
    const result = await response.json() as ProjectEditorResponse;
    if (!response.ok) {
      throw new Error(result.message ?? 'No se pudo cargar el borrador del proyecto.');
    }
    return result;
  }

  async function reloadLatestDraft() {
    setReloadingDraft(true);
    try {
      applyLoadedDraft(await fetchProjectDraft(), true);
    } catch (error) {
      setSaveError(error instanceof Error
        ? error.message
        : 'No se pudo cargar la versión más reciente. Inténtalo de nuevo.');
    } finally {
      setReloadingDraft(false);
    }
  }

  const fetchInitialDraft = useRef(fetchProjectDraft);
  const applyInitialDraft = useRef(applyLoadedDraft);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as { assets?: EditorAsset[] };
        if (response.ok && !controller.signal.aborted) setProjectAssets(result.assets ?? []);
      })
      .catch(() => {});

    fetchInitialDraft.current(controller.signal)
      .then((result) => applyInitialDraft.current(result, false))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof Error
          ? error.message
          : 'No se pudo conectar con el servidor. Inténtalo de nuevo.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [projectId]);

  return (
    <main data-editor-command-scope="editor" className={styles.editorPage}>
      <div className={styles.editorContainer}>
        <header className={styles.editorHeader}>
          <div className={styles.editorHeading}>
            <Title order={1} className={styles.editorTitle}>{editorData?.project.name ?? 'Proyecto'}</Title>
            {editorData && (
              <Badge
                className={styles.saveBadge}
                role="status"
                color={saveStatus === 'saved' ? 'green' : saveStatus === 'saving' ? 'yellow' : 'red'}
                variant="light"
              >
                {saveStatus === 'saving' ? 'Guardando…' : saveStatus === 'saved' ? 'Guardado' : 'Error al guardar'}
              </Badge>
            )}
          </div>
          {editorData && (
            <div className={styles.editorToolbar}>
              <Button size="xs" variant="default" aria-label="Deshacer" disabled={!editorData.project.canEdit || history.past.length === 0} onClick={undoDocumentChange}><Undo2 size={14} aria-hidden="true" /></Button>
              <Button size="xs" variant="default" aria-label="Rehacer" disabled={!editorData.project.canEdit || history.future.length === 0} onClick={redoDocumentChange}><Redo2 size={14} aria-hidden="true" /></Button>
              <Button.Group aria-label="Tamaño de vista previa">
                <Button size="xs" variant={previewMode === 'desktop' ? 'filled' : 'default'} aria-pressed={previewMode === 'desktop'} aria-label="Vista de escritorio" onClick={() => setPreviewMode('desktop')}><Monitor size={14} aria-hidden="true" /> Escritorio</Button>
                <Button size="xs" variant={previewMode === 'mobile' ? 'filled' : 'default'} aria-pressed={previewMode === 'mobile'} aria-label="Vista móvil" onClick={() => setPreviewMode('mobile')}><Smartphone size={14} aria-hidden="true" /> Móvil</Button>
              </Button.Group>
              <Button size="xs" variant="default" leftSection={<Settings2 size={14} aria-hidden="true" />} onClick={() => setSiteDetailsOpened(true)}>
                Datos del sitio
              </Button>
              <Button size="xs" variant="default" aria-label={sectionsPanelVisible ? 'Ocultar panel lateral' : 'Mostrar panel lateral'} aria-pressed={!sectionsPanelVisible} onClick={() => setSectionsPanelVisible((visible) => !visible)}>
                {sectionsPanelVisible ? 'Ocultar panel' : 'Mostrar panel'}
              </Button>
              {editorData.project.canPublish && (
                <Button
                  size="xs"
                  leftSection={<Globe size={14} aria-hidden="true" />}
                  loading={publishing}
                  disabled={!canPublishCurrentDraft}
                  title={canPublishCurrentDraft ? undefined : 'Guarda el borrador antes de publicar.'}
                  onClick={() => { void publishCurrentDraft(); }}
                >
                  {editorData.project.status === 'published' ? 'Publicar de nuevo' : 'Publicar sitio'}
                </Button>
              )}
            </div>
          )}
          <Button component="a" href="/app/projects" size="xs" variant="default">
            Volver a proyectos
          </Button>
        </header>

        {publishSuccess && editorData && (
          <Alert color="green" title="Sitio publicado">
            El borrador se publicó como una versión independiente. Los cambios posteriores seguirán en el borrador.
            {' '}
            <a href={`/s/${encodeURIComponent(editorData.project.slug)}`} target="_blank" rel="noreferrer">Ver sitio publicado</a>
          </Alert>
        )}
        {publishError && <Alert color="red" title="No se publicó el sitio">{publishError}</Alert>}

        {saveStatus === 'error' && saveError && (
          <Alert color="red" title="El borrador temporal se conservó" role="alert">
            <Stack gap="sm">
              <Text size="sm">{saveError}</Text>
              <Button
                size="xs"
                color="red"
                variant="light"
                disabled={!editorData?.project.canEdit}
                onClick={() => {
                  void saveDraftDocument();
                }}
              >
                Reintentar guardado
              </Button>
            </Stack>
          </Alert>
        )}

        {saveStatus === 'conflict' && (
          <Alert color="red" title="Hay una versión más reciente del borrador" role="alert">
            <Stack gap="sm">
              <Text size="sm">{saveError}</Text>
              <Text size="sm">
                Tus cambios siguen visibles aquí, pero no se guardarán sobre la versión más reciente.
                Cópialos si los necesitas y carga la última versión para seguir editando.
              </Text>
              <Button
                size="xs"
                color="red"
                variant="light"
                loading={reloadingDraft}
                onClick={() => {
                  void reloadLatestDraft();
                }}
              >
                Cargar versión más reciente
              </Button>
            </Stack>
          </Alert>
        )}

        {loading ? (
          <div className="grid min-h-64 place-items-center" aria-label="Cargando borrador">
            <Loader />
          </div>
        ) : loadError ? (
          <Alert color="red" title="No se pudo abrir el proyecto" role="alert">
            {loadError}
          </Alert>
        ) : editorData ? (
          <div className={`${styles.workspace} ${sectionsPanelVisible ? '' : styles.workspaceCollapsed}`}>
            <section aria-label="Canvas del sitio" className={styles.canvasPanel}>
              <div ref={canvasViewportRef} data-editor-command-scope="canvas" className={`${styles.canvasViewport} ${previewMode === 'mobile' ? styles.mobilePreview : ''}`}>
                {editorData.draftDocument.pages.map((page) => (
                  <article key={page.id} className={styles.pageCanvas} data-preview={previewMode} aria-label={`Página ${page.path}`}>
                    {page.blocks.map((block, blockIndex) => (
                      <Fragment key={block.id}>
                      {dropPlaceholder(page.id, block.id, 'before')}
                      <CanvasBlock
                        block={block}
                        blockIndex={blockIndex}
                        pageId={page.id}
                        theme={editorData.draftDocument.site.theme}
                        selected={isSelected(selection, page.id, block.id)}
                        onSelect={selectBlock}
                        registerFrame={registerCanvasBlock}
                        draggable={editorData.project.canEdit}
                        onDragStart={() => { dragTargetBounds.current.clear(); setDraggedBlock({ pageId: page.id, blockId: block.id }); setDropTarget(null); }}
                        onDragEnd={() => { dragTargetBounds.current.clear(); setDraggedBlock(null); setDropTarget(null); }}
                        onDragOver={handleBlockDragOver}
                        onDrop={dropBlock}
                        onMove={(blockSelection, targetIndex) => reorderBlock(blockSelection.pageId, blockSelection.blockId, targetIndex)}
                        onRequestDelete={(blockSelection) => requestDeleteBlock(blockSelection.pageId, blockSelection.blockId)}
                        onDuplicate={(blockSelection) => duplicateBlock(blockSelection.pageId, blockSelection.blockId)}
                      />
                      {dropPlaceholder(page.id, block.id, 'after')}
                      </Fragment>
                    ))}
                  </article>
                ))}
              </div>
            </section>

            {sectionsPanelVisible && <aside aria-label="Lista de secciones" className={styles.sectionsColumn}>
              <Card ref={sectionsPanelRef} withBorder radius="lg" padding="sm" className={`${styles.sectionsPanel} ${styles.sectionsSurface}`}>
                <Stack gap="sm" className={styles.sectionsStack}>
                  <div>
                    <Title order={2} className={styles.panelHeading}>Estructura</Title>
                    <Text className={styles.panelDescription} mt={4}>
                      {editorData.project.canEdit ? 'Los cambios se guardan automáticamente' : 'Solo lectura'}
                    </Text>
                    {editorData.project.canEdit && (
                      <Text className={styles.panelHint} mt="xs">
                        Usa los controles de cada sección para reordenar, duplicar o eliminar. También puedes moverlas con el teclado.
                      </Text>
                    )}
                  </div>
                  <Button
                    fullWidth
                    disabled={!editorData.project.canEdit}
                    onClick={() => {
                      setCatalogSearch('');
                      setCatalogError('');
                      setCatalogOpened(true);
                    }}
                  >
                    Agregar sección
                  </Button>
                  <nav aria-label="Secciones del sitio" className={styles.sectionsNav}>
                    <DragDropProvider
                      sensors={[structurePointerSensor, KeyboardSensor]}
                      onDragStart={(event) => {
                        const source = event.operation.source?.data as StructureDragData | undefined;
                        if (source?.kind === 'section') {
                          setDraggedBlock({ pageId: source.pageId, blockId: source.blockId });
                          setDropTarget(null);
                        }
                      }}
                      onDragEnd={(event) => {
                      const source = event.operation.source?.data as StructureDragData | undefined;
                      const target = event.operation.target?.data as StructureDropData | undefined;
                      if (!event.canceled && source?.kind === 'section' && target?.kind === 'section-position' && source.pageId === target.pageId) {
                        const page = editorData.draftDocument.pages.find((candidate) => candidate.id === source.pageId);
                        const sourceIndex = page?.blocks.findIndex((candidate) => candidate.id === source.blockId) ?? -1;
                        const targetIndex = page?.blocks.findIndex((candidate) => candidate.id === target.blockId) ?? -1;
                        if (sourceIndex >= 0 && targetIndex >= 0) {
                          let destinationIndex = targetIndex + (target.position === 'after' ? 1 : 0);
                          if (sourceIndex < destinationIndex) destinationIndex -= 1;
                          reorderBlock(source.pageId, source.blockId, destinationIndex);
                        }
                      }
                      setDraggedBlock(null);
                      setDropTarget(null);
                    }}
                    >
                    <Stack gap="md">
                      {editorData.draftDocument.pages.map((page) => (
                        <section key={page.id} aria-label={`Página ${page.path}`}>
                          <Text className={styles.pagePath} title={page.path}>{page.path}</Text>
                          {page.blocks.length > 0 ? (
                            <Stack gap={4}>
                              {page.blocks.map((block, blockIndex) => {
                                const definition = requireBlock(portfolioBlockRegistry, block.type);
                                const selected = isSelected(selection, page.id, block.id);
                                const dragData: StructureDragData = {
                                  kind: 'section',
                                  pageId: page.id,
                                  blockId: block.id,
                                  blockIndex,
                                  blockCount: page.blocks.length,
                                  label: definition.label,
                                  pagePath: page.path,
                                  selected,
                                };
                                return (
                                  <Fragment key={block.id}>
                                    {editorData.project.canEdit && (
                                      draggedBlock?.pageId === page.id && draggedBlock.blockId === block.id
                                        ? <div className={styles.sectionDropSlot} data-source-spacer="true" aria-hidden="true" />
                                        : <StructureDropSlot data={{ kind: 'section-position', pageId: page.id, blockId: block.id, position: 'before' }} />
                                    )}
                                    <StructureSectionRow
                                      id={`section:${page.id}:${block.id}`}
                                      data={dragData}
                                      canEdit={editorData.project.canEdit}
                                      onKeyDown={(event) => {
                                        if (event.shiftKey && event.key.toLowerCase() === 'd') {
                                          event.preventDefault();
                                          selectBlock({ pageId: page.id, blockId: block.id });
                                          duplicateBlock(page.id, block.id);
                                          return;
                                        }
                                        if (event.key !== 'Delete' && event.key !== 'Del' && event.key !== 'Backspace') return;
                                        event.preventDefault();
                                        selectBlock({ pageId: page.id, blockId: block.id });
                                        requestDeleteBlock(page.id, block.id);
                                      }}
                                    >
                                      {(dragHandleRef) => <StructureSectionContents
                                        data={dragData}
                                        canEdit={editorData.project.canEdit}
                                        onSelect={() => selectBlock({ pageId: page.id, blockId: block.id })}
                                        onMove={(direction) => reorderBlock(page.id, block.id, blockIndex + direction)}
                                        onDuplicate={() => duplicateBlock(page.id, block.id)}
                                        onDelete={() => requestDeleteBlock(page.id, block.id)}
                                        dragHandleRef={dragHandleRef}
                                      />}
                                    </StructureSectionRow>
                                    {editorData.project.canEdit && blockIndex === page.blocks.length - 1 && <StructureDropSlot data={{ kind: 'section-position', pageId: page.id, blockId: block.id, position: 'after' }} />}
                                  </Fragment>
                                );
                              })}
                            </Stack>
                          ) : (
                            <Text size="sm" c="dimmed">Esta página todavía no tiene secciones.</Text>
                          )}
                        </section>
                      ))}
                    </Stack>
                    <DragOverlay className={styles.sectionDragOverlay} dropAnimation={null}>
                      {(source) => {
                        const data = source.data as StructureDragData;
                        if (data.kind !== 'section') return null;
                        return (
                          <div className={styles.sectionRow} data-selected={data.selected} aria-hidden="true" inert>
                            <div className={styles.sectionRowInner}>
                              <StructureSectionContents
                                data={data}
                                canEdit
                                onSelect={() => {}}
                                onMove={() => {}}
                                onDuplicate={() => {}}
                                onDelete={() => {}}
                              />
                            </div>
                          </div>
                        );
                      }}
                    </DragOverlay>
                    </DragDropProvider>
                  </nav>
                </Stack>
              </Card>
            </aside>}
            {sectionsPanelVisible && <aside aria-label="Propiedades de la sección" className={styles.inspectorPanel}>
              <Card withBorder radius="lg" padding="sm" className={styles.inspectorSurface}>
                <Stack gap="md">
                  <div>
                    <Title order={2} className={styles.panelHeading}>Propiedades</Title>
                    {selectedBlock && selectedDefinition && (
                      <Text className={styles.panelDescription} mt={4}>
                        Editando: {selectedDefinition.label}
                      </Text>
                    )}
                  </div>
                  {selectedBlock && selectedDefinition && propertyDraft ? (
                    <Stack gap="sm">
                      {Object.entries(propertyDraft)
                        .sort(([a], [b]) => (a === 'setup' ? -1 : b === 'setup' ? 1 : 0))
                        .map(([key, value]) => renderPropertyEditor(key, value, [key]))}
                      {propertyErrors.root && (
                        <Alert color="red" role="alert">{propertyErrors.root}</Alert>
                      )}
                    </Stack>
                  ) : (
                    <Text className={styles.panelDescription}>
                      Selecciona una sección en la estructura o en la vista para editar su contenido.
                    </Text>
                  )}
                </Stack>
              </Card>
            </aside>}
          </div>
        ) : null}
      </div>
      {editorData && (
        <SiteDetailsModal
          opened={siteDetailsOpened}
          onClose={() => setSiteDetailsOpened(false)}
          details={{ title: editorData.draftDocument.site.title, description: editorData.draftDocument.site.description ?? '' }}
          canEdit={editorData.project.canEdit}
          onChange={changeSiteDetails}
        />
      )}
      <Modal
        opened={catalogOpened}
        onClose={() => setCatalogOpened(false)}
        title="Agregar sección"
        centered
        size="lg"
      >
        <TextInput
          label="Buscar bloques"
          placeholder="Por nombre o descripción"
          value={catalogSearch}
          onChange={(event) => setCatalogSearch(event.currentTarget.value)}
        />
        {catalogError && (
          <Alert color="red" role="alert" mt="sm">{catalogError}</Alert>
        )}
        <Stack gap="sm" mt="md" className={styles.catalogResults}>
          {catalogBlocks.map((definition) => (
            <Card key={definition.type} withBorder padding="sm" radius="md">
              <Stack gap="xs">
                <div>
                  <Text size="sm" fw={700}>{definition.label}</Text>
                  <Text size="xs" c="dimmed" mt={2}>{definition.description}</Text>
                </div>
                <Button
                  variant="filled"
                  disabled={!editorData?.project.canEdit}
                  aria-label={`Agregar ${definition.label}`}
                  onClick={() => addCatalogBlock(definition.type)}
                >
                  Agregar sección
                </Button>
              </Stack>
            </Card>
          ))}
          {catalogBlocks.length === 0 && (
            <Text size="sm" c="dimmed">No encontramos bloques con esa búsqueda.</Text>
          )}
        </Stack>
      </Modal>
      <Modal
        opened={imagePickerTargetPath !== null}
        onClose={() => setImagePickerTargetPath(null)}
        title="Elegir imagen del proyecto"
        centered
        size="lg"
      >
        <Stack gap="md">
          <input
            ref={imagePickerFileInputRef}
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              void uploadImages(files, imagePickerTargetPath ?? ['imageAssetId']).then((uploaded) => {
                if (uploaded) setImagePickerTargetPath(null);
              });
            }}
            multiple
          />
          <Card
            withBorder
            padding="md"
            radius="md"
            role="region"
            aria-label="Zona para soltar imágenes"
            onDragEnter={(event) => {
              event.preventDefault();
              if (!uploadingImage && editorData?.project.canEdit) setImageDragActive(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }}
            onDragLeave={(event) => {
              const nextTarget = event.relatedTarget;
              if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
                setImageDragActive(false);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              setImageDragActive(false);
              if (uploadingImage || !editorData?.project.canEdit) return;
              const files = Array.from(event.dataTransfer.files);
              void uploadImages(files, imagePickerTargetPath ?? ['imageAssetId']).then((uploaded) => {
                if (uploaded) setImagePickerTargetPath(null);
              });
            }}
            style={{
              borderStyle: 'dashed',
              borderColor: imageDragActive ? 'var(--mantine-color-petroleo-6)' : 'var(--mantine-color-gray-4)',
              backgroundColor: imageDragActive ? 'var(--mantine-color-petroleo-0)' : undefined,
              textAlign: 'center',
            }}
          >
            <Stack align="center" gap="xs">
              <Text size="sm" fw={500}>Arrastra una o varias imágenes aquí para subirlas</Text>
              <Text size="xs" c="dimmed">JPEG, PNG o WebP.</Text>
              <Button type="button" variant="light"
                leftSection={uploadingImage ? <Loader size="xs" /> : <Upload size={16} />}
                disabled={!editorData?.project.canEdit || uploadingImage}
                onClick={() => imagePickerFileInputRef.current?.click()}>
                {uploadingImage ? 'Subiendo imágenes…' : 'Elegir archivos'}
              </Button>
            </Stack>
          </Card>
          {uploadError && <Alert color="red" role="alert">{uploadError}</Alert>}
          {projectAssets.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
            {projectAssets.map((asset) => (
              <Card key={asset.id} withBorder padding="sm" radius="md">
                <Stack gap="xs">
                  <Text size="sm" fw={500} lineClamp={2} title={asset.filename}
                    style={{ height: 42, overflow: 'hidden' }}>
                    {asset.filename}
                  </Text>
                  <Button type="button" variant="subtle" color="gray" fullWidth
                    aria-label={`Seleccionar ${asset.filename}`} disabled={!editorData?.project.canEdit}
                    onClick={() => {
                      if (imagePickerTargetPath) updateNestedProperty(imagePickerTargetPath, asset.id);
                      setImagePickerTargetPath(null);
                    }}
                    style={{ display: 'block', height: 'auto', padding: 0, whiteSpace: 'normal' }}>
                    {/* This image is served through the app's private asset route, so keep its URL unoptimized. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/assets/${encodeURIComponent(asset.id)}`} alt="" loading="lazy"
                      style={{ display: 'block', width: '100%', height: 128, objectFit: 'cover', borderRadius: 6 }} />
                  </Button>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                    <Button type="button" variant="subtle" size="xs"
                      aria-label={`Renombrar ${asset.filename}`} title={`Renombrar ${asset.filename}`}
                      disabled={!editorData?.project.canEdit || renamingAssetId !== null || deletingAssetId !== null || uploadingImage}
                      onClick={() => {
                        setRenameFilename(asset.filename);
                        setRenameError('');
                        setAssetPendingRename(asset);
                      }}>
                      <Pencil size={15} aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="subtle" color="red" size="xs"
                      aria-label={`Eliminar ${asset.filename}`} title={`Eliminar ${asset.filename}`}
                      disabled={!editorData?.project.canEdit || deletingAssetId !== null || renamingAssetId !== null || uploadingImage}
                      onClick={() => setAssetPendingDelete(asset)}>
                      <Trash2 size={15} aria-hidden="true" />
                    </Button>
                  </div>
                </Stack>
              </Card>
            ))}
          </div>
        ) : (
          <Text size="sm" c="dimmed">No hay imágenes subidas al proyecto.</Text>
          )}
        </Stack>
      </Modal>
      <Modal
        opened={blockPendingDelete !== null}
        onClose={() => setBlockPendingDelete(null)}
        title="¿Eliminar sección?"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text>¿Seguro que quieres eliminar {blockPendingDelete?.label}? Puedes deshacerlo desde la vista previa.</Text>
          <div className="flex justify-end gap-2">
            <Button variant="default" onClick={() => setBlockPendingDelete(null)}>Cancelar</Button>
            <Button color="red" disabled={!editorData?.project.canEdit} onClick={() => {
              if (blockPendingDelete) deleteBlock(blockPendingDelete.pageId, blockPendingDelete.blockId);
              setBlockPendingDelete(null);
            }}>Eliminar sección</Button>
          </div>
        </Stack>
      </Modal>
      <Modal
        opened={assetPendingRename !== null}
        onClose={() => renamingAssetId === null && setAssetPendingRename(null)}
        title="Renombrar imagen"
        centered
        size="sm"
      >
        <form onSubmit={(event) => {
          event.preventDefault();
          if (assetPendingRename) void renameImage(assetPendingRename);
        }}>
          <Stack gap="md">
            <TextInput
              label="Nombre de la imagen"
              value={renameFilename}
              maxLength={255}
              autoFocus
              disabled={renamingAssetId !== null}
              error={renameError}
              onChange={(event) => setRenameFilename(event.currentTarget.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="default" disabled={renamingAssetId !== null} onClick={() => setAssetPendingRename(null)}>
                Cancelar
              </Button>
              <Button
                type="submit"
                loading={renamingAssetId !== null}
                disabled={!assetPendingRename || !editorData?.project.canEdit || !renameFilename.trim() || renameFilename === assetPendingRename.filename}
              >
                Guardar nombre
              </Button>
            </div>
          </Stack>
        </form>
      </Modal>
      <Modal opened={assetPendingDelete !== null} onClose={() => deletingAssetId === null && setAssetPendingDelete(null)} title="¿Eliminar imagen?" centered size="sm">
        <Stack gap="md">
          <Text>¿Eliminar “{assetPendingDelete?.filename}” del proyecto? Se quitará de todos los bloques del borrador. Esta acción no se puede deshacer.</Text>
          {uploadError && <Alert color="red" role="alert">{uploadError}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="default" disabled={deletingAssetId !== null} onClick={() => setAssetPendingDelete(null)}>Cancelar</Button>
            <Button color="red" loading={deletingAssetId !== null} disabled={!assetPendingDelete || !editorData?.project.canEdit} onClick={async () => {
              if (assetPendingDelete && await deleteImage(assetPendingDelete)) setAssetPendingDelete(null);
            }}>Eliminar imagen</Button>
          </div>
        </Stack>
      </Modal>
    </main>
  );
}
