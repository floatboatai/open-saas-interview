import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { createCmsAuthor, updateCmsAuthor } from "wasp/client/operations";
import * as z from "zod";
import { type CmsAuthorProfileWithUser } from "../author/operations";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../client/components/ui/select";
import { Switch } from "../../client/components/ui/switch";
import { toast } from "../../client/hooks/use-toast";

interface AuthorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  author?: CmsAuthorProfileWithUser | null;
  onSaved?: () => void;
}

export function AuthorDialog(props: AuthorDialogProps) {
  return props.author ? <EditAuthorForm {...props} /> : <CreateAuthorForm {...props} />;
}

const createSchema = z.object({
  email: z.string().email("请输入合法邮箱"),
  username: z
    .string()
    .regex(/^[a-zA-Z0-9_]{4,32}$/, "账号长度 4-32 位，仅允许字母、数字、下划线"),
  nickName: z.string().nonempty("请输入展示昵称"),
  initialPassword: z.string().min(8, "初始密码至少 8 位"),
  role: z.enum(["editor", "admin"]),
});
type CreateFormValues = z.infer<typeof createSchema>;

function CreateAuthorForm({ open, onOpenChange, onSaved }: AuthorDialogProps) {
  const form = useForm<CreateFormValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      email: "",
      username: "",
      nickName: "",
      initialPassword: "",
      role: "editor",
    },
  });

  useEffect(() => {
    if (open) form.reset();
  }, [open]);

  async function onSubmit(values: CreateFormValues) {
    try {
      await createCmsAuthor(values);
      toast({ title: "账号已创建" });
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({
        title: "创建失败",
        description: err instanceof Error ? err.message : "请重试",
        variant: "destructive",
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>新增账号</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>邮箱</FormLabel>
                  <FormControl>
                    <Input type="email" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="username"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>账号（登录用户名）</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="nickName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>展示昵称</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="initialPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>初始密码</FormLabel>
                  <FormControl>
                    <Input type="password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>角色</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="editor">编辑者</SelectItem>
                      <SelectItem value="admin">管理员</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                创建
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

const editSchema = z.object({
  nickName: z.string().nonempty("请输入展示昵称"),
  role: z.enum(["editor", "admin"]),
  status: z.enum(["normal", "disabled"]),
});
type EditFormValues = z.infer<typeof editSchema>;

function EditAuthorForm({ open, onOpenChange, author, onSaved }: AuthorDialogProps) {
  const form = useForm<EditFormValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      nickName: author?.nickName ?? "",
      role: author?.role ?? "editor",
      status: author?.status ?? "normal",
    },
  });

  useEffect(() => {
    if (open && author) {
      form.reset({ nickName: author.nickName, role: author.role, status: author.status });
    }
  }, [open, author]);

  async function onSubmit(values: EditFormValues) {
    if (!author) return;
    try {
      await updateCmsAuthor({ id: author.id, ...values });
      toast({ title: "账号已更新" });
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
          <DialogTitle>编辑账号：{author?.user?.email ?? author?.nickName}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="nickName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>展示昵称</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>角色</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="editor">编辑者</SelectItem>
                      <SelectItem value="admin">管理员</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="status"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between rounded-md border p-3">
                  <FormLabel className="mb-0">账号启用</FormLabel>
                  <FormControl>
                    <Switch
                      checked={field.value === "normal"}
                      onCheckedChange={(checked) =>
                        field.onChange(checked ? "normal" : "disabled")
                      }
                    />
                  </FormControl>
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
