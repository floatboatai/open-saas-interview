import { useEffect } from "react";

export function SeoTitle({ children }: { children: string }) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = children;

    return () => {
      if (document.title === children) {
        document.title = previousTitle;
      }
    };
  }, [children]);

  return null;
}
