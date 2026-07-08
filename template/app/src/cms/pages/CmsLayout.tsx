import { ReactNode, useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Header } from "../../admin/layout/Header";
import { Sidebar } from "../../admin/layout/Sidebar";

interface Props {
  user: AuthUser;
  children?: ReactNode;
}

/**
 * CMS 页面专用布局——与 DefaultLayout 不同的是，它不检查 isAdmin，
 * 允许所有登录用户访问博客 CMS 功能（创建/编辑自己的文章）。
 */
export function CmsLayout({ children, user }: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="bg-background text-foreground">
      <div className="flex h-screen overflow-hidden">
        <Sidebar sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />
        <div className="relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden">
          <Header
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            user={user}
          />
          <main>
            <div className="max-w-(--breakpoint-2xl) mx-auto p-4 md:p-6 2xl:p-10">
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
