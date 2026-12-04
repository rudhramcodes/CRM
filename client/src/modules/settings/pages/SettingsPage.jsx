import { useState, useMemo } from 'react';
import { User, Bell, Building2, Shield, Key, ScrollText, Lock, Plug, Mail } from 'lucide-react';
import ProfileTab from '../components/ProfileTab';
import NotificationsTab from '../components/NotificationsTab';
import OrganizationTab from '../components/OrganizationTab';
import RolesTab from '../components/RolesTab';
import SecurityTab from '../components/SecurityTab';
import IntegrationsTab from '../components/IntegrationsTab';
import EmailTemplatesTab from '../components/EmailTemplatesTab';
import { roleAllowed } from '../../../utils/access';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User, roles: ['super_admin', 'admin', 'team_lead', 'employee'] },
  { id: 'notifications', label: 'Notifications', icon: Bell, roles: ['super_admin', 'admin', 'team_lead', 'employee'] },
  { id: 'organization', label: 'Organization', icon: Building2, roles: ['super_admin', 'admin'] },
  { id: 'security', label: 'Security', icon: Lock, roles: ['super_admin', 'admin'] },
  { id: 'integrations', label: 'Integrations', icon: Plug, roles: ['super_admin', 'admin'] },
  { id: 'email-templates', label: 'Email Templates', icon: Mail, roles: ['super_admin', 'admin', 'team_lead'] },
  { id: 'roles', label: 'Role Access', icon: Shield, roles: ['super_admin'] },
];

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((t) => t.id === tab) ? tab : 'profile';
  });

  const userRole = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}')?.role;
    } catch { return null; }
  }, []);

  const visibleTabs = TABS.filter((t) => roleAllowed(t.roles, userRole));

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tabId);
    window.history.replaceState({}, '', url);
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-primary-900">Settings</h1>
        <p className="text-sm text-zinc-500 mt-1">Manage your account and application settings</p>
      </div>

      <div className="flex flex-col md:flex-row gap-6">
        <nav className="flex md:flex-col overflow-x-auto scrollbar-hide scrollbar-none [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden py-0.5 md:py-0 px-1 -mx-1 md:mx-0 gap-1.5 md:gap-0 md:space-y-1 md:w-48 shrink-0 border-b md:border-b-0 border-zinc-200/80">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                className={`shrink-0 cursor-pointer whitespace-nowrap flex items-center gap-2.5 px-3.5 py-2 md:px-3 text-sm rounded-lg transition-colors text-left ${
                  activeTab === tab.id
                    ? 'bg-primary-900 text-white shadow-xs'
                    : 'text-zinc-600 hover:bg-zinc-100 bg-zinc-50/80 md:bg-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex-1 min-w-0">
          {activeTab === 'profile' && <ProfileTab />}
          {activeTab === 'notifications' && <NotificationsTab />}
          {activeTab === 'organization' && <OrganizationTab />}
          {activeTab === 'security' && <SecurityTab />}
          {activeTab === 'integrations' && <IntegrationsTab />}
          {activeTab === 'email-templates' && <EmailTemplatesTab />}
          {activeTab === 'roles' && <RolesTab />}
        </div>
      </div>
    </div>
  );
}
