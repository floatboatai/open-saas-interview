import {
  FileText,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Library,
  Settings,
  Shield,
} from "lucide-react";
import { routes } from "wasp/client/router";

export const userMenuItems = [
  {
    name: "AI Scheduler (Demo App)",
    to: routes.DemoAppRoute.to,
    icon: LayoutDashboard,
    isAdminOnly: false,
    isAuthRequired: true,
  },
  {
    name: "Blog CMS",
    to: routes.BlogCmsPostsRoute.to,
    icon: FileText,
    isAdminOnly: false,
    isAuthRequired: true,
  },
  {
    name: "Knowledge Base",
    to: routes.BlogCmsKnowledgeRoute.to,
    icon: Library,
    isAdminOnly: false,
    isAuthRequired: true,
  },
  {
    name: "AI Usage",
    to: routes.BlogCmsAiUsageRoute.to,
    icon: Gauge,
    isAdminOnly: false,
    isAuthRequired: true,
  },
  {
    name: "API Keys",
    to: routes.BlogCmsApiKeysRoute.to,
    icon: KeyRound,
    isAdminOnly: false,
    isAuthRequired: true,
  },
  {
    name: "Account Settings",
    to: routes.AccountRoute.to,
    icon: Settings,
    isAuthRequired: false,
    isAdminOnly: false,
  },
  {
    name: "Admin Dashboard",
    to: routes.AdminRoute.to,
    icon: Shield,
    isAuthRequired: false,
    isAdminOnly: true,
  },
] as const;
