import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { resetCmsAuthorPassword } from "wasp/client/operations";
import * as z from "zod";
import { Button } from "../../client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../client/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../../client/components/ui/form";
import { Input } from "../../client/components/ui/input";
import { toast } from "../../client/hooks/use-toast";

const formSchema = z.object({
  newPassword: z.string().min(8, "新密码至少 8 位"),
});

type FormValues = z.infer<typeof formSchema>;

export function ResetAuthorPasswordDialog({
  open,
  onOpenChange,
  authorId,
  authorNickName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authorId: string | null;
  authorNickName?: string;
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { newPassword: "" },
  });

  useEffect(() => {
    if (open) form.reset({ newPassword: "" });
  }, [open]);

  async function onSubmit(values: FormValues) {
    if (!authorId) return;
    try {
      await resetCmsAuthorPassword({ id: authorId, newPassword: values.newPassword });
      toast({ title: "密码已重置" });
      onOpenChange(false);
    } catch (err) {
      toast({
        title: "重置失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>重置密码{authorNickName ? `：${authorNickName}` : ""}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>新密码</FormLabel>
                  <FormControl>
                    <Input type="password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                重置
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
