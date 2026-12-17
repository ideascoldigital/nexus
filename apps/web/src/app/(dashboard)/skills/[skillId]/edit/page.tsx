"use client";

import { use, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Sparkles, Loader2, Trash2 } from "lucide-react";

import { AppHeader } from "@/components/layout/app-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { getSkill, updateSkill, deleteSkill } from "@/services/skills";

const editSkillSchema = (t: Translator<"layout">) =>
  z.object({
    description: z.string().min(1, t("skillDescriptionRequired")),
    body: z.string().min(1, t("skillBodyRequired")),
  });

type EditSkillForm = z.infer<ReturnType<typeof editSkillSchema>>;

export default function EditSkillPage({
  params,
}: {
  params: Promise<{ skillId: string }>;
}) {
  const { skillId } = use(params);
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const t = useT("layout");
  const tc = useT("common");
  const schema = useMemo(() => editSkillSchema(t), [t]);

  const skillQuery = useQuery({
    queryKey: ["skill", skillId],
    queryFn: () => getSkill(skillId),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<EditSkillForm>({
    resolver: zodResolver(schema),
    defaultValues: { description: "", body: "" },
  });

  useEffect(() => {
    if (skillQuery.data) {
      reset({
        description: skillQuery.data.description ?? "",
        body: skillQuery.data.body ?? "",
      });
    }
  }, [skillQuery.data, reset]);

  const updateMutation = useMutation({
    mutationFn: (data: EditSkillForm) => updateSkill(skillId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["skills"] });
      qc.invalidateQueries({ queryKey: ["skill", skillId] });
      toast({ title: t("toastSaved"), description: t("skillUpdated") });
      router.push("/skills");
    },
    onError: (err: Error) => {
      toast({ title: tc("error"), description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteSkill(skillId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["skills"] });
      toast({ title: t("toastDeleted"), description: t("skillRemoved") });
      router.push("/skills");
    },
    onError: (err: Error) => {
      toast({ title: tc("error"), description: err.message, variant: "destructive" });
    },
  });

  const isBuiltIn = skillQuery.data?.isBuiltIn === true;

  if (skillQuery.isLoading) {
    return (
      <>
        <AppHeader title={t("pageLoading")} />
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </>
    );
  }

  if (skillQuery.isError || !skillQuery.data) {
    return (
      <>
        <AppHeader title={t("skillTitle")} />
        <div className="flex-1 p-6">
          <p className="text-sm text-destructive">{t("skillNotFound")}</p>
        </div>
      </>
    );
  }

  return (
    <div className="flex flex-col h-svh">
      <AppHeader title={t("pageEditTitle", { name: skillQuery.data.name })} />
      <div className="flex-1 overflow-auto bg-background">
        <div className="p-6 max-w-2xl mx-auto">
          <Link
            href="/skills"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("skillBack")}
          </Link>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-5 w-5" />
                {skillQuery.data.name}
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {t("skillSource", { source: skillQuery.data.source })}
                {skillQuery.data.scope ? ` · ${t("skillScope", { scope: skillQuery.data.scope })}` : ""}
                {skillQuery.data.path ? ` · ${skillQuery.data.path}` : ""}
              </p>
              {isBuiltIn && (
                <p className="text-xs text-amber-400">
                  {t("skillBuiltInReadOnly")}
                </p>
              )}
            </CardHeader>
            <CardContent>
              <form
                onSubmit={handleSubmit((data) => updateMutation.mutate(data))}
                className="space-y-6"
              >
                <div className="space-y-2">
                  <Label htmlFor="description">{t("formDescription")}</Label>
                  <Input id="description" disabled={isBuiltIn} {...register("description")} />
                  {errors.description && (
                    <p className="text-sm text-destructive">
                      {errors.description.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="body">{t("skillBodyLabel")}</Label>
                  <Textarea
                    id="body"
                    rows={20}
                    className="font-mono text-xs"
                    disabled={isBuiltIn}
                    {...register("body")}
                  />
                  {errors.body && (
                    <p className="text-sm text-destructive">{errors.body.message}</p>
                  )}
                </div>

                <div className="flex justify-between gap-2 pt-4 border-t">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      if (
                        window.confirm(
                          t("skillDeleteConfirm", { name: skillQuery.data!.name }),
                        )
                      ) {
                        deleteMutation.mutate();
                      }
                    }}
                    disabled={isBuiltIn || deleteMutation.isPending}
                  >
                    <Trash2 className="h-4 w-4 mr-1.5 text-destructive" />
                    {tc("delete")}
                  </Button>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => router.push("/skills")}
                    >
                      {tc("cancel")}
                    </Button>
                    <Button
                      type="submit"
                      disabled={isBuiltIn || !isDirty || updateMutation.isPending}
                    >
                      {updateMutation.isPending ? tc("saving") : t("formSaveChanges")}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
