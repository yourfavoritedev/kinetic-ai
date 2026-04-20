import { NavLink } from 'react-router-dom';
import { BookOpen, Sparkles, ScanLine, BarChart2, Settings } from 'lucide-react';
import { cn } from '../lib/utils';

type NavItem = {
  to: string;
  label: string;
  icon: React.ReactNode;
};

const navItems: NavItem[] = [
  { to: '/', label: 'Diary', icon: <BookOpen className="size-5" /> },
  { to: '/log', label: 'AI Log', icon: <Sparkles className="size-5" /> },
  { to: '/scan', label: 'Scan', icon: <ScanLine className="size-5" /> },
  { to: '/history', label: 'History', icon: <BarChart2 className="size-5" /> },
  { to: '/settings', label: 'Settings', icon: <Settings className="size-5" /> },
];

export function BottomNav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="flex items-stretch" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              cn(
                'flex flex-1 flex-col items-center gap-1 px-1 py-2 text-xs font-medium transition-colors',
                isActive
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )
            }
          >
            {item.icon}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
