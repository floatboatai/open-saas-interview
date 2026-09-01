import {
  BookOpenText,
  Calendar,
  ChevronDown,
  ChevronUp,
  LayoutDashboard,
  LayoutTemplate,
  Settings,
  Sheet,
  X,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import Logo from "../../client/static/logo.webp";
import { cn } from "../../client/utils";
import { SidebarLinkGroup } from "./SidebarLinkGroup";

interface SidebarProps {
  sidebarOpen: boolean;
  setSidebarOpen: (arg: boolean) => void;
  user: AuthUser;
}

export function Sidebar({ sidebarOpen, setSidebarOpen, user }: SidebarProps) {
  const location = useLocation();
  const { pathname } = location;

  const trigger = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);

  const storedSidebarExpanded = localStorage.getItem("sidebar-expanded");
  const [sidebarExpanded, setSidebarExpanded] = useState(
    storedSidebarExpanded === null ? false : storedSidebarExpanded === "true",
  );

  // close on click outside
  useEffect(() => {
    const clickHandler = ({ target }: PointerEvent) => {
      if (!sidebar.current || !trigger.current) return;
      if (
        !sidebarOpen ||
        sidebar.current.contains(target as Node) ||
        trigger.current.contains(target as Node)
      )
        return;
      setSidebarOpen(false);
    };
    document.addEventListener("click", clickHandler);
    return () => document.removeEventListener("click", clickHandler);
  });

  // close if the esc key is pressed
  useEffect(() => {
    const keyHandler = ({ keyCode }: KeyboardEvent) => {
      if (!sidebarOpen || keyCode !== 27) return;
      setSidebarOpen(false);
    };
    document.addEventListener("keydown", keyHandler);
    return () => document.removeEventListener("keydown", keyHandler);
  });

  useEffect(() => {
    localStorage.setItem("sidebar-expanded", sidebarExpanded.toString());
    if (sidebarExpanded) {
      document.querySelector("body")?.classList.add("sidebar-expanded");
    } else {
      document.querySelector("body")?.classList.remove("sidebar-expanded");
    }
  }, [sidebarExpanded]);

  return (
    <aside
      ref={sidebar}
      className={cn(
        "z-9999 w-72.5 absolute left-0 top-0 flex h-screen flex-col overflow-y-hidden border-r bg-muted duration-300 ease-linear lg:static lg:translate-x-0",
        {
          "translate-x-0": sidebarOpen,
          "-translate-x-full": !sidebarOpen,
        },
      )}
    >
      {/* <!-- SIDEBAR HEADER --> */}
      <div className="py-5.5 lg:py-6.5 flex items-center justify-between gap-2 px-6">
        <Link to={routes.LandingPageRoute.to}>
          <img src={Logo} alt="Logo" width={50} />
        </Link>

        <button
          ref={trigger}
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-controls="sidebar"
          aria-expanded={sidebarOpen}
          className="block lg:hidden"
        >
          <X />
        </button>
      </div>
      {/* <!-- SIDEBAR HEADER --> */}

      <div className="no-scrollbar flex flex-col overflow-y-auto duration-300 ease-linear">
        {/* <!-- Sidebar Menu --> */}
        <nav className="mt-5 px-4 py-4 lg:mt-9 lg:px-6">
          {/* <!-- Menu Group --> */}
          <div>
            <h3 className="mb-4 ml-4 text-sm font-semibold text-muted-foreground">
              MENU
            </h3>

            <ul className="mb-6 flex flex-col gap-1.5">
              {/* <!-- Menu Item Dashboard --> */}
              {user.isAdmin && (
                <NavLink
                  to={routes.AdminRoute.to}
                  end
                  className={({ isActive }) =>
                    cn(
                      "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                      {
                        "bg-accent text-accent-foreground": isActive,
                      },
                    )
                  }
                >
                  <LayoutDashboard />
                  Dashboard
                </NavLink>
              )}

              {/* <!-- Menu Item Dashboard --> */}

              {/* <!-- Menu Item Users --> */}
              {user.isAdmin && (
                <li>
                  <NavLink
                    to={routes.AdminUsersRoute.to}
                    end
                    className={({ isActive }) =>
                      cn(
                        "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                        {
                          "bg-accent text-accent-foreground": isActive,
                        },
                      )
                    }
                  >
                    <Sheet />
                    Users
                  </NavLink>
                </li>
              )}
              {/* <!-- Menu Item Users --> */}

              {/* <!-- Menu Item Settings --> */}
              {user.isAdmin && (
                <li>
                  <NavLink
                    to={routes.AdminSettingsRoute.to}
                    end
                    className={({ isActive }) =>
                      cn(
                        "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                        {
                          "bg-accent text-accent-foreground": isActive,
                        },
                      )
                    }
                  >
                    <Settings />
                    Settings
                  </NavLink>
                </li>
              )}
              <li>
                <NavLink
                  to={routes.AdminBlogRoute.to}
                  end
                  className={({ isActive }) =>
                    cn(
                      "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                      {
                        "bg-accent text-accent-foreground": isActive,
                      },
                    )
                  }
                >
                  <BookOpenText />
                  Blog CMS
                </NavLink>
              </li>
              {/* <!-- Menu Item Settings --> */}
            </ul>
          </div>

          {/* <!-- Others Group --> */}
          {user.isAdmin && (
            <div>
              <h3 className="mb-4 ml-4 text-sm font-semibold text-muted-foreground">
                Extra Components
              </h3>

              <ul className="mb-6 flex flex-col gap-1.5">
                {/* <!-- Menu Item Calendar --> */}
                <li>
                  <NavLink
                    to={routes.AdminCalendarRoute.to}
                    end
                    className={({ isActive }) =>
                      cn(
                        "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                        {
                          "bg-accent text-accent-foreground": isActive,
                        },
                      )
                    }
                  >
                    <Calendar />
                    Calendar
                  </NavLink>
                </li>
                {/* <!-- Menu Item Calendar --> */}

                {/* <!-- Menu Item Ui Elements --> */}
                <SidebarLinkGroup
                  activeCondition={
                    pathname === "/ui" || pathname.includes("ui")
                  }
                >
                  {(handleClick, open) => {
                    return (
                      <React.Fragment>
                        <NavLink
                          to="#"
                          className={cn(
                            "group relative flex items-center gap-2.5 rounded-sm px-4 py-2 font-medium text-muted-foreground duration-300 ease-in-out hover:bg-accent hover:text-accent-foreground",
                            {
                              "bg-accent text-accent-foreground":
                                pathname.includes("ui"),
                            },
                          )}
                          onClick={(e) => {
                            e.preventDefault();
                            if (sidebarExpanded) {
                              handleClick();
                            } else {
                              setSidebarExpanded(true);
                            }
                          }}
                        >
                          <LayoutTemplate />
                          UI Elements
                          {open ? <ChevronUp /> : <ChevronDown />}
                        </NavLink>
                        {/* <!-- Dropdown Menu Start --> */}
                        <div
                          className={cn("translate transform overflow-hidden", {
                            hidden: !open,
                          })}
                        >
                          <ul className="mb-5.5 mt-4 flex flex-col gap-2.5 pl-6">
                            <li>
                              <NavLink
                                to={routes.AdminUIButtonsRoute.to}
                                end
                                className={({ isActive }) =>
                                  cn(
                                    "group relative flex items-center gap-2.5 rounded-md px-4 font-medium text-muted-foreground duration-300 ease-in-out hover:text-accent",
                                    { "text-accent!": isActive },
                                  )
                                }
                              >
                                Buttons
                              </NavLink>
                            </li>
                          </ul>
                        </div>
                        {/* <!-- Dropdown Menu End --> */}
                      </React.Fragment>
                    );
                  }}
                </SidebarLinkGroup>
                {/* <!-- Menu Item Ui Elements --> */}
              </ul>
            </div>
          )}
        </nav>
        {/* <!-- Sidebar Menu --> */}
      </div>
    </aside>
  );
}
