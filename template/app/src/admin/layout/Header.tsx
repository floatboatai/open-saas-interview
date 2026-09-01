import { BookOpenText, ExternalLink, UsersRound } from "lucide-react";
import { type AuthUser } from "wasp/auth";
import { Link, routes } from "wasp/client/router";
import { DarkModeSwitcher } from "../../client/components/DarkModeSwitcher";
import { cn } from "../../client/utils";
import { UserDropdown } from "../../user/UserDropdown";
import { MessageButton } from "../dashboards/messages/MessageButton";

export function Header(props: {
  sidebarOpen: string | boolean | undefined;
  setSidebarOpen: (arg0: boolean) => void;
  user: AuthUser;
  cmsMode?: boolean;
}) {
  const { cmsMode = false } = props;

  return (
    <header className="shadow-xs sticky top-0 z-10 flex w-full border-b border-border bg-background">
      <div
        className={cn(
          "flex grow items-center justify-between px-5 py-4 sm:gap-5 lg:px-8",
          !cmsMode && "sm:justify-end",
        )}
      >
        {cmsMode && (
          <Link
            to={routes.AdminBlogRoute.to}
            className="flex items-center gap-2 text-sm font-bold"
          >
            <span className="grid size-8 place-content-center rounded-lg bg-amber-400 text-gray-950">
              <BookOpenText size={17} />
            </span>
            Blog CMS
          </Link>
        )}

        {!cmsMode && (
          <div className="flex items-center gap-2 sm:gap-4 lg:hidden">
            {/* <!-- Hamburger Toggle BTN --> */}

            <button
              aria-controls="sidebar"
              onClick={(e) => {
                e.stopPropagation();
                props.setSidebarOpen(!props.sidebarOpen);
              }}
              className="z-99999 shadow-xs block rounded-sm border border-border bg-background p-1.5 lg:hidden"
            >
              <span className="h-5.5 w-5.5 relative block cursor-pointer">
                <span className="du-block absolute right-0 h-full w-full">
                  <span
                    className={cn(
                      "relative left-0 top-0 my-1 block h-0.5 w-0 rounded-sm bg-foreground delay-0 duration-200 ease-in-out",
                      {
                        "w-full! delay-300": !props.sidebarOpen,
                      },
                    )}
                  ></span>
                  <span
                    className={cn(
                      "relative left-0 top-0 my-1 block h-0.5 w-0 rounded-sm bg-foreground delay-150 duration-200 ease-in-out",
                      {
                        "w-full! delay-400": !props.sidebarOpen,
                      },
                    )}
                  ></span>
                  <span
                    className={cn(
                      "relative left-0 top-0 my-1 block h-0.5 w-0 rounded-sm bg-foreground delay-200 duration-200 ease-in-out",
                      {
                        "w-full! delay-500": !props.sidebarOpen,
                      },
                    )}
                  ></span>
                </span>
                <span className="absolute right-0 h-full w-full rotate-45">
                  <span
                    className={cn(
                      "absolute left-2.5 top-0 block h-full w-0.5 rounded-sm bg-foreground delay-300 duration-200 ease-in-out",
                      {
                        "h-0! delay-0!": !props.sidebarOpen,
                      },
                    )}
                  ></span>
                  <span
                    className={cn(
                      "delay-400 absolute left-0 top-2.5 block h-0.5 w-full rounded-sm bg-foreground duration-200 ease-in-out",
                      {
                        "h-0! delay-200!": !props.sidebarOpen,
                      },
                    )}
                  ></span>
                </span>
              </span>
            </button>

            {/* <!-- Hamburger Toggle BTN --> */}
          </div>
        )}

        <div className="flex items-center gap-2 sm:gap-4">
          {cmsMode && props.user.isAdmin && (
            <Link
              to={routes.AdminUsersRoute.to}
              className="hidden items-center gap-1.5 text-xs font-semibold text-muted-foreground transition hover:text-foreground sm:flex"
            >
              <UsersRound size={15} /> Manage permissions
            </Link>
          )}
          {cmsMode && (
            <Link
              to={routes.BlogIndexRoute.to}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 text-xs font-semibold text-muted-foreground transition hover:text-foreground sm:flex"
            >
              View blog <ExternalLink size={14} />
            </Link>
          )}

          <ul className="2xsm:gap-4 flex items-center gap-2">
            {/* <!-- Dark Mode Toggler --> */}
            <DarkModeSwitcher />
            {/* <!-- Dark Mode Toggler --> */}

            {/* <!-- Chat Notification Area --> */}
            {!cmsMode && <MessageButton />}
            {/* <!-- Chat Notification Area --> */}
          </ul>

          <div className="2xsm:gap-7 flex items-center gap-3">
            {/* <!-- User Area --> */}
            <UserDropdown user={props.user} />
            {/* <!-- User Area --> */}
          </div>
        </div>
      </div>
    </header>
  );
}
