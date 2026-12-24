"use client";

import { AppHeader } from "@/components/layout/app-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import dynamic from "next/dynamic";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createSkill } from "@/services/skills";
import { useToast } from "@/hooks/use-toast";
import { useT } from "@/i18n/provider";
import type { Translator } from "@/i18n/translate";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Sparkles, Loader2 } from "lucide-react";
import Link from "next/link";
import {
  ResizableGroup,
  ResizableHandle,
  ResizablePanel,
} from "@/components/ui/resizable";

const AssistantChat = dynamic(
  () =>
    import("@/components/assistant/assistant-chat").then(
      (mod) => mod.AssistantChat
    ),
  { 
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }
);

const createSkillSchema = (t: Translator<"layout">) =>
  z.object({
    name: z
      .string()
      .min(1, t("formNameRequired"))
      .regex(/^[a-z0-9][a-z0-9-]*$/, t("skillNameFormat")),
    description: z.string().min(1, t("skillDescriptionRequired")),
    scope: z.enum(["user", "project"]),
    body: z.string().min(1, t("skillBodyRequired")),
  });

type CreateSkillForm = z.infer<ReturnType<typeof createSkillSchema>>;

export default function NewSkillPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const t = useT("layout");
  const tc = useT("common");
  const schema = useMemo(() => createSkillSchema(t), [t]);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
    setValue,
  } = useForm<CreateSkillForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      scope: "user",
    },
  });

  const createMutation = useMutation({
    mutationFn: createSkill,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      toast({
        title: t("toastSuccess"),
        description: t("skillCreated"),
      });
      router.push("/skills");
    },
    onError: (error: Error) => {
      toast({
        title: tc("error"),
        description: error.message || t("skillCreateFailed"),
        variant: "destructive",
      });
    },
  });

  // `raw` is untyped JSON extracted by the assistant; next/dynamic erases
  // AssistantChat's generic, so the narrowing happens here.
  const handleConfigGenerated = (raw: unknown) => {
    const config = raw as Partial<CreateSkillForm> & {
      content?: string;
      instructions?: string;
    };
    if (config.name) setValue("name", config.name);
    if (config.description) setValue("description", config.description);
    if (config.body) setValue("body", config.body);
    else if (config.content) setValue("body", config.content);
    else if (config.instructions) setValue("body", config.instructions);
    if (config.scope === "project" || config.scope === "user") {
      setValue("scope", config.scope);
    }
  };

  const onSubmit = (data: CreateSkillForm) => {
    createMutation.mutate(data);
  };

  return (
    <div className="flex flex-col h-svh">
      <AppHeader title={t("skillNewTitle")} />
      <div className="flex-1 overflow-hidden">
        <ResizableGroup persistId="skill-new" className="h-full">
          {/* Left Side - Manual Form */}
          <ResizablePanel
            id="form"
            minSize="30%"
            className="overflow-auto bg-background"
          >
            <div className="p-6">
              <div className="max-w-2xl mx-auto">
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
                      {t("skillConfiguration")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
                      <div className="space-y-2">
                        <Label htmlFor="name">{tc("name")}</Label>
                        <Input
                          id="name"
                          placeholder={t("skillNamePlaceholder")}
                          {...register("name")}
                        />
                        {errors.name && (
                          <p className="text-sm text-destructive">
                            {errors.name.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="description">{t("formDescription")}</Label>
                        <Textarea
                          id="description"
                          placeholder={t("skillDescriptionPlaceholder")}
                          rows={3}
                          {...register("description")}
                        />
                        {errors.description && (
                          <p className="text-sm text-destructive">
                            {errors.description.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="body">{t("skillNewBodyLabel")}</Label>
                        <Textarea
                          id="body"
                          placeholder={t("skillBodyPlaceholder")}
                          rows={14}
                          className="font-mono text-xs"
                          {...register("body")}
                        />
                        {errors.body && (
                          <p className="text-sm text-destructive">
                            {errors.body.message}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="scope">{t("skillScopeLabel")}</Label>
                        <Controller
                          name="scope"
                          control={control}
                          render={({ field }) => (
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="user">{t("skillScopeUser")} (~/.claude/skills)</SelectItem>
                                <SelectItem value="project">{t("skillScopeProject")} (./.claude/skills)</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-4 border-t">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => router.push("/skills")}
                        >
                          {tc("cancel")}
                        </Button>
                        <Button type="submit" disabled={createMutation.isPending}>
                          {createMutation.isPending ? t("formCreating") : t("skillCreate")}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </div>
            </div>
          </ResizablePanel>

          <ResizableHandle />

          {/* Right Side - AI Assistant Chat - Fixed Height with Internal Scroll */}
          <ResizablePanel
            id="assistant"
            defaultSize="600px"
            minSize="320px"
            className="flex h-full flex-col bg-muted/30"
          >
            <div className="p-4 border-b bg-background shrink-0">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                {t("assistantTitle")}
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                {t("skillAssistantHint")}
              </p>
            </div>
            <div className="flex-1 min-h-0 p-4">
              <AssistantChat
                type="skill"
                onConfigGenerated={handleConfigGenerated}
                placeholder={t("skillAssistantPlaceholder")}
                initialMessage="Hello! I can help you create a custom skill. Tell me what capability you want to add - for example: 'Create a skill for testing REST APIs' or 'I need a skill for database migrations'."
              />
            </div>
          </ResizablePanel>
        </ResizableGroup>
      </div>
    </div>
  );
}
