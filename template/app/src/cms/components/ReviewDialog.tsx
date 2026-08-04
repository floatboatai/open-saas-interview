import { useState } from "react";
import { reviewCmsPost } from "wasp/client/operations";
import { Button } from "../../client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../client/components/ui/dialog";
import { Textarea } from "../../client/components/ui/textarea";
import { toast } from "../../client/hooks/use-toast";

export function ReviewDialog({
  open,
  onOpenChange,
  postId,
  postTitle,
  onReviewed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  postId: string | null;
  postTitle?: string;
  onReviewed?: () => void;
}) {
  const [rejectMsg, setRejectMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleDecision(action: "pass" | "reject") {
    if (!postId) return;
    if (action === "reject" && !rejectMsg.trim()) {
      toast({ title: "请填写驳回意见", variant: "destructive" });
      return;
    }

    setIsSubmitting(true);
    try {
      await reviewCmsPost({
        id: postId,
        action,
        rejectMsg: action === "reject" ? rejectMsg : undefined,
      });
      toast({ title: action === "pass" ? "审核通过，文章已发布" : "已驳回" });
      setRejectMsg("");
      onOpenChange(false);
      onReviewed?.();
    } catch (err) {
      toast({
        title: "操作失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>审核文章{postTitle ? `《${postTitle}》` : ""}</DialogTitle>
        </DialogHeader>
        <Textarea
          value={rejectMsg}
          onChange={(e) => setRejectMsg(e.target.value)}
          placeholder="若驳回，请填写驳回意见（通过时可留空）"
        />
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="destructive"
            disabled={isSubmitting}
            onClick={() => handleDecision("reject")}
          >
            驳回
          </Button>
          <Button type="button" disabled={isSubmitting} onClick={() => handleDecision("pass")}>
            通过
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
