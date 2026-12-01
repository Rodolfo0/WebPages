import {
  INBOX_VIEW_STATUSES,
  type InboxPage,
  type InboxView,
  type MessageDetail,
  type MessageStatus,
  type MessageSummary,
} from '../domain/inbox';

export type InboxProblem = { kind: 'session' | 'denied' | 'failed'; message: string };

export type InboxState = {
  view: InboxView;
  /** Grows on every reload; together with `view` it identifies the list a response belongs to. */
  reload: number;
  loading: boolean;
  loadingMore: boolean;
  problem: InboxProblem | null;
  page: InboxPage | null;
  /** Summary of the open message, kept apart so it survives leaving the current list. */
  selected: MessageSummary | null;
  detail: MessageDetail | null;
  detailError: string;
};

export type InboxEvent =
  | { type: 'view'; view: InboxView }
  | { type: 'reload' }
  | { type: 'loaded'; list: string; page: InboxPage }
  | { type: 'loadFailed'; list: string; problem: InboxProblem }
  | { type: 'loadMore' }
  | { type: 'moreLoaded'; list: string; page: InboxPage }
  | { type: 'moreFailed'; list: string; problem: InboxProblem }
  | { type: 'open'; message: MessageSummary }
  | { type: 'detailLoaded'; detail: MessageDetail }
  | { type: 'detailFailed'; id: string; message: string }
  | { type: 'close' }
  | { type: 'status'; id: string; status: MessageStatus }
  | { type: 'deleted'; id: string }
  | { type: 'problem'; problem: InboxProblem | null };

export const initialInboxState: InboxState = {
  view: 'inbox',
  reload: 0,
  loading: true,
  loadingMore: false,
  problem: null,
  page: null,
  selected: null,
  detail: null,
  detailError: '',
};

const closed = { selected: null, detail: null, detailError: '' } as const;

/** Identifies a list request, so an answer for an earlier view or reload is discarded. */
export function listKey(state: Pick<InboxState, 'view' | 'reload'>) {
  return `${state.view}:${state.reload}`;
}

function findStatus(state: InboxState, id: string): MessageStatus | null {
  return state.page?.messages.find((message) => message.id === id)?.status
    ?? (state.selected?.id === id ? state.selected.status : null);
}

function withStatus(state: InboxState, id: string, status: MessageStatus): InboxState {
  const previous = findStatus(state, id);
  const { page, selected, detail } = state;
  // A message read in the "unread" view stays until the next load instead of vanishing while open.
  const stays = status === 'read' && state.view === 'unread'
    ? true
    : (INBOX_VIEW_STATUSES[state.view] as readonly MessageStatus[]).includes(status);

  const next: InboxState = {
    ...state,
    page: page && {
      ...page,
      counts: previous && previous !== status
        ? { ...page.counts, [previous]: Math.max(0, page.counts[previous] - 1), [status]: page.counts[status] + 1 }
        : page.counts,
      messages: stays
        ? page.messages.map((message) => (message.id === id ? { ...message, status } : message))
        : page.messages.filter((message) => message.id !== id),
    },
    selected: selected?.id === id ? { ...selected, status } : selected,
    detail: detail?.id === id ? { ...detail, status } : detail,
  };
  return !stays && selected?.id === id ? { ...next, ...closed } : next;
}

export function inboxReducer(state: InboxState, event: InboxEvent): InboxState {
  switch (event.type) {
    case 'view':
      return event.view === state.view
        ? state
        : { ...state, ...closed, view: event.view, reload: state.reload + 1, loading: true, loadingMore: false, problem: null };
    case 'reload':
      return { ...state, ...closed, reload: state.reload + 1, loading: true, loadingMore: false, problem: null };
    case 'loaded':
      return event.list === listKey(state) ? { ...state, loading: false, problem: null, page: event.page } : state;
    case 'loadFailed':
      return event.list === listKey(state)
        ? { ...state, ...closed, loading: false, page: null, problem: event.problem }
        : state;
    case 'loadMore':
      return { ...state, loadingMore: true, problem: null };
    case 'moreLoaded': {
      if (event.list !== listKey(state) || !state.page) return state;
      const known = new Set(state.page.messages.map((message) => message.id));
      return {
        ...state,
        loadingMore: false,
        page: {
          ...event.page,
          messages: [...state.page.messages, ...event.page.messages.filter((message) => !known.has(message.id))],
        },
      };
    }
    case 'moreFailed':
      return event.list === listKey(state) ? { ...state, loadingMore: false, problem: event.problem } : state;
    case 'open':
      return { ...state, selected: event.message, detail: null, detailError: '', problem: null };
    case 'detailLoaded': {
      if (event.detail.id !== state.selected?.id) return state;
      return { ...withStatus(state, event.detail.id, event.detail.status), selected: { ...state.selected, status: event.detail.status }, detail: event.detail };
    }
    case 'detailFailed':
      return event.id === state.selected?.id ? { ...state, detailError: event.message } : state;
    case 'close':
      return { ...state, ...closed };
    case 'status':
      return withStatus(state, event.id, event.status);
    case 'deleted': {
      const previous = findStatus(state, event.id);
      const { page } = state;
      return {
        ...state,
        ...(state.selected?.id === event.id ? closed : {}),
        page: page && {
          ...page,
          counts: previous ? { ...page.counts, [previous]: Math.max(0, page.counts[previous] - 1) } : page.counts,
          messages: page.messages.filter((message) => message.id !== event.id),
        },
      };
    }
    case 'problem':
      return { ...state, problem: event.problem };
  }
}
