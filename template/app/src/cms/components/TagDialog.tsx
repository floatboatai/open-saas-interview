import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { createCmsTag, updateCmsTag } from "wasp/client/operations";
import { type CmsTag } from "wasp/entities";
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
  tagName: z.string().nonempty("请输入标签名称").max(32),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "请输入合法的十六进制颜色值，如 #666666"),
});

type FormValues = z.infer<typeof formSchema>;

export function TagDialog({
  open,
  onOpenChange,
  tag,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tag?: CmsTag | null;
  onSaved?: () => void;
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { tagName: "", color: "#666666" },
  });

  useEffect(() => {
    if (open) {
      form.reset({ tagName: tag?.tagName ?? "", color: tag?.color ?? "#666666" });
    }
  }, [open, tag]);

  async function onSubmit(values: FormValues) {
    try {
      if (tag) {
        await updateCmsTag({ id: tag.id, ...values });
      } else {
        await createCmsTag(values);
      }
      toast({ title: tag ? "标签已更新" : "标签已创建" });
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({
        title: "保存失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tag ? "编辑标签" : "新增标签"}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="tagName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>标签名称</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="color"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>颜色</FormLabel>
                  <FormControl>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={field.value}
                        onChange={field.onChange}
                        className="h-9 w-12 rounded border"
                      />
                      <Input {...field} />
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                保存
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
