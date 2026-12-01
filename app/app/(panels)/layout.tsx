import PanelShell from '@/shared/ui/panel-shell';

/** Panels share navigation; the editor lives outside this group and keeps the whole viewport. */
export default function PanelsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <PanelShell>{children}</PanelShell>;
}
