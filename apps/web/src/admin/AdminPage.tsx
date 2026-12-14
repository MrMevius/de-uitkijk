import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../api.ts';
import { ArchiveView } from '../Archive.tsx';
import { AccountTab } from './AccountTab.tsx';
import { AiCallsTab } from './AiCallsTab.tsx';
import { AiTab } from './AiTab.tsx';
import { ChangelogTab } from './ChangelogTab.tsx';
import { FacesTab } from './FacesTab.tsx';
import { HouseholdTab } from './HouseholdTab.tsx';
import { OverviewTab } from './OverviewTab.tsx';
import { QuestionsTab } from './QuestionsTab.tsx';
import { SiteTab } from './SiteTab.tsx';
import { Icon, type IconName } from './ui.tsx';
import { UsersTab } from './UsersTab.tsx';

export interface Me {
  id: number;
  username: string;
  role: 'admin' | 'viewer';
}

interface TabContext {
  me: Me;
  setQuestionCount: (n: number) => void;
  setProposalCount: (n: number) => void;
}

interface Tab {
  id: string;
  label: string;
  icon: IconName;
  adminOnly: boolean;
  /** Shown at the bottom of the sidebar, above "Naar dashboard", instead of in the tab list. */
  foot?: boolean;
  render: (ctx: TabContext) => ReactNode;
}

const TABS: Tab[] = [
  { id: 'overzicht', label: 'Overzicht', icon: 'overview', adminOnly: true, render: () => <OverviewTab /> },
  { id: 'vragen', label: 'Vragen', icon: 'questions', adminOnly: true, render: ({ setQuestionCount }) => <QuestionsTab onCountChange={setQuestionCount} /> },
  { id: 'gebruikers', label: 'Gebruikers', icon: 'users', adminOnly: true, render: ({ me }) => <UsersTab me={me} /> },
  { id: 'highlights', label: 'Highlights', icon: 'highlights', adminOnly: false, render: () => <ArchiveView embedded /> },
  { id: 'huishouden', label: 'Huishouden', icon: 'home', adminOnly: true, render: ({ setProposalCount }) => <HouseholdTab onCountChange={setProposalCount} /> },
  { id: 'situatie', label: 'Situatie', icon: 'map', adminOnly: true, render: () => <SiteTab /> },
  { id: 'ai', label: 'AI', icon: 'ai', adminOnly: true, render: () => <AiTab /> },
  { id: 'ai-log', label: 'AI-log', icon: 'ai', adminOnly: true, render: () => <AiCallsTab /> },
  { id: 'gezichten', label: 'Gezichten', icon: 'account', adminOnly: true, render: () => <FacesTab /> },
  { id: 'account', label: 'Mijn account', icon: 'account', adminOnly: false, render: ({ me }) => <AccountTab me={me} /> },
  { id: 'changelog', label: 'Change log', icon: 'history', adminOnly: true, foot: true, render: () => <ChangelogTab /> },
];

const tabFromHash = (tabs: Tab[]) => tabs.find((t) => `#${t.id}` === location.hash)?.id ?? tabs[0]!.id;

/**
 * /beheer: administration with tabs. Administrators see everything; viewers see the highlights and their
 * own account. The active tab lives in the URL fragment, so reloads and links keep it.
 */
export function AdminPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tabs = me ? TABS.filter((t) => !t.adminOnly || me.role === 'admin') : [];
  const [active, setActive] = useState<string>('');
  const [questionCount, setQuestionCount] = useState(0);
  const [proposalCount, setProposalCount] = useState(0);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    api<Me>('GET', '/api/auth/me').then(setMe, (err) => {
      if (err instanceof ApiError && err.status === 401) location.replace('/login?next=/beheer');
      else setError((err as Error).message);
    });
  }, []);

  useEffect(() => {
    if (me?.role !== 'admin') return;
    const load = () => {
      api<{ open: number }>('GET', '/api/admin/questions/count').then((c) => setQuestionCount(c.open), () => {});
      api<{ proposals: number }>('GET', '/api/admin/household/count').then((c) => setProposalCount(c.proposals), () => {});
    };
    void load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [me]);

  useEffect(() => {
    if (!me) return;
    const visible = TABS.filter((t) => !t.adminOnly || me.role === 'admin');
    const sync = () => setActive(tabFromHash(visible));
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [me]);

  const current = tabs.find((t) => t.id === active);

  // On a phone the tab bar scrolls sideways and shows a few icons only: keep the active tab in view (since 0.52.0).
  useEffect(() => {
    const bar = nav.current;
    const tab = bar?.querySelector<HTMLElement>('.admin__tab--active');
    if (!bar || !tab || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollTo({ left: tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
  }, [active, me]);

  const badge = (id: string) => (id === 'vragen' ? questionCount : id === 'huishouden' ? proposalCount : 0);

  return (
    <div className="admin">
      <aside className="admin__sidebar">
        <div className="admin__brand">
          <span className="admin__logo" aria-hidden="true">
            <Icon name="camera" size={16} />
          </span>
          <span>
            De Uitkijk
            <small>{me?.role === 'admin' ? 'Beheer' : 'Account'}</small>
          </span>
        </div>
        {me && (
          <nav ref={nav} className="admin__tabs" role="tablist" aria-orientation="vertical">
            {tabs.filter((t) => !t.foot).map((t) => (
              <a
                key={t.id}
                href={`#${t.id}`}
                role="tab"
                aria-selected={t.id === active}
                className={t.id === active ? 'admin__tab admin__tab--active' : 'admin__tab'}
              >
                <Icon name={t.icon} />
                <span className="admin__tablabel">{t.label}</span>
                {badge(t.id) > 0 && (
                  <span className={t.id === 'huishouden' ? 'admin__badge admin__badge--info' : 'admin__badge'} title={t.id === 'huishouden' ? 'Voorstellen om te controleren' : 'Open vragen'}>
                    {badge(t.id)}
                  </span>
                )}
              </a>
            ))}
          </nav>
        )}
        <div className="admin__sidefoot">
          {tabs
            .filter((t) => t.foot)
            .map((t) => (
              <a key={t.id} href={`#${t.id}`} className={t.id === active ? 'admin__dashlink admin__dashlink--active' : 'admin__dashlink'} aria-current={t.id === active ? 'page' : undefined}>
                <Icon name={t.icon} />
                <span>{t.label}</span>
              </a>
            ))}
          <a className="admin__dashlink" href="/">
            <Icon name="monitor" />
            <span>Naar dashboard</span>
          </a>
          {me && (
            <a className="admin__me" href="#account" title="Mijn account">
              <span className="admin__avatar" aria-hidden="true">{me.username.charAt(0).toUpperCase()}</span>
              <span>
                {me.username}
                <small>{me.role === 'admin' ? 'beheerder' : 'kijker'}</small>
              </span>
            </a>
          )}
        </div>
      </aside>
      <main className="admin__body" role="tabpanel">
        {error && <p className="ui-notice ui-notice--bad">{error}</p>}
        {me && current?.render({ me, setQuestionCount, setProposalCount })}
      </main>
    </div>
  );
}
