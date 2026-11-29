import React from 'react';
import { MessageSquare, CircleDot, Users, Phone } from 'lucide-react';

export type TabType = 'chats' | 'updates' | 'communities' | 'calls';

interface TabsProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
  unreadChatsCount: number;
  unreadUpdatesCount: number;
  darkMode: boolean;
}

export const Tabs: React.FC<TabsProps> = ({
  activeTab,
  onChangeTab,
  unreadChatsCount,
  unreadUpdatesCount,
  darkMode,
}) => {
  const tabs = [
    { id: 'chats' as TabType, label: 'Chat', icon: MessageSquare, badge: unreadChatsCount },
    { id: 'updates' as TabType, label: 'Pembaruan', icon: CircleDot, badge: unreadUpdatesCount },
    { id: 'communities' as TabType, label: 'Komunitas', icon: Users },
    { id: 'calls' as TabType, label: 'Panggilan', icon: Phone },
  ];

  return (
    <nav
      style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 20px)' }}
      className={`flex items-center justify-around border-t transition-colors ${
        darkMode ? 'bg-[#111B21] border-[#222D34] text-gray-400' : 'bg-[#FFFFFF] border-gray-200 text-gray-600'
      }`}
    >
      {tabs.map((t) => {
        const Icon = t.icon;
        const isActive = activeTab === t.id;
        return (
          <button
            key={t.id}
            onClick={() => onChangeTab(t.id)}
            className={`flex-1 flex flex-col items-center justify-center py-2.5 relative transition-colors ${
              isActive
                ? 'text-[#008069] dark:text-[#00A884] font-semibold'
                : 'hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            <div className="relative">
              <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.5px]' : 'stroke-[1.75px]'}`} />
              {t.badge && t.badge > 0 ? (
                <span className="absolute -top-1.5 -right-3 bg-[#00A884] text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full min-w-4 text-center">
                  {t.badge}
                </span>
              ) : null}
            </div>
            <span className="text-[11px] mt-1 tracking-tight">{t.label}</span>
            {isActive && (
              <span className="absolute bottom-0 w-12 h-0.5 bg-[#008069] dark:bg-[#00A884] rounded-t-full" />
            )}
          </button>
        );
      })}
    </nav>
  );
};
