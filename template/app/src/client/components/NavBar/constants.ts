import { routes } from "wasp/client/router";
import { DocsUrl } from "../../../shared/common";
import type { NavigationItem } from "./NavBar";

const staticNavigationItems: NavigationItem[] = [
  { name: "Documentation", to: DocsUrl },
  // Internal blog route (/blog), not the external Open SaaS blog.
  { name: "Blog", to: routes.BlogIndexRoute.to },
];

export const marketingNavigationItems: NavigationItem[] = [
  { name: "Features", to: "/#features" },
  { name: "Pricing", to: routes.PricingPageRoute.to },
  ...staticNavigationItems,
] as const;

export const demoNavigationitems: NavigationItem[] = [
  { name: "AI Scheduler", to: routes.DemoAppRoute.to },
  { name: "File Upload", to: routes.FileUploadRoute.to },
  ...staticNavigationItems,
] as const;

// Public blog pages get a trimmed header: just Features and Blog.
export const blogNavigationItems: NavigationItem[] = [
  { name: "Features", to: "/#features" },
  { name: "Blog", to: routes.BlogIndexRoute.to },
] as const;
