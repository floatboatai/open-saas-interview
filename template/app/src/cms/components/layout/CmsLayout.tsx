import {
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ScrollText,
  Tags,
  Trash2,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { logout, useAuth } from "wasp/client/auth";
import { getCurrentCmsAuthor, useQuery } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../../../client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../client/components/ui/dropdown-menu";
import { ChangePasswordDialog } from "../ChangePasswordDialog";

const NAV_ITEMS = [
  { to: routes.CmsDashboardRoute.to, label: "工作台", icon: LayoutDashboard, adminOnly: false },
  { to: routes.CmsPostListRoute.to, label: "文章管理", icon: FileText, adminOnly: false },
  { to: routes.CmsRecycleRoute.to, label: "回收站", icon: Trash2, adminOnly: true },
  { to: routes.CmsTagRoute.to, label: "标签管理", icon: Tags, adminOnly: false },
  { to: routes.CmsAuthorRoute.to, label: "账号管理", icon: Users, adminOnly: true },
  { to: routes.CmsLogRoute.to, label: "操作日志", icon: ScrollText, adminOnly: true },
];

/**
 * CMS routes are declared WITHOUT `{ authRequired: true }` in cms.wasp.ts —
 * see the comment there for why. This component is where the client-side
 * "not logged in / no CMS access" redirect actually lives, mirroring
 * src/admin/layout/DefaultLayout.tsx's `if (!user.isAdmin) redirect` pattern,
 * just parameterized on a CmsAuthorProfile instead of User.isAdmin. Every
 * CMS query/action independently re-checks this server-side
 * (src/cms/service/authz.ts) — this is a UX convenience, not the security
 * boundary.
 */
export function CmsLayout({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { data: user, isLoading: isAuthLoading } = useAuth();
  const {
    data: profile,
    isLoading: isProfileLoading,
  } = useQuery(getCurrentCmsAuthor, undefined, { enabled: !!user });
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false);

  useEffect(() => {
    if (isAuthLoading) return;
    if (!user) {
      navigate(routes.CmsLoginRoute.to, { replace: true });
    }
  }, [isAuthLoading, user, navigate]);

  useEffect(() => {
    if (isAuthLoading || isProfileLoading || !user) return;
    if (!profile || profile.status === "disabled") {
      navigate(routes.CmsLoginRoute.to, { replace: true });
    }
  }, [isAuthLoading, isProfileLoading, user, profile, navigate]);

  if (isAuthLoading || !user || isProfileLoading || !profile || profile.status === "disabled") {
    return (
      <div className="text-muted-foreground flex h-screen items-center justify-center">
        加载中...
      </div>
    );
  }

  const isAdmin = profile.role === "admin";

  return (
    <div className="bg-background text-foreground flex h-screen overflow-hidden">
      <aside className="w-60 shrink-0 border-r p-4">
        <div className="mb-6 px-2 text-lg font-bold">Blog CMS</div>
        <nav className="flex flex-col gap-1">
          {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="hover:bg-muted flex items-center gap-2 rounded-md px-3 py-2 text-sm"
            >
              <item.icon size={16} />
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>

      <div className="flex flex-1 flex-col overflow-y-auto">
        <header className="flex items-center justify-end gap-4 border-b px-6 py-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                {profile.nickName}（{isAdmin ? "管理员" : "编辑者"}）
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => setIsPasswordDialogOpen(true)}>
                <KeyRound size={14} className="mr-2" />
                修改密码
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  void logout();
                  navigate(routes.CmsLoginRoute.to);
                }}
              >
                <LogOut size={14} className="mr-2" />
                退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <main className="flex-1 p-6">{children}</main>
      </div>

      <ChangePasswordDialog open={isPasswordDialogOpen} onOpenChange={setIsPasswordDialogOpen} />
    </div>
  );
}
