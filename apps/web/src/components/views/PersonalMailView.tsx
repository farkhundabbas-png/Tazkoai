'use client';

import type { WorkspaceSummary } from '@/lib/store';
import { MailCalendarView } from './mail/MailCalendarView';
import { MailDnaView } from './mail/MailDnaView';
import { MailSmartInboxView } from './mail/MailSmartInboxView';
import { MailTalkView } from './mail/MailTalkView';
import type { PersonalMailTab } from './mail/mail-utils';

export type { PersonalMailTab };

export function PersonalMailView({
  workspace,
  activeTab,
  onOpenVoice,
  onNavigateTab,
  userName,
  allWorkspaces = [],
  embeddedInPro = false,
  currentUserId = 'anon',
}: {
  workspace: WorkspaceSummary;
  activeTab: PersonalMailTab;
  onOpenVoice: () => void;
  onNavigateTab?: (tab: PersonalMailTab) => void;
  userName?: string;
  allWorkspaces?: WorkspaceSummary[];
  embeddedInPro?: boolean;
  currentUserId?: string;
}) {
  const handleNavigateTab = (tab: PersonalMailTab) => {
    if (onNavigateTab) onNavigateTab(tab);
  };

  const isInbox = activeTab === 'inbox';

  return (
    <div
      data-testid={`personal-mail-view-${activeTab}`}
      data-embedded-in-pro={embeddedInPro ? 'true' : 'false'}
      className={isInbox ? 'flex-1 h-full min-h-0 min-w-0 flex flex-col overflow-hidden' : 'space-y-6'}
    >
      {activeTab === 'talk' && (
        <MailTalkView
          workspace={workspace}
          userName={userName}
          onOpenVoice={onOpenVoice}
          onNavigateTab={handleNavigateTab}
        />
      )}
      {activeTab === 'inbox' && <MailSmartInboxView workspace={workspace} onOpenVoice={onOpenVoice} />}
      {activeTab === 'calendar' && <MailCalendarView workspace={workspace} onOpenVoice={onOpenVoice} />}
      {activeTab === 'dna' && (
        <MailDnaView
          workspace={workspace}
          currentUserId={currentUserId}
          userName={userName}
          allWorkspaces={allWorkspaces}
        />
      )}
    </div>
  );
}
