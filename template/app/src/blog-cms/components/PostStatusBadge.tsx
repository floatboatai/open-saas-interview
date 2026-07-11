import { cn } from "../../client/utils";

interface PostStatusBadgeProps {
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
}

const statusStyles: Record<string, string> = {
  DRAFT: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300",
  PUBLISHED: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300",
  ARCHIVED: "bg-gray-100 text-gray-800 dark:bg-gray-900 dark:text-gray-300",
};

export function PostStatusBadge({ status }: PostStatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        statusStyles[status],
      )}
    >
      {status}
    </span>
  );
}
