import { Button } from "../../client/components/ui/button";
import { Input } from "../../client/components/ui/input";

interface PaginationProps {
  pageNum: number;
  pageSize: number;
  total: number;
  onPageChange: (pageNum: number) => void;
}

export function Pagination({ pageNum, pageSize, total, onPageChange }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">
        共 {total} 条，第 {pageNum} / {totalPages} 页
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pageNum <= 1}
          onClick={() => onPageChange(pageNum - 1)}
        >
          上一页
        </Button>
        <Input
          type="number"
          min={1}
          max={totalPages}
          value={pageNum}
          onChange={(e) => {
            const next = Number(e.currentTarget.value);
            if (Number.isInteger(next) && next >= 1 && next <= totalPages) {
              onPageChange(next);
            }
          }}
          className="w-16 text-center"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pageNum >= totalPages}
          onClick={() => onPageChange(pageNum + 1)}
        >
          下一页
        </Button>
      </div>
    </div>
  );
}
