import MessagesPanel from '@/resources/messages/ui/messages-panel';

type MessagesPageProps = {
  searchParams: Promise<{ project?: string | string[] }>;
};

export default async function MessagesPage({ searchParams }: MessagesPageProps) {
  const { project } = await searchParams;
  return <MessagesPanel projectId={typeof project === 'string' && project ? project : null} />;
}
