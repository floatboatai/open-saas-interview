import { ReactNode, useState } from "react";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

interface Props {
  user: AuthUser;
  children?: ReactNode;
  requiredPermission?: "admin" | "cms";
}

export function DefaultLayout({
  children,
  user,
  requiredPermission = "admin",
}: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const hasAccess =
    requiredPermission === "cms"
      ? user.isAdmin || user.blogRole !== "VIEWER"
      : user.isAdmin;

  if (!hasAccess) {
    return <Link to={routes.LandingPageRoute.to} replace />;
  }

  return (
    <div className="bg-background text-foreground">
      <div className="flex h-screen overflow-hidden">
        {requiredPermission !== "cms" && (
          <Sidebar
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            user={user}
          />
        )}
        <div className="relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden">
          <Header
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            user={user}
            cmsMode={requiredPermission === "cms"}
          />
          <main>
            <div
              className={
                requiredPermission === "cms"
                  ? "w-full max-w-none p-4 md:p-6 2xl:p-8"
                  : "max-w-(--breakpoint-2xl) mx-auto p-4 md:p-6 2xl:p-10"
              }
            >
              {children}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
