import React from 'react';
import { CommunityGroup } from '../types';
import { Users, ChevronRight, ShieldCheck, Megaphone } from 'lucide-react';

interface CommunitiesTabProps {
  communities: CommunityGroup[];
  darkMode: boolean;
  onSelectGroup: (groupName: string) => void;
}

export const CommunitiesTab: React.FC<CommunitiesTabProps> = ({ communities, darkMode, onSelectGroup }) => {
  return (
    <div className="flex flex-col h-full overflow-y-auto px-4 py-4 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-[#00A884]/20 flex items-center justify-center text-[#00A884]">
          <Users className="w-6 h-6" />
        </div>
        <div>
          <h2 className={`text-lg font-bold ${darkMode ? 'text-white' : 'text-gray-950'}`}>Komunitas & Satuan</h2>
          <p className="text-xs text-gray-400">Pengelompokan taktis skuadron dan markas besar</p>
        </div>
      </div>

      <div className="space-y-4">
        {communities.map((comm) => (
          <div
            key={comm.id}
            className={`rounded-2xl border p-4 shadow-sm transition-colors ${
              darkMode ? 'bg-[#202C33] border-[#2A3942]' : 'bg-white border-gray-100'
            }`}
          >
            <div className="flex items-center gap-3.5 mb-3">
              <img
                src={comm.avatar}
                alt={comm.name}
                className="w-12 h-12 rounded-xl object-cover border border-gray-200 dark:border-gray-700"
              />
              <div className="flex-1 min-w-0">
                <h3 className={`text-sm font-bold truncate ${darkMode ? 'text-white' : 'text-gray-900'}`}>
                  {comm.name}
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">{comm.membersCount} Prajurit Bergabung</p>
              </div>
            </div>

            <p className={`text-xs leading-relaxed mb-4 ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
              {comm.description}
            </p>

            <div className="space-y-2 border-t pt-3 border-gray-100 dark:border-[#2A3942]">
              {comm.subGroups.map((sg) => (
                <div
                  key={sg.id}
                  onClick={() => onSelectGroup(sg.name)}
                  className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#111B21]' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Megaphone className="w-4 h-4 text-[#00A884]" />
                    <span className={`text-xs font-semibold ${darkMode ? 'text-gray-200' : 'text-gray-800'}`}>
                      {sg.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {sg.unread > 0 && (
                      <span className="bg-[#00A884] text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full">
                        {sg.unread}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 text-gray-400" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
