import React from 'react';
import { MessageSquare, Phone, Users } from 'lucide-react';

export type TabType = 'chats' | 'calls' | 'contacts';

interface TabsProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
  unreadChatsCount: number;
  missedCallsCount?: number;
  contactsCount?: number;
  darkMode: boolean;
}

export const Tabs: React.FC<TabsProps> = ({
  activeTab,
  onChangeTab,
  unreadChatsCount,
  missedCallsCount = 0,
  darkMode,
}) => {
  const tabs: {
    id: TabType;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeTone?: 'green' | 'red';
  }[] = [
    { id: 'chats', label: 'Chat', icon: MessageSquare, badge: unreadChatsCount, badgeTone: 'green' },
    { id: 'calls', label: 'Panggilan', icon: Phone, badge: missedCallsCount, badgeTone: 'red' },
    { id: 'contacts', label: 'Kontak', icon: Users },
  ];

  return (
    <nav
      style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 10px)' }}
      className={`flex items-center justify-around border-t transition-colors flex-shrink-0 ${
        darkMode ? 'bg-[#111B21] border-[#222D34] text-gray-400' : 'bg-[#FFFFFF] border-gray-200 text-gray-600'
      }`}
    >
      {tabs.map((t) => {
        const Icon = t.icon;
        const isActive = activeTab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChangeTab(t.id)}
            className={`flex-1 flex flex-col items-center justify-center min-h-[54px] py-2 relative transition-colors whitespace-nowrap shrink-0 ${
              isActive
                ? 'text-[#008069] dark:text-[#00A884] font-semibold'
                : 'hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            <div
              className={`relative px-4 py-1 rounded-full transition-colors ${
                isActive
                  ? darkMode
                    ? 'bg-[#00A884]/15'
                    : 'bg-[#008069]/10'
                  : ''
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.4px]' : 'stroke-[1.75px]'}`} />
              {t.badge && t.badge > 0 ? (
                <span
                  className={`absolute -top-1 right-1 text-[10px] font-bold px-1.5 min-w-[18px] h-[18px] flex items-center justify-center rounded-full tabular-nums ${
                    t.badgeTone === 'red'
                      ? 'bg-[#F15C6D] text-white'
                      : 'bg-[#25D366] text-[#111B21]'
                  }`}
                >
                  {t.badge > 99 ? '99+' : t.badge}
                </span>
              ) : null}
            </div>
            <span className="text-[11px] mt-1 tracking-tight whitespace-nowrap">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
